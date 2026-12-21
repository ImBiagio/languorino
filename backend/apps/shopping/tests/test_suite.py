"""Scontrino legge il piano (ADR 0033): token d'app firmati qui come farebbe cornhub."""

from __future__ import annotations

import json
import time
import uuid
from datetime import date, timedelta

import httpx
import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa
from django.core.cache import cache
from rest_framework.test import APIClient
from rest_framework_simplejwt.tokens import AccessToken

from apps.core import cornhub
from apps.plans.models import MealPlan, PlannedMeal, Preparation, PrepSession
from apps.shopping import scontrino

pytestmark = pytest.mark.django_db
KEY = rsa.generate_private_key(public_exponent=65537, key_size=2048)
JWK = {**json.loads(jwt.algorithms.RSAAlgorithm.to_jwk(KEY.public_key())), "kid": "k1"}
START = date(2026, 12, 7)
PASTA = [
    {"name": "pasta", "quantity": 80, "unit": "g"},
    {"name": "zucchine", "quantity": 200, "unit": "g"},
    {"name": "sale", "quantity": None, "unit": ""},
]


@pytest.fixture(autouse=True)
def jwks():
    cache.set("cornhub:jwks", {"keys": [JWK]}, 600)
    yield
    cache.delete("cornhub:jwks")


@pytest.fixture
def linked(user):
    user.cornhub_sub = uuid.uuid4()
    user.save()
    return user


def token(user, scope="plans:read", lifetime=300, **claims):
    now = int(time.time())
    payload = {
        "iss": cornhub.issuer(), "aud": "languorino", "azp": "scontrino",
        "sub": str(user.cornhub_sub), "iat": now, "exp": now + lifetime,
        "scope": scope, "token_use": "app", **claims,
    }
    return jwt.encode(payload, KEY, algorithm="RS256", headers={"kid": "k1"})


def client(tok):
    c = APIClient()
    c.credentials(HTTP_AUTHORIZATION=f"Bearer {tok}")
    return c


def _plan(owner, start, status="active", **extra):
    plan = MealPlan.objects.create(owner=owner, start_date=start, days=7, status=status,
                                   settings={"servings": 2}, **extra)
    for offset in range(2):
        day = start + timedelta(offset)
        PlannedMeal.objects.create(plan=plan, date=day, slot="lunch", servings=2,
                                   cooked_on=day, components=PASTA)
    PlannedMeal.objects.create(plan=plan, date=start, slot="dinner", servings=2,
                               cooked_on=start, components=PASTA, free=True)
    return plan


def test_piani_pasti_e_cibo(linked):
    plan = _plan(linked, START)
    _plan(linked, START, status="draft")  # bozza a mano: una prova, non conta
    _plan(linked, START + timedelta(days=30))  # fuori dalla finestra
    r = client(token(linked)).get("/api/suite/plans", {"from": "2026-12-05", "days": 5})
    assert r.status_code == 200, r.data
    assert r.data["plans"] == [{
        "id": str(plan.id), "label": "Piano dal 7 al 13 dicembre", "start_date": START,
        "end_date": START + timedelta(days=6), "status": "active", "sent": False,
        "style": "meals",
    }]
    # Dal 5 al 9: i due pranzi; la cena libera no.
    assert [day["date"] for day in r.data["days"]] == [START, START + timedelta(days=1)]
    assert r.data["days"][0]["meals"] == [{"slot": "lunch", "label": "Pranzo"}]
    food = {row["label"]: row for row in r.data["food"]}
    assert food["pasta"]["quantity"] == "320" and food["pasta"]["department"] == "pantry"
    assert food["pasta"]["plan"] == str(plan.id) and "sale" not in food


def test_bozza_nata_da_una_ripetizione_conta(linked):
    before = _plan(linked, START - timedelta(days=7))
    _plan(linked, START, status="draft", repeat_from=before)
    r = client(token(linked)).get("/api/suite/plans", {"from": str(START), "days": 3})
    assert [p["start_date"] for p in r.data["plans"]] == [START]


def test_spesa_e_meal_prep_conta_le_preparazioni(linked):
    """Con spesa e meal prep (ADR 0035) il cibo viene dalle sessioni che cadono
    nei giorni chiesti, per porzioni e persone."""
    plan = MealPlan.objects.create(owner=linked, start_date=START, days=14, status="active",
                                   settings={"servings": 2, "style": "batch"})
    for day in (START, START + timedelta(days=7)):
        session = PrepSession.objects.create(plan=plan, date=day)
        Preparation.objects.create(session=session, position=0, title="Pasta al forno",
                                   components=PASTA[:1], portions=3)
    r = client(token(linked)).get("/api/suite/plans", {"from": str(START), "days": 3})
    assert r.data["plans"][0]["style"] == "batch"
    food = {row["label"]: row for row in r.data["food"]}
    # Solo la prima sessione: 80 g x 3 porzioni x 2 persone.
    assert food["pasta"]["quantity"] == "480"


def test_token_sbagliati(linked):
    url = "/api/suite/plans?from=2026-12-05"
    assert client(token(linked, scope="shopping:food")).get(url).status_code == 403
    assert client(token(linked, azp="soldino")).get(url).status_code == 403
    assert client(token(linked, token_use="id")).get(url).status_code in (401, 403)
    assert client(token(linked, lifetime=3600)).get(url).status_code in (401, 403)
    assert client(token(linked, aud="scontrino")).get(url).status_code in (401, 403)
    # La sessione dell'app non apre le rotte della suite.
    session = str(AccessToken.for_user(linked))
    assert client(session).get(url).status_code in (401, 403)
    stranger = type("U", (), {"cornhub_sub": uuid.uuid4()})()
    assert client(token(stranger)).get(url).status_code == 409


def test_manda_il_piano(linked, monkeypatch):
    plan = _plan(linked, START)
    sent = []

    def request(method, url, json=None, headers=None, timeout=None):
        sent.append((method, url, json["ref"]))
        return httpx.Response(200, json={"list": {"id": "l1", "title": "Spesa", "url": "u"}})

    monkeypatch.setattr(cornhub, "app_token", lambda audience, scope, *, user: "tok")
    monkeypatch.setattr(scontrino.httpx, "request", request)
    url = f"/api/suite/plans/{plan.id}/send"
    # Leggere non basta per mandare.
    assert client(token(linked)).post(url).status_code == 403
    r = client(token(linked, scope="plans:send")).post(url)
    assert r.status_code == 200 and r.data["sent"] is True
    assert sent == [("PUT", "http://scontrino-backend:8000/api/suite/food", f"plan:{plan.id}")]
    plan.refresh_from_db()
    assert plan.scontrino_sent_at is not None
    # Il piano di un altro: non esiste.
    other = _plan(linked, START)
    other.owner = type(linked).objects.create(email="altro@languorino.test")
    other.save()
    assert client(token(linked, scope="plans:send")).post(
        f"/api/suite/plans/{other.id}/send").status_code == 404
