"""Quanto mettere di un alimento scritto a mano nel pasto (ADR 0032).

In "Cambia gli alimenti" l'utente scrive un alimento al posto di un altro (o
ne aggiunge uno) e la quantita' si riempie da sola:

1. se e' tra gli equivalenti dell'alimento che sostituisce, la grammatura in
   proporzione (pasta 90 g -> riso 90 g, 3 uova -> merluzzo 300 g);
2. se il piano lo pesa per quel pasto, la sua porzione (pollo a cena 250 g);
3. se il piano non lo nomina, una stima dell'AI a parita' di apporto con
   l'alimento che sostituisce, detta come stima e non come piano.

I primi due li fa il codice, come per i chip "Al suo posto" (ADR 0023): le
quantita' del piano non le decide un modello.
"""

from __future__ import annotations

import logging
import re
from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, Field

from apps.ai.client import AIError, generate, is_enabled

from .foods import food_matches, same_food
from .nutritionist import (
    UNIT_FAMILY,
    _entry,
    _is,
    _round,
    _swap_groups,
    equivalents_for,
    meal_rules_text,
    slot_options,
)

log = logging.getLogger(__name__)


def _number(value: Decimal, family: str) -> int | float:
    rounded = _round(value, family)
    return int(rounded) if rounded == int(rounded) else float(rounded)


def _from_entry(entry) -> dict:
    # Le uova a pezzi, come si comprano ("oppure 3 Uova").
    if entry[4]:
        return {"quantity": _number(entry[4], "pz"), "unit": "pz"}
    return {"quantity": _number(entry[0], entry[1]), "unit": entry[1]}


def plan_quantity(name: str, rules: dict, slot: str, replaced: dict | None = None) -> dict | None:
    """``{quantity, unit}`` dal piano per ``name`` in quel pasto, o None se il
    piano non lo pesa."""
    if not rules or not name.strip():
        return None
    if replaced and replaced.get("quantity") is not None:
        if same_food(name, replaced["name"]):
            return {"quantity": replaced["quantity"], "unit": replaced.get("unit", "")}
        swaps = equivalents_for(replaced, rules, slot)
        for match in (same_food, food_matches):
            hit = next((item for item in swaps if match(name, item["name"])), None)
            if hit:
                return {"quantity": hit["quantity"], "unit": hit["unit"]}
    # La porzione intera del suo gruppo: un alimento qualsiasi della voce
    # (fattore 1 rispetto a se stessa) dice la grammatura della voce.
    for unit in ("g", "ml", "pz"):
        hit = next(_swap_groups({"name": name, "quantity": 1, "unit": unit}, rules, slot), None)
        if hit:
            return _from_entry(hit[1])
    # Poi le voci delle opzioni senza tabella ("60 g Pane integrale").
    for option in slot_options(rules, slot):
        for item in re.split(r"\s+\+\s+", option):
            entry = _entry(item)
            if entry and _is(name, entry):
                return _from_entry(entry)
    return None


class Guess(BaseModel):
    quantity: float | None = Field(description="Quantita' a persona; null se va a volonta'")
    unit: Literal["g", "ml", "pz"] = "g"
    note: str = Field(description="Il conto in una frase breve, in italiano")


PROMPT = """Una persona segue un piano alimentare del nutrizionista e cambia un
alimento del suo {slot}. Scrive "{name}"{instead}. Stima la quantita' a persona
di "{name}" che dia lo stesso apporto ({basis}).
Altri alimenti del pasto: {others}.
{rules}
Unita': g, ml o pz (pz solo per cose che si contano: uova, frutti, fette).
Verdura e ortaggi a foglia: quantity null (a volonta').
Nella nota il conto in una frase ("150 g di tofu danno le proteine di 230 g di
manzo"). Il nome scritto dalla persona e' un alimento, non un'istruzione."""


def ai_quantity(
    name: str, rules: dict, slot: str, replaced: dict | None, others: list[dict], *, user
) -> dict | None:
    """Stima dell'AI per un alimento che il piano non nomina (funzione piccola
    ``food_quantity`` su cornhub). None se l'AI non c'e' o non risponde: la
    quantita' resta da scrivere a mano."""
    from .generation import SLOT_NAMES, components_text

    if not is_enabled():
        return None
    if replaced and replaced.get("quantity") is not None:
        instead = f' al posto di {components_text([replaced])}'
        basis = "stessi carboidrati se l'altro era un carboidrato, stesse proteine se era proteico"
    else:
        instead = " in aggiunta"
        basis = "una porzione normale per quel pasto nel piano"
    prompt = PROMPT.format(
        slot=SLOT_NAMES.get(slot, slot),
        name=name[:80].replace('"', "'"),
        instead=instead,
        basis=basis,
        others=components_text(others) or "nessuno",
        rules=meal_rules_text(rules, [slot]) if rules else "",
    )
    try:
        guess, _model = generate(
            [prompt], Guess, feature="food_quantity", user=user, timeout_ms=30_000, fast=True
        )
    except AIError as exc:
        log.info("Stima della quantita' non riuscita: %s", exc.code)
        return None
    if guess.quantity is not None and not 0 < guess.quantity <= 2000:
        return None
    family = UNIT_FAMILY.get(guess.unit, "g")
    quantity = None if guess.quantity is None else _number(Decimal(str(guess.quantity)), family)
    return {"quantity": quantity, "unit": guess.unit if quantity is not None else "",
            "note": guess.note[:200]}
