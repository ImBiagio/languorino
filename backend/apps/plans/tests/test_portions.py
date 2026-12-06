"""Grammature per pasto calcolate dalle tabelle del piano (ADR 0031)."""

from __future__ import annotations

from apps.plans.nutritionist import equivalents_for, slot_portions, slot_quantities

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
                "180 g (oppure 3 Uova) Uova di gallina - intero",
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
                "180 g (oppure 3 Uova) Uova di gallina - intero",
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


def test_uova_a_pezzi_hanno_le_sostituzioni():
    """2026-12-06: per le uova nessuna proposta, ne' a pezzi ne' a grammi
    ("Uova di gallina - intero" non era "uova", e 3 pz non erano i 180 g)."""
    for eggs in ({"name": "uova", "quantity": 3, "unit": "pz"}, g("uova", 180)):
        names = {item["name"]: item["quantity"] for item in equivalents_for(eggs, RULES, "dinner")}
        assert names["orata"] == 300 and names["carne di manzo o vitello"] == 230
        names = {item["name"]: item["quantity"] for item in equivalents_for(eggs, RULES, "lunch")}
        assert names["carne di manzo o vitello"] == 160
    # Dal manzo alle uova: a pezzi, come si comprano.
    swaps = equivalents_for(g("carne di manzo", 230), RULES, "dinner")
    eggs = [item for item in swaps if item["name"] == "uova di gallina"]
    assert [(item["quantity"], item["unit"]) for item in eggs] == [(3, "pz")]


def test_uova_a_pezzi_nelle_porzioni():
    eggs = [{"name": "uova", "quantity": 2, "unit": "pz"}, ZUCCHINE]
    assert slot_portions(eggs, RULES, "dinner") == [
        {"name": "uova", "quantity": 3, "unit": "pz"},
        ZUCCHINE,
    ]
    three = [{"name": "uova", "quantity": 3, "unit": "pz"}]
    assert slot_quantities(three, RULES, "dinner", "lunch") == three


def test_quantita_dal_piano_per_un_alimento_scritto_a_mano():
    """ADR 0032: la quantita' si riempie da sola quando si scrive un alimento."""
    from apps.plans.estimate import plan_quantity

    beef = g("carne di manzo", 230)
    # Al posto del manzo: dagli equivalenti, in proporzione.
    assert plan_quantity("orata", RULES, "dinner", beef) == {"quantity": 300, "unit": "g"}
    assert plan_quantity("Uova", RULES, "dinner", beef) == {"quantity": 3, "unit": "pz"}
    half = g("carne di manzo", 115)
    assert plan_quantity("parmigiano", RULES, "dinner", half) == {"quantity": 35, "unit": "g"}
    # Lo stesso alimento tiene la sua grammatura.
    assert plan_quantity("manzo", RULES, "dinner", beef) == {"quantity": 230, "unit": "g"}
    # Aggiunto, o fuori dagli equivalenti di quello che sostituisce: la sua porzione.
    assert plan_quantity("riso", RULES, "lunch") == {"quantity": 90, "unit": "g"}
    assert plan_quantity("patate", RULES, "dinner", beef) == {"quantity": 220, "unit": "g"}
    assert plan_quantity("orata", RULES, "lunch") == {"quantity": 210, "unit": "g"}
    # Il piano non lo nomina: niente, ci pensa la stima.
    assert plan_quantity("avocado", RULES, "dinner", beef) is None
