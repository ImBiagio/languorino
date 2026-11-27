# 0027 — Chiedi a Languorino: impostazioni di risposta, voce, foto e dal vivo con la fotocamera

La chat sul piano (ADR 0016) ha **impostazioni di risposta** salvate nel
profilo (`Profile.ask_settings`, default in `profiles.models.ASK_DEFAULTS`,
validate da `AskSettingsSerializer`): `mode` (`plan` solo il piano, come
prima; `flexible` anche fuori dal piano: ristorante, cibi che non ci sono,
sostituzioni stimate dichiarate come tali), `warn_off_plan` (dice chiaro
quando quello che si racconta è uno sgarro e come rientrare, senza saltare
pasti; di default acceso), `tone` (`friendly`/`direct`), `length`
(`short`/`detailed`) e `read_aloud` (sintesi vocale del browser). Le regole
che cambiano stanno in `plans/ask.py` (`style_rules`), quelle fisse in
`PROMPT`. Con gli sgarri accesi il prompt ha anche i giorni passati della
settimana (`DAYS_BEFORE_WITH_WARNINGS`), per contare le frequenze.

Alla domanda si allegano **una registrazione** (`audio`, WAV dal browser come
l'intervista, ADR 0013: trascritta in `result.heard`) o **una foto**
(`photo`, ridotta come le foto degli import) in multipart su `POST /api/ask`.
Il job le legge e le cancella subito. Funzioni del listino di cornhub, tutte
piccole: `ask_audio`, `ask_photo` (e `ask`/`ask_estimate` senza file). La
stima di riserva sul modello principale con un file usa la stessa funzione.

**Dal vivo** (`POST /api/ask/live`, `plans/ask_live.py`, funzione **grande**
`ask_live`): come l'intervista a voce (ADR 0014) il browser apre Gemini Live
con un token monouso; istruzioni, impostazioni e dati (profilo, piano,
nutrizionista) sono chiusi nel token. Con la fotocamera accesa il browser
manda un fotogramma JPEG al secondo (768 px al massimo, `AskLive.tsx`), con
fotocamera posteriore o frontale. Audio e video insieme la Live API li tiene
2 minuti: con `context_window_compression` a finestra scorrevole la sessione
dura i 15 minuti del token. Niente strumenti: legge e basta. A chiusura le
trascrizioni tornano nella chat, che si può continuare scrivendo.

**Perché:** la chat "solo piano" rispondeva "non c'è nel piano" proprio
quando serviva (a cena fuori, davanti a un'etichetta), e non diceva niente
degli sgarri. Le impostazioni nel profilo valgono su ogni dispositivo e anche
dal vivo. Una sola chiamata con il file (invece di trascrivere prima) tiene la
latenza della chat scritta.

**Costo accettato:**

- In modalità flessibile le grammature fuori tabella sono stime del modello
  (dette come tali), non del nutrizionista.
- Un fotogramma al secondo vede male le cose che si muovono; per un'etichetta
  piccola conviene la foto nella chat.
- La conversazione dal vivo resta solo Gemini e costa sulla chiave
  dell'utente.

**Quando rivederla:** se le stime flessibili sbagliano spesso (allora una
tabella di equivalenze nel codice), o se la Live API toglie il limite dei 2
minuti con il video.
