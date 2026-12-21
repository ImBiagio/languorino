# 0033 — Scontrino legge il piano per prevedere la spesa

Scontrino prevede quando finisce la spesa e prepara la lista (ADR 0014 di
Scontrino): per farlo legge il piano da qui con due rotte da server a server,
in `apps/shopping/suite.py`:

- `GET /api/suite/plans?from=AAAA-MM-GG&days=N` (permesso `plans:read`, al
  massimo 31 giorni): i piani dell'utente che toccano quei giorni (attivi, o
  bozze nate da una ripetizione, ADR 0029, come per l'invio automatico),
  ognuno con etichetta, date e `sent` (già mandato a Scontrino); i pasti
  giorno per giorno (`slot`, `label`: la ricetta o il pasto, senza i pasti
  liberi) e il cibo da comprare in quei giorni, sommato come nell'invio
  (`build_items`, senza basilari), con il piano da cui viene;
- `POST /api/suite/plans/{id}/send` (permesso `plans:send`): manda il cibo
  del piano nella lista, come "Manda a Scontrino" (`scontrino.push_plan`,
  ADR 0026); da lì i cambi si rimandano da soli.

Autenticazione come nell'altro verso: un **token d'app** di cornhub (coppia
`scontrino → languorino` in `APP_LINKS` di cornhub), verificato con le JWKS
(`aud` = `languorino`, `azp` in `SUITE_APPS_ALLOWED`, `token_use` = `app`,
vita di 10 minuti al massimo, permesso della rotta). Il token di sessione
dell'app non apre queste rotte; chi non ha mai aperto Languorino riceve 409.
In produzione il backend ha l'alias `languorino-backend` sulla rete `cornhub`.

**Perché:** sapere cosa si mangia nei prossimi giorni e se un piano nuovo
comincia è quello che serve per dire quando rifare la spesa, e lo sa solo
Languorino. Esporre i pasti e il cibo già sommato (e non le ricette intere)
dà a Scontrino quanto basta senza duplicare il calcolo della spesa; mandare
il piano su richiesta tiene il cibo con le sue quantità e la sua fonte invece
di farlo riscrivere a Scontrino.

**Costo accettato:**

- Un'altra app legge i pasti dell'utente: solo con un token d'app firmato da
  cornhub e solo se l'utente ha aperto tutte e due le app.
- `send` da Scontrino manda anche un piano che l'utente non avrebbe ancora
  mandato a mano (Scontrino lo chiede solo il giorno prima della spesa).

**Quando rivederla:** se Scontrino deve leggere altro (dispensa, ricette), o
se un'altra app della suite vuole il piano (allora un permesso suo in cornhub).
