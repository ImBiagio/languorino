"""Scontrino legge il piano dei pasti (ADR 0033).

Scontrino prevede quando rifare la spesa e prepara la lista (ADR 0014 di
scontrino): per farlo bene deve sapere cosa si mangia nei prossimi giorni e
se il cibo del piano e' gia' nella lista. Glielo dice Languorino, da server a
server, a nome dell'utente:

- ``GET /api/suite/plans?from=AAAA-MM-GG&days=N`` (``plans:read``): i piani
  che toccano quei giorni, i pasti giorno per giorno e il cibo da comprare,
  sommato come nell'invio a Scontrino;
- ``POST /api/suite/plans/<id>/send`` (``plans:send``): manda il cibo di un
  piano nella lista, come il bottone "Manda a Scontrino" (ADR 0026).

Autenticazione come nell'altro verso (ADR 0026): un **token d'app** di
cornhub firmato con la chiave degli id_token, ``aud`` = ``languorino``,
``azp`` = l'app che chiama (in ``SUITE_APPS_ALLOWED``), ``token_use`` =
``app``, vita di pochi minuti. Il token di sessione dell'app non apre queste
rotte e un id_token nemmeno.
"""

from __future__ import annotations

from datetime import date, timedelta

import jwt
from django.conf import settings
from django.contrib.auth import get_user_model
from django.db.models import Q
from django.shortcuts import get_object_or_404
from rest_framework import exceptions, serializers, status
from rest_framework.authentication import BaseAuthentication, get_authorization_header
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.core import cornhub
from apps.plans.models import MealPlan

from . import scontrino
from .aggregate import _label, build_items, plan_meals, preparation_lines

# Un token d'app vive pochi minuti: uno piu' lungo e' un errore di cornhub o
# un token rubato da riusare.
MAX_LIFETIME = 600
# Quanti giorni di piano al massimo in una richiesta.
MAX_DAYS = 31


class NotLinked(exceptions.APIException):
    status_code = 409
    default_detail = "L'utente non ha mai aperto Languorino."
    default_code = "not_linked"


def verify_app_token(token: str, scope: str) -> dict:
    try:
        claims = jwt.decode(
            token,
            cornhub._signing_key(token),
            algorithms=["RS256"],
            audience=settings.CORNHUB_APP_SLUG,
            issuer=cornhub.issuer(),
            options={"require": ["exp", "iat", "sub", "aud", "iss", "azp"]},
            leeway=30,
        )
    except (jwt.PyJWTError, cornhub.SSOError) as exc:
        raise exceptions.AuthenticationFailed(f"token d'app non valido: {exc}") from exc
    except Exception as exc:  # JWKS irraggiungibile: e' cornhub giu', non un token falso
        raise exceptions.AuthenticationFailed("cornhub non risponde") from exc
    if claims.get("token_use") != "app":
        raise exceptions.AuthenticationFailed("non e' un token d'app")
    if claims["exp"] - claims["iat"] > MAX_LIFETIME:
        raise exceptions.AuthenticationFailed("token d'app troppo lungo")
    if claims["azp"] not in settings.SUITE_APPS_ALLOWED:
        raise exceptions.PermissionDenied("app non ammessa")
    if scope not in str(claims.get("scope", "")).split():
        raise exceptions.PermissionDenied("permesso mancante")
    return claims


class SuiteAppAuthentication(BaseAuthentication):
    """``request.user`` e' l'utente del token. Il permesso richiesto e'
    ``suite_scope`` della vista."""

    def authenticate(self, request):
        header = get_authorization_header(request).decode("latin-1")
        if not header.startswith("Bearer "):
            return None
        view = request.parser_context.get("view") if request.parser_context else None
        claims = verify_app_token(header[7:].strip(), getattr(view, "suite_scope", ""))
        user = get_user_model().objects.filter(cornhub_sub=claims["sub"]).first()
        if user is None:
            raise NotLinked()
        if not user.is_active:
            raise exceptions.AuthenticationFailed("account spento")
        return user, claims

    def authenticate_header(self, request):
        return 'Bearer realm="suite"'


def _plans(user, start: date, end: date):
    """I piani che toccano ``[start, end]``: attivi, o in bozza se nati da una
    ripetizione (si attivano da soli quando cominciano, ADR 0029). Una bozza
    fatta a mano puo' essere una prova: non conta, come per l'invio automatico."""
    candidates = MealPlan.objects.filter(owner=user, start_date__lte=end).filter(
        Q(status=MealPlan.Status.ACTIVE)
        | Q(status=MealPlan.Status.DRAFT, repeat_from__isnull=False)
    )
    return [plan for plan in candidates.order_by("start_date") if plan.end_date >= start]


def _titles(meals) -> dict[str, str]:
    """I titoli delle ricette suggerite, per dare un nome ai pasti senza ricetta."""
    from apps.recipes.models import Recipe

    ids = {
        str(item["recipe"]) for meal in meals for item in (meal.suggestions or [])
        if item.get("recipe")
    }
    return {str(pk): title for pk, title in Recipe.all_objects.filter(pk__in=ids)
            .values_list("pk", "title")}


class PlansView(APIView):
    authentication_classes = [SuiteAppAuthentication]
    permission_classes = [IsAuthenticated]
    throttle_scope = "suite"
    suite_scope = "plans:read"

    class Query(serializers.Serializer):
        start = serializers.DateField(source="from")
        days = serializers.IntegerField(min_value=1, max_value=MAX_DAYS, default=14)

    def get(self, request):
        query = self.Query(data={"start": request.query_params.get("from"),
                                 "days": request.query_params.get("days", 14)})
        query.is_valid(raise_exception=True)
        start = query.validated_data["from"]
        end = start + timedelta(days=query.validated_data["days"] - 1)
        plans, days, food = [], {}, []
        for plan in _plans(request.user, start, end):
            plans.append({
                "id": str(plan.id),
                "label": scontrino.plan_label(plan),
                "start_date": plan.start_date,
                "end_date": plan.end_date,
                "status": plan.status,
                "sent": plan.scontrino_sent_at is not None,
                "style": plan.settings.get("style") or "meals",
            })
            first, last = max(start, plan.start_date), min(end, plan.end_date)
            meals = list(plan_meals(plan, first, last))
            titles = _titles(meals)
            for meal in meals:
                days.setdefault(meal.date, []).append(
                    {"slot": meal.slot, "label": _label(meal, titles)}
                )
            # Con spesa e meal prep (ADR 0035) il cibo sta nelle preparazioni
            # delle sessioni che cadono in quei giorni: si cucina li', quindi
            # la spesa serve prima.
            for item in build_items(meals, extras=preparation_lines(plan, first, last)):
                if item["in_pantry"]:
                    continue
                food.append({
                    "label": item["label"],
                    "quantity": None if item["quantity"] is None else str(item["quantity"]),
                    "unit": item["unit"],
                    "department": item["category"],
                    "plan": str(plan.id),
                })
        return Response({
            "plans": plans,
            "days": [{"date": day, "meals": meals} for day, meals in sorted(days.items())],
            "food": food,
        })


class PlanSendView(APIView):
    authentication_classes = [SuiteAppAuthentication]
    permission_classes = [IsAuthenticated]
    throttle_scope = "suite"
    suite_scope = "plans:send"

    def post(self, request, pk):
        plan = get_object_or_404(
            MealPlan.objects.select_related("owner").filter(
                owner=request.user, status__in=[MealPlan.Status.ACTIVE, MealPlan.Status.DRAFT]
            ),
            pk=pk,
        )
        try:
            result = scontrino.push_plan(plan)
        except scontrino.ScontrinoError as exc:
            code = (
                status.HTTP_503_SERVICE_UNAVAILABLE
                if exc.code == "unavailable"
                else status.HTTP_502_BAD_GATEWAY
            )
            return Response({"detail": exc.message, "code": exc.code}, status=code)
        return Response({"sent": True, "list": result.get("list")})
