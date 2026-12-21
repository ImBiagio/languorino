// Etichette e formati del ricettario: unita' al singolare e plurale,
// quantita' leggibili ("1,5 kg", "2 spicchi"), tempi, difficolta', reparti.

import { gettext, intlLocale, ngettext } from '../../lib/i18n'
import type { Category, Course, Difficulty, RecipeSource, Unit } from '../../lib/types'

export const DIFFICULTY_OPTIONS: { value: Difficulty; label: string }[] = [
  { value: 'easy', label: gettext('Facile') },
  { value: 'medium', label: gettext('Media') },
  { value: 'hard', label: gettext('Difficile') },
]

export function difficultyLabel(value: Difficulty): string {
  return DIFFICULTY_OPTIONS.find((option) => option.value === value)?.label ?? value
}

/** Le portate (ADR 0034), nell'ordine di un menu; l'icona per i chip. */
export const COURSE_OPTIONS: { value: Course; label: string; icon: string }[] = [
  { value: 'breakfast', label: gettext('Colazione'), icon: 'free_breakfast' },
  { value: 'starter', label: gettext('Antipasti'), icon: 'tapas' },
  { value: 'first', label: gettext('Primi'), icon: 'ramen_dining' },
  { value: 'main', label: gettext('Secondi'), icon: 'set_meal' },
  { value: 'side', label: gettext('Contorni'), icon: 'eco' },
  { value: 'single', label: gettext('Piatti unici'), icon: 'lunch_dining' },
  { value: 'soup', label: gettext('Zuppe e minestre'), icon: 'soup_kitchen' },
  { value: 'salad', label: gettext('Insalate'), icon: 'nutrition' },
  { value: 'bread', label: gettext('Pane e lievitati'), icon: 'bakery_dining' },
  { value: 'snack', label: gettext('Snack e aperitivo'), icon: 'local_bar' },
  { value: 'sauce', label: gettext('Salse e condimenti'), icon: 'water_drop' },
  { value: 'dessert', label: gettext('Dolci'), icon: 'cake' },
  { value: 'drink', label: gettext('Bevande'), icon: 'local_cafe' },
]

export function courseLabel(value: Course | ''): string {
  return COURSE_OPTIONS.find((option) => option.value === value)?.label ?? gettext('Senza portata')
}

/** Da dove vengono le ricette: il filtro "Provenienza". */
export const SOURCE_OPTIONS: { value: RecipeSource; label: string; icon: string }[] = [
  { value: 'link', label: gettext('Da un link o un reel'), icon: 'link' },
  { value: 'photo', label: gettext('Da foto'), icon: 'photo_camera' },
  { value: 'pdf', label: gettext('Da PDF'), icon: 'picture_as_pdf' },
  { value: 'voice', label: gettext('A voce'), icon: 'mic' },
  { value: 'manual', label: gettext('Scritte a mano'), icon: 'edit_note' },
  { value: 'plan', label: gettext('Dal piano'), icon: 'event_note' },
  { value: 'fridge', label: gettext('Dal frigo'), icon: 'kitchen' },
  { value: 'copy', label: gettext('Copiate'), icon: 'content_copy' },
]

/** Etichette dei valori nutrizionali (ADR 0018), con l'unita'. */
export function nutritionLabel(field: 'kcal' | 'protein_g' | 'carbs_g' | 'fat_g'): string {
  return {
    kcal: gettext('Calorie (kcal)'),
    protein_g: gettext('Proteine (g)'),
    carbs_g: gettext('Carboidrati (g)'),
    fat_g: gettext('Grassi (g)'),
  }[field]
}

export const CATEGORY_LABELS: Record<Category, string> = {
  produce: gettext('Frutta e verdura'),
  meat: gettext('Carne e salumi'),
  fish: gettext('Pesce'),
  dairy: gettext('Latticini e uova'),
  bakery: gettext('Pane e forno'),
  pantry: gettext('Dispensa'),
  spices: gettext('Spezie e condimenti'),
  frozen: gettext('Surgelati'),
  drinks: gettext('Bevande'),
  other: gettext('Altro'),
}

/** Le unita' nel menu del form, nell'ordine in cui servono piu' spesso. */
export const UNIT_OPTIONS: Unit[] = [
  'g',
  'kg',
  'ml',
  'l',
  'pz',
  'tbsp',
  'tsp',
  'clove',
  'slice',
  'pinch',
  'bunch',
  'cup',
  'can',
  'to_taste',
]

/** L'unita' accordata alla quantita': "1 spicchio", "3 spicchi". */
export function unitLabel(unit: Unit, quantity = 1): string {
  switch (unit) {
    case 'pz':
      return gettext('pz')
    case 'tbsp':
      return ngettext('cucchiaio', 'cucchiai', quantity)
    case 'tsp':
      return ngettext('cucchiaino', 'cucchiaini', quantity)
    case 'cup':
      return ngettext('tazza', 'tazze', quantity)
    case 'pinch':
      return ngettext('pizzico', 'pizzichi', quantity)
    case 'clove':
      return ngettext('spicchio', 'spicchi', quantity)
    case 'slice':
      return ngettext('fetta', 'fette', quantity)
    case 'bunch':
      return ngettext('mazzetto', 'mazzetti', quantity)
    case 'can':
      return ngettext('scatola', 'scatole', quantity)
    case 'to_taste':
      return gettext('q.b.')
    default:
      return unit
  }
}

/**
 * "180 g", "1,5 kg", "2 spicchi", "q.b.": la quantita' moltiplicata per
 * `factor` (porzioni scelte / porzioni della ricetta). I grammi sopra 10 si
 * arrotondano all'unita': "183,33 g" non serve a nessuno.
 */
export function formatQuantity(quantity: string | null, unit: Unit, factor = 1): string {
  if (unit === 'to_taste') return gettext('q.b.')
  if (quantity === null) return ''
  const value = Number(quantity) * factor
  const fine = ['g', 'ml'].includes(unit) && value >= 10
  const number = new Intl.NumberFormat(intlLocale(), {
    maximumFractionDigits: fine ? 0 : value < 10 ? 2 : 1,
  }).format(value)
  return `${number} ${unitLabel(unit, value)}`
}

/** "45 min", "1 h 20 min". */
export function formatMinutes(minutes: number): string {
  if (minutes < 60) return `${minutes} min`
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return rest ? `${hours} h ${rest} min` : `${hours} h`
}
