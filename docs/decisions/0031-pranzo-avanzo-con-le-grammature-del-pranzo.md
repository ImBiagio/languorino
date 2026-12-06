# 0031 — Pranzo-avanzo con le grammature del pranzo

Con "la sera cucino anche il pranzo dopo" la cena e il pranzo del giorno dopo
restano **lo stesso piatto** (stessi alimenti, una sola cottura), ma ognuno
ha le **grammature del suo pasto** nel piano alimentare. Supera la regola
"metà opzione del pranzo e metà della cena" dell'aggiornamento 2026-11-16 di
ADR 0007.

- La generazione chiede all'LLM, per ogni cena che fa anche il pranzo,
  `lunch_components` (`MealChoice`): gli stessi alimenti con le grammature del
  pranzo (quelle dell'opzione del pranzo per lo stesso alimento o la sua voce,
  altrimenti l'equivalente dalle sostituzioni). `lunch_quantities` tiene i
  nomi della cena e prende solo le grammature; ciò che manca resta come a
  cena. Senza niente da usare il pranzo copia la cena come prima.
- La cena salva quelle grammature in `PlannedMeal.leftover_components`
  (migrazione `plans.0009`, nullable): servono quando il pranzo cade nella
  settimana dopo, generata a parte.
- Lo stesso piatto si riconosce dagli alimenti, non dalle grammature
  (`dish_signature`, `same_dish`, `dishKey` nel frontend): ricetta approvata,
  idee scritte e "Cambia gli alimenti" valgono per tutti e due i pasti.
- "Cambia gli alimenti" su un pasto del piatto (`dish_quantities`): un
  alimento rimasto uguale tiene la grammatura dell'altro pasto, uno cambiato
  di grammatura cambia in proporzione, uno nuovo prende quella scritta.
- "Cosa cucini" somma le grammature di ogni pasto per le sue porzioni.

**Perché:** l'utente ha grammature diverse a pranzo e a cena e con la "metà e
metà" mangiava la stessa quantità in tutti e due i pasti. Scartato il calcolo
nel codice dalle tabelle del nutrizionista: quando a pranzo l'alimento non
c'è servono le sostituzioni, e l'LLM le applica già per comporre la cena.

**Costo accettato:** le grammature del pranzo le scrive l'LLM (il codice tiene
solo i nomi allineati); i piani già generati restano com'erano finché non si
rifanno.

**Quando rivederla:** se l'LLM sbaglia spesso le grammature del pranzo,
calcolarle nel codice con `_swap_groups` sulle opzioni del pranzo.
