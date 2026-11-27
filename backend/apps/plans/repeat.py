"""Piani ricorrenti (ADR 0029).

Un piano con ``repeat_weeks`` ne fa nascere uno nuovo ogni tante settimane
dal suo inizio, con le stesse scelte (``settings``: pasti, porzioni, prep,
fonti, piano alimentare) e la stessa durata. Il nuovo si genera qualche
giorno prima che cominci, cosi' c'e' tempo per guardarlo e per mandarlo a
Scontrino (``scontrino_auto_days``, ADR 0028); quando comincia si attiva da
solo e archivia quello di prima.

La ripetizione passa al piano nuovo: e' sempre l'ultimo della fila a
portarla, e spegnerla li' ferma la fila. Il controllo gira ogni ora
(``tasks.repeat_plans``) ed e' idempotente: il piano di partenza si blocca
con ``select_for_update`` e perde ``repeat_weeks`` nella stessa transazione
in cui nasce il nuovo.
"""

from __future__ import annotations

import logging
from datetime import date, timedelta

from django.db import transaction

from apps.profiles.models import Profile

from .models import MealPlan

logger = logging.getLogger(__name__)

MAX_REPEAT_WEEKS = 8
# Il piano nuovo si genera almeno tanti giorni prima che cominci: la
# generazione dura qualche minuto, ma se l'AI e' sovraccarica riprova per ore.
LEAD_DAYS = 3
# Solo da questi stati: un piano interrotto o in preparazione non si copia.
REPEATABLE = (MealPlan.Status.ACTIVE, MealPlan.Status.DRAFT)


def next_start(plan: MealPlan) -> date | None:
    if not plan.repeat_weeks:
        return None
    return plan.start_date + timedelta(weeks=plan.repeat_weeks)


def lead_days(owner) -> int:
    """Prima dell'invio automatico a Scontrino, se c'e', e di almeno un giorno."""
    auto = Profile.objects.filter(user=owner).values_list("scontrino_auto_days", flat=True).first()
    return max(LEAD_DAYS, (auto or 0) + 1)


def repeat_plan(plan: MealPlan, today: date | None = None) -> MealPlan | None:
    """Il piano che ripete ``plan``, se e' ora di generarlo; altrimenti None."""
    from .tasks import enqueue_plan

    today = today or date.today()
    start = next_start(plan)
    if start is None or start - timedelta(days=lead_days(plan.owner)) > today:
        return None
    # Controllo fermo per giorni (o piano riattivato tardi): si salta ai
    # periodi non ancora finiti, invece di generare piani gia' passati.
    while start + timedelta(days=plan.days) <= today:
        start += timedelta(weeks=plan.repeat_weeks)
    with transaction.atomic():
        source = MealPlan.objects.select_for_update().filter(pk=plan.pk).first()
        if source is None or not source.repeat_weeks or source.status not in REPEATABLE:
            return None
        repeated = MealPlan.objects.create(
            owner=source.owner,
            start_date=start,
            days=source.days,
            settings=dict(source.settings),
            language=source.language,
            repeat_weeks=source.repeat_weeks,
            repeat_from=source,
        )
        source.repeat_weeks = None
        source.save(update_fields=["repeat_weeks", "updated_at"])
        enqueue_plan(repeated)
    logger.info("piano %s ripetuto dal %s: %s", source.pk, start, repeated.pk)
    return repeated


def activate(plan: MealPlan) -> None:
    """Il piano diventa quello in uso; gli altri attivi si archiviano."""
    with transaction.atomic():
        MealPlan.objects.filter(owner=plan.owner, status=MealPlan.Status.ACTIVE).exclude(
            pk=plan.pk
        ).update(status=MealPlan.Status.ARCHIVED)
        plan.status = MealPlan.Status.ACTIVE
        plan.save(update_fields=["status", "updated_at"])


def activate_due(today: date | None = None) -> int:
    """I piani nati per ripetizione si attivano da soli il giorno in cui
    cominciano (quelli fatti a mano li attiva l'utente)."""
    today = today or date.today()
    due = MealPlan.objects.filter(
        status=MealPlan.Status.DRAFT, repeat_from__isnull=False, start_date__lte=today
    ).select_related("owner")
    count = 0
    for plan in due:
        if plan.end_date < today:
            continue  # finito senza che nessuno lo guardasse: resta bozza
        activate(plan)
        count += 1
    return count
