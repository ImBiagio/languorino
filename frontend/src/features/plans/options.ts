import { gettext } from '../../lib/i18n'
import type { KitchenTool, PlanStyle, PrepMode } from '../../lib/types'

export const PREP_OPTIONS: { value: PrepMode; label: string; hint: string; icon: string }[] = [
  {
    value: 'none',
    label: gettext('Cucino al momento'),
    hint: gettext('Ogni pasto si prepara il giorno stesso'),
    icon: 'skillet',
  },
  {
    value: 'evening_before',
    label: gettext('La sera cucino anche per il pranzo dopo'),
    hint: gettext('La cena e la schiscetta di domani insieme'),
    icon: 'nights_stay',
  },
  {
    value: 'every_2',
    label: gettext('Cucino ogni 2 giorni'),
    hint: gettext('Una sessione per pranzi e cene di due giorni'),
    icon: 'counter_2',
  },
  {
    value: 'every_3',
    label: gettext('Cucino ogni 3 giorni'),
    hint: gettext('Meno sessioni, ricette che reggono in frigo'),
    icon: 'counter_3',
  },
  {
    value: 'weekend',
    label: gettext('Domenica e mercoledì'),
    hint: gettext('Due sessioni grandi per tutta la settimana'),
    icon: 'weekend',
  },
]

export const MINUTES_OPTIONS = [20, 30, 45, 60, 90, 120]

/** Come si prepara il piano (ADR 0035). */
export const STYLE_OPTIONS: {
  value: PlanStyle
  label: string
  hint: string
  points: string[]
  icon: string
}[] = [
  {
    value: 'meals',
    label: gettext('Pasto per pasto'),
    hint: gettext('Ti dico cosa mangiare a ogni pasto, giorno per giorno'),
    points: [
      gettext('Ingredienti e grammature per ogni pasto'),
      gettext('Ricette suggerite sotto ogni pasto'),
      gettext('La spesa di tutti i pasti'),
    ],
    icon: 'calendar_view_week',
  },
  {
    value: 'batch',
    label: gettext('Spesa e meal prep'),
    hint: gettext('Una spesa unica e poche sessioni in cui cucini le basi da combinare'),
    points: [
      gettext('Cosa cucinare in ogni sessione e in che quantità'),
      gettext('Idee per comporre i pasti con quello che hai pronto'),
      gettext('La spesa ottimizzata per le preparazioni'),
    ],
    icon: 'shopping_basket',
  },
]

/** Gli strumenti in cucina (ADR 0035), nell'ordine del backend. */
export const TOOL_OPTIONS: { value: KitchenTool; label: string; icon: string }[] = [
  { value: 'stove', label: gettext('Fornelli'), icon: 'skillet' },
  { value: 'oven', label: gettext('Forno'), icon: 'oven' },
  { value: 'air_fryer', label: gettext('Friggitrice ad aria'), icon: 'mode_fan' },
  { value: 'microwave', label: gettext('Microonde'), icon: 'microwave' },
  { value: 'pressure_cooker', label: gettext('Pentola a pressione'), icon: 'soup_kitchen' },
  { value: 'food_processor', label: gettext('Robot da cucina'), icon: 'blender' },
  { value: 'steamer', label: gettext('Vaporiera'), icon: 'heat' },
  { value: 'slow_cooker', label: gettext('Slow cooker'), icon: 'timer' },
  { value: 'grill', label: gettext('Piastra o griglia'), icon: 'outdoor_grill' },
  { value: 'blender', label: gettext('Frullatore'), icon: 'blender' },
]
