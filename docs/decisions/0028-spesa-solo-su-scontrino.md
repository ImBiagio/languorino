# 0028 — La spesa solo su Scontrino, anche da sola prima del piano

Le liste della spesa di Languorino (ADR 0008), i ricorrenti (ADR 0024) e la
spesa condivisa (ADR 0025) **non ci sono più**: modelli `ShoppingList`,
`ShoppingItem`, `RecurringItem` tolti (migrazione `shopping/0003`), API
`/api/shopping*` e pagine `/spesa*` tolte (i vecchi link portano al piano),
voce "Spesa" tolta dalla navigazione. Resta l'app `shopping` con il calcolo
del cibo del piano (`aggregate.py`) e l'invio a Scontrino (`scontrino.py`,
ADR 0026), che dal piano si apre con "Manda a Scontrino".

**Invio automatico**: `Profile.scontrino_auto_days` (vuoto = solo a mano,
altrimenti 1–14 giorni; l'app propone 1, 2, 3, 5, 7). Ogni ora
`shopping.tasks.auto_send_plans` manda i piani che cominciano entro quei
giorni e non sono ancora stati mandati, se attivi o nati da una ripetizione
(ADR 0029): una bozza fatta a mano può essere una prova. Dopo il primo invio
i cambi si rimandano da soli come prima. Se Scontrino non è collegato o
l'utente non l'ha mai aperto si riprova al giro dopo.

**Perché:** due liste in due app non si spuntano insieme, e la spesa vera ha
cibo e cose per la casa. ADR 0026 lo prevedeva: quando la spesa passa a
Scontrino la sezione Spesa e i ricorrenti di qui spariscono.

**Costo accettato:**

- Liste e ricorrenti salvati in Languorino si perdono con la migrazione (non
  si portano in Scontrino, dove i ricorrenti sono della casa).
- Senza Scontrino collegato non c'è più modo di fare la spesa da Languorino.
- Chi vede il piano di un altro (ADR 0019) non vede più le sue liste: la
  spesa insieme si fa nella casa su Scontrino.

**Quando rivederla:** se serve fare la spesa senza Scontrino (un'altra app,
un export), o mandarne solo una parte del piano.
