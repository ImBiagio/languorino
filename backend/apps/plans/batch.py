"""Il piano "spesa e meal prep" (ADR 0035).

Il piano pasto per pasto (``generation.py``) dice cosa si mangia a ogni
pasto. Chi fa meal prep spesso non lo vuole: vuole una spesa unica e poche
sessioni in cui cucinare le basi (cereali, proteine, verdure, salse) da
combinare poi nei pasti come capita. Questo piano fa quello, tenendo comunque
il piano alimentare, le frequenze e le preparazioni:

1. **Sessioni (codice)**: dalla modalita' di meal prep (``schedule``) i giorni
   in cui si cucina e i pasti che ogni sessione copre fino alla successiva,
   anche a cavallo fra due settimane; colazioni e spuntini non si cucinano in
   sessione e diventano le "scorte" della settimana.
2. **Preparazioni (LLM)**: per ogni sessione le preparazioni a porzione, con
   quante porzioni ne servono, gli strumenti in cucina, come si fanno e per
   quanti giorni reggono, piu' qualche idea per comporre i pasti.
3. **Controlli (codice)**: alimenti delle allergie e da evitare tolti;
   grammature riportate a quelle del piano; strumenti solo fra quelli
   dell'utente; una nota se una preparazione non regge fino all'ultimo pasto o
   se le proteine non coprono tutti i pasti della sessione.

La spesa (``shopping.aggregate.preparation_lines``) somma le preparazioni:
grammatura a porzione x porzioni x persone.
"""

from __future__ import annotations

from datetime import date
from typing import Literal

from django.db import transaction
from django.utils.translation import gettext as _
from django.utils.translation import ngettext
from pydantic import BaseModel, Field

from apps.ai.client import MAX_OUTPUT_TOKENS, generate
from apps.profiles.models import MEAL_SLOT_ORDER

from .foods import is_side_food, side_only_foods
from .generation import (
    DIFFICULTY_NAMES,
    MAIN_SLOTS,
    SLOT_NAMES,
    WEEKDAYS,
    Component,
    Guard,
    _diet_foods,
    _rules_block,
    clean_components,
    excluded_titles,
    is_protein,
    nutritionist_of,
    profile_summary,
    tools_text,
)
from .models import MealPlan, Preparation, PrepSession
from .schedule import PREPPED_SLOTS, plan_dates, schedule

MAX_PREPARATIONS = 10
MAX_STOCK = 15
MAX_IDEAS = 6
MAX_PORTIONS = 60

SlotName = Literal["breakfast", "morning_snack", "lunch", "afternoon_snack", "dinner"]
ToolName = Literal[
    "stove",
    "oven",
    "air_fryer",
    "microwave",
    "pressure_cooker",
    "food_processor",
    "steamer",
    "slow_cooker",
    "grill",
    "blender",
]


class PrepItem(BaseModel):
    title: str = Field(description="Nome breve della preparazione (es. 'Riso integrale lessato')")
    components: list[Component] = Field(
        default_factory=list,
        description="Gli alimenti di UNA porzione (una persona, un pasto) con le grammature "
        "del piano",
    )
    portions: int = Field(default=1, description="Quanti pasti a persona copre")
    slots: list[SlotName] = Field(default_factory=list, description="Per quali pasti e'")
    keeps_days: int | None = Field(default=None, description="Quanti giorni regge in frigo")
    tools: list[ToolName] = Field(
        default_factory=list, description="Gli strumenti che usa, solo fra quelli disponibili"
    )
    method: str = Field(default="", description="Una o due frasi su come si prepara")
    weekly: list[str] = Field(
        default_factory=list,
        description="Gli alimenti delle frequenze che contiene, coi nomi esatti della lista",
    )


class MealIdea(BaseModel):
    title: str = Field(description="Un pasto composto con le preparazioni")
    uses: list[str] = Field(
        default_factory=list, description="I titoli esatti delle preparazioni usate"
    )


class SessionChoice(BaseModel):
    date: str = Field(description="AAAA-MM-GG, la data della sessione")
    preparations: list[PrepItem] = Field(default_factory=list)
    ideas: list[MealIdea] = Field(default_factory=list)


class BatchChoices(BaseModel):
    sessions: list[SessionChoice] = Field(default_factory=list)
    stock: list[PrepItem] = Field(default_factory=list)


BATCH_PROMPT = """Sei un nutrizionista e cuoco di meal prep. La persona segue un piano
alimentare ma non vuole un menu pasto per pasto: vuole una SPESA unica e poche
sessioni in cui cucinare le basi, da combinare poi nei pasti come preferisce.
Rispondi solo col JSON richiesto.

{profile}

{rules}{goal}
Persone a tavola: {servings} (le grammature sono a persona: le moltiplica il codice).
{tools}Tempo per ogni sessione: circa {minutes} minuti; difficolta' al massimo {difficulty}.

Sessioni di cucina e pasti che coprono:
{sessions}
{stock}
Regole:
- Per ogni sessione le PREPARAZIONI di base da cucinare una volta sola e
  conservare: carboidrati (cereali, pasta, patate, pane), una o due proteine
  (legumi, pesce, carne, uova, tofu), verdure, se serve una salsa o un
  condimento. Ogni pasto della sessione si compone con una porzione di piu'
  preparazioni.
- "components": gli alimenti di UNA porzione (una persona, un pasto) con le
  grammature del piano, col nome breve della lista della spesa; per legumi e
  cereali scrivi se il peso e' da secco o da cotto ("ceci secchi 50 g"): cambia
  la spesa. "portions": quanti pasti a persona copre. Per ogni tipo
  (carboidrati, proteine, verdure) le porzioni delle preparazioni della
  sessione sommano ai pasti della sessione.
- Rispetta le frequenze a settimana contando le porzioni (ceci per 3 pasti =
  legumi 3 volte) e varia le proteine fra una sessione e l'altra.
- "keeps_days": quanti giorni regge in frigo; deve arrivare all'ultimo pasto che
  copre (il pesce solo per i primi giorni, o da congelare: dillo nel metodo).
- "tools": gli strumenti che usa, SOLO fra quelli disponibili. "method": una o
  due frasi su come si prepara (temperature e tempi), cuocendo insieme cio' che
  si puo' (forno o friggitrice a pieno carico, legumi e cereali in parallelo).
- "ideas" per ogni sessione: da 3 a {max_ideas} pasti composti con le
  preparazioni ("Bowl di riso, ceci e zucchine"), con in "uses" i titoli esatti
  delle preparazioni usate.
- "stock": le scorte per i pasti che non si cucinano in sessione (colazioni,
  spuntini), una voce per alimento o abbinamento, con la grammatura a porzione
  e in "portions" quante volte serve nella settimana; "tools" vuoto, "method"
  vuoto o un consiglio breve. Lista vuota se non ci sono pasti da scorta.
- In "weekly" gli alimenti delle frequenze contenuti, coi nomi esatti della
  lista delle frequenze.
- Mai alimenti delle allergie e intolleranze; quelli che non piacciono solo se
  non ci sono alternative.{avoid}
Un elemento in "sessions" per OGNI sessione della lista, con la stessa data."""


# --- 1. sessioni -----------------------------------------------------------------------


def plan_sessions(plan: MealPlan) -> list[dict]:
    """Le sessioni di cucina di tutto il piano: ``{"date", "covers": {pasto:
    [giorni]}, "wait"}``. Una sessione prima dell'inizio (il pranzo del primo
    giorno cucinato "la sera prima") si sposta al primo giorno."""
    options = plan.settings
    days = plan_dates(plan.start_date, plan.days)
    slots = [slot for slot in options.get("slots", []) if slot in PREPPED_SLOTS]
    rows = schedule(plan.start_date, days, slots, options.get("prep_mode", "none"))
    sessions: dict[date, dict] = {}
    for row in rows:
        cooked = max(row["cooked_on"], plan.start_date)
        session = sessions.setdefault(cooked, {"date": cooked, "covers": {}, "wait": 0})
        session["covers"].setdefault(row["slot"], []).append(row["date"])
        session["wait"] = max(session["wait"], (row["date"] - cooked).days)
    return [sessions[day] for day in sorted(sessions)]


def week_days(plan: MealPlan, week: int) -> list[date]:
    return plan_dates(plan.start_date, plan.days)[week * 7 : week * 7 + 7]


def week_sessions(plan: MealPlan, week: int) -> list[dict]:
    """Le sessioni che cadono in questa settimana (possono coprire pasti della
    successiva: la domenica cucina anche per lunedi' e martedi')."""
    days = set(week_days(plan, week))
    return [session for session in plan_sessions(plan) if session["date"] in days]


def week_stock(plan: MealPlan, week: int) -> dict[str, list[date]]:
    """I pasti da scorta della settimana: ``{pasto: [giorni]}``."""
    slots = [slot for slot in plan.settings.get("slots", []) if slot not in PREPPED_SLOTS]
    days = week_days(plan, week)
    return {slot: list(days) for slot in sorted(slots, key=MEAL_SLOT_ORDER.index)}


def meals_count(covers: dict[str, list]) -> int:
    return sum(len(dates) for dates in covers.values())


def _day(day: date) -> str:
    return f"{WEEKDAYS[day.weekday()]} {day.day}"


def session_lines(sessions: list[dict]) -> str:
    lines = []
    for session in sessions:
        covers = "; ".join(
            f"{SLOT_NAMES[slot]} di " + ", ".join(_day(day) for day in dates)
            for slot, dates in sorted(
                session["covers"].items(), key=lambda item: MEAL_SLOT_ORDER.index(item[0])
            )
        )
        lines.append(
            f"- {session['date'].isoformat()} ({WEEKDAYS[session['date'].weekday()]}): "
            f"{covers} — {meals_count(session['covers'])} pasti a persona, attesa "
            f"massima {session['wait']} giorni"
        )
    return "\n".join(lines) or "(nessuna)"


def stock_lines(stock: dict[str, list[date]]) -> str:
    if not stock:
        return ""
    return (
        "Scorte della settimana (non si cucinano in sessione): "
        + ", ".join(f"{SLOT_NAMES[slot]} x{len(dates)}" for slot, dates in stock.items())
        + "\n"
    )


def _covers_json(covers: dict[str, list[date]]) -> list[dict]:
    return [
        {"slot": slot, "dates": [day.isoformat() for day in dates]}
        for slot, dates in sorted(covers.items(), key=lambda item: MEAL_SLOT_ORDER.index(item[0]))
    ]


# --- 3. controlli del codice -------------------------------------------------------------


class Checker:
    """Ripulisce le preparazioni scelte dall'LLM, come ``generation.Week``
    fa coi pasti: quello che deve essere sicuro lo controlla il codice."""

    def __init__(self, plan: MealPlan):
        self.plan = plan
        self.nutritionist = nutritionist_of(plan)
        self.rules = self.nutritionist.rules if self.nutritionist else {}
        avoid = self.rules.get("avoid_foods", [])
        self.guard = Guard(plan.owner, avoid)
        self.side_foods = side_only_foods(self.rules)
        self.tools = set(plan.settings.get("tools") or [])

    def item(
        self, raw: PrepItem, *, allowed_slots: set[str], limit: int, wait: int, stock: bool
    ) -> dict | None:
        components = clean_components(raw.components)
        slots = [slot for slot in dict.fromkeys(raw.slots) if slot in allowed_slots]
        if not slots:
            slots = sorted(allowed_slots, key=MEAL_SLOT_ORDER.index)
        if not stock:
            # Yogurt e frutta secca restano a colazione e merenda (foods.py).
            components = [
                item for item in components if not is_side_food(item["name"], self.side_foods)
            ]
        components, removed = self.guard.clean(components)
        if not components:
            return None
        if len(slots) == 1 and self.rules:
            # Le grammature del piano per quel pasto (ADR 0031); per una base
            # di pranzi e cene insieme restano quelle scelte.
            from .nutritionist import slot_portions

            components = slot_portions(components, self.rules, slots[0])
        notes = []
        if removed:
            notes.append(
                _("Tolto perché non puoi mangiarlo: %(foods)s.") % {"foods": ", ".join(removed)}
            )
        keeps = raw.keeps_days if raw.keeps_days is not None and raw.keeps_days >= 0 else None
        if not stock and keeps is not None and keeps < wait:
            notes.append(
                ngettext(
                    "Regge %(n)s giorno: usala nei primi pasti o congelane una parte.",
                    "Regge %(n)s giorni: usala nei primi pasti o congelane una parte.",
                    keeps,
                )
                % {"n": keeps}
            )
        tools = [] if stock else [tool for tool in dict.fromkeys(raw.tools) if tool in self.tools]
        return {
            "title": " ".join(raw.title.split())[:120] or components[0]["name"][:120],
            "components": components,
            "portions": max(1, min(raw.portions or 1, limit, MAX_PORTIONS)),
            "slots": slots,
            "keeps_days": min(keeps, 30) if keeps is not None else None,
            "tools": tools,
            "method": " ".join(raw.method.split())[:400],
            "diet_foods": _diet_foods(raw.weekly, self.nutritionist),
            "note": " ".join(notes)[:200],
        }


def _ideas(raw: list[MealIdea], titles: set[str]) -> list[dict]:
    out = []
    for idea in raw:
        title = " ".join(idea.title.split())[:120]
        if not title:
            continue
        uses = [use for use in dict.fromkeys(idea.uses) if use in titles]
        out.append({"title": title, "uses": uses})
    return out[:MAX_IDEAS]


def protein_note(items: list[dict], meals: int) -> str:
    """Se le proteine della sessione non bastano per tutti i suoi pasti."""
    covered = sum(
        item["portions"]
        for item in items
        if any(is_protein(component["name"]) for component in item["components"])
    )
    if covered >= meals:
        return ""
    return _(
        "Le proteine bastano per %(covered)s pasti su %(meals)s: aggiungine una o "
        "aumenta le porzioni."
    ) % {"covered": covered, "meals": meals}


# --- 4. una settimana -------------------------------------------------------------------


def generate_batch_week(plan: MealPlan, week: int) -> None:
    """Le sessioni e le scorte della settimana ``week`` (0 = la prima)."""
    options = plan.settings
    sessions = week_sessions(plan, week)
    stock = week_stock(plan, week)
    days = week_days(plan, week)
    nutritionist = nutritionist_of(plan)
    profile, _forbidden = profile_summary(plan)
    goal = f"\nIn piu', in parole sue: {note}" if (note := options.get("goal_note")) else ""
    excluded = excluded_titles(plan)
    prompt = BATCH_PROMPT.format(
        profile=profile,
        rules=_rules_block(nutritionist, list(options.get("slots", []))),
        goal=goal,
        servings=options.get("servings", 1),
        tools=tools_text(options.get("tools")),
        minutes=options.get("minutes", 45),
        difficulty=DIFFICULTY_NAMES.get(options.get("difficulty", "medium"), "media"),
        sessions=session_lines(sessions),
        stock=stock_lines(stock),
        max_ideas=MAX_IDEAS,
        avoid=(
            "\n- Non proporre questi piatti: " + "; ".join(excluded) + "." if excluded else ""
        ),
    )
    choices, _model = generate(
        [prompt],
        BatchChoices,
        feature="plan_week",
        user=plan.owner,
        timeout_ms=120_000,
        temperature=0.5,
        max_output_tokens=MAX_OUTPUT_TOKENS,
    )
    save_week(plan, days, sessions, stock, choices)


def save_week(
    plan: MealPlan,
    days: list[date],
    sessions: list[dict],
    stock: dict[str, list[date]],
    choices: BatchChoices,
) -> None:
    checker = Checker(plan)
    by_date = {choice.date: choice for choice in choices.sessions}
    created: list[tuple[PrepSession, list[dict]]] = []
    for session in sessions:
        meals = meals_count(session["covers"])
        choice = by_date.get(session["date"].isoformat())
        items = []
        for raw in (choice.preparations if choice else [])[:MAX_PREPARATIONS]:
            item = checker.item(
                raw,
                allowed_slots=set(session["covers"]) & MAIN_SLOTS,
                limit=meals,
                wait=session["wait"],
                stock=False,
            )
            if item is not None:
                items.append(item)
        if items:
            note = protein_note(items, meals)
        else:
            note = _("Nessuna proposta per questa sessione: rifai il piano.")
        titles = {item["title"] for item in items}
        created.append(
            (
                PrepSession(
                    plan=plan,
                    date=session["date"],
                    covers=_covers_json(session["covers"]),
                    ideas=_ideas(choice.ideas, titles) if choice and items else [],
                    note=note[:300],
                ),
                items,
            )
        )
    if stock:
        limit = max(len(dates) for dates in stock.values()) * len(stock)
        items = []
        for raw in choices.stock[:MAX_STOCK]:
            item = checker.item(
                raw, allowed_slots=set(stock), limit=limit, wait=0, stock=True
            )
            if item is not None:
                items.append(item)
        created.append(
            (
                PrepSession(
                    plan=plan,
                    date=days[0],
                    stock=True,
                    covers=_covers_json(stock),
                    note="" if items else _("Nessuna scorta proposta: rifai il piano."),
                ),
                items,
            )
        )
    with transaction.atomic():
        plan.prep_sessions.filter(date__gte=days[0], date__lte=days[-1]).delete()
        for session, items in created:
            session.save()
            Preparation.objects.bulk_create(
                Preparation(session=session, position=index, **item)
                for index, item in enumerate(items)
            )
        # Se il piano e' gia' in Scontrino la settimana nuova va rimandata (ADR 0026).
        from apps.shopping.scontrino import schedule_push

        schedule_push(plan.id)
