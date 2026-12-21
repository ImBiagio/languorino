# 0035 — Piano "spesa e meal prep" e strumenti in cucina

La preparazione ha due modi (`MealPlan.settings["style"]`, `PlanStyle`):
**pasto per pasto** (com'era, ADR 0023) e **spesa e meal prep**. Il secondo non
dice cosa si mangia a ogni pasto: per ogni sessione di cucina (`PrepSession`)
le preparazioni di base (`Preparation`: "riso integrale lessato", "ceci in
friggitrice") con le grammature a porzione, quante porzioni ne servono, gli
strumenti, il metodo, quanti giorni reggono e qualche idea per comporre i
pasti; colazioni e spuntini diventano le "scorte" della settimana. La spesa
(l'invio a Scontrino, la nuova anteprima `GET /api/plans/<id>/shopping` e il
cibo che Scontrino legge da `GET /api/suite/plans`, ADR 0033) somma le
preparazioni: grammatura x porzioni x persone (`aggregate.preparation_lines`).
Il codice è in `apps/plans/batch.py`.

Gli **strumenti in cucina** (`KitchenTool`: fornelli, forno, friggitrice ad
aria, microonde, pentola a pressione, robot, vaporiera, slow cooker, piastra,
frullatore) stanno nelle scelte del piano (`settings["tools"]`) e l'ultima
scelta si ricorda nel profilo (`Profile.kitchen_tools`, null = mai scelti:
fornelli e forno). Vanno nei prompt della settimana, del modo spesa e meal
prep, delle idee scritte per intero e di "Cosa cucino oggi", con la regola di
adattare le ricette a quello che c'è (friggitrice al posto del forno, legumi
secchi in pentola a pressione).

La creazione del piano diventa **a passi** (piano e modo, quando, a tavola,
in cucina, preferenze, riepilogo) invece di una pagina sola.

**Perché:** chi fa meal prep (la sera prima o in due-tre sessioni a
settimana) non vuole un menu pasto per pasto ma una spesa unica e cosa
cucinare in ogni sessione. Il piano alimentare resta il riferimento: le
grammature a porzione sono quelle del piano (`slot_portions` quando la
preparazione è per un solo pasto), le frequenze si contano sulle porzioni,
allergie e alimenti da evitare li toglie il codice (`Guard`), come nel piano
pasto per pasto. Le sessioni le calcola il codice da `schedule` (anche a
cavallo di due settimane: la domenica cucina per lunedì e martedì); il
modello sceglie solo le preparazioni. Scartato: generare i pasti uno per uno
e poi raggrupparli, che costava di più e dava comunque un menu rigido.
Gli strumenti stanno nel piano e non solo nel profilo perché si scelgono lì,
mentre si decide come cucinare; il profilo li ricorda per non richiederli.
La pagina unica della creazione era diventata lunga (dieci sezioni): a passi
ogni schermata ha poche scelte, coi default, e il riepilogo le mostra tutte.

**Costo accettato:** niente seconda chiamata di correzione come nel pasto per
pasto: frequenze e proteine che non bastano restano come numero rosso nel
contatore della settimana e come nota sulla sessione. Le preparazioni non si
modificano a mano (si spuntano o si tolgono); per cambiarle si rifà il piano.
"Cucino al momento" non si può scegliere col modo spesa e meal prep, che vuole
almeno il pranzo o la cena. Stessa funzione AI della preparazione
(`plan_week`, grande), una chiamata per settimana.

**Quando rivederla:** se si vuole cambiare una preparazione come si cambia un
pasto (alimenti e grammature), o se il contatore delle frequenze in rosso
diventa frequente: allora una chiamata di correzione come in ADR 0023.
