"""Ricette mandate da un link (ADR 0034): pulizia dei link, lettura delle
pagine e dei reel (finta), lavoro, revisione, conferma con la copertina."""

from __future__ import annotations

import io
import json

import pytest
from PIL import Image

from apps.jobs.models import Job
from apps.recipes import links
from apps.recipes.importing import ImportedIngredient, ImportedRecipe, ImportedRecipes
from apps.recipes.links import Fetched, LinkContent, LinkError
from apps.recipes.models import Recipe

pytestmark = [pytest.mark.django_db, pytest.mark.usefixtures("media_tmp")]
IMPORT = "/api/recipes/import-link"
REEL = "https://www.instagram.com/reel/ABC123/?igsh=xyz&utm_source=ig"


@pytest.fixture
def media_tmp(settings, tmp_path):
    settings.MEDIA_ROOT = tmp_path


def _jpeg() -> bytes:
    buffer = io.BytesIO()
    Image.new("RGB", (60, 100), "orange").save(buffer, "JPEG")
    return buffer.getvalue()


LETTA = ImportedRecipes(
    recipes=[
        ImportedRecipe(
            title="Pasta al pesto di zucchine",
            servings=2,
            course="first",
            ingredients=[ImportedIngredient(name="zucchina", quantity="2", unit="pz")],
            steps=["Frulla le zucchine.", "Condisci la pasta."],
            tags=["veloce"],
        )
    ]
)


@pytest.fixture
def ai(monkeypatch):
    """L'AI finta di ``importing``: ``state["result"]``; registra parti e funzione."""
    state = {"result": LETTA, "calls": []}

    def fake_generate(parts, schema, **kwargs):
        state["calls"].append({"parts": parts, **kwargs})
        return state["result"], "gemini-finto"

    monkeypatch.setattr("apps.recipes.importing.generate", fake_generate)
    return state


@pytest.fixture
def reel(monkeypatch):
    """Il reel letto da yt-dlp (finto) e la copertina scaricata (finta)."""
    state = {
        "content": LinkContent(
            url="https://www.instagram.com/reel/ABC123",
            site="Instagram",
            title="Video di Cuoca",
            author="cuoca",
            description="Pasta al pesto di zucchine 🍝 2 zucchine, basilico #ricette",
            image_url="https://cdn.example.com/cover.jpg",
            can_listen=True,
        ),
        "audio": 0,
    }
    monkeypatch.setattr("apps.recipes.links.read_link", lambda url: state["content"])
    monkeypatch.setattr("apps.recipes.links.fetch_image", lambda url: _jpeg())

    def fake_audio(url):
        state["audio"] += 1
        return b"\x00\x00\x00\x18ftypM4A " + b"0" * 100, "audio/mp4"

    monkeypatch.setattr("apps.recipes.links.download_audio", fake_audio)
    return state


# ------------------------------------------------------------- link puliti --


def test_clean_url_toglie_il_tracciamento():
    assert links.clean_url(REEL) == "https://www.instagram.com/reel/ABC123"
    assert (
        links.clean_url("https://youtube.com/watch?v=abc&si=zz&t=10")
        == "https://youtube.com/watch?v=abc"
    )
    assert (
        links.clean_url("https://www.giallozafferano.it/ricetta?id=4&utm_medium=x#commenti")
        == "https://www.giallozafferano.it/ricetta?id=4"
    )
    with pytest.raises(LinkError):
        links.clean_url("ftp://example.com/ricetta")


def test_find_url_nel_testo_condiviso():
    text = "Guarda questo reel di @cuoca! https://www.instagram.com/reel/ABC/?igsh=1)."
    assert links.find_url(text) == "https://www.instagram.com/reel/ABC/?igsh=1"
    assert links.find_url("niente link") == ""


def test_link_verso_indirizzi_privati_rifiutato():
    with pytest.raises(LinkError):
        links.fetch("http://127.0.0.1/ricetta")
    with pytest.raises(LinkError):
        links.fetch("http://example.com:8080/ricetta")


def test_pagina_con_ricetta_json_ld(monkeypatch):
    recipe = {
        "@context": "https://schema.org",
        "@graph": [
            {"@type": "WebPage", "name": "Pagina"},
            {
                "@type": ["Recipe"],
                "name": "Torta salata",
                "recipeYield": "4 porzioni",
                "prepTime": "PT20M",
                "image": [{"url": "/foto/torta.jpg"}],
                "recipeIngredient": ["1 rotolo di pasta brisée", "200 g di spinaci"],
                "recipeInstructions": [
                    {
                        "@type": "HowToSection",
                        "name": "Ripieno",
                        "itemListElement": [{"@type": "HowToStep", "text": "Cuoci gli spinaci."}],
                    },
                    {"@type": "HowToStep", "text": "Inforna a 180°."},
                ],
            },
        ],
    }
    html = (
        "<html><head><title>Torta salata</title>"
        f'<script type="application/ld+json">{json.dumps(recipe)}</script></head>'
        "<body><nav>Menu</nav><p>Chiacchiere del blog</p></body></html>"
    )
    monkeypatch.setattr(
        links,
        "fetch",
        lambda url, *args, **kwargs: Fetched(url, "text/html", html.encode()),
    )
    content = links.read_link("https://www.blog.it/torta-salata")
    assert content.structured
    assert content.site == "blog.it"
    assert content.image_url == "https://www.blog.it/foto/torta.jpg"
    assert "- 200 g di spinaci" in content.text
    assert "[Ripieno]" in content.text and "2. Cuoci gli spinaci." in content.text
    assert "Chiacchiere" not in content.text


def test_reel_senza_yt_dlp_usa_l_anteprima(monkeypatch):
    class Broken:
        def __init__(self, options):
            pass

        def __enter__(self):
            raise RuntimeError("login required")

        def __exit__(self, *args):
            return False

    monkeypatch.setattr("yt_dlp.YoutubeDL", Broken)
    seen = {}

    def fake_fetch(url, *args, agent="", **kwargs):
        seen["agent"] = agent
        html = (
            '<meta property="og:description" content="Ricetta: 2 uova, 100 g farina">'
            '<meta property="og:image" content="https://cdn.example.com/c.jpg">'
            "<body>Accedi per vedere</body>"
        )
        return Fetched(url, "text/html", html.encode())

    monkeypatch.setattr(links, "fetch", fake_fetch)
    content = links.read_link("https://www.instagram.com/p/XYZ")
    assert seen["agent"] == links.PREVIEW_AGENT
    assert content.description == "Ricetta: 2 uova, 100 g farina"
    assert content.text == ""  # il testo dietro il login non serve
    assert not content.can_listen


# ------------------------------------------------------------ lavoro --


def test_serve_il_login(api):
    assert api().post(IMPORT, {"url": REEL}, format="json").status_code == 401


def test_senza_link_ne_testo(user, api):
    response = api(user).post(IMPORT, {"url": "", "text": "ciao"}, format="json")
    assert response.status_code == 400


def test_import_da_reel(user, api, ai, reel, django_capture_on_commit_callbacks):
    with django_capture_on_commit_callbacks(execute=True):
        response = api(user).post(
            IMPORT,
            # Come lo manda Android: il link dentro il testo.
            {"title": "", "text": f"Guarda! {REEL}", "url": ""},
            format="json",
        )
    assert response.status_code == 202, response.data
    job = Job.objects.get(id=response.data["id"])
    assert job.input["url"] == "https://www.instagram.com/reel/ABC123"
    assert job.status == Job.Status.READY, job.error
    [call] = ai["calls"]
    assert call["feature"] == "import_recipe_link"
    assert all(isinstance(part, str) for part in call["parts"])  # niente audio
    assert "2 zucchine" in call["parts"][0]
    [draft] = job.result["recipes"]
    assert draft["course"] == "first"
    assert job.result["link"]["site"] == "Instagram"
    assert job.result["can_listen"] is True
    # La copertina si scarica subito: i link dei social scadono.
    assert job.files.get().content_type == "image/webp"

    response = api(user).post(
        f"/api/jobs/{job.id}/confirm",
        {"recipes": [{**draft, "ingredients": draft["ingredients"]}]},
        format="json",
    )
    assert response.status_code == 201, response.data
    recipe = Recipe.objects.get(id=response.data["result"]["created"][0])
    assert recipe.source == Recipe.Source.LINK
    assert recipe.source_url == "https://www.instagram.com/reel/ABC123"
    assert recipe.course == "first"
    assert recipe.image and recipe.image_source == Recipe.ImageSource.LINK

    # Lo stesso reel mandato di nuovo: c'e' gia', niente AI.
    again = api(user).post(IMPORT, {"url": REEL}, format="json")
    assert again.status_code == 409
    assert again.data["recipe"]["id"] == str(recipe.id)
    forced = api(user).post(IMPORT, {"url": REEL, "force": True}, format="json")
    assert forced.status_code == 202


def test_descrizione_senza_ricetta_poi_ascolta(
    user, api, ai, reel, django_capture_on_commit_callbacks
):
    ai["result"] = ImportedRecipes(recipes=[], problem="La ricetta è nel video.")
    with django_capture_on_commit_callbacks(execute=True):
        response = api(user).post(IMPORT, {"url": REEL}, format="json")
    job = Job.objects.get(id=response.data["id"])
    assert job.result["recipes"] == [] and job.result["can_listen"] is True
    assert not job.files.exists()

    ai["result"] = LETTA
    with django_capture_on_commit_callbacks(execute=True):
        response = api(user).post(f"/api/jobs/{job.id}/listen")
    assert response.status_code == 202
    job.refresh_from_db()
    assert job.status == Job.Status.READY
    assert reel["audio"] == 1
    call = ai["calls"][-1]
    assert call["feature"] == "import_recipe_reel"
    assert call["parts"][0]["mime"] == "audio/mp4"
    assert job.result["can_listen"] is False and job.result["listened"] is True
    # Ascoltato una volta: non si riascolta.
    assert api(user).post(f"/api/jobs/{job.id}/listen").status_code == 400


def test_sito_che_non_si_legge(user, api, ai, monkeypatch, django_capture_on_commit_callbacks):
    def broken(url):
        raise LinkError("Il sito non si lascia leggere (errore 403).")

    monkeypatch.setattr("apps.recipes.links.read_link", broken)
    with django_capture_on_commit_callbacks(execute=True):
        response = api(user).post(IMPORT, {"url": "https://example.com/r"}, format="json")
    job = Job.objects.get(id=response.data["id"])
    assert job.status == Job.Status.FAILED
    assert "403" in job.error
    assert ai["calls"] == []

    # Con il testo copiato a mano si prova con quello.
    with django_capture_on_commit_callbacks(execute=True):
        response = api(user).post(
            IMPORT,
            {"url": "https://example.com/r", "text": "Pasta: 200 g di pasta, 2 zucchine"},
            format="json",
        )
    job = Job.objects.get(id=response.data["id"])
    assert job.status == Job.Status.READY
    assert "200 g di pasta" in ai["calls"][-1]["parts"][0]


def test_solo_testo(user, api, ai, django_capture_on_commit_callbacks):
    text = "Crêpes: 2 uova, 250 ml latte, 125 g farina. Sbatti tutto e cuoci."
    with django_capture_on_commit_callbacks(execute=True):
        response = api(user).post(IMPORT, {"text": text}, format="json")
    assert response.status_code == 202
    job = Job.objects.get(id=response.data["id"])
    assert job.status == Job.Status.READY
    assert job.result["link"] is None
    response = api(user).post(
        f"/api/jobs/{job.id}/confirm", {"recipes": job.result["recipes"]}, format="json"
    )
    recipe = Recipe.objects.get(id=response.data["result"]["created"][0])
    assert recipe.source == Recipe.Source.LINK and recipe.source_url == ""
