import clsx from 'clsx'
import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'

import {
  useBooks,
  useCreatePlan,
  useNutritionistPlans,
  useProfile,
  useRecipes,
  useTags,
} from '../../api/hooks'
import { AiKeyIcon, useAiGate } from '../../components/Ai'
import { AiCost } from '../../components/AiCost'
import { Page } from '../../components/Layout'
import { FoodPattern } from '../../components/illustrations'
import {
  Chip,
  ChipEditor,
  ErrorBanner,
  Field,
  Icon,
  IconButton,
  Progress,
  Segmented,
  Skeleton,
  Stepper,
} from '../../components/ui'
import { ApiError } from '../../lib/api'
import { gettext, interpolate, ngettext } from '../../lib/i18n'
import type { NutritionistPlan, PlanPayload, Profile } from '../../lib/types'
import { MEAL_OPTIONS } from '../profile/options'
import { DIFFICULTY_OPTIONS } from '../recipes/options'
import { GuidelinesButton } from './NutritionistPages'
import { addDays, formatDayLong, formatRange, nextMondayIso, todayIso } from './dates'
import { MINUTES_OPTIONS, PREP_OPTIONS, STYLE_OPTIONS, TOOL_OPTIONS } from './options'

/**
 * "Nuova preparazione", a passi: le scelte erano diventate tante per una
 * pagina sola (ADR 0035). Ogni passo ha i suoi default e controlla solo i suoi
 * campi; l'ultimo riassume tutto e prepara il piano, pasto per pasto
 * (ADR 0023) o come spesa e sessioni di meal prep.
 */
export function NewPlanPage() {
  const { data: profile } = useProfile()
  if (!profile) return <Skeleton className="m-5 h-72 rounded-card md:m-8" />
  return <NewPlanWizard profile={profile} />
}

type StepKey = 'plan' | 'when' | 'table' | 'kitchen' | 'more' | 'summary'

interface StepProps {
  plan: PlanPayload
  set: (changes: Partial<PlanPayload>) => void
  errors: Record<string, string>
}

const STEPS: { key: StepKey; short: string; title: string; subtitle: string; icon: string }[] = [
  {
    key: 'plan',
    short: gettext('Piano'),
    title: gettext('Cosa segui e come ti organizzi'),
    subtitle: gettext('Il piano alimentare da seguire e che tipo di preparazione vuoi.'),
    icon: 'nutrition',
  },
  {
    key: 'when',
    short: gettext('Quando'),
    title: gettext('Quando e per quanto'),
    subtitle: gettext('Da che giorno, quante settimane e se ripeterlo.'),
    icon: 'date_range',
  },
  {
    key: 'table',
    short: gettext('A tavola'),
    title: gettext('A tavola'),
    subtitle: gettext('Quali pasti preparo e per quante persone.'),
    icon: 'restaurant',
  },
  {
    key: 'kitchen',
    short: gettext('In cucina'),
    title: gettext('In cucina'),
    subtitle: gettext('Quando cucini, con che strumenti e quanto tempo hai.'),
    icon: 'kitchen',
  },
  {
    key: 'more',
    short: gettext('Preferenze'),
    title: gettext('Preferenze'),
    subtitle: gettext('Facoltative: vanno bene anche così come sono.'),
    icon: 'tune',
  },
  {
    key: 'summary',
    short: gettext('Riepilogo'),
    title: gettext('Riepilogo'),
    subtitle: gettext('Controlla le scelte e preparo il piano.'),
    icon: 'checklist',
  },
]

/** Il passo di ogni campo: un errore dal server riporta li'. */
const FIELD_STEP: Record<string, StepKey> = {
  nutritionist_plan: 'plan',
  style: 'plan',
  start_date: 'when',
  days: 'when',
  repeat_weeks: 'when',
  slots: 'table',
  servings: 'table',
  prep_mode: 'kitchen',
  tools: 'kitchen',
  minutes: 'kitchen',
  difficulty: 'kitchen',
  books: 'more',
  include_tags: 'more',
  exclude_tags: 'more',
  goal_note: 'more',
}

function NewPlanWizard({ profile }: { profile: Profile }) {
  const navigate = useNavigate()
  const create = useCreatePlan()
  const { data: nutritionistPlans } = useNutritionistPlans()
  const [params] = useSearchParams()
  const confirmed = (nutritionistPlans ?? []).filter((item) => item.status === 'confirmed')
  const [step, setStep] = useState(0)
  // Fin dove si e' arrivati: i passi gia' visti si riaprono con un tocco.
  const [reached, setReached] = useState(0)
  const [plan, setPlan] = useState<PlanPayload>(() => ({
    start_date: nextMondayIso(),
    days: 7,
    slots: profile.meal_slots.length ? profile.meal_slots : ['lunch', 'dinner'],
    servings: profile.household_size || 1,
    prep_mode: 'evening_before',
    style: 'meals',
    tools: profile.kitchen_tools ?? ['stove', 'oven'],
    minutes: 45,
    difficulty: 'medium',
    use_cookbook: true,
    books: [],
    include_tags: [],
    exclude_tags: [],
    goal_note: '',
    nutritionist_plan: '',
    repeat_weeks: null,
  }))
  const set = (changes: Partial<PlanPayload>) => setPlan((current) => ({ ...current, ...changes }))
  // Arrivati da "Prepara le settimane": quel piano gia' scelto; se no il piu' recente.
  const preset = useRef(params.get('nutrizionista'))
  useEffect(() => {
    if (!confirmed.length || (plan.nutritionist_plan && !preset.current)) return
    const chosen = confirmed.find((item) => item.id === preset.current) ?? confirmed[0]
    preset.current = null
    set({ nutritionist_plan: chosen.id })
  })
  const gate = useAiGate('plan_week', { count: Math.ceil(plan.days / 7) })
  const errors = create.error instanceof ApiError ? create.error.fieldErrors() : {}
  const current = STEPS[step]
  const last = step === STEPS.length - 1
  const problem = stepProblem(current.key, plan)

  const go = (index: number) => {
    setStep(index)
    setReached((value) => Math.max(value, index))
    window.scrollTo({ top: 0 })
  }
  const submit = async () => {
    try {
      const created = await create.mutateAsync(plan)
      navigate(`/piano/${created.id}`, { replace: true })
    } catch (error) {
      // Torna al passo del primo campo sbagliato; gli altri errori restano in fondo.
      if (error instanceof ApiError) {
        const target = Object.keys(error.fieldErrors())
          .map((field) => FIELD_STEP[field])
          .find(Boolean)
        if (target) go(STEPS.findIndex((item) => item.key === target))
      }
    }
  }
  const props: StepProps = { plan, set, errors }

  return (
    <Page className="px-5 pb-8 pt-5 md:px-8 md:pt-8">
      <div className="mx-auto w-full max-w-2xl">
        <header className="mb-4 flex items-center gap-3">
          <IconButton
            icon="close"
            size="md"
            label={gettext('Annulla')}
            onClick={() => navigate('/piano')}
          />
          <h1 className="flex-1 text-title-large">{gettext('Nuova preparazione')}</h1>
          <span className="text-body-medium text-on-surface-variant">
            {interpolate(gettext('Passo %s di %s'), [step + 1, STEPS.length])}
          </span>
        </header>
        <Progress value={step + 1} max={STEPS.length} label={gettext('Avanzamento')} />
        <nav className="no-scrollbar mt-3 flex gap-2 overflow-x-auto" aria-label={gettext('Passi')}>
          {STEPS.map((item, index) => (
            <button
              key={item.key}
              type="button"
              disabled={index > reached}
              aria-current={index === step ? 'step' : undefined}
              onClick={() => go(index)}
              className={clsx(
                'state flex shrink-0 items-center gap-1 rounded-full px-3 py-1 text-label-large transition',
                index === step
                  ? 'bg-primary text-on-primary'
                  : index <= reached
                    ? 'bg-secondary-container text-on-secondary-container'
                    : 'text-on-surface-variant opacity-60',
              )}
            >
              <Icon name={index < step ? 'check' : item.icon} size={18} />
              {item.short}
            </button>
          ))}
        </nav>

        <section className="card-elevated mt-4 overflow-hidden bg-surface">
          <div className="relative h-16 bg-primary-container">
            <FoodPattern opacity={0.9} />
            <span className="absolute -bottom-6 left-5 flex h-12 w-12 items-center justify-center rounded-[16px] bg-primary text-on-primary shadow-fab-mobile sm:left-7">
              <Icon name={current.icon} size={26} />
            </span>
          </div>
          <div className="grid gap-5 p-5 pt-9 sm:p-7 sm:pt-10">
            <div>
              <h2 className="text-title-large">{current.title}</h2>
              <p className="text-body-medium text-on-surface-variant">{current.subtitle}</p>
            </div>

            {current.key === 'plan' && <PlanStep {...props} confirmed={confirmed} />}
            {current.key === 'when' && <WhenStep {...props} />}
            {current.key === 'table' && <TableStep {...props} />}
            {current.key === 'kitchen' && <KitchenStep {...props} />}
            {current.key === 'more' && <MoreStep {...props} />}
            {current.key === 'summary' && (
              <SummaryStep {...props} confirmed={confirmed} onEdit={go} />
            )}

            {last && <ErrorBanner error={create.error} />}
            {problem && <p className="text-body-medium text-error">{problem}</p>}
            <div className="flex flex-wrap items-center gap-2">
              {step > 0 && (
                <button type="button" className="btn-text" onClick={() => go(step - 1)}>
                  <Icon name="arrow_back" size={20} />
                  {gettext('Indietro')}
                </button>
              )}
              <span className="flex-1" />
              {last ? (
                <>
                  {/* Una chiamata per settimana (due se le frequenze vanno corrette). */}
                  <AiCost feature="plan_week" count={Math.ceil(plan.days / 7)} />
                  <button
                    type="button"
                    className="btn-filled"
                    disabled={!gate.allowed || create.isPending || Boolean(problem)}
                    onClick={submit}
                  >
                    <Icon name="auto_awesome" size={20} />
                    {plan.style === 'batch'
                      ? gettext('Prepara spesa e sessioni')
                      : gettext('Prepara le settimane')}
                    {gate.large && <AiKeyIcon />}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="btn-filled"
                  disabled={Boolean(problem)}
                  onClick={() => go(step + 1)}
                >
                  {gettext('Avanti')}
                  <Icon name="arrow_forward" size={20} />
                </button>
              )}
            </div>
          </div>
        </section>
      </div>
    </Page>
  )
}

/** Cosa manca per andare avanti dal passo, o null. */
function stepProblem(key: StepKey, plan: PlanPayload): string | null {
  if (key === 'plan' && !plan.nutritionist_plan) {
    return gettext('Scegli il piano alimentare da seguire.')
  }
  if (key === 'table') {
    if (!plan.slots.length) return gettext('Scegli almeno un pasto.')
    if (plan.style === 'batch' && !plan.slots.some((slot) => slot === 'lunch' || slot === 'dinner'))
      return gettext('Con spesa e meal prep scegli almeno il pranzo o la cena.')
  }
  if (key === 'kitchen' && plan.style === 'batch' && plan.prep_mode === 'none') {
    return gettext('Con spesa e meal prep scegli quando cucini in anticipo.')
  }
  if (key === 'more' && plan.style === 'meals' && !plan.use_cookbook && !plan.books.length) {
    return gettext('Scegli almeno una fonte per le ricette.')
  }
  if (key === 'summary') {
    for (const other of STEPS.slice(0, -1)) {
      const found = stepProblem(other.key, plan)
      if (found) return found
    }
  }
  return null
}

/* ---------------------------------------------------------------- passi -- */

function PlanStep({ plan, set, errors, confirmed }: StepProps & { confirmed: NutritionistPlan[] }) {
  return (
    <>
      <div className="grid gap-2">
        <h3 className="text-title-small text-on-surface-variant">
          {gettext('Il piano alimentare')}
        </h3>
        {confirmed.length ? (
          confirmed.map((item) => (
            <Choice
              key={item.id}
              icon={item.source === 'guidelines' ? 'nutrition' : 'clinical_notes'}
              label={item.title}
              hint={[
                item.source === 'guidelines'
                  ? gettext('Dalle linee guida')
                  : gettext('Dal nutrizionista'),
                item.strict ? gettext('alla lettera') : gettext('con alimenti equivalenti'),
              ].join(' · ')}
              selected={plan.nutritionist_plan === item.id}
              onClick={() => set({ nutritionist_plan: item.id })}
            />
          ))
        ) : (
          <div className="grid gap-3 rounded-card bg-surface-container-low p-4">
            <p className="text-body-medium text-on-surface-variant">
              {gettext(
                'Prima serve il piano alimentare: cosa dovresti mangiare, con quantità e frequenze. Lo scrivo io dalle linee guida o lo carichi dal tuo nutrizionista; poi torni qui.',
              )}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <GuidelinesButton />
              <Link to="/piano/nutrizionista" className="btn-outlined">
                <Icon name="clinical_notes" size={20} />
                {gettext('Dal nutrizionista')}
              </Link>
            </div>
          </div>
        )}
        {errors.nutritionist_plan && (
          <p className="text-body-small text-error">{errors.nutritionist_plan}</p>
        )}
      </div>

      <div className="grid gap-2">
        <h3 className="text-title-small text-on-surface-variant">
          {gettext('Come vuoi organizzarti')}
        </h3>
        <div className="grid gap-3 sm:grid-cols-2">
          {STYLE_OPTIONS.map((option) => {
            const selected = plan.style === option.value
            return (
              <button
                key={option.value}
                type="button"
                aria-pressed={selected}
                onClick={() =>
                  set({
                    style: option.value,
                    // Spesa e meal prep vuole una sessione in anticipo.
                    prep_mode:
                      option.value === 'batch' && plan.prep_mode === 'none'
                        ? 'evening_before'
                        : plan.prep_mode,
                  })
                }
                className={clsx(
                  'state grid content-start gap-2 rounded-card p-4 text-left outline outline-2 transition',
                  selected
                    ? 'bg-primary-container text-on-primary-container outline-primary'
                    : 'bg-surface-container-low outline-transparent',
                )}
              >
                <span className="flex items-center gap-2">
                  <Icon name={option.icon} size={26} filled={selected} />
                  <span className="flex-1 text-title-medium">{option.label}</span>
                  <Icon
                    name="check_circle"
                    size={22}
                    filled
                    className={clsx(!selected && 'invisible')}
                  />
                </span>
                <span className="text-body-medium opacity-90">{option.hint}</span>
                <ul className="grid gap-1 text-body-small opacity-80">
                  {option.points.map((point) => (
                    <li key={point} className="flex items-start gap-1">
                      <Icon name="check" size={16} className="mt-0.5 shrink-0" />
                      {point}
                    </li>
                  ))}
                </ul>
              </button>
            )
          })}
        </div>
      </div>
    </>
  )
}

function WhenStep({ plan, set, errors }: StepProps) {
  const today = todayIso()
  const monday = nextMondayIso()
  return (
    <>
      <div className="grid gap-3">
        <div className="flex flex-wrap gap-2">
          <Chip
            label={interpolate(gettext('Da lunedì %s'), [
              formatDayLong(monday).split(' ').slice(1).join(' '),
            ])}
            selected={plan.start_date === monday}
            onClick={() => set({ start_date: monday })}
          />
          {today !== monday && (
            <Chip
              label={gettext('Da oggi')}
              selected={plan.start_date === today}
              onClick={() => set({ start_date: today })}
            />
          )}
        </div>
        <Field label={gettext('Primo giorno')} error={errors.start_date}>
          <input
            className="field-input"
            type="date"
            min={today}
            value={plan.start_date}
            onChange={(event) => event.target.value && set({ start_date: event.target.value })}
          />
        </Field>
      </div>
      <div className="grid gap-2">
        <h3 className="text-title-small text-on-surface-variant">{gettext('Quanto dura')}</h3>
        <div className="flex flex-wrap gap-2">
          {([7, 14, 21, 28] as const).map((days) => (
            <Chip
              key={days}
              label={interpolate(ngettext('%s settimana', '%s settimane', days / 7), [days / 7])}
              selected={plan.days === days}
              onClick={() =>
                // Due piani della stessa fila non si accavallano.
                set({
                  days,
                  repeat_weeks:
                    plan.repeat_weeks && plan.repeat_weeks * 7 < days
                      ? days / 7
                      : plan.repeat_weeks,
                })
              }
            />
          ))}
        </div>
      </div>
      <div className="grid gap-2">
        <h3 className="flex items-center gap-2 text-title-small text-on-surface-variant">
          <Icon name="event_repeat" size={20} />
          {gettext('Ripeti')}
        </h3>
        <div className="flex flex-wrap gap-2">
          <Chip
            label={gettext('Una volta sola')}
            selected={!plan.repeat_weeks}
            onClick={() => set({ repeat_weeks: null })}
          />
          {[1, 2, 3, 4]
            .filter((weeks) => weeks * 7 >= plan.days)
            .map((weeks) => (
              <Chip
                key={weeks}
                label={interpolate(ngettext('Ogni settimana', 'Ogni %s settimane', weeks), [
                  weeks,
                ])}
                selected={plan.repeat_weeks === weeks}
                onClick={() => set({ repeat_weeks: weeks })}
              />
            ))}
        </div>
        {plan.repeat_weeks ? (
          <p className="text-body-small text-on-surface-variant">
            {gettext(
              'Qualche giorno prima te ne preparo uno nuovo con le stesse scelte; quando comincia diventa quello in uso.',
            )}
          </p>
        ) : null}
        {errors.repeat_weeks && <p className="text-body-small text-error">{errors.repeat_weeks}</p>}
      </div>
    </>
  )
}

function TableStep({ plan, set, errors }: StepProps) {
  return (
    <>
      <div className="grid gap-2">
        <h3 className="text-title-small text-on-surface-variant">{gettext('Pasti')}</h3>
        <div className="flex flex-wrap gap-2">
          {MEAL_OPTIONS.map((option) => {
            const active = plan.slots.includes(option.value)
            return (
              <Chip
                key={option.value}
                icon={active ? 'check' : option.icon}
                label={option.label}
                selected={active}
                onClick={() =>
                  set({
                    slots: active
                      ? plan.slots.filter((slot) => slot !== option.value)
                      : [...plan.slots, option.value],
                  })
                }
              />
            )
          })}
        </div>
        {plan.style === 'batch' && (
          <p className="text-body-small text-on-surface-variant">
            {gettext(
              'Pranzi e cene li cucini nelle sessioni; colazioni e spuntini diventano le scorte della settimana da avere in casa.',
            )}
          </p>
        )}
        {errors.slots && <p className="text-body-small text-error">{errors.slots}</p>}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="text-body-large">{gettext('Persone a tavola')}</span>
        <Stepper
          label={gettext('Persone a tavola')}
          value={plan.servings}
          min={1}
          max={12}
          onChange={(servings) => set({ servings })}
        />
      </div>
    </>
  )
}

function KitchenStep({ plan, set, errors }: StepProps) {
  const options = PREP_OPTIONS.filter(
    (option) => plan.style !== 'batch' || option.value !== 'none',
  )
  return (
    <>
      <div className="grid gap-2">
        <h3 className="text-title-small text-on-surface-variant">
          {plan.style === 'batch' ? gettext('Quando cucini') : gettext('Meal prep')}
        </h3>
        {options.map((option) => (
          <Choice
            key={option.value}
            icon={option.icon}
            label={option.label}
            hint={option.hint}
            selected={plan.prep_mode === option.value}
            onClick={() => set({ prep_mode: option.value })}
          />
        ))}
        {errors.prep_mode && <p className="text-body-small text-error">{errors.prep_mode}</p>}
      </div>
      <div className="grid gap-2">
        <h3 className="text-title-small text-on-surface-variant">
          {gettext('Strumenti che hai')}
        </h3>
        <div className="flex flex-wrap gap-2">
          {TOOL_OPTIONS.map((option) => {
            const active = plan.tools.includes(option.value)
            return (
              <Chip
                key={option.value}
                icon={active ? 'check' : option.icon}
                label={option.label}
                selected={active}
                onClick={() =>
                  set({
                    tools: active
                      ? plan.tools.filter((tool) => tool !== option.value)
                      : [...plan.tools, option.value],
                  })
                }
              />
            )
          })}
        </div>
        <p className="text-body-small text-on-surface-variant">
          {gettext(
            'Adatto ricette e preparazioni a quello che hai (in friggitrice ad aria invece che al forno, i legumi secchi in pentola a pressione). Me li ricordo per la prossima volta.',
          )}
        </p>
        {errors.tools && <p className="text-body-small text-error">{errors.tools}</p>}
      </div>
      <div className="grid gap-2">
        <h3 className="text-title-small text-on-surface-variant">
          {plan.style === 'batch'
            ? gettext('Tempo per ogni sessione')
            : gettext('Tempo per cucinare, ogni volta')}
        </h3>
        <div className="flex flex-wrap gap-2">
          {MINUTES_OPTIONS.map((minutes) => (
            <Chip
              key={minutes}
              label={minutes < 60 ? `${minutes} min` : `${minutes / 60} h`}
              selected={plan.minutes === minutes}
              onClick={() => set({ minutes })}
            />
          ))}
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="text-body-large">{gettext('Difficoltà massima')}</span>
        <Segmented
          value={plan.difficulty}
          options={DIFFICULTY_OPTIONS}
          onChange={(difficulty) => set({ difficulty })}
        />
      </div>
    </>
  )
}

function MoreStep({ plan, set, errors }: StepProps) {
  const { data: books } = useBooks()
  const { data: tags } = useTags()
  const { data: cookbook } = useRecipes({})
  const readyBooks = (books ?? []).filter((book) => book.recipe_count > 0)
  const recipeCount = cookbook?.count ?? 0
  return (
    <>
      {plan.style === 'meals' && (
        <div className="grid gap-2">
          <h3 className="text-title-small text-on-surface-variant">
            {gettext('Da dove prendo le ricette da suggerire')}
          </h3>
          <Choice
            icon="menu_book"
            label={gettext('Il mio ricettario')}
            hint={interpolate(ngettext('%s ricetta', '%s ricette', recipeCount), [recipeCount])}
            selected={plan.use_cookbook}
            checkbox
            onClick={() => set({ use_cookbook: !plan.use_cookbook })}
          />
          {readyBooks.map((book) => {
            const checked = plan.books.includes(book.id)
            return (
              <Choice
                key={book.id}
                icon="library_books"
                label={book.title}
                hint={interpolate(ngettext('%s ricetta', '%s ricette', book.recipe_count), [
                  book.recipe_count,
                ])}
                selected={checked}
                checkbox
                onClick={() =>
                  set({
                    books: checked
                      ? plan.books.filter((id) => id !== book.id)
                      : [...plan.books, book.id],
                  })
                }
              />
            )
          })}
          <p className="text-body-small text-on-surface-variant">
            {gettext(
              'Sotto ogni pasto ti suggerisco le ricette che usano quegli ingredienti; se non ce ne sono, un’idea che scrivo per intero quando la apri.',
            )}
          </p>
          {errors.books && <p className="text-body-small text-error">{errors.books}</p>}
        </div>
      )}
      {plan.style === 'meals' && (
        <div className="grid gap-2">
          <h3 className="text-title-small text-on-surface-variant">
            {gettext('Solo ricette con questi tag')}
          </h3>
          <ChipEditor
            inputLabel={gettext('Tag da includere (vuoto = tutte)')}
            items={plan.include_tags.map((tag) => ({ key: tag, label: tag }))}
            suggestions={(tags ?? []).map((tag) => tag.name)}
            onAdd={(tag) => set({ include_tags: [...plan.include_tags, tag] })}
            onRemove={(tag) => set({ include_tags: plan.include_tags.filter((t) => t !== tag) })}
          />
        </div>
      )}
      <div className="grid gap-2">
        <h3 className="text-title-small text-on-surface-variant">
          {gettext('Mai ricette con questi tag')}
        </h3>
        <ChipEditor
          inputLabel={gettext('Tag da escludere (es. “del cuore”)')}
          items={plan.exclude_tags.map((tag) => ({ key: tag, label: tag }))}
          suggestions={(tags ?? []).map((tag) => tag.name)}
          onAdd={(tag) => set({ exclude_tags: [...plan.exclude_tags, tag] })}
          onRemove={(tag) => set({ exclude_tags: plan.exclude_tags.filter((t) => t !== tag) })}
        />
      </div>
      <Field
        label={gettext('Qualcosa da aggiungere? In parole tue')}
        hint={
          plan.style === 'batch'
            ? gettext('Es. “basi che si congelano, niente pesce il giovedì”.')
            : gettext('Es. “più proteine e pranzi leggeri da portare in ufficio”.')
        }
      >
        <textarea
          className="field-input min-h-[72px] resize-y"
          maxLength={500}
          value={plan.goal_note}
          onChange={(event) => set({ goal_note: event.target.value })}
        />
      </Field>
    </>
  )
}

function SummaryStep({
  plan,
  confirmed,
  onEdit,
}: StepProps & { confirmed: NutritionistPlan[]; onEdit: (step: number) => void }) {
  const diet = confirmed.find((item) => item.id === plan.nutritionist_plan)
  const style = STYLE_OPTIONS.find((option) => option.value === plan.style)
  const prep = PREP_OPTIONS.find((option) => option.value === plan.prep_mode)
  const slots = MEAL_OPTIONS.filter((option) => plan.slots.includes(option.value))
  const tools = TOOL_OPTIONS.filter((option) => plan.tools.includes(option.value))
  const end = addDays(plan.start_date, plan.days - 1)
  const index = (key: StepKey) => STEPS.findIndex((item) => item.key === key)
  const rows: { step: StepKey; icon: string; label: string; value: string }[] = [
    {
      step: 'plan',
      icon: style?.icon ?? 'nutrition',
      label: gettext('Piano e modo'),
      value: [diet?.title ?? gettext('Nessun piano scelto'), style?.label].join(' · '),
    },
    {
      step: 'when',
      icon: 'date_range',
      label: gettext('Quando'),
      value: [
        formatRange(plan.start_date, end),
        plan.repeat_weeks
          ? interpolate(ngettext('ogni settimana', 'ogni %s settimane', plan.repeat_weeks), [
              plan.repeat_weeks,
            ])
          : gettext('una volta sola'),
      ].join(' · '),
    },
    {
      step: 'table',
      icon: 'restaurant',
      label: gettext('A tavola'),
      value: [
        slots.map((option) => option.label).join(', '),
        interpolate(ngettext('%s persona', '%s persone', plan.servings), [plan.servings]),
      ].join(' · '),
    },
    {
      step: 'kitchen',
      icon: prep?.icon ?? 'kitchen',
      label: gettext('In cucina'),
      value: [
        prep?.label,
        plan.minutes < 60 ? `${plan.minutes} min` : `${plan.minutes / 60} h`,
        tools.map((option) => option.label).join(', ') || gettext('nessuno strumento'),
      ]
        .filter(Boolean)
        .join(' · '),
    },
    {
      step: 'more',
      icon: 'tune',
      label: gettext('Preferenze'),
      value:
        [
          plan.exclude_tags.length
            ? interpolate(gettext('senza %s'), [plan.exclude_tags.join(', ')])
            : '',
          plan.goal_note.trim(),
        ]
          .filter(Boolean)
          .join(' · ') || gettext('nessuna in più'),
    },
  ]
  return (
    <>
      <ul className="grid gap-2">
        {rows.map((row) => (
          <li
            key={row.step}
            className="flex items-center gap-3 rounded-row bg-surface-container-low px-4 py-3"
          >
            <Icon name={row.icon} size={22} className="shrink-0 text-primary" />
            <span className="min-w-0 flex-1">
              <span className="block text-label-large text-on-surface-variant">{row.label}</span>
              <span className="block text-body-medium">{row.value}</span>
            </span>
            <button
              type="button"
              className="btn-text btn-sm"
              onClick={() => onEdit(index(row.step))}
            >
              {gettext('Cambia')}
            </button>
          </li>
        ))}
      </ul>
      <p className="rounded-card bg-secondary-container p-4 text-body-medium text-on-secondary-container">
        {plan.style === 'batch'
          ? gettext(
              'Ti preparo la spesa e, per ogni sessione, cosa cucinare e in che quantità, con idee per comporre i pasti. La spesa la mandi a Scontrino quando vuoi.',
            )
          : gettext(
              'Metto il tuo piano alimentare nei giorni: per ogni pasto ingredienti e quantità a persona, con il meal prep che preferisci, e sotto le ricette per cucinarli.',
            )}
      </p>
    </>
  )
}

/* ------------------------------------------------------------ pezzi comuni -- */

function Choice({
  icon,
  label,
  hint,
  selected,
  checkbox = false,
  onClick,
}: {
  icon: string
  label: string
  hint: string
  selected: boolean
  checkbox?: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      className={clsx(
        'state flex items-center gap-3 rounded-row px-4 py-3 text-left transition',
        selected
          ? 'bg-primary-container text-on-primary-container'
          : 'bg-surface-container text-on-surface',
      )}
    >
      <Icon name={icon} size={24} filled={selected} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-body-large font-medium">{label}</span>
        <span className="block text-body-small opacity-80">{hint}</span>
      </span>
      {checkbox ? (
        <Icon
          name={selected ? 'check_box' : 'check_box_outline_blank'}
          size={22}
          filled={selected}
        />
      ) : (
        <Icon
          name="check_circle"
          size={22}
          filled
          className={clsx('shrink-0', !selected && 'invisible')}
        />
      )}
    </button>
  )
}
