from __future__ import annotations

import json

from django.db import transaction
from django.db.models import Prefetch, Q
from django.http import Http404
from django.shortcuts import get_object_or_404
from django.utils.translation import get_language
from django.utils.translation import gettext as _
from drf_spectacular.utils import extend_schema
from rest_framework import serializers, status
from rest_framework.parsers import JSONParser, MultiPartParser
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.ai.client import AIError, is_enabled
from apps.jobs.files import PDF, FileRejected, prepare, prepare_audio
from apps.jobs.models import Job
from apps.jobs.serializers import JobSerializer
from apps.jobs.views import enqueue_job, save_job_files
from apps.recipes.matching import normalize
from apps.recipes.models import Recipe, RecipeIngredient

from .ask import MAX_MESSAGE_CHARS as ASK_MAX_MESSAGE_CHARS
from .ask import MAX_MESSAGES as ASK_MAX_MESSAGES
from .estimate import ai_quantity, plan_quantity
from .foods import updated_diet_foods
from .generation import Component, Guard, clean_components, nutritionist_of
from .models import (
    MealPlan,
    NutritionistPlan,
    PlannedMeal,
    PlanShare,
    Preparation,
    PrepSession,
    current_plan,
)
from .nutritionist import equivalents_for
from .repeat import MAX_REPEAT_WEEKS, activate
from .serializers import (
    MealPlanDetailSerializer,
    MealPlanSerializer,
    NutritionistPlanSerializer,
    PlannedMealSerializer,
    PlanSettingsSerializer,
    PreparationSerializer,
)
from .sharing import share_plan, visible_settings
from .suggestions import same_dish, suggested_recipe_ids
from .tasks import enqueue_plan


def check_repeat(weeks: int, days: int) -> None:
    """Due piani della stessa fila non si accavallano: ogni tante settimane
    quante almeno ne dura il piano."""
    if weeks * 7 < days:
        raise serializers.ValidationError(
            {
                "repeat_weeks": _("Il piano dura più di così: ripetilo ogni %(n)d settimane o più.")
                % {"n": (days + 6) // 7}
            }
        )


def plans_of(user):
    return MealPlan.objects.filter(owner=user)


def with_meals(queryset):
    recipes = Recipe.all_objects.select_related("book").prefetch_related(
        "tags",
        Prefetch(
            "ingredients",
            queryset=RecipeIngredient.objects.select_related("ingredient").order_by("position"),
        ),
    )
    return queryset.prefetch_related(
        Prefetch(
            "meals",
            queryset=PlannedMeal.objects.prefetch_related(Prefetch("recipe", queryset=recipes)),
        ),
        Prefetch("prep_sessions", queryset=PrepSession.objects.prefetch_related("items")),
    )


def suggested_context(request, meals) -> dict:
    """Il contesto dei serializer con le ricette suggerite gia' caricate."""
    ids = suggested_recipe_ids(meals)
    recipes = Recipe.all_objects.select_related("book").prefetch_related("tags")
    return {
        "request": request,
        "suggested": {str(recipe.id): recipe for recipe in recipes.filter(id__in=ids)},
    }


def _detail(request, plan: MealPlan, code=status.HTTP_200_OK) -> Response:
    plan = with_meals(plans_of(request.user)).get(pk=plan.pk)
    context = suggested_context(request, plan.meals.all())
    return Response(MealPlanDetailSerializer(plan, context=context).data, status=code)


class PlanListView(APIView):
    permission_classes = [IsAuthenticated]

    def get_throttles(self):
        self.throttle_scope = "ai" if self.request.method == "POST" else None
        return super().get_throttles()

    @extend_schema(responses={200: MealPlanSerializer(many=True)})
    def get(self, request):
        return Response(MealPlanSerializer(plans_of(request.user)[:30], many=True).data)

    @extend_schema(request=PlanSettingsSerializer, responses={202: MealPlanDetailSerializer})
    def post(self, request):
        if not is_enabled():
            return Response(
                {"detail": _("La lettura con l'intelligenza artificiale non è configurata.")},
                status=status.HTTP_503_SERVICE_UNAVAILABLE,
            )
        options = PlanSettingsSerializer(data=request.data, context={"request": request})
        options.is_valid(raise_exception=True)
        with transaction.atomic():
            plan = MealPlan.objects.create(
                owner=request.user,
                start_date=options.validated_data["start_date"],
                days=options.validated_data["days"],
                settings=options.to_settings(),
                language=(get_language() or "it")[:2],
                repeat_weeks=options.validated_data.get("repeat_weeks"),
            )
            # Gli strumenti in cucina si ricordano per il piano dopo (ADR 0035).
            from apps.profiles.models import Profile

            Profile.objects.filter(user=request.user).update(
                kitchen_tools=options.validated_data["tools"]
            )
            enqueue_plan(plan)
        return _detail(request, plan, status.HTTP_202_ACCEPTED)


class PlanCurrentView(APIView):
    """Il piano attivo per oggi (la home "Oggi"); 204 se non ce n'e'."""

    permission_classes = [IsAuthenticated]

    @extend_schema(responses={200: MealPlanDetailSerializer, 204: None})
    def get(self, request):
        plan = current_plan(request.user)
        if plan is None:
            return Response(status=status.HTTP_204_NO_CONTENT)
        return _detail(request, plan)


class PlanDetailView(APIView):
    permission_classes = [IsAuthenticated]

    @extend_schema(responses={200: MealPlanDetailSerializer})
    def get(self, request, pk):
        return _detail(request, get_object_or_404(plans_of(request.user), pk=pk))

    class Update(serializers.Serializer):
        repeat_weeks = serializers.IntegerField(
            min_value=1, max_value=MAX_REPEAT_WEEKS, allow_null=True
        )

    @extend_schema(request=Update, responses={200: MealPlanDetailSerializer})
    def patch(self, request, pk):
        """Accende, cambia o spegne la ripetizione (ADR 0029)."""
        plan = get_object_or_404(plans_of(request.user), pk=pk)
        data = self.Update(data=request.data)
        data.is_valid(raise_exception=True)
        weeks = data.validated_data["repeat_weeks"]
        if weeks is not None:
            check_repeat(weeks, plan.days)
            if plan.repeats.exists():
                raise serializers.ValidationError(
                    {"repeat_weeks": _("Questo piano si è già ripetuto: cambia il più recente.")}
                )
        plan.repeat_weeks = weeks
        plan.save(update_fields=["repeat_weeks", "updated_at"])
        return _detail(request, plan)

    @extend_schema(responses={204: None})
    def delete(self, request, pk):
        plan = get_object_or_404(plans_of(request.user), pk=pk)
        with transaction.atomic():
            # Le ricette scritte per il piano e mai salvate se ne vanno con lui,
            # anche quelle suggerite e scritte ma mai approvate.
            used = {str(pk) for pk in plan.meals.values_list("recipe_id", flat=True) if pk}
            written = list(
                Recipe.objects.filter(
                    owner=request.user,
                    source=Recipe.Source.PLAN,
                    in_cookbook=False,
                    id__in=used | suggested_recipe_ids(plan.meals.all()),
                )
            )
            sent = plan.scontrino_sent_at is not None
            plan_id, owner_id = str(plan.id), plan.owner_id
            plan.delete(hard=True)
            for recipe in written:
                recipe.delete(hard=True)
            if sent:
                # Il suo cibo esce anche dalla lista di Scontrino (ADR 0026).
                from apps.shopping.tasks import remove_plan_from_scontrino

                transaction.on_commit(lambda: remove_plan_from_scontrino.delay(plan_id, owner_id))
        return Response(status=status.HTTP_204_NO_CONTENT)


class PlanActivateView(APIView):
    """La bozza diventa il piano in uso; quelli attivi prima si archiviano."""

    permission_classes = [IsAuthenticated]

    @extend_schema(request=None, responses={200: MealPlanDetailSerializer})
    def post(self, request, pk):
        plan = get_object_or_404(plans_of(request.user), pk=pk)
        if plan.status not in (MealPlan.Status.DRAFT, MealPlan.Status.ARCHIVED):
            raise serializers.ValidationError({"detail": _("Il piano non è pronto.")})
        activate(plan)
        return _detail(request, plan)


class PlanRegenerateView(APIView):
    """Rifa tutto il piano con le stesse scelte (solo bozze e piani interrotti)."""

    permission_classes = [IsAuthenticated]
    throttle_scope = "ai"

    @extend_schema(request=None, responses={202: MealPlanDetailSerializer})
    def post(self, request, pk):
        plan = get_object_or_404(plans_of(request.user), pk=pk)
        if plan.status not in (MealPlan.Status.DRAFT, MealPlan.Status.FAILED):
            raise serializers.ValidationError(
                {"detail": _("Si rifà solo una bozza o un piano interrotto.")}
            )
        with transaction.atomic():
            plan.meals.all().delete()
            plan.prep_sessions.all().delete()
            plan.weeks_done = 0
            plan.status = MealPlan.Status.GENERATING
            plan.error = ""
            plan.save()
            enqueue_plan(plan)
        return _detail(request, plan, status.HTTP_202_ACCEPTED)


class PlanScontrinoView(APIView):
    """Manda il cibo del piano nella lista della casa su Scontrino (ADR 0026).
    Da qui in poi ogni cambio di pasti si rimanda da solo."""

    permission_classes = [IsAuthenticated]

    class Input(serializers.Serializer):
        new_list = serializers.BooleanField(required=False, default=False)

    @extend_schema(request=Input, responses={200: dict})
    def post(self, request, pk):
        from apps.shopping import scontrino

        plan = get_object_or_404(plans_of(request.user).select_related("owner"), pk=pk)
        if plan.status in (MealPlan.Status.GENERATING, MealPlan.Status.FAILED):
            raise serializers.ValidationError({"detail": _("Il piano non è pronto.")})
        data = self.Input(data=request.data)
        data.is_valid(raise_exception=True)
        try:
            result = scontrino.push_plan(plan, new_list=data.validated_data["new_list"])
        except scontrino.ScontrinoError as exc:
            code = {
                "not_linked": status.HTTP_409_CONFLICT,
                "unavailable": status.HTTP_503_SERVICE_UNAVAILABLE,
                "disabled": status.HTTP_400_BAD_REQUEST,
            }.get(exc.code, status.HTTP_502_BAD_GATEWAY)
            return Response({"detail": exc.message, "code": exc.code}, status=code)
        return Response(
            {
                "list": result.get("list"),
                "added": result.get("added", 0),
                "removed": result.get("removed", 0),
                "kept_edited": result.get("kept_edited", 0),
                "sent_at": plan.scontrino_sent_at,
            }
        )


class PlanRetryView(APIView):
    """Riprende un piano interrotto dalla settimana a cui era arrivato."""

    permission_classes = [IsAuthenticated]
    throttle_scope = "ai"

    @extend_schema(request=None, responses={202: MealPlanDetailSerializer})
    def post(self, request, pk):
        plan = get_object_or_404(plans_of(request.user), pk=pk)
        if plan.status != MealPlan.Status.FAILED:
            raise serializers.ValidationError(
                {"detail": _("Si può riprendere solo un piano interrotto.")}
            )
        with transaction.atomic():
            plan.status = MealPlan.Status.GENERATING
            plan.error = ""
            plan.save(update_fields=["status", "error", "updated_at"])
            enqueue_plan(plan)
        return _detail(request, plan, status.HTTP_202_ACCEPTED)


class ComponentInputSerializer(serializers.Serializer):
    """Un alimento del pasto cambiato a mano; quantita' vuota = a volonta'."""

    name = serializers.CharField(max_length=80)
    quantity = serializers.FloatField(
        required=False, allow_null=True, min_value=0.1, max_value=3000
    )
    unit = serializers.ChoiceField(choices=["g", "ml", "pz", ""], required=False, default="g")


def _meal_rules(meal: PlannedMeal) -> dict:
    nutritionist = nutritionist_of(meal.plan)
    return nutritionist.rules if nutritionist else {}


def dish_quantities(before: list[dict], after: list[dict], other: PlannedMeal) -> list[dict]:
    """Gli alimenti cambiati in un pasto, per un altro pasto dello stesso
    piatto con le sue grammature (il pranzo-avanzo ha quelle del pranzo): un
    alimento rimasto com'era tiene la grammatura dell'altro; uno cambiato di
    grammatura cambia in proporzione; uno nuovo prende quella scritta."""
    old = {normalize(item["name"]): item for item in before}
    theirs = {normalize(item["name"]): item for item in other.components}
    out = []
    for item in after:
        key = normalize(item["name"])
        was, their = old.get(key), theirs.get(key)
        if was is None or their is None or their["unit"] != was["unit"]:
            out.append(item)
        elif item["quantity"] == was["quantity"] and item["unit"] == was["unit"]:
            out.append({**item, "quantity": their["quantity"], "unit": their["unit"]})
        elif None in (item["quantity"], was["quantity"], their["quantity"]) or (
            item["unit"] != was["unit"]
        ):
            out.append(item)
        else:
            quantity = round(item["quantity"] * their["quantity"] / was["quantity"], 1)
            quantity = int(quantity) if quantity == int(quantity) else quantity
            out.append({**item, "quantity": quantity})
    return out


def change_components(meal: PlannedMeal, raw, user) -> None:
    """Gli alimenti del pasto cambiati a mano (ADR 0023): valgono per tutto il
    piatto, come la ricetta approvata (la cena e il pranzo-avanzo), e le
    frequenze del pasto si aggiornano. Mai cio' che non puoi mangiare."""
    if not meal.components:
        raise serializers.ValidationError(
            {"components": [_("Questo pasto non è fatto di alimenti.")]}
        )
    items = ComponentInputSerializer(data=raw, many=True)
    items.is_valid(raise_exception=True)
    components = clean_components([Component(**item) for item in items.validated_data])
    if not components:
        raise serializers.ValidationError({"components": [_("Serve almeno un alimento.")]})
    rules = _meal_rules(meal)
    guard = Guard(user, rules.get("avoid_foods", []))
    if problems := [
        f"{item['name']} ({reason})"
        for item in components
        if (reason := guard.problem(item["name"]))
    ]:
        raise serializers.ValidationError(
            {"components": [_("Non puoi mangiarlo: %(foods)s.") % {"foods": ", ".join(problems)}]}
        )
    weekly = rules.get("weekly", [])
    # Ricette suggerite e ricetta scelta erano per gli alimenti di prima: se ne
    # cambia uno non valgono piu' (pasta e fagioli col pollo), e la spesa
    # prenderebbe gli ingredienti sbagliati. Restano "Inventa" e il ricettario.
    # Con le sole grammature cambiate restano.
    names = {normalize(item["name"]) for item in components}
    renamed = {normalize(item["name"]) for item in meal.components} != names
    before = list(meal.components)
    for other in same_dish(meal):
        mine = components if other.pk == meal.pk else dish_quantities(before, components, other)
        other.diet_foods = updated_diet_foods(other.diet_foods, other.components, mine, weekly)
        other.components = mine
        if renamed:
            other.suggestions = []
            other.recipe = None
        other.save(update_fields=["components", "diet_foods", "suggestions", "recipe"])
    meal.refresh_from_db()


class PlannedMealView(APIView):
    """Cambiare un pasto a mano: gli alimenti, la ricetta approvata (o
    nessuna), porzioni, giorno di cottura, mangiato."""

    permission_classes = [IsAuthenticated]

    @extend_schema(request=PlannedMealSerializer, responses={200: PlannedMealSerializer})
    def patch(self, request, pk, meal_id):
        meal = get_object_or_404(
            PlannedMeal.objects.select_related("plan"),
            pk=meal_id,
            plan_id=pk,
            plan__owner=request.user,
        )
        serializer = PlannedMealSerializer(meal, data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        if "components" in request.data:
            with transaction.atomic():
                change_components(meal, request.data["components"], request.user)
        if "recipe_id" in data:
            recipe_id = data.pop("recipe_id")
            recipe = (
                get_object_or_404(Recipe, pk=recipe_id, owner=request.user) if recipe_id else None
            )
            if meal.components:
                # Per ingredienti (ADR 0023): la ricetta approvata vale per tutto
                # il piatto (la cena e il suo pranzo-avanzo, la sessione di prep);
                # gli alimenti del piano restano quelli.
                for other in same_dish(meal):
                    other.recipe = recipe
                    other.save(update_fields=["recipe"])
                meal.refresh_from_db()
            else:
                meal.recipe = recipe
                meal.note = "" if meal.recipe else _("Nessuna ricetta.")
                # Le dosi della dieta erano per il piatto di prima.
                meal.diet_portion = ""
                meal.diet_foods = []
        for field, value in data.items():
            setattr(meal, field, value)
        meal.save()
        meal = with_meals(plans_of(request.user)).get(pk=pk).meals.get(pk=meal.pk)
        context = suggested_context(request, [meal])
        return Response(PlannedMealSerializer(meal, context=context).data)


class PreparationView(APIView):
    """Una preparazione del piano "spesa e meal prep" (ADR 0035): spuntarla
    quando e' fatta o comprata, o toglierla (esce anche dalla spesa)."""

    permission_classes = [IsAuthenticated]

    def _get(self, request, pk, item_id) -> Preparation:
        return get_object_or_404(
            Preparation.objects.select_related("session__plan"),
            pk=item_id,
            session__plan_id=pk,
            session__plan__owner=request.user,
        )

    @extend_schema(request=PreparationSerializer, responses={200: PreparationSerializer})
    def patch(self, request, pk, item_id):
        item = self._get(request, pk, item_id)
        serializer = PreparationSerializer(item, data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        serializer.save()
        return Response(serializer.data)

    @extend_schema(request=None, responses={204: None})
    def delete(self, request, pk, item_id):
        item = self._get(request, pk, item_id)
        plan_id = item.session.plan_id
        with transaction.atomic():
            item.delete()
            from apps.shopping.scontrino import schedule_push

            schedule_push(plan_id)
        return Response(status=status.HTTP_204_NO_CONTENT)


class PlanShoppingView(APIView):
    """La spesa del piano, da guardare nell'app prima di mandarla a Scontrino
    (ADR 0035): tutto il piano o una settimana (``?week=0``), sommata come
    in Scontrino. I basilari (sale, olio) sono segnati "in dispensa"."""

    permission_classes = [IsAuthenticated]

    def get(self, request, pk):
        from datetime import timedelta

        from apps.shopping.aggregate import build_items, plan_meals, preparation_lines

        plan = get_object_or_404(plans_of(request.user), pk=pk)
        start, end = plan.start_date, plan.start_date + timedelta(days=plan.days - 1)
        week = request.query_params.get("week")
        if week is not None:
            try:
                index = int(week)
            except ValueError as exc:
                raise serializers.ValidationError({"week": _("Settimana non valida.")}) from exc
            if not 0 <= index < plan.weeks_total:
                raise serializers.ValidationError({"week": _("Settimana non valida.")})
            start = plan.start_date + timedelta(days=index * 7)
            end = min(end, start + timedelta(days=6))
        items = build_items(
            list(plan_meals(plan, start, end)), extras=preparation_lines(plan, start, end)
        )
        return Response(
            [
                {
                    "label": item["label"],
                    "quantity": None if item["quantity"] is None else str(item["quantity"]),
                    "unit": item["unit"],
                    "category": item["category"],
                    "in_pantry": item["in_pantry"],
                    "sources": sorted({source["recipe"] for source in item["sources"]}),
                }
                for item in items
            ]
        )


class PlannedMealSwapsView(APIView):
    """Per ogni alimento del pasto, quelli con cui cambiarlo secondo le
    sostituzioni del piano, con la grammatura gia' in proporzione."""

    permission_classes = [IsAuthenticated]

    @extend_schema(responses={200: dict})
    def get(self, request, pk, meal_id):
        meal = get_object_or_404(
            PlannedMeal.objects.select_related("plan"),
            pk=meal_id,
            plan_id=pk,
            plan__owner=request.user,
        )
        rules = _meal_rules(meal)
        guard = Guard(request.user, rules.get("avoid_foods", []))
        swaps = [
            [
                item
                for item in equivalents_for(component, rules, meal.slot)
                if not guard.problem(item["name"])
            ]
            for component in meal.components or []
        ]
        return Response({"swaps": swaps})


class EstimateSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=80)
    # L'alimento del pasto che la riga sostituisce (indice in components).
    replaces = serializers.IntegerField(required=False, allow_null=True, min_value=0)


class PlannedMealEstimateView(APIView):
    """Quanto mettere di un alimento scritto a mano nel pasto (ADR 0032): dal
    piano se lo pesa (``source: "plan"``), altrimenti una stima dell'AI
    (``source: "ai"``) o niente (``source: null``)."""

    permission_classes = [IsAuthenticated]

    @extend_schema(request=EstimateSerializer, responses={200: dict})
    def post(self, request, pk, meal_id):
        meal = get_object_or_404(
            PlannedMeal.objects.select_related("plan"),
            pk=meal_id,
            plan_id=pk,
            plan__owner=request.user,
        )
        body = EstimateSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        name = " ".join(body.validated_data["name"].split())
        components = meal.components or []
        index = body.validated_data.get("replaces")
        replaced = components[index] if index is not None and index < len(components) else None
        rules = _meal_rules(meal)
        problem = Guard(request.user, rules.get("avoid_foods", [])).problem(name)
        if problem:
            return Response({"quantity": None, "unit": "", "source": None, "problem": problem})
        if found := plan_quantity(name, rules, meal.slot, replaced):
            return Response({**found, "source": "plan", "note": ""})
        others = [item for item in components if item is not replaced]
        if guess := ai_quantity(name, rules, meal.slot, replaced, others, user=request.user):
            return Response({**guess, "source": "ai"})
        return Response({"quantity": None, "unit": "", "source": None, "note": ""})


class SuggestionWriteView(APIView):
    """Scrive per intero un'idea suggerita per un pasto (job): la ricetta
    prende il posto dell'idea, e si apre per approvarla."""

    permission_classes = [IsAuthenticated]
    throttle_scope = "ai"

    @extend_schema(request=None, responses={202: JobSerializer})
    def post(self, request, pk, meal_id, index):
        plan = get_object_or_404(plans_of(request.user), pk=pk)
        meal = get_object_or_404(plan.meals, id=meal_id)
        if not 0 <= index < len(meal.suggestions or []):
            raise Http404
        if not is_enabled():
            return Response(
                {"detail": _("La lettura con l'intelligenza artificiale non è configurata.")},
                status=status.HTTP_503_SERVICE_UNAVAILABLE,
            )
        with transaction.atomic():
            job = Job.objects.create(
                owner=request.user,
                kind=Job.Kind.MEAL_RECIPE,
                input={
                    "plan": str(plan.id),
                    "meal": meal.id,
                    "index": index,
                    "language": (get_language() or "it")[:2],
                },
            )
            enqueue_job(job)
        job.refresh_from_db()
        return Response(JobSerializer(job).data, status=status.HTTP_202_ACCEPTED)


# --- piano del nutrizionista (ADR 0010) ---------------------------------------------------


def nutritionist_plans_of(user):
    return (
        NutritionistPlan.objects.filter(owner=user)
        .select_related("job")
        .prefetch_related("job__files")
    )


class NutritionistPlanListView(APIView):
    """I piani del nutrizionista; POST con PDF o foto avvia la lettura (job)."""

    permission_classes = [IsAuthenticated]
    parser_classes = [MultiPartParser]

    def get_throttles(self):
        self.throttle_scope = "ai" if self.request.method == "POST" else None
        return super().get_throttles()

    @extend_schema(responses={200: NutritionistPlanSerializer(many=True)})
    def get(self, request):
        plans = nutritionist_plans_of(request.user)[:20]
        return Response(NutritionistPlanSerializer(plans, many=True).data)

    @extend_schema(
        request={
            "multipart/form-data": {
                "type": "object",
                "properties": {
                    "files": {"type": "array", "items": {"type": "string", "format": "binary"}}
                },
            }
        },
        responses={202: JobSerializer},
    )
    def post(self, request):
        if not is_enabled():
            return Response(
                {"detail": _("La lettura con l'intelligenza artificiale non è configurata.")},
                status=status.HTTP_503_SERVICE_UNAVAILABLE,
            )
        try:
            prepared = prepare(request.FILES.getlist("files"))
        except FileRejected as exc:
            raise serializers.ValidationError({"files": str(exc)}) from exc
        with transaction.atomic():
            job = Job.objects.create(
                owner=request.user,
                kind=Job.Kind.NUTRITIONIST_PLAN,
                input={"language": (get_language() or "it")[:2]},
            )
            save_job_files(job, prepared)
            enqueue_job(job)
        job.refresh_from_db()
        return Response(JobSerializer(job).data, status=status.HTTP_202_ACCEPTED)


class GuidelinesPlanView(APIView):
    """POST: il piano alimentare dalle linee guida e dal profilo (job, ADR 0023).
    Nasce da rivedere, come quello letto dai file del nutrizionista."""

    permission_classes = [IsAuthenticated]
    throttle_scope = "ai"

    @extend_schema(request=None, responses={202: JobSerializer})
    def post(self, request):
        if not is_enabled():
            return Response(
                {"detail": _("La lettura con l'intelligenza artificiale non è configurata.")},
                status=status.HTTP_503_SERVICE_UNAVAILABLE,
            )
        with transaction.atomic():
            job = Job.objects.create(
                owner=request.user,
                kind=Job.Kind.GUIDELINES_PLAN,
                input={"language": (get_language() or "it")[:2]},
            )
            enqueue_job(job)
        job.refresh_from_db()
        return Response(JobSerializer(job).data, status=status.HTTP_202_ACCEPTED)


class NutritionistPlanDetailView(APIView):
    permission_classes = [IsAuthenticated]
    parser_classes = [JSONParser]

    def _get(self, request, pk) -> NutritionistPlan:
        return get_object_or_404(nutritionist_plans_of(request.user), pk=pk)

    @extend_schema(responses={200: NutritionistPlanSerializer})
    def get(self, request, pk):
        return Response(NutritionistPlanSerializer(self._get(request, pk)).data)

    @extend_schema(request=NutritionistPlanSerializer, responses={200: NutritionistPlanSerializer})
    def patch(self, request, pk):
        plan = self._get(request, pk)
        data = NutritionistPlanSerializer(plan, data=request.data, partial=True)
        data.is_valid(raise_exception=True)
        data.save()
        return Response(data.data)

    @extend_schema(responses={204: None})
    def delete(self, request, pk):
        """Via il piano e i file da cui e' stato letto; le preparazioni restano."""
        plan = self._get(request, pk)
        with transaction.atomic():
            job = plan.job
            plan.delete(hard=True)
            if job is not None:
                for item in job.files.all():
                    item.file.delete(save=False)
                job.delete(hard=True)
        return Response(status=status.HTTP_204_NO_CONTENT)


class NutritionistPlanConfirmView(APIView):
    """La bozza riletta diventa il piano da seguire."""

    permission_classes = [IsAuthenticated]

    @extend_schema(request=None, responses={200: NutritionistPlanSerializer})
    def post(self, request, pk):
        plan = get_object_or_404(nutritionist_plans_of(request.user), pk=pk)
        if not plan.rules.get("meals"):
            raise serializers.ValidationError(
                {"rules": _("Serve almeno un pasto con le sue opzioni.")}
            )
        plan.status = NutritionistPlan.Status.CONFIRMED
        plan.save(update_fields=["status", "updated_at"])
        if plan.job is not None and plan.job.status == Job.Status.READY:
            plan.job.status = Job.Status.CONFIRMED
            plan.job.save(update_fields=["status", "updated_at"])
        return Response(NutritionistPlanSerializer(plan).data)


class NutritionistPlanRereadView(APIView):
    """Rilegge i file del piano (per esempio per prendere le sostituzioni, che
    prima finivano nelle note): le regole nuove tornano da rivedere."""

    permission_classes = [IsAuthenticated]
    throttle_scope = "ai"

    @extend_schema(request=None, responses={202: JobSerializer})
    def post(self, request, pk):
        plan = get_object_or_404(nutritionist_plans_of(request.user), pk=pk)
        if not is_enabled():
            return Response(
                {"detail": _("La lettura con l'intelligenza artificiale non è configurata.")},
                status=status.HTTP_503_SERVICE_UNAVAILABLE,
            )
        if plan.job is None or not plan.job.files.exists():
            raise serializers.ValidationError(
                {"detail": _("I file di questo piano non ci sono più: caricalo di nuovo.")}
            )
        with transaction.atomic():
            job = Job.objects.create(
                owner=request.user,
                kind=Job.Kind.NUTRITIONIST_PLAN,
                input={"plan": str(plan.id), "language": (get_language() or "it")[:2]},
            )
            enqueue_job(job)
        job.refresh_from_db()
        return Response(JobSerializer(job).data, status=status.HTTP_202_ACCEPTED)


class PlannedMealIdeasView(APIView):
    """Ricette nuove per un pasto del piano, scritte dall'LLM in un job."""

    permission_classes = [IsAuthenticated]
    parser_classes = [JSONParser]
    throttle_scope = "ai"

    @extend_schema(request=dict, responses={202: JobSerializer})
    def post(self, request, pk, meal_id):
        plan = get_object_or_404(plans_of(request.user), pk=pk)
        meal = get_object_or_404(plan.meals, id=meal_id)
        if not is_enabled():
            return Response(
                {"detail": _("La lettura con l'intelligenza artificiale non è configurata.")},
                status=status.HTTP_503_SERVICE_UNAVAILABLE,
            )
        hint = " ".join(str(request.data.get("hint", "")).split())[:200]
        with transaction.atomic():
            job = Job.objects.create(
                owner=request.user,
                kind=Job.Kind.MEAL_IDEAS,
                input={
                    "plan": str(plan.id),
                    "meal": meal.id,
                    "hint": hint,
                    "language": (get_language() or "it")[:2],
                },
            )
            enqueue_job(job)
        job.refresh_from_db()
        return Response(JobSerializer(job).data, status=status.HTTP_202_ACCEPTED)


class AskMessageSerializer(serializers.Serializer):
    role = serializers.ChoiceField(choices=["assistant", "user"])
    text = serializers.CharField(max_length=ASK_MAX_MESSAGE_CHARS, allow_blank=True)


class AskView(APIView):
    """Una domanda alla chat (ADR 0016, 0027): la conversazione finora, che
    vive nel browser, e se c'e' una registrazione (``audio``) o una foto
    (``photo``) per l'ultima domanda. Risponde con un job; la risposta e' in
    ``result.reply``, la trascrizione della voce in ``result.heard``."""

    permission_classes = [IsAuthenticated]
    parser_classes = [JSONParser, MultiPartParser]
    throttle_scope = "ai"

    @extend_schema(
        request={
            "multipart/form-data": {
                "type": "object",
                "properties": {
                    "messages": {"type": "string", "description": "JSON [{role, text}]"},
                    "audio": {"type": "string", "format": "binary"},
                    "photo": {"type": "string", "format": "binary"},
                },
            }
        },
        responses={202: JobSerializer},
    )
    def post(self, request):
        if not is_enabled():
            return Response(
                {"detail": _("La lettura con l'intelligenza artificiale non è configurata.")},
                status=status.HTTP_503_SERVICE_UNAVAILABLE,
            )
        raw = request.data.get("messages", [])
        if isinstance(raw, str):
            try:
                raw = json.loads(raw)
            except ValueError as exc:
                raise serializers.ValidationError(
                    {"messages": _("Conversazione non valida.")}
                ) from exc
        messages = AskMessageSerializer(data=raw, many=True)
        messages.is_valid(raise_exception=True)
        history = list(messages.validated_data)[-ASK_MAX_MESSAGES:]
        audio, photo = request.FILES.get("audio"), request.FILES.get("photo")
        if not (history and history[-1]["role"] == "user") or not (
            history[-1]["text"].strip() or audio or photo
        ):
            raise serializers.ValidationError({"messages": _("Scrivi una domanda.")})
        prepared = []
        try:
            if audio is not None:
                prepared.append(prepare_audio(audio))
            if photo is not None:
                image = prepare([photo])[0]
                if image[1] == PDF:
                    raise FileRejected(_("Manda una foto, non un PDF."))
                prepared.append(image)
        except FileRejected as exc:
            raise serializers.ValidationError({"files": str(exc)}) from exc
        with transaction.atomic():
            job = Job.objects.create(
                owner=request.user,
                kind=Job.Kind.ASK,
                input={
                    "messages": [dict(message) for message in history],
                    "language": (get_language() or "it")[:2],
                },
            )
            save_job_files(job, prepared)
            enqueue_job(job)
        job.refresh_from_db()
        return Response(JobSerializer(job).data, status=status.HTTP_202_ACCEPTED)


class AskLiveView(APIView):
    """Apre la conversazione dal vivo, voce e fotocamera (ADR 0027): un token
    monouso con istruzioni e dati gia' decisi qui."""

    permission_classes = [IsAuthenticated]
    throttle_scope = "ai"

    @extend_schema(request=None, responses={200: dict})
    def post(self, request):
        from .ask_live import live_token

        if not is_enabled():
            return Response(
                {"detail": _("La lettura con l'intelligenza artificiale non è configurata.")},
                status=status.HTTP_503_SERVICE_UNAVAILABLE,
            )
        try:
            session = live_token(request.user, (get_language() or "it")[:2])
        except AIError as exc:
            return Response(
                {"detail": str(exc), "code": exc.code, "account_url": exc.account_url},
                status=status.HTTP_502_BAD_GATEWAY,
            )
        return Response(session)


# --- piano condiviso in sola lettura (ADR 0019) -----------------------------------------------


def _person(user) -> dict:
    return {"id": str(user.id), "name": user.display_name}


class PlanShareListView(APIView):
    """GET a chi faccio vedere il piano e chi lo fa vedere a me; POST ``{email}``."""

    permission_classes = [IsAuthenticated]

    def get_throttles(self):
        # Ogni POST dice se un'email ha un account: pochi tentativi.
        self.throttle_scope = "invites" if self.request.method == "POST" else None
        return super().get_throttles()

    def _payload(self, user) -> dict:
        given = PlanShare.objects.filter(owner=user).select_related("viewer")
        received = PlanShare.objects.filter(viewer=user).select_related("owner")
        return {
            # Chi condivide ha scritto l'email: la rivede per riconoscere chi e'.
            "given": [
                {**_person(share.viewer), "share": str(share.id), "email": share.viewer.email}
                for share in given
            ],
            "received": [
                {
                    **_person(share.owner),
                    "share": str(share.id),
                    "has_plan": current_plan(share.owner) is not None,
                }
                for share in received
            ],
        }

    def get(self, request):
        return Response(self._payload(request.user))

    def post(self, request):
        share_plan(request.user, str(request.data.get("email", "")))
        return Response(self._payload(request.user), status=status.HTTP_201_CREATED)


def _share_for(user, pk, *, as_viewer: bool = True) -> PlanShare:
    shares = PlanShare.objects.select_related("owner", "viewer")
    if as_viewer:
        return get_object_or_404(shares, pk=pk, viewer=user)
    return get_object_or_404(shares.filter(Q(owner=user) | Q(viewer=user)), pk=pk)


class PlanShareDetailView(APIView):
    """DELETE: chi condivide la spegne, chi riceve la toglie dal suo elenco."""

    permission_classes = [IsAuthenticated]

    def delete(self, request, pk):
        _share_for(request.user, pk, as_viewer=False).delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


class SharedPlanView(APIView):
    """Il piano di oggi di chi condivide, in sola lettura; ``plan`` null se non ne ha."""

    permission_classes = [IsAuthenticated]

    def get(self, request, pk):
        share = _share_for(request.user, pk)
        plan = current_plan(share.owner)
        if plan is None:
            return Response({"owner": _person(share.owner), "plan": None})
        plan = with_meals(plans_of(share.owner)).get(pk=plan.pk)
        context = suggested_context(request, plan.meals.all())
        data = MealPlanDetailSerializer(plan, context=context).data
        data["settings"] = visible_settings(plan.settings)
        data["nutritionist"] = None
        data["error"] = ""
        return Response({"owner": _person(share.owner), "plan": data})


class SharedPlanRecipeView(APIView):
    """Una ricetta del piano condiviso: solo quelle che ci sono adesso."""

    permission_classes = [IsAuthenticated]

    def get(self, request, pk, recipe_id):
        from apps.recipes.serializers import SharedRecipeSerializer

        share = _share_for(request.user, pk)
        plan = current_plan(share.owner)
        if plan is None or not plan.meals.filter(recipe_id=recipe_id).exists():
            raise Http404
        recipe = get_object_or_404(
            Recipe.all_objects.select_related("owner").prefetch_related(
                "tags",
                Prefetch(
                    "ingredients",
                    queryset=RecipeIngredient.objects.select_related("ingredient").order_by(
                        "position"
                    ),
                ),
            ),
            pk=recipe_id,
            owner=share.owner,
        )
        return Response(SharedRecipeSerializer(recipe, context={"request": request}).data)
