# 0034 — Ricette da un link (reel, TikTok, siti) e filtri del ricettario

Una ricetta si manda a Languorino da qualunque app: dal tasto **Condividi** di
Instagram, TikTok, YouTube o di un sito. Su Android la PWA installata è una
destinazione di condivisione (`share_target` nel `site.webmanifest`, GET su
`/condividi?title&text&url`); su iPhone, dove le PWA non lo sono, un Comando
("Comandi" di iOS) apre `/condividi?url=<link>`. La pagina `/condividi`
manda subito il link a `POST /api/recipes/import-link` e apre la revisione
come per gli altri import (job `import_recipes` con `input.url`/`input.text`).

Come si legge il link (`apps/recipes/links.py`):

1. **Social** (Instagram, TikTok, YouTube, Facebook): `yt-dlp` legge
   didascalia, autore e copertina senza scaricare il video; se non ci riesce,
   la pagina con lo user agent delle anteprime (`og:` tag).
2. **Siti di ricette**: lo `schema.org/Recipe` in JSON-LD, altrimenti il testo
   della pagina. Fetch protetto da SSRF (solo IP pubblici, redirect
   ricontrollati), come in regalino.
3. L'AI (funzione **piccola** `import_recipe_link`) scrive la bozza da
   didascalia/pagina, deducendo i passaggi se il post li racconta a metà.
4. Se la didascalia non ha la ricetta, **"Ascolta il video"**: `yt-dlp`
   scarica solo l'audio (m4a, niente ffmpeg, max `LINK_MAX_AUDIO_SECONDS`) e
   l'AI lo ascolta (funzione **grande** `import_recipe_reel`, paga la chiave
   dell'utente, con `<AiCost>` accanto al bottone).

La ricetta salvata ha `source = link`, `source_url` (normalizzato senza
parametri di tracciamento) e la copertina del post. Lo stesso link due volte
risponde 409 con la ricetta che c'è già, salvo `force`.

Insieme, il ricettario si organizza: `Recipe.course` (portata, una sola, tra
13 fisse, dedotta dall'AI negli import e dai tag nelle ricette vecchie con la
migrazione 0015), `Recipe.favorite`, e filtri nella query della lista
(`course`, `source`, `favorite`, `meal_prep`, `safe`, `ordering`) con i
conteggi da `GET /api/recipes/facets`. Nel frontend i filtri stanno
nell'URL (`?portata=primi&preferite=1`), così si tornano a trovare con il
tasto indietro e si condividono.

**Perché:** l'utente trova le ricette sui reel e le perdeva nei salvati di
Instagram. Le API ufficiali di Instagram e TikTok non danno didascalie di
post altrui; scaricare e mandare il video intero all'AI costerebbe molto e
richiederebbe ffmpeg. La didascalia basta quasi sempre, l'audio copre il
resto. La portata come campo (e non come tag) serve perché è una sola per
ricetta e ha un elenco fisso da filtrare in un tocco; i tag restano liberi.

**Costo accettato:** `yt-dlp` dipende da come Instagram e TikTok servono le
pagine e va aggiornato spesso (si ricostruisce l'immagine backend); senza
login alcuni reel non si leggono (per quel caso `LINK_COOKIES_FILE`). Senza
ffmpeg i TikTok che hanno solo video+audio insieme non si ascoltano. Il
Comando di iOS va creato a mano una volta (istruzioni in "Nuova ricetta" →
"Da un link"). Le ricette vecchie senza un tag riconoscibile restano "Senza
portata" finché non si modificano.

**Quando rivederla:** se yt-dlp smette di leggere i reel in modo stabile, o se
cornhub accetta i video (allora si possono mandare anche le immagini del
video all'AI); se l'app diventa nativa (vera share extension su iOS).
