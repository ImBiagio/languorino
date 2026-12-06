# 0030 — Pasto libero

Un pasto del piano si può segnare come **pasto libero**
(`PlannedMeal.free`, migrazione `plans.0008`): dal dialog del pasto
("Pasto libero"), si torna indietro con "Torna al piano". Il pasto libero:

- esce dalla spesa e quindi da Scontrino (`shopping/aggregate.plan_meals`
  filtra `free=False`; il rinvio parte dal segnale su `PlannedMeal`, ADR 0026);
- non conta nelle frequenze della settimana e non compare in "Cosa cucini" né
  in "Oggi prepari anche";
- nella chat "Chiedi a Languorino" è "pasto libero, fuori dal piano";
- tiene alimenti, suggerimenti e ricetta approvata, così "Torna al piano" lo
  rimette com'era senza rigenerare niente.

Vale per ogni pasto: all'inizio solo pranzo e cena, dal 2026-12-06 (su
richiesta dell'utente) anche colazione e spuntini, che si mangiano fuori come
gli altri (un cornetto al bar). Nei piani di prima, fatti di sole ricette, togliere la ricetta
non si chiama più "Pasto libero" ma "Togli la ricetta" (nota "Nessuna ricetta.").

**Perché:** si mangia fuori (ristorante, da amici) e il piano deve saperlo per
non comprare cibo che non si cucina. Svuotare il pasto (togliere gli alimenti)
non bastava: gli alimenti non si possono togliere tutti (400) e tornare
indietro voleva dire riscriverli a mano.

**Costo accettato:** il pranzo-avanzo di una cena libera resta nel piano (si
cucina comunque la sera prima): l'utente lo fa libero a parte se serve. "Rifai
da capo" ricrea i pasti e perde i pasti liberi. Le frequenze non si
ricalcolano sugli altri pasti: il pasto libero toglie e basta.

**Quando rivederla:** se servono pasti liberi decisi già alla creazione del
piano (es. "il sabato sera sempre fuori"), da passare alla generazione perché
non li componga affatto.
