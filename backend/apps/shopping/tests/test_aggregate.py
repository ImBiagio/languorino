"""Il cibo del piano sommato per Scontrino: somme, unita', basilari, reparti."""

from __future__ import annotations

from datetime import date, timedelta
from decimal import Decimal

import pytest

from apps.plans.models import MealPlan, PlannedMeal
from apps.recipes.models import Ingredient
from apps.recipes.serializers import RecipeSerializer
from apps.shopping.aggregate import build_items, convert, plan_meals, round_up

pytestmark = pytest.mark.django_db
START = date.today()


def _recipe(user, title, servings, lines):
    data = {
        "title": title,
        "servings": servings,
        "ingredients": [
            {"name": name, "quantity": qty, "unit": unit, "optional": optional}
            for name, qty, unit, *rest in lines
            for optional in [bool(rest and rest[0])]
        ],
    }
    serializer = RecipeSerializer(data=data, context={})
    serializer.is_valid(raise_exception=True)
    return serializer.save(owner=user)


@pytest.fixture
def plan(user):
    carbonara = _recipe(
        user,
        "Carbonara",
        2,
        [
            ("spaghetti", "180", "g"),
            ("uova", "2", "pz"),
            ("pecorino", "50", "g"),
            ("pepe nero", None, "to_taste"),
            ("guanciale", "0.08", "kg"),
        ],
    )
    frittata = _recipe(
        user,
        "Frittata di zucchine",
        1,
        [
            ("uova", "120", "g"),
            ("zucchine", "150", "g"),
            ("olio evo", "1", "tbsp"),
            ("ceci in scatola", "1", "can"),
            ("parmigiano", "20", "g", True),
        ],
    )
    plan = MealPlan.objects.create(
        owner=user, start_date=START, days=7, status="active", settings={"servings": 2}
    )
    rows = [
        (START, "lunch", carbonara, 4),
        (START, "dinner", frittata, 2),
        (START + timedelta(1), "dinner", frittata, 2),
        (START + timedelta(5), "dinner", carbonara, 2),
    ]
    for day, slot, recipe, servings in rows:
        PlannedMeal.objects.create(
            plan=plan, date=day, slot=slot, recipe=recipe, servings=servings, cooked_on=day
        )
    PlannedMeal.objects.create(
        plan=plan, date=START + timedelta(2), slot="lunch", cooked_on=START + timedelta(2)
    )  # pasto libero
    return plan


def _items(plan, days=3):
    meals = plan_meals(plan, START, START + timedelta(days - 1))
    return {(item["label"], item["unit"]): item for item in build_items(list(meals))}


def test_conversioni():
    eggs = Ingredient.objects.get(name="uova")
    oil = Ingredient.objects.get(name="olio extravergine d'oliva")
    courgette = Ingredient.objects.get(name="zucchina")
    assert convert(Decimal(2), "pz", eggs) == (Decimal(2), "pz")
    assert convert(Decimal(120), "g", eggs) == (Decimal(2), "pz")
    assert convert(Decimal(1), "tbsp", oil) == (Decimal(15), "ml")
    assert convert(Decimal(300), "g", courgette) == (Decimal("1.5"), "pz")
    assert convert(Decimal(1), "can", courgette) is None


def test_arrotondamenti():
    assert round_up(Decimal("13.3"), "g") == 14
    assert round_up(Decimal("181"), "g") == 185
    assert round_up(Decimal("1.2"), "pz") == 2
    assert round_up(Decimal("1.2"), "can") == Decimal("1.5")


def test_somma_e_porzioni(plan):
    items = _items(plan)
    # Carbonara x2 (4 porzioni su 2): 360 g di pasta, 4 uova; due frittate da 2
    # porzioni: 4 x 120 g di uova = 480 g = 8 uova da 60 g. Totale 12 uova.
    assert items[("pasta", "g")]["quantity"] == 360
    assert items[("uova", "pz")]["quantity"] == 12
    assert items[("guanciale", "g")]["quantity"] == 160
    # 150 g x 4 = 600 g di zucchine = 3 zucchine da 200 g.
    assert items[("zucchina", "pz")]["quantity"] == 3
    # 1 cucchiaio x 4 = 60 ml di olio, basilare: "ce l'ho gia'".
    oil = items[("olio extravergine d'oliva", "ml")]
    assert oil["quantity"] == 60 and oil["in_pantry"] is True
    # La scatola non si converte: resta a se', 4 scatole.
    assert items[("ceci in scatola", "can")]["quantity"] == 4
    # Q.b.: c'e', senza quantita'.
    assert items[("pepe nero", "")]["quantity"] is None
    # Facoltativo: non si compra.
    assert ("parmigiano reggiano", "g") not in items
    # Da dove viene: i pasti.
    assert {source["recipe"] for source in items[("uova", "pz")]["sources"]} == {
        "Carbonara",
        "Frittata di zucchine",
    }


def test_intervallo_di_giorni(plan):
    assert _items(plan, days=1)[("uova", "pz")]["quantity"] == 8
    assert _items(plan, days=7)[("pasta", "g")]["quantity"] == 540


def test_ordine_per_reparto(plan):
    categories = [
        item["category"]
        for item in build_items(list(plan_meals(plan, START, START + timedelta(6))))
    ]
    order = [
        "produce",
        "meat",
        "fish",
        "dairy",
        "bakery",
        "pantry",
        "spices",
        "frozen",
        "drinks",
        "other",
    ]
    assert categories == sorted(categories, key=order.index)


def test_spesa_dagli_alimenti_del_piano(user):
    """Per ingredienti (ADR 0023): gli alimenti del piano per le porzioni e,
    solo con la ricetta approvata, i suoi ingredienti in piu'."""
    pasta_e_ceci = _recipe(
        user,
        "Pasta e ceci",
        2,
        [("pasta", "160", "g"), ("ceci lessati", "300", "g"), ("cipolla", "50", "g")],
    )
    plan = MealPlan.objects.create(
        owner=user, start_date=START, days=7, status="active", settings={"servings": 2}
    )
    components = [
        {"name": "pasta", "quantity": 80, "unit": "g"},
        {"name": "ceci lessati", "quantity": 150, "unit": "g"},
        {"name": "zucchine", "quantity": 200, "unit": "g"},
        {"name": "rucola", "quantity": None, "unit": ""},
    ]
    suggestion = [{"recipe": str(pasta_e_ceci.id)}]
    for day, recipe in ((START, None), (START + timedelta(1), pasta_e_ceci)):
        PlannedMeal.objects.create(
            plan=plan,
            date=day,
            slot="lunch",
            servings=2,
            cooked_on=day,
            components=components,
            suggestions=suggestion,
            recipe=recipe,
        )
    items = _items(plan, days=2)
    assert items[("pasta", "g")]["quantity"] == 320
    # Le zucchine si contano a pezzi nel catalogo: 800 g convertiti.
    courgette = Ingredient.objects.get(name="zucchina")
    expected = convert(Decimal(800), "g", courgette)
    assert items[("zucchina", expected[1])]["quantity"] == round_up(*expected)
    assert items[("rucola", "")]["quantity"] is None
    # La cipolla viene dalla ricetta approvata del secondo giorno, per 2 porzioni;
    # la pasta e i ceci della ricetta no: li decide il piano.
    onion = Ingredient.objects.get(name="cipolla")
    onion_key = ("cipolla", convert(Decimal(50), "g", onion)[1])
    assert items[onion_key]["quantity"] == round_up(*convert(Decimal(50), "g", onion))
    assert items[onion_key]["sources"] == [
        {"date": (START + timedelta(1)).isoformat(), "slot": "lunch", "recipe": "Pasta e ceci"}
    ]
    assert items[("pasta", "g")]["sources"][0]["recipe"] == "Pasta e ceci"
