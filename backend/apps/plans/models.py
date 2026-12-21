"""Piano alimentare (progettazione 4.3 e 4.4, ADR 0007).

Un piano copre da 7 a 28 giorni e si genera una settimana alla volta, come i
ricettari PDF si leggono a pezzi. Ogni pasto sa in che giorno si cucina
(``cooked_on``): uguale al giorno in cui si mangia, o prima se viene dal meal
prep. "Cosa cucini" non e' un modello a parte: sono i pasti raggruppati per
``cooked_on``.
"""

from __future__ import annotations

import uuid
from datetime import date, timedelta

from django.conf import settings
from django.db import models
from django.utils.translation import gettext_lazy as _

from apps.core.models import BaseModel
from apps.profiles.models import MealSlot


class PrepMode(models.TextChoices):
    NONE = "none", _("Cucino al momento")
    EVENING_BEFORE = "evening_before", _("La sera cucino anche il pranzo del giorno dopo")
    EVERY_2 = "every_2", _("Cucino ogni 2 giorni")
    EVERY_3 = "every_3", _("Cucino ogni 3 giorni")
    WEEKEND = "weekend", _("Domenica e mercoledì per tutta la settimana")


class PlanStyle(models.TextChoices):
    """Come si prepara il piano (ADR 0035): pasto per pasto, o solo spesa e
    sessioni di meal prep, senza dire cosa si mangia ogni giorno."""

    MEALS = "meals", _("Pasto per pasto")
    BATCH = "batch", _("Spesa e meal prep")


class MealPlan(BaseModel):
    class Status(models.TextChoices):
        GENERATING = "generating", _("In preparazione")
        DRAFT = "draft", _("Da attivare")
        ACTIVE = "active", _("Attivo")
        ARCHIVED = "archived", _("Archiviato")
        FAILED = "failed", _("Interrotto")

    owner = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="meal_plans"
    )
    start_date = models.DateField()
    days = models.PositiveSmallIntegerField(default=7)
    status = models.CharField(
        max_length=10, choices=Status.choices, default=Status.GENERATING, db_index=True
    )
    # Le scelte fatte creando il piano (pasti, porzioni, prep, fonti, tag,
    # obiettivo): servono per generarlo e per rifarlo uguale.
    settings = models.JSONField(default=dict)
    weeks_done = models.PositiveSmallIntegerField(default=0)
    error = models.CharField(max_length=500, blank=True)
    language = models.CharField(max_length=8, default="it")
    finished_at = models.DateTimeField(null=True, blank=True)
    # Mandato a Scontrino (ADR 0026): da allora ogni cambio di pasti si
    # rimanda da solo. Lista e link sono quelli dell'ultimo invio.
    scontrino_sent_at = models.DateTimeField(null=True, blank=True)
    # Default anche nel DB: il codice di prima (e i container vecchi durante
    # un deploy) inserisce piani senza conoscere queste colonne.
    scontrino_list_title = models.CharField(max_length=120, blank=True, db_default="")
    scontrino_list_url = models.URLField(max_length=300, blank=True, db_default="")
    # Piano ricorrente (ADR 0029): ogni ``repeat_weeks`` settimane dall'inizio
    # ne nasce uno nuovo con le stesse scelte. L'impostazione passa al piano
    # nuovo (qui torna vuota): la ripetizione la porta sempre l'ultimo.
    repeat_weeks = models.PositiveSmallIntegerField(null=True, blank=True)
    # Il piano da cui e' nato per ripetizione: si attiva da solo quando comincia.
    repeat_from = models.ForeignKey(
        "self", on_delete=models.SET_NULL, null=True, blank=True, related_name="repeats"
    )

    class Meta:
        ordering = ["-start_date", "-created_at"]

    def __str__(self) -> str:
        return f"Piano dal {self.start_date} ({self.days} giorni)"

    @property
    def weeks_total(self) -> int:
        return (self.days + 6) // 7

    @property
    def end_date(self) -> date:
        return self.start_date + timedelta(days=self.days - 1)


def current_plan(owner, today: date | None = None) -> MealPlan | None:
    """Il piano attivo che copre oggi; altrimenti il prossimo che deve iniziare.

    E' il piano della home "Oggi" e quello di cui parla la chat (ADR 0016).
    """
    today = today or date.today()
    active = MealPlan.objects.filter(owner=owner, status=MealPlan.Status.ACTIVE)
    for plan in active:
        if plan.start_date <= today < plan.start_date + timedelta(days=plan.days):
            return plan
    return active.filter(start_date__gt=today).order_by("start_date").first()


class PlannedMeal(models.Model):
    plan = models.ForeignKey(MealPlan, on_delete=models.CASCADE, related_name="meals")
    date = models.DateField()
    slot = models.CharField(max_length=16, choices=MealSlot.choices)
    # Vuoto se non si e' trovato niente di adatto (o la ricetta e' stata scartata).
    recipe = models.ForeignKey(
        "recipes.Recipe", on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )
    servings = models.PositiveSmallIntegerField(default=1)
    # Il giorno in cui si cucina: prima di ``date`` se viene dal meal prep.
    cooked_on = models.DateField()
    # Perche' il pasto e' vuoto o e' stato cambiato (mostrato all'utente).
    note = models.CharField(max_length=200, blank=True)
    eaten = models.BooleanField(default=False)
    # Pasto libero (ADR 0030): un pasto fuori dal piano (al ristorante, da
    # amici, uno spuntino al bar). Alimenti e ricetta restano salvati per tornare
    # indietro, ma il pasto esce da spesa, Scontrino, frequenze e "cosa
    # cucini". Default anche nel DB per i container vecchi durante un deploy.
    free = models.BooleanField(default=False, db_default=False)
    # Con il piano del nutrizionista: le dosi a persona secondo la dieta,
    # scritte dall'LLM per ogni pasto ("45 g riso, 150 g merluzzo, ..."). Valgono
    # anche quando la ricetta non ha quantita' (molte dei ricettari PDF).
    diet_portion = models.CharField(max_length=300, blank=True)
    # Gli alimenti delle frequenze settimanali del nutrizionista che il pasto
    # contiene (coi nomi delle sue regole): servono a contarle sui pasti.
    diet_foods = models.JSONField(default=list, blank=True)
    # Il pasto per ingredienti (ADR 0023): cosa si mangia a persona secondo il
    # piano, ``[{"name", "quantity", "unit"}]`` (quantita' nulla = a volonta').
    # Viene prima della ricetta: ``recipe`` e' quella approvata dall'utente,
    # che aggiunge alla spesa i suoi ingredienti in piu'. Vuoto nei piani nati
    # prima, fatti di sole ricette.
    components = models.JSONField(default=list, blank=True)
    # Le ricette suggerite per questi ingredienti, al massimo due:
    # ``{"recipe": id}`` (dal ricettario o gia' scritta) o ``{"title", "idea"}``
    # (un'idea, scritta per intero solo quando l'utente la apre).
    suggestions = models.JSONField(default=list, blank=True)

    class Meta:
        ordering = ["date", "slot"]
        constraints = [
            models.UniqueConstraint("plan", "date", "slot", name="one_meal_per_slot"),
        ]

    def __str__(self) -> str:
        return f"{self.date} {self.slot}: {self.recipe or '—'}"


class PrepSession(models.Model):
    """Una sessione di meal prep del piano "spesa e meal prep" (ADR 0035).

    Il piano non dice cosa si mangia pasto per pasto: dice cosa cucinare in
    ogni sessione (le basi: cereali, proteine, verdure, salse) e in quantita'
    tale da coprire i pasti fino alla sessione dopo; i pasti si compongono
    con le idee della sessione. Le "scorte" (``stock``) sono cio' che non si
    cucina in sessione: colazioni, spuntini, frutta, da avere in casa.
    """

    plan = models.ForeignKey(MealPlan, on_delete=models.CASCADE, related_name="prep_sessions")
    # Il giorno in cui si cucina (per le scorte: il primo giorno della settimana).
    date = models.DateField()
    stock = models.BooleanField(default=False)
    # Quali pasti copre: ``[{"slot", "dates": [AAAA-MM-GG, ...]}]``.
    covers = models.JSONField(default=list, blank=True)
    # Come comporre i pasti con le preparazioni: ``[{"title", "uses": [titoli]}]``.
    ideas = models.JSONField(default=list, blank=True)
    # Cosa non torna (proteine che non coprono tutti i pasti...).
    note = models.CharField(max_length=300, blank=True)

    class Meta:
        ordering = ["date", "-stock"]

    def __str__(self) -> str:
        return f"Sessione del {self.date}" + (" (scorte)" if self.stock else "")


class Preparation(models.Model):
    """Una preparazione della sessione: "riso integrale lessato", "ceci in
    friggitrice". Le grammature sono a porzione (una persona, un pasto); la
    spesa le moltiplica per ``portions`` e per le porzioni del piano."""

    session = models.ForeignKey(PrepSession, on_delete=models.CASCADE, related_name="items")
    position = models.PositiveSmallIntegerField(default=0)
    title = models.CharField(max_length=120)
    # ``[{"name", "quantity", "unit"}]`` a porzione, come ``PlannedMeal.components``.
    components = models.JSONField(default=list, blank=True)
    # Quanti pasti a persona copre.
    portions = models.PositiveSmallIntegerField(default=1)
    # Per quali pasti e', ``MealSlot``.
    slots = models.JSONField(default=list, blank=True)
    keeps_days = models.PositiveSmallIntegerField(null=True, blank=True)
    # Gli strumenti che usa (``KitchenTool``), solo fra quelli dell'utente.
    tools = models.JSONField(default=list, blank=True)
    method = models.CharField(max_length=400, blank=True)
    # Gli alimenti delle frequenze settimanali che contiene (nomi delle regole).
    diet_foods = models.JSONField(default=list, blank=True)
    note = models.CharField(max_length=200, blank=True)
    # Spuntata quando e' fatta (in sessione) o comprata (scorte).
    done = models.BooleanField(default=False)

    class Meta:
        ordering = ["session", "position"]

    def __str__(self) -> str:
        return self.title


class NutritionistPlan(BaseModel):
    """Il piano alimentare: cosa dovresti mangiare (ADR 0010, ADR 0023).

    Il nome viene dalla prima versione, quando c'era solo quello del
    nutrizionista letto da PDF o foto; oggi puo' anche nascere dalle linee
    guida (``source``). La "preparazione" (``MealPlan``) lo segue.

    Nasce bozza dalla lettura dell'LLM e vale solo dopo la conferma. ``rules``
    ha la forma di ``nutritionist.NutritionistRules``: per ogni pasto le
    opzioni con le grammature, le frequenze a settimana, gli alimenti liberi e
    quelli da evitare. I file originali restano col job che li ha letti.
    """

    class Status(models.TextChoices):
        DRAFT = "draft", _("Da rivedere")
        CONFIRMED = "confirmed", _("Confermato")

    class Source(models.TextChoices):
        NUTRITIONIST = "nutritionist", _("Dal nutrizionista")
        GUIDELINES = "guidelines", _("Dalle linee guida")

    owner = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="nutritionist_plans"
    )
    # Da dove viene "cosa dovresti mangiare" (ADR 0023): letto dai file del
    # nutrizionista o scritto dall'AI dalle linee guida (CREA, OMS) e dal
    # profilo. Stessa forma, stessa revisione, stesso uso nella preparazione.
    source = models.CharField(max_length=12, choices=Source.choices, default=Source.NUTRITIONIST)
    job = models.OneToOneField(
        "jobs.Job",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="nutritionist_plan",
    )
    title = models.CharField(max_length=120)
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.DRAFT)
    # Alla lettera: il piano usa solo le opzioni del nutrizionista. Altrimenti
    # ricette equivalenti con le stesse grammature e frequenze.
    strict = models.BooleanField(default=True)
    valid_from = models.DateField(null=True, blank=True)
    valid_to = models.DateField(null=True, blank=True)
    rules = models.JSONField(default=dict)

    class Meta:
        ordering = ["-created_at"]

    def __str__(self) -> str:
        return self.title


class PlanShare(models.Model):
    """``owner`` fa vedere il suo piano a ``viewer`` (ADR 0019), in sola
    lettura: ``viewer`` vede il piano di oggi di ``owner`` com'e' adesso, ma
    non lo cambia e non lo usa; il suo piano se lo crea lui."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    owner = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="plan_shares_given"
    )
    viewer = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="plan_shares_received"
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]
        constraints = [
            models.UniqueConstraint("owner", "viewer", name="one_plan_share_per_pair"),
            models.CheckConstraint(
                condition=~models.Q(owner=models.F("viewer")), name="plan_share_not_self"
            ),
        ]

    def __str__(self) -> str:
        return f"{self.owner} → {self.viewer}"
