"""Piani ricorrenti (ADR 0029): ogni tante settimane uno nuovo con le stesse scelte."""

from __future__ import annotations

from datetime import date, timedelta

import pytest

from apps.plans.models import MealPlan
from apps.plans.repeat import activate_due, repeat_plan
from apps.plans.tasks import repeat_plans
from apps.profiles.models import Profile

pytestmark = pytest.mark.django_db
START = date(2026, 11, 16)
SETTINGS = {
    "slots": ["lunch", "dinner"],
    "servings": 2,
    "nutritionist_plan": "00000000-0000-0000-0000-000000000001",
}


@pytest.fixture
def queued(monkeypatch):
    """I piani messi in generazione (la generazione vera non serve qui)."""
    seen = []
    monkeypatch.setattr("apps.plans.tasks.enqueue_plan", seen.append)
    return seen


def _plan(user, **extra):
    fields = {
        "owner": user,
        "start_date": START,
        "days": 7,
        "status": MealPlan.Status.ACTIVE,
        "settings": SETTINGS,
        "repeat_weeks": 1,
        **extra,
    }
    return MealPlan.objects.create(**fields)


def test_genera_il_prossimo_qualche_giorno_prima(user, queued):
    plan = _plan(user)
    # Troppo presto: il prossimo comincia il 23, si genera dal 20.
    assert repeat_plan(plan, START + timedelta(days=3)) is None
    following = repeat_plan(plan, START + timedelta(days=4))
    assert following is not None and queued == [following]
    assert following.start_date == START + timedelta(weeks=1)
    assert (following.days, following.settings, following.status) == (7, SETTINGS, "generating")
    # La ripetizione passa al nuovo: e' sempre l'ultimo a portarla.
    assert (following.repeat_weeks, following.repeat_from) == (1, plan)
    plan.refresh_from_db()
    assert plan.repeat_weeks is None
    # Rifare il controllo non ne crea un altro.
    assert repeat_plan(plan, START + timedelta(days=5)) is None
    assert MealPlan.objects.count() == 2


def test_prima_dell_invio_automatico_a_scontrino(user, queued):
    Profile.objects.create(user=user, scontrino_auto_days=5)
    plan = _plan(user, repeat_weeks=2)
    next_start = START + timedelta(weeks=2)
    assert repeat_plan(plan, next_start - timedelta(days=7)) is None
    assert repeat_plan(plan, next_start - timedelta(days=6)) is not None


def test_in_ritardo_salta_i_periodi_passati(user, queued):
    plan = _plan(user)
    following = repeat_plan(plan, START + timedelta(days=20))
    # Il 23 e il 30 sono gia' finiti o quasi: il prossimo che serve parte il 30.
    assert following.start_date == START + timedelta(weeks=2)


def test_si_attiva_da_solo_quando_comincia(user, queued):
    plan = _plan(user)
    following = repeat_plan(plan, START + timedelta(days=5))
    following.status = MealPlan.Status.DRAFT
    following.save()
    assert activate_due(START + timedelta(days=6)) == 0
    assert activate_due(following.start_date) == 1
    plan.refresh_from_db()
    following.refresh_from_db()
    assert (plan.status, following.status) == ("archived", "active")
    # Una bozza fatta a mano resta bozza.
    manual = _plan(user, status=MealPlan.Status.DRAFT, repeat_weeks=None)
    assert activate_due(START + timedelta(days=30)) == 0
    manual.refresh_from_db()
    assert manual.status == "draft"


def test_task_salta_interrotti_e_senza_ripetizione(user, queued, monkeypatch):
    monkeypatch.setattr("apps.plans.repeat.date", type("D", (), {"today": lambda: START}))
    _plan(user, status=MealPlan.Status.FAILED, start_date=START - timedelta(days=5))
    _plan(user, repeat_weeks=None, start_date=START - timedelta(days=5))
    ready = _plan(user, start_date=START - timedelta(days=5))
    assert repeat_plans() == 1
    assert queued[0].repeat_from == ready


def test_api_accende_e_spegne(user, api):
    plan = _plan(user, repeat_weeks=None)
    url = f"/api/plans/{plan.id}"
    response = api(user).patch(url, {"repeat_weeks": 2}, format="json")
    assert response.status_code == 200, response.data
    assert response.data["repeat"]["weeks"] == 2
    assert response.data["repeat"]["next_start"] == START + timedelta(weeks=2)
    assert (
        api(user).patch(url, {"repeat_weeks": None}, format="json").data["repeat"]["weeks"] is None
    )
    # Un piano di 14 giorni non si ripete ogni settimana: si accavallerebbe.
    long = _plan(user, repeat_weeks=None, days=14)
    assert (
        api(user).patch(f"/api/plans/{long.id}", {"repeat_weeks": 1}, format="json").status_code
        == 400
    )
    assert (
        api(user).patch(f"/api/plans/{long.id}", {"repeat_weeks": 9}, format="json").status_code
        == 400
    )


def test_api_non_si_cambia_un_piano_gia_ripetuto(user, api, queued):
    plan = _plan(user)
    following = repeat_plan(plan, START + timedelta(days=5))
    response = api(user).patch(f"/api/plans/{plan.id}", {"repeat_weeks": 1}, format="json")
    assert response.status_code == 400
    detail = api(user).get(f"/api/plans/{plan.id}").data["repeat"]
    assert detail["next_plan"]["id"] == str(following.id)


def test_api_piani_degli_altri(user, other_user, api):
    plan = _plan(user)
    assert (
        api(other_user)
        .patch(f"/api/plans/{plan.id}", {"repeat_weeks": 2}, format="json")
        .status_code
        == 404
    )
