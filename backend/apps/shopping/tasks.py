"""Invii a Scontrino in background (ADR 0026, 0028): i rinvii dopo un cambio
di pasti, la pulizia quando un piano si elimina e l'invio automatico qualche
giorno prima che il piano cominci. Con Scontrino o cornhub giu' si riprova
qualche volta; se l'utente non ha mai aperto Scontrino no."""

from __future__ import annotations

import logging
from datetime import date, timedelta

from celery import shared_task
from django.contrib.auth import get_user_model
from django.db.models import Q

from apps.plans.models import MealPlan
from apps.profiles.models import Profile

from . import scontrino

logger = logging.getLogger(__name__)


@shared_task(bind=True, max_retries=4, default_retry_delay=120)
def push_plan_to_scontrino(self, plan_id: str) -> None:
    plan = (
        MealPlan.objects.select_related("owner")
        .filter(pk=plan_id, scontrino_sent_at__isnull=False)
        .first()
    )
    if plan is None:  # eliminato nel frattempo, o mai mandato
        return
    try:
        scontrino.push_plan(plan)
    except scontrino.ScontrinoError as exc:
        if exc.code == "unavailable":
            raise self.retry(exc=exc) from exc
        logger.warning("piano non rimandato a scontrino: %s", exc.code)


@shared_task(bind=True, max_retries=4, default_retry_delay=120)
def remove_plan_from_scontrino(self, plan_id: str, owner_id) -> None:
    owner = get_user_model().objects.filter(pk=owner_id).first()
    if owner is None:
        return
    try:
        scontrino.remove_plan(plan_id, owner)
    except scontrino.ScontrinoError as exc:
        if exc.code == "unavailable":
            raise self.retry(exc=exc) from exc
        logger.warning("piano non tolto da scontrino: %s", exc.code)


def auto_send_due(today: date | None = None) -> int:
    """Manda i piani che cominciano entro i giorni scelti dall'utente
    (``Profile.scontrino_auto_days``) e non sono ancora stati mandati. Solo
    piani attivi o nati da una ripetizione (ADR 0029): una bozza fatta a mano
    e mai attivata puo' essere una prova. Dopo il primo invio i cambi si
    rimandano da soli (``schedule_push``)."""
    if not scontrino.is_enabled():
        return 0
    today = today or date.today()
    sent = 0
    for profile in Profile.objects.filter(scontrino_auto_days__isnull=False):
        horizon = today + timedelta(days=profile.scontrino_auto_days)
        plans = MealPlan.objects.select_related("owner").filter(
            Q(status=MealPlan.Status.ACTIVE)
            | Q(status=MealPlan.Status.DRAFT, repeat_from__isnull=False),
            owner_id=profile.user_id,
            scontrino_sent_at__isnull=True,
            start_date__lte=horizon,
        )
        for plan in plans:
            if plan.end_date < today:
                continue
            try:
                scontrino.push_plan(plan)
                sent += 1
            except scontrino.ScontrinoError as exc:
                # Si riprova al prossimo giro (ogni ora): non e' ancora partito.
                logger.warning("piano non mandato da solo a scontrino: %s", exc.code)
    return sent


@shared_task
def auto_send_plans() -> int:
    return auto_send_due()
