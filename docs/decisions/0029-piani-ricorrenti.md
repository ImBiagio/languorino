# 0029 — Piani ricorrenti

Un piano si può ripetere ogni 1–8 settimane (`MealPlan.repeat_weeks`): dal
form "Nuova preparazione" (`repeat_weeks` in `POST /api/plans`) o dal piano
("Ripeti il piano", `PATCH /api/plans/{id}`). Ogni ora
`plans.tasks.repeat_plans` (`plans/repeat.py`):

- crea il piano che segue, con le stesse `settings` (pasti, porzioni, prep,
  fonti, piano alimentare), la stessa durata e la lingua, che comincia
  `repeat_weeks` settimane dopo l'inizio di quello di prima; lo crea almeno 3
  giorni prima, e comunque un giorno prima dell'invio automatico a Scontrino
  (ADR 0028), e lo mette in generazione come uno nuovo;
- passa la ripetizione al piano nuovo (`repeat_from` punta a quello di prima,
  che perde `repeat_weeks` nella stessa transazione con `select_for_update`):
  la porta sempre l'ultimo della fila, e spegnerla lì la ferma;
- attiva da solo, il giorno in cui comincia, il piano nato per ripetizione
  (archivia quello di prima, come "Attiva").

Solo da piani attivi o in bozza: uno interrotto non si copia (ripreso, la fila
continua). Se il controllo resta fermo per giorni salta i periodi già finiti.
Un piano non si ripete più spesso di quanto dura (`repeat_weeks × 7 ≥ days`):
due piani della stessa fila non si accavallano.

**Perché:** chi segue lo stesso piano settimana dopo settimana rifaceva ogni
volta la procedura con le stesse scelte. Generare qualche giorno prima lascia
il tempo di guardarlo, cambiarlo e mandarlo a Scontrino.

**Costo accettato:**

- Il piano nuovo usa le scelte di quello di prima: se nel frattempo c'è un
  piano alimentare nuovo, va scelto a mano.
- Generarlo spende la chiave AI dell'utente (`plan_week`, grande) senza un
  tocco: se manca la chiave il piano nuovo resta interrotto con il messaggio.
- L'attivazione automatica archivia il piano in uso anche se l'utente non ha
  guardato quello nuovo.

**Quando rivederla:** se serve ripetere con variazioni (altri pasti, altre
porzioni), o se l'attivazione automatica sorprende chi usa più piani insieme.
