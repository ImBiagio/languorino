from __future__ import annotations

import logging
from datetime import timedelta

from celery import shared_task
from celery.exceptions import SoftTimeLimitExceeded
from django.conf import settings
from django.utils import timezone
from django.utils.translation import gettext as _
from django.utils.translation import override

from apps.ai.client import AIError

from .models import Job, JobFile

logger = logging.getLogger(__name__)


def _import_recipes(job: Job) -> None:
    from apps.recipes.importing import read_recipes

    if "url" in job.input or "text" in job.input:
        _import_link(job)
        return
    files = []
    for item in job.files.all():
        with item.file.open("rb") as handle:
            files.append((handle.read(), item.content_type))
    language = job.input.get("language", "it")
    result = read_recipes(files, user=job.owner, language=language)
    job.model = result.pop("model", "")
    job.result = result


def _import_link(job: Job) -> None:
    """Una ricetta mandata da un link (ADR 0034): reel, video o sito."""
    from apps.recipes.images import ImageRejected, to_webp
    from apps.recipes.importing import read_link_recipes
    from apps.recipes.links import LinkError, fetch_image

    try:
        result = read_link_recipes(
            url=job.input.get("url", ""),
            text=job.input.get("text", ""),
            user=job.owner,
            language=job.input.get("language", "it"),
            listen=bool(job.input.get("listen")),
        )
    except LinkError as exc:
        raise AIError(str(exc)) from exc
    job.model = result.pop("model", "")
    image_url = result.pop("image_url", "")
    # La copertina diventa la foto delle ricette alla conferma: si scarica ora,
    # perche' i link delle copertine dei social scadono dopo qualche ora.
    if result["recipes"] and image_url and not job.files.exists():
        if data := fetch_image(image_url):
            try:
                webp = to_webp(data)
            except ImageRejected:
                webp = b""
            if webp:
                from apps.jobs.views import save_job_files

                save_job_files(job, [(webp, "image/webp", "cover.webp")])
    job.result = result


def _fridge_scan(job: Job) -> None:
    from apps.kitchen.cook_today import read_fridge

    files = []
    for item in job.files.all():
        with item.file.open("rb") as handle:
            files.append((handle.read(), item.content_type))
    result = read_fridge(files, user=job.owner, language=job.input.get("language", "it"))
    job.model = result.pop("model", "")
    job.result = result


def _cook_ideas(job: Job) -> None:
    from apps.kitchen.cook_today import write_ideas
    from apps.recipes.serializers import RecipeListSerializer

    options = job.input
    ideas = write_ideas(
        job.owner,
        options.get("ingredients", []),
        slot=options.get("slot"),
        minutes=options.get("minutes"),
        servings=options.get("servings", 2),
        language=options.get("language", "it"),
    )
    job.result = {"ideas": RecipeListSerializer(ideas, many=True, context={}).data}


def _nutritionist_plan(job: Job) -> None:
    from apps.plans.models import NutritionistPlan
    from apps.plans.nutritionist import read_plan

    # "Rileggi dai file": i file sono quelli del job che ha creato il piano.
    reread = None
    if plan_id := job.input.get("plan"):
        reread = NutritionistPlan.objects.select_related("job").get(id=plan_id, owner=job.owner)
    source = reread.job if reread is not None else job
    files = []
    for item in source.files.all():
        with item.file.open("rb") as handle:
            files.append((handle.read(), item.content_type))
    result = read_plan(files, user=job.owner, language=job.input.get("language", "it"))
    job.model = result.pop("model", "")
    if not result["rules"]["meals"]:
        job.result = {
            "problem": result["problem"] or _("Non ho trovato un piano alimentare in questi file.")
        }
        return
    if reread is not None:
        # Regole nuove da ricontrollare: il piano torna da rivedere. Nome,
        # "alla lettera" e date scelti dall'utente restano.
        reread.rules = result["rules"]
        reread.status = NutritionistPlan.Status.DRAFT
        reread.valid_from = reread.valid_from or result["valid_from"]
        reread.valid_to = reread.valid_to or result["valid_to"]
        reread.save(update_fields=["rules", "status", "valid_from", "valid_to", "updated_at"])
        job.result = {"nutritionist_plan": str(reread.id), "problem": ""}
        return
    plan = NutritionistPlan.objects.create(
        owner=job.owner,
        job=job,
        title=result["title"] or _("Piano del nutrizionista"),
        valid_from=result["valid_from"],
        valid_to=result["valid_to"],
        rules=result["rules"],
    )
    job.result = {"nutritionist_plan": str(plan.id), "problem": ""}


def _recipe_image(job: Job) -> None:
    from apps.recipes.images import draw_image
    from apps.recipes.models import Recipe

    recipe = Recipe.objects.get(id=job.input["recipe"], owner=job.owner)
    job.model = draw_image(recipe, job.owner)
    job.result = {"recipe": str(recipe.id), "image": recipe.image.url}


def _interview(job: Job) -> None:
    from apps.profiles.interview import interview_turn

    audio = []
    for item in job.files.all():
        with item.file.open("rb") as handle:
            audio.append((handle.read(), item.content_type))
        # La voce serve solo per questo turno: non resta sul disco.
        item.file.delete(save=False)
        item.delete(hard=True)
    result = interview_turn(
        job.owner,
        job.input.get("messages", []),
        audio=audio,
        language=job.input.get("language", "it"),
    )
    job.model = result.pop("model", "")
    job.result = result


def _meal_ideas(job: Job) -> None:
    from apps.plans.models import MealPlan
    from apps.plans.swap import meal_ideas
    from apps.recipes.serializers import RecipeListSerializer

    plan = MealPlan.objects.get(id=job.input["plan"], owner=job.owner)
    meal = plan.meals.get(id=job.input["meal"])
    ideas = meal_ideas(
        plan, meal, job.input.get("hint", ""), language=job.input.get("language", "it")
    )
    job.result = {"ideas": RecipeListSerializer(ideas, many=True, context={}).data}


def _ask(job: Job) -> None:
    from apps.jobs.files import AUDIO_TYPES
    from apps.plans.ask import ask

    audio, photos = [], []
    for item in job.files.all():
        with item.file.open("rb") as handle:
            data = (handle.read(), item.content_type)
        (audio if item.content_type in AUDIO_TYPES else photos).append(data)
        # Voce e foto servono solo per questa risposta: non restano sul disco.
        item.file.delete(save=False)
        item.delete(hard=True)
    result = ask(
        job.owner,
        job.input.get("messages", []),
        language=job.input.get("language", "it"),
        audio=audio,
        photos=photos,
    )
    job.model = result.pop("model", "")
    job.result = result


def _recipe_nutrition(job: Job) -> None:
    from apps.recipes.models import Recipe
    from apps.recipes.nutrition import estimate
    from apps.recipes.serializers import RecipeSerializer

    recipe = Recipe.objects.get(id=job.input["recipe"], owner=job.owner)
    result = estimate(recipe, language=job.input.get("language", "it"))
    job.model = result["model"]
    recipe.refresh_from_db()
    job.result = {"recipe": RecipeSerializer(recipe, context={}).data}


def _guidelines_plan(job: Job) -> None:
    from apps.plans.guidelines import write_guidelines
    from apps.plans.models import NutritionistPlan

    result = write_guidelines(job.owner, language=job.input.get("language", "it"))
    job.model = result["model"]
    if not result["rules"]["meals"]:
        job.result = {"problem": _("Non sono riuscito a scrivere il piano. Riprova.")}
        return
    plan = NutritionistPlan.objects.create(
        owner=job.owner,
        job=job,
        title=result["title"],
        source=NutritionistPlan.Source.GUIDELINES,
        rules=result["rules"],
    )
    job.result = {"nutritionist_plan": str(plan.id), "problem": ""}


def _meal_recipe(job: Job) -> None:
    from apps.plans.models import PlannedMeal
    from apps.plans.suggestions import write_suggestion
    from apps.recipes.serializers import RecipeListSerializer

    meal = PlannedMeal.objects.select_related("plan").get(
        id=job.input["meal"], plan_id=job.input["plan"], plan__owner=job.owner
    )
    recipe = write_suggestion(meal, job.input["index"], language=job.input.get("language", "it"))
    job.result = {"recipe": RecipeListSerializer(recipe, context={}).data}


RUNNERS = {
    Job.Kind.IMPORT_RECIPES: _import_recipes,
    Job.Kind.FRIDGE_SCAN: _fridge_scan,
    Job.Kind.COOK_IDEAS: _cook_ideas,
    Job.Kind.NUTRITIONIST_PLAN: _nutritionist_plan,
    Job.Kind.RECIPE_IMAGE: _recipe_image,
    Job.Kind.INTERVIEW: _interview,
    Job.Kind.MEAL_IDEAS: _meal_ideas,
    Job.Kind.ASK: _ask,
    Job.Kind.RECIPE_NUTRITION: _recipe_nutrition,
    Job.Kind.GUIDELINES_PLAN: _guidelines_plan,
    Job.Kind.MEAL_RECIPE: _meal_recipe,
}


# Come la lettura dei ricettari: le ricette da foto possono passare da due provider.
@shared_task(soft_time_limit=400, time_limit=430, acks_late=True, reject_on_worker_lost=True)
def run_job(job_id: str) -> None:
    """Esegue un job in coda. Gli errori finiscono in ``Job.error``, non in Sentry."""
    job = Job.objects.filter(id=job_id, status=Job.Status.QUEUED).select_related("owner").first()
    if job is None:
        return
    job.status = Job.Status.RUNNING
    job.started_at = timezone.now()
    job.save(update_fields=["status", "started_at", "updated_at"])
    # I messaggi d'errore nella lingua di chi ha avviato il lavoro.
    with override(job.input.get("language", "it")):
        try:
            RUNNERS[job.kind](job)
            job.status = Job.Status.READY
            job.error = ""
        except AIError as exc:
            job.status = Job.Status.FAILED
            job.error = str(exc)[:500]
            # Chiave mancante o limite di spesa su cornhub (ADR 0021): il
            # frontend mette accanto al messaggio il link per sistemarlo.
            job.result = (
                {"error_code": exc.code, "account_url": exc.account_url}
                if exc.account_url
                else {}
            )
        except SoftTimeLimitExceeded:
            job.status = Job.Status.FAILED
            job.error = _("Ci sta mettendo troppo: riprova con meno pagine alla volta.")
        except Exception:
            logger.exception("Job %s non riuscito", job.id)
            job.status = Job.Status.FAILED
            job.error = _("Qualcosa è andato storto. Riprova tra poco.")
    job.finished_at = timezone.now()
    job.save(update_fields=["status", "error", "result", "model", "finished_at", "updated_at"])


@shared_task
def clean_jobs() -> None:
    """File degli import vecchi via dal disco; lavori appesi chiusi come non riusciti.

    I file di un piano del nutrizionista restano finche' resta il piano.
    """
    old = timezone.now() - timedelta(days=settings.JOB_FILES_KEEP_DAYS)
    stale = JobFile.objects.filter(created_at__lt=old, job__nutritionist_plan__isnull=True)
    for item in stale:
        item.file.delete(save=False)
        item.delete(hard=True)
    stuck = timezone.now() - timedelta(hours=1)
    Job.objects.filter(
        status__in=[Job.Status.QUEUED, Job.Status.RUNNING], updated_at__lt=stuck
    ).update(status=Job.Status.FAILED, error=_("Il lavoro si è interrotto. Riprova."))
