"""Settings condivisi. Tutto cio' che cambia tra ambienti sta in dev.py / prod.py."""

from __future__ import annotations

import os
from datetime import timedelta
from pathlib import Path

from celery.schedules import crontab

BASE_DIR = Path(__file__).resolve().parents[2]


def env(key: str, default: str = "") -> str:
    return os.environ.get(key, default)


def env_bool(key: str, default: bool = False) -> bool:
    return env(key, "1" if default else "0").lower() in {"1", "true", "yes", "on"}


def env_list(key: str, default: str = "") -> list[str]:
    raw = env(key, default)
    return [item.strip() for item in raw.split(",") if item.strip()]


# Nome mostrato nelle mail e nell'API: fuori dalle stringhe tradotte, cosi'
# rinominare il progetto non rompe i cataloghi gettext.
APP_NAME = "Languorino"

SECRET_KEY = env("DJANGO_SECRET_KEY", "insecure-dev-key")
DEBUG = False
ALLOWED_HOSTS = env_list("DJANGO_ALLOWED_HOSTS", "localhost,127.0.0.1")
CSRF_TRUSTED_ORIGINS = env_list("DJANGO_CSRF_TRUSTED_ORIGINS", "http://localhost:5177")

INSTALLED_APPS = [
    "django.contrib.admin",
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "django.contrib.messages",
    "django.contrib.staticfiles",
    "django.contrib.postgres",
    # third party
    "rest_framework",
    "rest_framework_simplejwt.token_blacklist",
    "corsheaders",
    "django_filters",
    "drf_spectacular",
    "simple_history",
    "django_celery_beat",
    # local
    "apps.core",
    "apps.users",
    "apps.profiles",
    "apps.recipes",
    "apps.ai",
    "apps.jobs",
    "apps.plans",
    "apps.shopping",
    "apps.kitchen",
    "apps.community",
]

MIDDLEWARE = [
    "corsheaders.middleware.CorsMiddleware",
    "django.middleware.security.SecurityMiddleware",
    "whitenoise.middleware.WhiteNoiseMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.locale.LocaleMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "django.contrib.messages.middleware.MessageMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
    "simple_history.middleware.HistoryRequestMiddleware",
]

ROOT_URLCONF = "config.urls"
WSGI_APPLICATION = "config.wsgi.application"
ASGI_APPLICATION = "config.asgi.application"

TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [BASE_DIR / "templates"],
        "APP_DIRS": True,
        "OPTIONS": {
            "context_processors": [
                "django.template.context_processors.request",
                "django.contrib.auth.context_processors.auth",
                "django.contrib.messages.context_processors.messages",
            ],
        },
    },
]

DATABASES = {
    "default": {
        "ENGINE": "django.db.backends.postgresql",
        "NAME": env("POSTGRES_DB", "languorino"),
        "USER": env("POSTGRES_USER", "languorino"),
        "PASSWORD": env("POSTGRES_PASSWORD", "languorino"),
        "HOST": env("POSTGRES_HOST", "db"),
        "PORT": env("POSTGRES_PORT", "5432"),
        "ATOMIC_REQUESTS": True,
    }
}

DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"
AUTH_USER_MODEL = "users.User"

AUTH_PASSWORD_VALIDATORS = [
    {"NAME": "django.contrib.auth.password_validation.UserAttributeSimilarityValidator"},
    {"NAME": "django.contrib.auth.password_validation.MinimumLengthValidator",
     "OPTIONS": {"min_length": 10}},
    {"NAME": "django.contrib.auth.password_validation.CommonPasswordValidator"},
    {"NAME": "django.contrib.auth.password_validation.NumericPasswordValidator"},
]

# Lingue (ADR 0001): l'italiano e' la lingua sorgente dei msgid, l'inglese sta
# in locale/en. LocaleMiddleware sceglie dal cookie `django_language` (scritto
# da /api/i18n/language) e poi da Accept-Language.
LANGUAGE_CODE = "it"
LANGUAGES = [("it", "Italiano"), ("en", "English")]
LOCALE_PATHS = [BASE_DIR / "locale"]
LANGUAGE_COOKIE_AGE = 60 * 60 * 24 * 365
LANGUAGE_COOKIE_SAMESITE = "Lax"
TIME_ZONE = "Europe/Rome"
USE_I18N = True
USE_TZ = True

STATIC_URL = "/static/"
STATIC_ROOT = BASE_DIR / "staticfiles"
STORAGES = {
    "default": {"BACKEND": "django.core.files.storage.FileSystemStorage"},
    "staticfiles": {"BACKEND": "whitenoise.storage.CompressedManifestStaticFilesStorage"},
}
MEDIA_URL = "/media/"
MEDIA_ROOT = BASE_DIR / "media"
# Cartelle di MEDIA_ROOT mai servite via HTTP: PDF dei ricettari e file dei
# lavori (piani del nutrizionista, foto del frigo). Il client non li scarica,
# li legge solo il backend. In produzione le chiude Caddy (deploy/Caddyfile,
# stesso elenco), in sviluppo apps/core/media.py.
PRIVATE_MEDIA_PREFIXES = ("books", "jobs")

# --- DRF ---
REST_FRAMEWORK = {
    "DEFAULT_AUTHENTICATION_CLASSES": (
        "rest_framework_simplejwt.authentication.JWTAuthentication",
    ),
    "DEFAULT_PERMISSION_CLASSES": ("rest_framework.permissions.IsAuthenticated",),
    "DEFAULT_FILTER_BACKENDS": (
        "django_filters.rest_framework.DjangoFilterBackend",
        "rest_framework.filters.OrderingFilter",
    ),
    "DEFAULT_PAGINATION_CLASS": "apps.core.pagination.DefaultPagination",
    "PAGE_SIZE": 50,
    "DEFAULT_SCHEMA_CLASS": "drf_spectacular.openapi.AutoSchema",
    "EXCEPTION_HANDLER": "apps.core.exceptions.exception_handler",
    # Solo le view con ``throttle_scope`` sono limitate: login, refresh e le
    # chiamate all'AI. I contatori stanno nella cache Django, cioe' Redis. I
    # limiti di spesa dell'AI li tiene cornhub (ADR 0021): qui resta solo il
    # freno contro le raffiche.
    "DEFAULT_THROTTLE_CLASSES": ("rest_framework.throttling.ScopedRateThrottle",),
    "DEFAULT_THROTTLE_RATES": {
        "auth": env("THROTTLE_AUTH", "10/min"),
        "refresh": env("THROTTLE_REFRESH", "60/min"),
        # Ogni chiamata all'AI passa da cornhub e costa a qualcuno.
        "ai": env("THROTTLE_AI", "60/hour"),
        # Le altre app della suite (ADR 0033): da server a server.
        "suite": env("THROTTLE_SUITE", "120/min"),
        # Pagina pubblica delle ricette condivise (senza login) e copia.
        "public": env("THROTTLE_PUBLIC", "60/min"),
        # Commenti alle ricette (con foto): contro lo spam, non contro chi scrive.
        "comments": env("THROTTLE_COMMENTS", "30/hour"),
        # Condivisione del piano: ogni tentativo dice se un'email ha un account.
        "invites": env("THROTTLE_INVITES", "20/hour"),
    },
}

SPECTACULAR_SETTINGS = {
    "TITLE": f"{APP_NAME} API",
    "DESCRIPTION": APP_NAME,
    "VERSION": "0.1.0",
    "SERVE_INCLUDE_SCHEMA": False,
    "COMPONENT_SPLIT_REQUEST": True,
    "SCHEMA_PATH_PREFIX": "/api",
}

ACCESS_TOKEN_LIFETIME = int(env("ACCESS_TOKEN_LIFETIME", "900"))
REFRESH_TOKEN_LIFETIME = int(env("REFRESH_TOKEN_LIFETIME", "1209600"))

SIMPLE_JWT = {
    "ACCESS_TOKEN_LIFETIME": timedelta(seconds=ACCESS_TOKEN_LIFETIME),
    "REFRESH_TOKEN_LIFETIME": timedelta(seconds=REFRESH_TOKEN_LIFETIME),
    "ROTATE_REFRESH_TOKENS": True,
    # La blacklist serve a logout e cambio password, non alla rotazione: con
    # due schede aperte che rinnovano insieme, blacklistare il token ruotato
    # butterebbe fuori una delle due.
    "BLACKLIST_AFTER_ROTATION": False,
    "UPDATE_LAST_LOGIN": True,
    "USER_ID_FIELD": "id",
    "USER_ID_CLAIM": "user_id",
}

# Il refresh token vive in un cookie httpOnly; l'access token sta in memoria nel frontend.
# I cookie non distinguono le porte: due stack sullo stesso host (due progetti
# in locale, o un worktree) devono usare nomi diversi, altrimenti il login su
# uno sovrascrive il cookie dell'altro.
REFRESH_COOKIE_NAME = env("REFRESH_COOKIE_NAME", "languorino_refresh")
REFRESH_COOKIE_SECURE = env_bool("REFRESH_COOKIE_SECURE", True)
REFRESH_COOKIE_SAMESITE = env("REFRESH_COOKIE_SAMESITE", "Lax")
REFRESH_COOKIE_PATH = "/api/auth"

# --- Celery ---
CELERY_BROKER_URL = env("CELERY_BROKER_URL", "redis://redis:6379/1")
# Nessuno legge il valore di ritorno dei task: lo stato sta nel DB. Senza
# result backend Redis non accumula risultati mai letti.
CELERY_TASK_IGNORE_RESULT = True
CELERY_TASK_SERIALIZER = "json"
CELERY_ACCEPT_CONTENT = ["json"]
CELERY_TIMEZONE = TIME_ZONE
# Tutto cio' che chiama l'AI (via cornhub) va sulla coda "ai", con un worker suo a
# concorrenza bassa: un import lungo non blocca le mail e non si sfora la quota.
CELERY_TASK_ROUTES = {
    "apps.jobs.tasks.run_job": {"queue": "ai"},
    "apps.recipes.tasks.read_book_chunk": {"queue": "ai"},
    "apps.plans.tasks.plan_week": {"queue": "ai"},
}
CELERY_TASK_ALWAYS_EAGER = False

# Sincronizzato nel DB da django-celery-beat all'avvio dello scheduler.
CELERY_BEAT_SCHEDULE = {
    "flush-expired-tokens": {
        "task": "apps.users.tasks.flush_expired_tokens",
        "schedule": crontab(hour=4, minute=0),
    },
    # Letture di ricettari PDF interrotte (worker riavviato): si riprendono.
    "resume-stalled-books": {
        "task": "apps.recipes.tasks.resume_stalled_books",
        "schedule": crontab(minute="*/10"),
    },
    # Piani ricorrenti (ADR 0029): genera i prossimi, attiva quelli di oggi.
    "repeat-plans": {
        "task": "apps.plans.tasks.repeat_plans",
        "schedule": crontab(minute=5),
    },
    # Il cibo del piano a Scontrino da solo, qualche giorno prima (ADR 0028).
    "auto-send-to-scontrino": {
        "task": "apps.shopping.tasks.auto_send_plans",
        "schedule": crontab(minute=35),
    },
    "resume-stalled-plans": {
        "task": "apps.plans.tasks.resume_stalled_plans",
        "schedule": crontab(minute="*/10"),
    },
    # Foto e illustrazioni dei ricettari rimaste appese (worker riavviato).
    "resume-book-images": {
        "task": "apps.recipes.tasks.resume_book_images",
        "schedule": crontab(minute="*/10"),
    },
    # Idee di "cosa cucino oggi" mai salvate, dopo una settimana.
    "clean-cook-ideas": {
        "task": "apps.kitchen.tasks.clean_ideas",
        "schedule": crontab(hour=4, minute=45),
    },
    # File degli import vecchi e lavori rimasti appesi.
    "clean-jobs": {
        "task": "apps.jobs.tasks.clean_jobs",
        "schedule": crontab(hour=4, minute=30),
    },
}

CACHES = {
    "default": {
        "BACKEND": "django.core.cache.backends.redis.RedisCache",
        "LOCATION": env("REDIS_URL", "redis://redis:6379/0"),
    }
}

# --- Email ---
# In sviluppo le mail vanno nella console del worker. In produzione SMTP di
# Brevo, lo stesso account di tutti i progetti (dominio inoo.it).
EMAIL_BACKEND = env("EMAIL_BACKEND", "django.core.mail.backends.console.EmailBackend")
EMAIL_HOST = env("EMAIL_HOST", "localhost")
EMAIL_PORT = int(env("EMAIL_PORT", "587"))
EMAIL_HOST_USER = env("EMAIL_HOST_USER", "")
EMAIL_HOST_PASSWORD = env("EMAIL_HOST_PASSWORD", "")
EMAIL_USE_TLS = env_bool("EMAIL_USE_TLS", True)
EMAIL_TIMEOUT = 15
DEFAULT_FROM_EMAIL = env("DEFAULT_FROM_EMAIL", "Languorino <no-reply@languorino.local>")

# --- Upload ---
UPLOAD_MAX_BYTES = int(env("UPLOAD_MAX_BYTES", str(55 * 1024 * 1024)))
FILE_UPLOAD_MAX_MEMORY_SIZE = UPLOAD_MAX_BYTES
DATA_UPLOAD_MAX_MEMORY_SIZE = UPLOAD_MAX_BYTES + 1024 * 1024

# --- Immagini delle ricette (ADR 0011) ---
RECIPE_IMAGE_MAX_SIDE = 1600

# --- Lavori lunghi (apps/jobs) ---
# Il gateway (e Gemini dietro) accetta al massimo ~20 MB per richiesta: i
# limiti stanno sotto.
JOB_MAX_FILES = int(env("JOB_MAX_FILES", "8"))
JOB_MAX_IMAGE_BYTES = int(env("JOB_MAX_IMAGE_BYTES", str(10 * 1024 * 1024)))
JOB_MAX_PDF_BYTES = int(env("JOB_MAX_PDF_BYTES", str(18 * 1024 * 1024)))
# Registrazioni a voce (intervista, ricette raccontate): circa 5 minuti.
JOB_MAX_AUDIO_BYTES = int(env("JOB_MAX_AUDIO_BYTES", str(10 * 1024 * 1024)))
JOB_MAX_TOTAL_BYTES = int(env("JOB_MAX_TOTAL_BYTES", str(18 * 1024 * 1024)))
# Lato lungo delle foto dopo la riduzione: basta per leggere una pagina scritta.
JOB_IMAGE_MAX_SIDE = int(env("JOB_IMAGE_MAX_SIDE", "2400"))
# Dopo quanti giorni si cancellano i file caricati per un import.
JOB_FILES_KEEP_DAYS = int(env("JOB_FILES_KEEP_DAYS", "30"))

# --- Ricette da un link (ADR 0034) ---
# Cookie (formato Netscape) di un account Instagram/TikTok per yt-dlp, se i
# reel pubblici smettono di leggersi senza login. Vuoto = senza cookie.
LINK_COOKIES_FILE = env("LINK_COOKIES_FILE", "")
# L'audio di un reel ascoltato per la ricetta: niente video lunghi.
LINK_MAX_AUDIO_SECONDS = int(env("LINK_MAX_AUDIO_SECONDS", "600"))

# --- Ricettari PDF (ADR 0006) ---
# Il PDF si legge a pezzi: una chiamata per gruppo di pagine (piu' una pagina
# di contesto), cosi' un ricettario lungo non si ferma alla prima ricetta.
BOOK_MAX_BYTES = int(env("BOOK_MAX_BYTES", str(50 * 1024 * 1024)))
BOOK_MAX_PAGES = int(env("BOOK_MAX_PAGES", "200"))
BOOK_PAGES_PER_CHUNK = int(env("BOOK_PAGES_PER_CHUNK", "4"))

FRONTEND_BASE_URL = env("FRONTEND_BASE_URL", "http://localhost:5177")
# Dove il browser raggiunge l'API (il ritorno dal login di cornhub). In
# produzione e' lo stesso dominio del frontend; in locale la porta dell'API.
API_PUBLIC_URL = env("API_PUBLIC_URL", FRONTEND_BASE_URL)

# --- cornhub: login unico e intelligenza artificiale (ADR 0021) ---
# Il browser va su CORNHUB_URL; il backend parla con cornhub sulla rete
# interna Docker "cornhub" (CORNHUB_INTERNAL_URL). Client e token si creano
# su cornhub con `manage.py register_app languorino` e vanno nel .env e nel vault.
CORNHUB_URL = env("CORNHUB_URL", "https://cornhub.it")
CORNHUB_INTERNAL_URL = env("CORNHUB_INTERNAL_URL", "http://cornhub-backend:8000")
CORNHUB_APP_SLUG = env("CORNHUB_APP_SLUG", "languorino")
CORNHUB_CLIENT_ID = env("CORNHUB_CLIENT_ID", "")
CORNHUB_CLIENT_SECRET = env("CORNHUB_CLIENT_SECRET", "")
# Token per il gateway AI e lo stato degli utenti. Vuoto: AI spenta.
CORNHUB_APP_TOKEN = env("CORNHUB_APP_TOKEN", "")

# --- Scontrino: il cibo del piano va nella lista della casa (ADR 0026) ---
# Da server a server sulla rete Docker "cornhub", con un token d'app chiesto
# a cornhub per l'utente. Vuoto: "Manda a Scontrino" non compare.
SCONTRINO_INTERNAL_URL = env("SCONTRINO_INTERNAL_URL", "http://scontrino-backend:8000")
# Dove il browser apre Scontrino (per chi non ci e' mai entrato).
SCONTRINO_URL = env("SCONTRINO_URL", "https://scontr.inoo.it")
# Le app della suite che possono leggere il piano con un token d'app di
# cornhub (ADR 0033): il loro slug, che arriva come ``azp`` nel token.
SUITE_APPS_ALLOWED = env_list("SUITE_APPS_ALLOWED", "scontrino")

CORS_ALLOW_CREDENTIALS = True
CORS_ALLOWED_ORIGINS = env_list("DJANGO_CSRF_TRUSTED_ORIGINS", "http://localhost:5177")

# --- Segnalazione degli errori (GlitchTip, protocollo Sentry) ---
# Vuoto = spento. L'avvio sta in config/sentry.py, chiamato da dev.py e
# prod.py: i settings dei test non lo chiamano mai.
SENTRY_DSN = env("SENTRY_DSN", "").strip()
SENTRY_ENVIRONMENT = env("SENTRY_ENVIRONMENT", "production")

LOGGING = {
    "version": 1,
    "disable_existing_loggers": False,
    "formatters": {"simple": {"format": "{levelname} {name} {message}", "style": "{"}},
    "handlers": {"console": {"class": "logging.StreamHandler", "formatter": "simple"}},
    "root": {"handlers": ["console"], "level": env("LOG_LEVEL", "INFO")},
}
