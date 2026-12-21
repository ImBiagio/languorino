"""Leggere una ricetta mandata da un link: reel, video, post o sito (ADR 0034).

Da dove arriva il link (la condivisione del telefono, un comando rapido,
incollato a mano) non conta: qui si legge cosa c'e' dietro.

- **Social** (Instagram, TikTok, YouTube, Facebook): la ricetta sta quasi
  sempre nella descrizione del reel. La legge yt-dlp, senza scaricare il
  video; se yt-dlp non ce la fa (post senza video, login richiesto) si prova
  la pagina con lo user agent delle anteprime dei link, a cui i social danno
  titolo, descrizione e copertina. L'audio si scarica solo quando l'utente
  chiede di ascoltare il video (funzione grande, la paga lui).
- **Siti di ricette**: quasi tutti dichiarano la ricetta in JSON-LD
  (``schema.org/Recipe``); altrimenti il testo della pagina.

Il link e' un URL scelto dall'utente che il *server* va a leggere: ``fetch``
accetta solo http/https sulle porte standard, rifiuta ogni indirizzo non
pubblico e si collega proprio all'IP controllato, rifacendo il controllo a
ogni redirect (come regalino, ADR 0003 di regalino). yt-dlp gira solo sui
domini dei social, che sono pubblici per definizione.
"""

from __future__ import annotations

import ipaddress
import json
import logging
import re
import socket
import tempfile
from dataclasses import dataclass, field
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import parse_qsl, urlencode, urljoin, urlsplit, urlunsplit

import httpx
from django.conf import settings
from django.utils.translation import gettext as _

logger = logging.getLogger(__name__)

BROWSER_AGENT = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/130.0 Safari/537.36"
)
# Lo user agent delle anteprime dei link: i social gli danno titolo,
# descrizione e copertina anche senza login.
PREVIEW_AGENT = "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)"
MAX_REDIRECTS = 4
MAX_HTML_BYTES = 3 * 1024 * 1024
MAX_IMAGE_BYTES = 8 * 1024 * 1024
FETCH_TIMEOUT = 15.0
# Quanto testo mandare all'AI: una pagina di ricetta ci sta tutta, i menu e
# i commenti in fondo no.
MAX_TEXT = 14_000
MAX_URL = 2000

# Dominio -> nome mostrato. Sottodomini compresi (m.youtube.com, vm.tiktok.com).
SOCIAL_SITES = {
    "instagram.com": "Instagram",
    "tiktok.com": "TikTok",
    "youtube.com": "YouTube",
    "youtu.be": "YouTube",
    "facebook.com": "Facebook",
    "fb.watch": "Facebook",
}
# Parametri che servono solo a tracciare chi ha condiviso: via, cosi' lo
# stesso reel mandato due volte ha lo stesso link.
TRACKING_PARAMS = {
    "igsh",
    "igshid",
    "fbclid",
    "gclid",
    "si",
    "feature",
    "mibextid",
    "ref",
    "ref_src",
    "is_from_webapp",
    "sender_device",
    "share_app_id",
    "_r",
    "_t",
}
URL_IN_TEXT = re.compile(r"https?://[^\s<>\"'«»]+", re.IGNORECASE)


class LinkError(Exception):
    """Errore da mostrare all'utente cosi' com'e'."""


@dataclass
class LinkContent:
    """Quello che si e' letto dietro un link."""

    url: str
    site: str
    title: str = ""
    author: str = ""
    description: str = ""
    # Testo della pagina o ricetta JSON-LD gia' messa in chiaro.
    text: str = ""
    image_url: str = ""
    # Il video ha una traccia solo audio da scaricare (``download_audio``).
    can_listen: bool = False
    # La pagina dichiara una ricetta in JSON-LD: dati gia' strutturati.
    structured: bool = False
    notes: list[str] = field(default_factory=list)

    def as_text(self) -> str:
        lines = [f"Link: {self.url}", f"Sito: {self.site}"]
        if self.author:
            lines.append(f"Autore: {self.author}")
        if self.title:
            lines.append(f"Titolo: {self.title}")
        if self.description:
            lines += ["Descrizione:", self.description]
        if self.text:
            lines += ["Contenuto:", self.text]
        return "\n".join(lines)[: MAX_TEXT + 2000]

    def summary(self) -> dict:
        """Per la pagina di revisione: da dove viene la ricetta."""
        return {
            "url": self.url,
            "site": self.site,
            "title": self.title[:200],
            "author": self.author[:100],
        }


# ------------------------------------------------------------ link puliti --


def find_url(text: str) -> str:
    """Il primo link in un testo condiviso ("Guarda questo reel https://...")."""
    match = URL_IN_TEXT.search(text or "")
    return match.group(0).rstrip(".,;:!?)]}") if match else ""


def social_site(url: str) -> str:
    """Il nome del social del link, o "" per un sito qualsiasi."""
    host = (urlsplit(url).hostname or "").lower()
    for domain, name in SOCIAL_SITES.items():
        if host == domain or host.endswith(f".{domain}"):
            return name
    return ""


def clean_url(url: str) -> str:
    """Il link senza tracciamento ne' ancora: per salvarlo e riconoscerlo.

    Per i social la query non serve mai, tranne il ``v`` dei video YouTube.
    """
    url = url.strip()
    parts = urlsplit(url)
    if parts.scheme.lower() not in ("http", "https") or not parts.hostname:
        raise LinkError(_("Il link deve iniziare con http:// o https://."))
    if len(url) > MAX_URL:
        raise LinkError(_("Il link è troppo lungo."))
    query = parse_qsl(parts.query, keep_blank_values=False)
    if social_site(url):
        query = [(key, value) for key, value in query if key == "v"]
    else:
        query = [
            (key, value)
            for key, value in query
            if key.lower() not in TRACKING_PARAMS and not key.lower().startswith("utm_")
        ]
    path = parts.path
    if social_site(url) and path.endswith("/") and len(path) > 1:
        path = path.rstrip("/")
    return urlunsplit((parts.scheme.lower(), parts.netloc.lower(), path, urlencode(query), ""))


# ------------------------------------------------------------------ rete --


def _public_ip(host: str, port: int) -> str:
    """Il primo IP pubblico di ``host``; errore se uno qualsiasi non lo e'."""
    try:
        infos = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    except (socket.gaierror, UnicodeError):
        raise LinkError(_("Non trovo il sito del link.")) from None
    addresses = []
    for info in infos:
        address = ipaddress.ip_address(info[4][0])
        if isinstance(address, ipaddress.IPv6Address) and address.ipv4_mapped:
            address = address.ipv4_mapped
        # is_global esclude privati, loopback, link-local, CGNAT, riservati.
        if not address.is_global or address.is_multicast:
            raise LinkError(_("Questo link punta a un indirizzo non pubblico."))
        addresses.append(str(address))
    if not addresses:
        raise LinkError(_("Non trovo il sito del link."))
    return addresses[0]


@dataclass
class Fetched:
    url: str
    content_type: str
    body: bytes


def _get(url: str, max_bytes: int, agent: str) -> httpx.Response | Fetched:
    """Una sola richiesta, collegata all'IP controllato. Redirect restituiti."""
    parts = urlsplit(url)
    if parts.scheme not in ("http", "https") or not parts.hostname:
        raise LinkError(_("Il link deve iniziare con http:// o https://."))
    if parts.username or parts.password:
        raise LinkError(_("Il link non può contenere credenziali."))
    port = parts.port or (443 if parts.scheme == "https" else 80)
    if port not in (80, 443):
        raise LinkError(_("Il link usa una porta non ammessa."))

    host = parts.hostname
    ip = _public_ip(host, port)
    ip_host = f"[{ip}]" if ":" in ip else ip
    target = parts._replace(netloc=f"{ip_host}:{port}").geturl()
    headers = {
        "Host": parts.netloc.rsplit("@", 1)[-1],
        "User-Agent": agent,
        "Accept": "text/html,application/xhtml+xml,image/avif,image/webp,image/*,*/*;q=0.8",
        "Accept-Language": "it-IT,it;q=0.9,en;q=0.8",
    }
    timeout = httpx.Timeout(FETCH_TIMEOUT, connect=5.0)
    try:
        with httpx.Client(timeout=timeout, follow_redirects=False) as client:
            request = client.build_request(
                "GET", target, headers=headers, extensions={"sni_hostname": host}
            )
            response = client.send(request, stream=True)
            try:
                if response.is_redirect:
                    response.read()
                    return response
                if response.status_code >= 400:
                    raise LinkError(
                        _("Il sito non si lascia leggere (errore %s).") % response.status_code
                    )
                body = bytearray()
                for chunk in response.iter_bytes():
                    body.extend(chunk)
                    if len(body) > max_bytes:
                        raise LinkError(_("La pagina del link è troppo grande."))
                content_type = response.headers.get("content-type", "").split(";")[0]
                return Fetched(url, content_type.strip().lower(), bytes(body))
            finally:
                response.close()
    except httpx.TimeoutException:
        raise LinkError(_("Il sito del link non risponde.")) from None
    except httpx.HTTPError:
        raise LinkError(_("Non riesco a leggere il link.")) from None


def fetch(url: str, max_bytes: int = MAX_HTML_BYTES, agent: str = BROWSER_AGENT) -> Fetched:
    """GET con i redirect seguiti a mano, ognuno ricontrollato."""
    for _hop in range(MAX_REDIRECTS + 1):
        result = _get(url, max_bytes, agent)
        if isinstance(result, Fetched):
            return result
        location = result.headers.get("location")
        if not location:
            raise LinkError(_("Non riesco a leggere il link."))
        url = urljoin(url, location)
    raise LinkError(_("Il link rimanda troppe volte altrove."))


def fetch_image(url: str) -> bytes | None:
    """La copertina del reel o la foto della ricetta; None se non arriva."""
    if not url:
        return None
    try:
        fetched = fetch(url, MAX_IMAGE_BYTES)
    except LinkError:
        return None
    return fetched.body if fetched.content_type.startswith("image/") else None


# ---------------------------------------------------------------- pagine --


class _PageParser(HTMLParser):
    """Meta, JSON-LD, titolo e testo visibile di una pagina."""

    SKIPPED = {"script", "style", "noscript", "svg", "template", "head", "nav", "footer"}

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.meta: dict[str, str] = {}
        self.json_ld: list[str] = []
        self.title = ""
        self._json_ld: list[str] | None = None
        self._in_title = False
        self._skip = 0
        self._text: list[str] = []
        self._size = 0

    def handle_starttag(self, tag, attrs):
        values = {key.lower(): (value or "") for key, value in attrs}
        if tag in self.SKIPPED:
            self._skip += 1
        if tag == "meta":
            key = (values.get("property") or values.get("name") or "").lower()
            content = values.get("content", "").strip()
            if key and content:
                self.meta.setdefault(key, content)
        elif tag == "script" and values.get("type", "").lower() == "application/ld+json":
            self._json_ld = []
        elif tag == "title":
            self._in_title = True
        elif tag in ("p", "li", "br", "h1", "h2", "h3", "div", "tr"):
            self._text.append("\n")

    def handle_endtag(self, tag):
        if tag == "script" and self._json_ld is not None:
            self.json_ld.append("".join(self._json_ld))
            self._json_ld = None
        if tag in self.SKIPPED and self._skip:
            self._skip -= 1
        if tag == "title":
            self._in_title = False

    def handle_data(self, data):
        if self._json_ld is not None:
            self._json_ld.append(data)
        if self._in_title:
            self.title += data
        if not self._skip and self._size < MAX_TEXT:
            text = " ".join(data.split())
            if text:
                self._text.append(text + " ")
                self._size += len(text) + 1

    @property
    def text(self) -> str:
        joined = "".join(self._text)
        lines = [" ".join(line.split()) for line in joined.split("\n")]
        return "\n".join(line for line in lines if line)[:MAX_TEXT]


def _types(node: dict) -> list:
    kind = node.get("@type")
    return kind if isinstance(kind, list) else [kind]


def find_recipe(blobs: list[str]) -> dict | None:
    """Il primo ``Recipe`` dichiarato nel JSON-LD della pagina (anche in @graph)."""

    def walk(node):
        if isinstance(node, dict):
            if "Recipe" in _types(node):
                return node
            for value in node.values():
                if (found := walk(value)) is not None:
                    return found
        elif isinstance(node, list):
            for value in node:
                if (found := walk(value)) is not None:
                    return found
        return None

    for blob in blobs:
        try:
            found = walk(json.loads(blob))
        except ValueError:
            continue
        if found is not None:
            return found
    return None


def _plain(value) -> str:
    if isinstance(value, str):
        return " ".join(value.split())
    if isinstance(value, (int, float)):
        return str(value)
    if isinstance(value, list):
        return ", ".join(part for part in (_plain(item) for item in value) if part)
    if isinstance(value, dict):
        return _plain(value.get("text") or value.get("name") or "")
    return ""


def _instructions(value) -> list[str]:
    """Passi da stringhe, HowToStep e HowToSection (con i passi dentro)."""
    if isinstance(value, str):
        return [line for line in (" ".join(part.split()) for part in value.split("\n")) if line]
    if isinstance(value, list):
        return [step for item in value for step in _instructions(item)]
    if isinstance(value, dict):
        if "HowToSection" in _types(value):
            name = _plain(value.get("name"))
            steps = _instructions(value.get("itemListElement", []))
            return [f"[{name}]", *steps] if name else steps
        text = _plain(value.get("text") or value.get("name"))
        return [text] if text else []
    return []


def recipe_text(recipe: dict) -> str:
    """Una ricetta JSON-LD scritta in chiaro per l'AI (che la porta nel nostro schema)."""
    lines = [f"Nome: {_plain(recipe.get('name'))}"]
    for key, label in (
        ("description", "Descrizione"),
        ("recipeYield", "Porzioni"),
        ("prepTime", "Preparazione (ISO 8601)"),
        ("cookTime", "Cottura (ISO 8601)"),
        ("totalTime", "Tempo totale (ISO 8601)"),
        ("recipeCategory", "Categoria"),
        ("recipeCuisine", "Cucina"),
        ("keywords", "Parole chiave"),
    ):
        if value := _plain(recipe.get(key)):
            lines.append(f"{label}: {value}")
    ingredients = recipe.get("recipeIngredient") or recipe.get("ingredients") or []
    if isinstance(ingredients, str):
        ingredients = [ingredients]
    lines.append("Ingredienti:")
    lines += [f"- {_plain(item)}" for item in ingredients if _plain(item)]
    lines.append("Procedimento:")
    lines += [
        f"{index}. {step}"
        for index, step in enumerate(_instructions(recipe.get("recipeInstructions")), 1)
    ]
    if isinstance(nutrition := recipe.get("nutrition"), dict):
        values = ", ".join(
            f"{key}: {_plain(value)}"
            for key, value in nutrition.items()
            if not key.startswith("@") and _plain(value)
        )
        if values:
            lines.append(f"Valori nutrizionali (a porzione): {values}")
    return "\n".join(lines)[:MAX_TEXT]


def _image_of(recipe: dict | None, meta: dict) -> str:
    if recipe:
        image = recipe.get("image")
        for item in image if isinstance(image, list) else [image]:
            if isinstance(item, str) and item:
                return item
            if isinstance(item, dict) and isinstance(item.get("url"), str):
                return item["url"]
    return meta.get("og:image:secure_url") or meta.get("og:image") or meta.get("twitter:image", "")


def read_page(url: str, site: str, agent: str = BROWSER_AGENT) -> LinkContent:
    fetched = fetch(url, agent=agent)
    if fetched.content_type and "html" not in fetched.content_type:
        raise LinkError(_("Il link non è una pagina web."))
    parser = _PageParser()
    parser.feed(fetched.body.decode("utf-8", errors="replace"))
    meta = parser.meta
    recipe = find_recipe(parser.json_ld)
    image = _image_of(recipe, meta)
    content = LinkContent(
        url=url,
        site=site,
        title=_plain(meta.get("og:title") or parser.title)[:300],
        description=(meta.get("og:description") or meta.get("description") or "").strip(),
        text=recipe_text(recipe) if recipe else parser.text,
        image_url=urljoin(fetched.url, image) if image else "",
        structured=recipe is not None,
    )
    if social_site(url):
        # Dietro il login il testo della pagina e' solo "Accedi": conta la descrizione.
        content.text = ""
    return content


# ---------------------------------------------------------------- social --


def _ydl_options(**extra) -> dict:
    options = {
        "quiet": True,
        "no_warnings": True,
        "noprogress": True,
        "noplaylist": True,
        "socket_timeout": FETCH_TIMEOUT,
        "retries": 1,
        # Niente cache su disco fra un lavoro e l'altro.
        "cachedir": False,
        **extra,
    }
    if settings.LINK_COOKIES_FILE:
        options["cookiefile"] = settings.LINK_COOKIES_FILE
    return options


def _audio_only(info: dict) -> bool:
    duration = info.get("duration") or 0
    if duration and duration > settings.LINK_MAX_AUDIO_SECONDS:
        return False
    return any(
        item.get("vcodec") == "none" and item.get("acodec") not in (None, "none")
        for item in info.get("formats") or []
    )


def read_social(url: str, site: str) -> LinkContent:
    """Descrizione, autore e copertina di un reel o video, senza scaricarlo."""
    import yt_dlp

    try:
        with yt_dlp.YoutubeDL(_ydl_options(skip_download=True)) as ydl:
            info = ydl.extract_info(url, download=False) or {}
    except Exception as exc:  # yt-dlp solleva di tutto: login, post senza video, rete
        logger.info("yt-dlp non legge %s: %s", site, exc)
        return read_page(url, site, agent=PREVIEW_AGENT)
    if info.get("_type") == "playlist":
        # Un carosello di Instagram: la descrizione e' del post, i video dentro.
        entries = [entry for entry in info.get("entries") or [] if entry]
        first = entries[0] if entries else {}
        info = {**first, **{key: value for key, value in info.items() if value}}
    content = LinkContent(
        url=url,
        site=site,
        title=_plain(info.get("title"))[:300],
        author=_plain(info.get("uploader") or info.get("channel"))[:100],
        description=(info.get("description") or "").strip(),
        image_url=info.get("thumbnail") or "",
        can_listen=_audio_only(info),
    )
    if not content.description:
        # Qualche volta yt-dlp non porta la descrizione: c'e' nell'anteprima.
        try:
            preview = read_page(url, site, agent=PREVIEW_AGENT)
        except LinkError:
            preview = None
        if preview:
            content.description = preview.description
            content.image_url = content.image_url or preview.image_url
    return content


def read_link(url: str) -> LinkContent:
    """Cosa c'e' dietro il link (gia' pulito con ``clean_url``)."""
    site = social_site(url)
    if site:
        return read_social(url, site)
    host = (urlsplit(url).hostname or "").removeprefix("www.")
    return read_page(url, host)


class AudioUnavailable(LinkError):
    pass


def download_audio(url: str) -> tuple[bytes, str]:
    """La sola traccia audio del video, per farla ascoltare all'AI.

    Niente ffmpeg: si prende un formato gia' solo audio (Instagram, YouTube e
    Facebook ce l'hanno; i TikTok di solito no, e allora non si puo').
    """
    import yt_dlp

    from apps.jobs.files import sniff_audio

    with tempfile.TemporaryDirectory() as folder:
        options = _ydl_options(
            format="bestaudio[ext=m4a]/bestaudio[acodec^=mp4a]/bestaudio[vcodec=none]",
            outtmpl=f"{folder}/audio.%(ext)s",
            max_filesize=settings.JOB_MAX_AUDIO_BYTES,
        )
        try:
            with yt_dlp.YoutubeDL(options) as ydl:
                ydl.extract_info(url, download=True)
        except Exception as exc:
            logger.info("yt-dlp non scarica l'audio: %s", exc)
            raise AudioUnavailable(_("Non riesco a prendere l'audio di questo video.")) from None
        files = [path for path in Path(folder).iterdir() if path.name.startswith("audio.")]
        if not files:
            raise AudioUnavailable(_("L'audio di questo video è troppo lungo."))
        data = files[0].read_bytes()
    kind = sniff_audio(data[:16])
    if kind is None:
        raise AudioUnavailable(_("Non riesco a prendere l'audio di questo video."))
    return data, kind
