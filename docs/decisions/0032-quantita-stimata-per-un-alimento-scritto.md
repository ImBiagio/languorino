# 0032 — Quantità stimata per un alimento scritto a mano

In "Cambia gli alimenti", quando si scrive un alimento (al posto di un altro o
in una riga nuova), la quantità si riempie da sola appena si smette di
scrivere (700 ms), con `POST /api/plans/{id}/meals/{meal_id}/estimate`
(`plans/estimate.py`). L'ordine è questo:

1. Gli equivalenti dell'alimento che la riga sostituisce, in proporzione. È lo
   stesso conto dei chip "Al suo posto": pasta 90 g → riso 90 g, metà manzo
   → metà parmigiano.
2. La porzione intera della sua voce nel piano per quel pasto: farro a cena
   50 g, orata a pranzo 210 g, uova 3 pz.
3. Se il piano non lo nomina, una stima dell'AI a parità di apporto con
   l'alimento sostituito (funzione piccola `food_quantity` sul listino di
   cornhub, paga la chiave di casa). Sotto la riga si legge "Stima dell'AI,
   non del nutrizionista" con il conto in una frase.

Sotto la riga si vede sempre da dove viene la quantità. Se non arriva niente
(AI spenta o che non risponde) la riga dice di controllarla a mano. Un
alimento che non puoi mangiare lo segnala subito, prima del salvataggio.
Una quantità o un'unità scritte a mano, o un chip, valgono come decise e
non si stimano più.

**Perché:** l'utente vuole cambiare gli alimenti che non gli piacciono o che
quel giorno non vuole, con le quantità prese dal piano. I chip coprivano solo
gli alimenti delle tabelle e un nome scritto a mano restava con la quantità
di prima (3 pz di uova diventavano "3 pz di seitan"). Le quantità del piano le
calcola il codice, come per i chip (ADR 0023, 0031). Un modello sbaglia le
proporzioni, quindi l'AI serve solo per ciò che il piano non dice, e lo dice.

**Costo accettato:** una chiamata AI piccola per ogni alimento fuori dal piano
scritto a mano. Il gruppo "legumi" del codice comprende tofu e tempeh, quindi
prendono la grammatura dei legumi cotti senza passare dall'AI. La funzione va
registrata su cornhub e quindi deployata anche lì: finché cornhub non la
conosce, la stima dell'AI non arriva e resta l'avviso.

**Quando rivederla:** se le stime dell'AI risultano spesso lontane da quelle
del nutrizionista, o se le chiamate diventano troppe (allora meglio una
tabella di equivalenze nutrizionali nel codice).
