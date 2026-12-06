# 0031 — Grammature per pasto calcolate dal codice

Con "la sera cucino anche il pranzo dopo" la cena e il pranzo del giorno dopo
restano **lo stesso piatto** (stessi alimenti, una sola cottura), ma ognuno
ha le **grammature del suo pasto** nel piano alimentare. Le grammature non le
decide più l'LLM: le calcola il codice dalle tabelle del piano
(`plans/nutritionist.py`). Supera la regola "metà opzione del pranzo e metà
della cena" dell'aggiornamento 2026-11-16 di ADR 0007.

- **Ogni pasto composto** (`Week.take`, anche quelli ripresi da `fill`) passa
  da `slot_portions`: per ogni voce del piano (proteine, cereali, pane...) gli
  alimenti del pasto fanno una porzione intera di quel pasto; se l'LLM se ne
  discosta oltre il 15% il codice li riporta in proporzione. Due alimenti
  della stessa voce si dividono la porzione. Verdura, olio e cibi a volontà
  restano come sono.
- **Il pranzo-avanzo** (`Week.lunch_of`, `slot_quantities`) prende gli alimenti
  della cena e li porta alle grammature del pranzo: dall'alimento stesso
  nelle tabelle di tutti e due i pasti (manzo 230 g a cena, 160 g a pranzo),
  poi dalla sua voce, poi da un altro alimento della voce che c'è anche a
  pranzo (il pane a pranzo non c'è: i cereali sono 50 g a cena e 90 g a
  pranzo, quindi 60 g di pane diventano 108 g). Vale anche per il pranzo della
  settimana dopo, calcolato dalla cena salvata.
- Un alimento cotto prende la voce dei cotti ("ceci lessati" → "Legumi secchi,
  bolliti e scolati" 170 g, non "Legumi secchi" 60 g): `is_cooked` in
  `_swap_groups`, che vale anche per le sostituzioni mostrate.
- Lo stesso piatto si riconosce dagli alimenti, non dalle grammature
  (`dish_signature`, `same_dish`, `dishKey` nel frontend): ricetta approvata,
  idee scritte e "Cambia gli alimenti" valgono per tutti e due i pasti.
- "Cambia gli alimenti" su un pasto del piatto (`dish_quantities`): un
  alimento rimasto uguale tiene la grammatura dell'altro pasto, uno cambiato
  di grammatura cambia in proporzione, uno nuovo prende quella scritta.
- "Cosa cucini" somma le grammature di ogni pasto per le sue porzioni.

**Storia:** la prima versione (stesso giorno, `b5422b6`) chiedeva all'LLM le
grammature del pranzo (`lunch_components`, salvate in
`PlannedMeal.leftover_components`, migrazione `plans.0009`). Sul primo piano
vero in produzione l'LLM non le ha mai date e ha messo a cena il manzo del
pranzo (160 g invece di 230): pranzo e cena uguali. Tolto il campo
(migrazione `plans.0010`) e passati al calcolo nel codice.

**Perché:** l'utente ha grammature diverse a pranzo e a cena; le tabelle del
piano le hanno già entrambe, e il codice le applica sempre uguali, l'LLM no.

**Costo accettato:** un alimento che le tabelle non nominano né per sé né per
gruppo resta con la grammatura dell'LLM; un legume senza "lessato" o simili
nel nome vale come secco. I piani già generati restano come sono finché non
si rifanno.

**Quando rivederla:** se un piano scrive le voci in modo che il codice non le
riconosca (nessuna tabella di sostituzioni, unità diverse fra pranzo e cena).
