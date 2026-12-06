"""Grammature per pasto calcolate dalle tabelle del piano (ADR 0031)."""

from __future__ import annotations

from apps.plans.nutritionist import slot_portions, slot_quantities

# Un piano con pranzo e cena diversi: a pranzo cereali e legumi, a cena
# proteine e pane; le stesse proteine pesano di piu' a cena.
RULES = {
    "meals": [
        {
            "slot": "lunch",
            "options": [
                "90 g Cereali a chicco (riso, farro, orzo..) + 60 g Legumi secchi + 200 g Verdura"
            ],
        },
        {
            "slot": "dinner",
            "options": [
                "300 g Pesce bianco: merluzzo, sogliola, orata... + 60 g Pane integrale "
                "o multicereali + 200 g Verdura"
            ],
        },
    ],
    "substitutions": [
        {
            "group": "Cereali a chicco",
            "note": "a pranzo",
            "equivalents": ["90 g Cereali a chicco (riso, farro, orzo..)", "90 g Pasta integrale"],
        },
        {
            "group": "Legumi secchi e fonti proteiche",
            "note": "a pranzo",
            "equivalents": [
                "60 g Legumi secchi",
                "170 g Legumi secchi, bolliti e scolati",
                "160 g Carne di manzo o vitello",
                "210 g Pesce bianco: merluzzo, sogliola, orata...",
                "50 g Parmigiano",
            ],
        },
        {
            "group": "Pesce bianco e fonti proteiche",
            "note": "a cena",
            "equivalents": [
                "300 g Pesce bianco: merluzzo, sogliola, orata...",
                "230 g Carne di manzo o vitello",
                "230 g Legumi secchi, bolliti e scolati",
                "70 g Parmigiano",
            ],
        },
        {
            "group": "Pane integrale o multicereali",
            "note": "a cena",
            "equivalents": [
                "60 g Pane integrale o multicereali",
                "220 g Patate",
                "50 g Cereali a chicco (riso, farro, orzo..)",
            ],
        },
    ],
    "weekly": [],
    "free_foods": ["Verdure"],
    "avoid_foods": [],
    "notes": "",
}

OIL = {"name": "olio extravergine d'oliva", "quantity": 15, "unit": "g"}
ZUCCHINE = {"name": "zucchine", "quantity": 200, "unit": "g"}


def g(name: str, quantity) -> dict:
    return {"name": name, "quantity": quantity, "unit": "g"}


def test_cena_con_la_grammatura_del_pranzo_corretta():
    """Il caso del 6/12 in produzione: manzo a 160 g (pranzo) in una cena."""
    dinner = [g("carne di manzo", 160), g("pane integrale", 60), ZUCCHINE, OIL]
    assert slot_portions(dinner, RULES, "dinner") == [
        g("carne di manzo", 230),
        g("pane integrale", 60),
        ZUCCHINE,
        OIL,
    ]


def test_porzioni_giuste_restano():
    lunch = [g("riso basmati", 90), g("ceci lessati", 170), ZUCCHINE, OIL]
    assert slot_portions(lunch, RULES, "lunch") == lunch
    # Due alimenti della stessa voce si dividono la porzione.
    split = [g("ceci lessati", 85), g("parmigiano", 25), ZUCCHINE]
    assert slot_portions(split, RULES, "lunch") == split
    # Senza piano non cambia niente.
    assert slot_portions(lunch, {}, "lunch") == lunch


def test_cena_in_pranzo_con_le_grammature_del_pranzo():
    dinner = [g("carne di manzo", 230), g("pane integrale", 60), ZUCCHINE, OIL]
    assert slot_quantities(dinner, RULES, "dinner", "lunch") == [
        g("carne di manzo", 160),
        # Il pane a pranzo non c'e': passa dai cereali, 50 g a cena e 90 a pranzo.
        g("pane integrale", 108),
        ZUCCHINE,
        OIL,
    ]
    fish = [g("orata", 300), g("parmigiano", 70)]
    assert slot_quantities(fish, RULES, "dinner", "lunch") == [g("orata", 210), g("parmigiano", 50)]


def test_cena_che_parte_dal_pranzo():
    """Una cena fatta con l'opzione del pranzo (riso e ceci) prende le
    grammature della cena, e il pranzo dopo torna a quelle del pranzo."""
    dinner = slot_portions([g("riso", 90), g("ceci lessati", 170), ZUCCHINE], RULES, "dinner")
    assert dinner == [g("riso", 50), g("ceci lessati", 230), ZUCCHINE]
    lunch = slot_quantities(dinner, RULES, "dinner", "lunch")
    assert lunch == [g("riso", 90), g("ceci lessati", 170), ZUCCHINE]
