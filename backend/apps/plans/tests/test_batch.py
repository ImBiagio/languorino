"""Piano "spesa e meal prep" e strumenti in cucina (ADR 0035), con Gemini finto."""

from __future__ import annotations

import re
from datetime import timedelta
from decimal import Decimal

import pytest

from apps.plans.batch import BatchChoices, MealIdea, PrepItem, SessionChoice, plan_sessions
from apps.plans.generation import Component, tools_text
from apps.plans.models import MealPlan, Preparation, PrepSession
from apps.plans.tests.test_plans import DIET, MONDAY, PLANS, _settings, diet  # noqa: F401
from apps.profiles.models import FoodPreference, Profile

pytestmark = pytest.mark.django_db

SESSION_LINE = re.compile(r"^- (\d{4}-\d\d-\d\d) \(\w+\): .* — (\d+) pasti a persona", re.M)


def _plan(user, **settings):
    return MealPlan.objects.create(
        owner=user,
        start_date=MONDAY,
        days=settings.pop("days", 7),
        settings={"slots": ["breakfast", "lunch", "dinner"], "style": "batch", **settings},
    )


# --- sessioni --------------------------------------------------------------------------


def test_sessioni_domenica_e_mercoledi(user):
    plan = _plan(user, prep_mode="weekend", days=14)
    sessions = plan_sessions(plan)
    dates = [session["date"] for session in sessions]
    sunday = MONDAY + timedelta(days=6)
    # Il pranzo di lunedi' "dalla domenica prima" si cucina il primo giorno.
    assert dates == [
        MONDAY,
        MONDAY + timedelta(days=2),
        sunday,
        sunday + timedelta(days=3),
        sunday + timedelta(days=7),
    ]
    # La domenica cucina anche per lunedi' e martedi' della settimana dopo.
    assert sessions[2]["covers"]["lunch"] == [sunday + timedelta(days=n) for n in range(3)]
    assert sessions[2]["wait"] == 2
    # Colazione non si prepara in sessione: niente sessioni per lei.
    assert all("breakfast" not in session["covers"] for session in sessions)


def test_sessioni_la_sera_prima(user):
    plan = _plan(user, prep_mode="evening_before", slots=["lunch", "dinner"])
    sessions = plan_sessions(plan)
    assert len(sessions) == 7
    assert sessions[0]["covers"] == {"lunch": [MONDAY, MONDAY + timedelta(1)], "dinner": [MONDAY]}


def test_strumenti_nel_prompt():
    assert tools_text(None) == ""
    text = tools_text(["stove", "air_fryer"])
    assert "fornelli, friggitrice ad aria" in text and "adattala" in text
    assert "nessuno" in tools_text([])


# --- generazione -----------------------------------------------------------------------


def _component(name, quantity, unit="g"):
    return Component(name=name, quantity=quantity, unit=unit)


@pytest.fixture
def batch_gemini(monkeypatch):
    from apps.plans import batch

    state = {"prompts": []}

    def fake_generate(contents, schema, **kwargs):
        assert schema is BatchChoices
        prompt = contents[0]
        state["prompts"].append(prompt)
        sessions = []
        for day, meals in SESSION_LINE.findall(prompt):
            meals = int(meals)
            sessions.append(
                SessionChoice(
                    date=day,
                    preparations=[
                        PrepItem(
                            title="Riso integrale lessato",
                            components=[_component("riso integrale", 80)],
                            portions=meals,
                            slots=["lunch", "dinner"],
                            keeps_days=4,
                            tools=["stove"],
                            method="Lessalo e scolalo al dente.",
                        ),
                        PrepItem(
                            title="Ceci croccanti",
                            components=[_component("ceci lessati", 150)],
                            portions=2,
                            slots=["lunch"],
                            keeps_days=4,
                            # Il forno non c'e': resta solo la friggitrice.
                            tools=["oven", "air_fryer"],
                            method="In friggitrice ad aria 15 minuti a 190 gradi.",
                            weekly=["legumi"],
                        ),
                        PrepItem(
                            title="Frittata al forno",
                            components=[_component("uova", 2, "pz")],
                            portions=1,
                            slots=["dinner"],
                        ),
                        PrepItem(
                            title="Salmone al vapore",
                            components=[_component("salmone", 150)],
                            portions=500,
                            slots=["dinner"],
                            keeps_days=1,
                        ),
                    ],
                    ideas=[
                        MealIdea(title="Bowl di riso e ceci", uses=["Riso integrale lessato",
                                                                    "Ceci croccanti", "Altro"]),
                    ],
                )
            )
        stock = [
            PrepItem(
                title="Latte e avena",
                components=[_component("latte", 200, "ml"), _component("fiocchi d'avena", 30)],
                portions=7,
                slots=["breakfast"],
                tools=["microwave"],
            )
        ]
        return BatchChoices(sessions=sessions, stock=stock), "finto"

    monkeypatch.setattr(batch, "generate", fake_generate)
    monkeypatch.setattr("apps.plans.views.is_enabled", lambda: True)
    return state


def _create(api, user, capture, **extra):
    data = _settings(
        style="batch",
        prep_mode="every_3",
        slots=["breakfast", "lunch", "dinner"],
        tools=["stove", "air_fryer"],
        **extra,
    )
    with capture(execute=True):
        return api(user).post(PLANS, data, format="json")


def test_piano_spesa_e_meal_prep(user, api, diet, batch_gemini, django_capture_on_commit_callbacks):
    profile = Profile.objects.create(user=user)
    FoodPreference.objects.create(profile=profile, kind="allergy", label="uova", allergen="eggs")
    response = _create(api, user, django_capture_on_commit_callbacks)
    assert response.status_code == 202, response.data
    plan = MealPlan.objects.get()
    assert plan.status == MealPlan.Status.DRAFT
    assert plan.meals.count() == 0
    assert plan.settings["style"] == "batch"
    # Gli strumenti scelti si ricordano per il piano dopo.
    profile.refresh_from_db()
    assert profile.kitchen_tools == ["stove", "air_fryer"]

    prompt = batch_gemini["prompts"][0]
    assert "fornelli, friggitrice ad aria" in prompt
    assert "Scorte della settimana" in prompt and "colazione x7" in prompt
    assert user.email not in prompt

    sessions = list(plan.prep_sessions.filter(stock=False))
    # Ogni 3 giorni da lunedi': lunedi', giovedi', domenica.
    assert [s.date for s in sessions] == [MONDAY + timedelta(days=n) for n in (0, 3, 6)]
    first = sessions[0]
    assert first.covers[0] == {
        "slot": "lunch",
        "dates": [(MONDAY + timedelta(days=n)).isoformat() for n in range(3)],
    }
    items = {item.title: item for item in first.items.all()}
    # Le uova (allergia) spariscono: la frittata non c'e' piu'.
    assert set(items) == {"Riso integrale lessato", "Ceci croccanti", "Salmone al vapore"}
    assert items["Ceci croccanti"].tools == ["air_fryer"]
    assert items["Ceci croccanti"].diet_foods == ["legumi"]
    assert items["Riso integrale lessato"].portions == 6
    # Le porzioni non vanno oltre i pasti della sessione; il salmone non regge.
    assert items["Salmone al vapore"].portions == 6
    assert "Regge 1 giorno" in items["Salmone al vapore"].note
    assert first.ideas == [
        {"title": "Bowl di riso e ceci", "uses": ["Riso integrale lessato", "Ceci croccanti"]}
    ]
    assert first.note == ""

    stock = plan.prep_sessions.get(stock=True)
    assert stock.date == MONDAY
    milk = stock.items.get()
    assert (milk.portions, milk.tools) == (7, [])

    detail = api(user).get(f"{PLANS}/{plan.id}").data
    assert len(detail["prep_sessions"]) == 4
    assert detail["prep_sessions"][0]["items"][0]["title"] == "Latte e avena"


def test_spesa_delle_preparazioni(
    user, api, diet, batch_gemini, django_capture_on_commit_callbacks
):
    _create(api, user, django_capture_on_commit_callbacks)
    plan = MealPlan.objects.get()
    rows = {row["label"]: row for row in api(user).get(f"{PLANS}/{plan.id}/shopping").data}
    # Riso: 80 g x 7 pasti a persona (6 + 1) x 2 persone... per sessione: 6, 6, 2.
    portions = sum(
        item.portions for item in Preparation.objects.filter(title="Riso integrale lessato")
    )
    rice = next(row for label, row in rows.items() if "riso" in label.lower())
    assert Decimal(rice["quantity"]) == Decimal(80 * portions * 2)
    assert "Riso integrale lessato" in rice["sources"]
    milk = next(row for label, row in rows.items() if "latte" in label.lower())
    assert Decimal(milk["quantity"]) == Decimal(200 * 7 * 2)

    # Anche Scontrino riceve le preparazioni.
    from apps.shopping.scontrino import food_items

    assert any("riso" in item["label"].lower() for item in food_items(plan))

    week = api(user).get(f"{PLANS}/{plan.id}/shopping?week=0")
    assert week.status_code == 200
    assert api(user).get(f"{PLANS}/{plan.id}/shopping?week=3").status_code == 400


def test_spunta_e_togli_una_preparazione(
    user, api, other_user, diet, batch_gemini, django_capture_on_commit_callbacks
):
    _create(api, user, django_capture_on_commit_callbacks)
    plan = MealPlan.objects.get()
    item = Preparation.objects.filter(session__plan=plan).first()
    url = f"{PLANS}/{plan.id}/preparations/{item.id}"
    response = api(user).patch(url, {"done": True, "portions": 99}, format="json")
    assert response.status_code == 200 and response.data["done"] is True
    item.refresh_from_db()
    assert item.done and item.portions != 99  # si cambia solo "fatta"
    assert api(other_user).patch(url, {"done": False}, format="json").status_code == 404
    assert api(user).delete(url).status_code == 204
    assert not Preparation.objects.filter(pk=item.pk).exists()


def test_rifare_toglie_le_sessioni(
    user, api, diet, batch_gemini, django_capture_on_commit_callbacks
):
    _create(api, user, django_capture_on_commit_callbacks)
    plan = MealPlan.objects.get()
    before = set(plan.prep_sessions.values_list("id", flat=True))
    with django_capture_on_commit_callbacks(execute=True):
        response = api(user).post(f"{PLANS}/{plan.id}/regenerate")
    assert response.status_code == 202
    after = set(PrepSession.objects.filter(plan=plan).values_list("id", flat=True))
    assert after and not after & before


def test_spesa_e_meal_prep_vuole_le_sessioni(user, api, diet, monkeypatch):
    monkeypatch.setattr("apps.plans.views.is_enabled", lambda: True)
    data = _settings(style="batch", prep_mode="none")
    response = api(user).post(PLANS, data, format="json")
    assert response.status_code == 400 and "prep_mode" in response.data
    data = _settings(style="batch", prep_mode="every_2", slots=["breakfast"])
    response = api(user).post(PLANS, data, format="json")
    assert response.status_code == 400 and "slots" in response.data


def test_strumenti_dal_profilo(user, api, diet, monkeypatch, django_capture_on_commit_callbacks):
    monkeypatch.setattr("apps.plans.views.is_enabled", lambda: True)
    monkeypatch.setattr("apps.plans.tasks.plan_week.delay", lambda plan_id: None)
    Profile.objects.create(user=user, kitchen_tools=["microwave", "stove"])
    with django_capture_on_commit_callbacks(execute=True):
        response = api(user).post(PLANS, _settings(), format="json")
    assert response.status_code == 202, response.data
    # Senza scelta valgono quelli del profilo, in ordine di lista.
    assert MealPlan.objects.get().settings["tools"] == ["stove", "microwave"]
    profile = api(user).get("/api/profile").data
    assert profile["kitchen_tools"] == ["stove", "microwave"]
    assert DIET["id"]
