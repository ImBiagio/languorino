"""Organizzare il ricettario (ADR 0034): portate, preferite, provenienza,
meal prep, "adatte a me", ordinamento e conteggi per i filtri."""

from __future__ import annotations

import pytest

from apps.profiles.models import FoodPreference, Profile
from apps.recipes.models import Recipe

pytestmark = pytest.mark.django_db
RECIPES = "/api/recipes"


def _create(api, user, title, **extra):
    payload = {
        "title": title,
        "servings": 2,
        "ingredients": [{"name": "farina 00", "quantity": "100", "unit": "g"}],
        **extra,
    }
    response = api(user).post(RECIPES, payload, format="json")
    assert response.status_code == 201, response.data
    return response.data


def _titles(api, user, **params):
    response = api(user).get(RECIPES, params)
    assert response.status_code == 200, response.data
    return [recipe["title"] for recipe in response.data["results"]]


@pytest.fixture
def cookbook(user, api):
    _create(api, user, "Carbonara", course="first", prep_minutes=10, cook_minutes=15)
    _create(
        api,
        user,
        "Frittata",
        course="main",
        prep_minutes=5,
        cook_minutes=5,
        keeps_days=3,
        ingredients=[{"name": "uova", "quantity": "3", "unit": "pz"}],
    )
    _create(api, user, "Tiramisù", course="dessert", freezable=True, prep_minutes=30)
    _create(api, user, "Ricetta di nonna")  # senza portata e senza tempi
    return api


def test_filtro_per_portata(user, cookbook):
    assert _titles(cookbook, user, course="first") == ["Carbonara"]
    assert set(_titles(cookbook, user, course=["first", "dessert"])) == {"Carbonara", "Tiramisù"}
    assert _titles(cookbook, user, course="none") == ["Ricetta di nonna"]


def test_portata_nel_form_e_nella_card(user, cookbook):
    recipe = cookbook(user).get(RECIPES, {"course": "main"}).data["results"][0]
    assert recipe["course"] == "main" and recipe["favorite"] is False
    response = cookbook(user).patch(
        f"{RECIPES}/{recipe['id']}", {"course": "single"}, format="json"
    )
    assert response.data["course"] == "single"
    bad = cookbook(user).patch(f"{RECIPES}/{recipe['id']}", {"course": "zuppa"}, format="json")
    assert bad.status_code == 400


def test_preferite(user, other_user, cookbook):
    recipe = Recipe.objects.get(title="Frittata")
    before = recipe.updated_at
    assert cookbook(other_user).post(f"{RECIPES}/{recipe.id}/favorite").status_code == 404
    assert cookbook(user).post(f"{RECIPES}/{recipe.id}/favorite").status_code == 204
    recipe.refresh_from_db()
    assert recipe.favorite and recipe.updated_at == before  # l'ordine non cambia
    assert _titles(cookbook, user, favorite="true") == ["Frittata"]
    assert cookbook(user).delete(f"{RECIPES}/{recipe.id}/favorite").status_code == 204
    assert _titles(cookbook, user, favorite="true") == []


def test_meal_prep(user, cookbook):
    assert set(_titles(cookbook, user, meal_prep="true")) == {"Frittata", "Tiramisù"}


def test_adatte_a_me(user, cookbook):
    profile, _ = Profile.objects.get_or_create(user=user)
    FoodPreference.objects.create(profile=profile, kind="allergy", label="eggs", allergen="eggs")
    FoodPreference.objects.create(profile=profile, kind="dislike", label="farina")
    assert _titles(cookbook, user, safe="true") == []
    FoodPreference.objects.filter(kind="dislike").delete()
    assert "Frittata" not in _titles(cookbook, user, safe="true")
    assert "Carbonara" in _titles(cookbook, user, safe="true")


def test_provenienza(user, cookbook):
    Recipe.objects.filter(title="Carbonara").update(source=Recipe.Source.LINK)
    assert _titles(cookbook, user, source="link") == ["Carbonara"]


def test_ordinamento(user, cookbook):
    assert _titles(cookbook, user, ordering="title") == [
        "Carbonara",
        "Frittata",
        "Ricetta di nonna",
        "Tiramisù",
    ]
    # Le piu' veloci prima; quelle senza tempi in fondo.
    assert _titles(cookbook, user, ordering="quick") == [
        "Frittata",
        "Carbonara",
        "Tiramisù",
        "Ricetta di nonna",
    ]
    assert _titles(cookbook, user, ordering="created")[0] == "Ricetta di nonna"


def test_conteggi_dei_filtri(user, other_user, cookbook):
    Recipe.objects.filter(title="Frittata").update(favorite=True)
    _create(cookbook, other_user, "Non mia", course="first")
    facets = cookbook(user).get(f"{RECIPES}/facets").data
    assert facets["total"] == 4
    assert facets["favorites"] == 1
    assert facets["courses"] == {"first": 1, "main": 1, "dessert": 1, "none": 1}
    assert facets["sources"] == {"manual": 4}
