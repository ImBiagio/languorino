import clsx from 'clsx'
import { Fragment, createContext, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom'

import {
  useActivatePlan,
  useBooks,
  useCurrentPlan,
  useDeletePlan,
  useEstimateFood,
  keys,
  useJob,
  useMealIdeas,
  useMealSwaps,
  useNutritionistPlans,
  usePlan,
  usePlans,
  useRecipes,
  useRegeneratePlan,
  useRetryPlan,
  useUpdateMeal,
  useWriteSuggestion,
} from '../../api/hooks'
import { AiKeyIcon, useAiGate } from '../../components/Ai'
import { AiCost } from '../../components/AiCost'
import { useConfirm } from '../../components/ConfirmDialog'
import { Page } from '../../components/Layout'
import {
  CookbookIllustration,
  EmptyPlateIllustration,
  FoodPattern,
  RecipeCover,
} from '../../components/illustrations'
import {
  Chip,
  EmptyState,
  ErrorBanner,
  Field,
  Icon,
  IconButton,
  Modal,
  Progress,
  Segmented,
  Skeleton,
  Stepper,
} from '../../components/ui'
import { gettext, interpolate, ngettext } from '../../lib/i18n'
import type {
  FoodEstimate,
  MealComponent,
  MealPlanDetail,
  PlannedMeal,
  PortionLine,
  RecipeBook,
  RecipeSummary,
  Unit,
} from '../../lib/types'
import { MEAL_OPTIONS } from '../profile/options'
import { formatMinutes, formatQuantity, unitLabel } from '../recipes/options'
import { BatchView } from './BatchPlanView'
import { RepeatDialog, ScontrinoDialog, repeatLabel } from './PlanDialogs'
import { GuidelinesButton } from './NutritionistPages'
import { SharePlanDialog, SharedWithMe } from './SharedPlanPages'
import {
  addDays,
  formatDayLong,
  formatDayShort,
  formatRange,
  formatWeekday,
  todayIso,
} from './dates'
import { PREP_OPTIONS } from './options'

const SLOT_ORDER = MEAL_OPTIONS.map((option) => option.value)

/**
 * Dove porta il titolo di una ricetta nel piano: il proprio dettaglio, o la
 * ricetta vista dal piano condiviso di un altro (ADR 0019).
 */
export const RecipeLinkContext = createContext((id: string) => `/ricette/${id}`)

/**
 * Le ricette suggerite si aprono? No nel piano condiviso di un altro: lì si
 * aprono solo le ricette approvate (ADR 0019, ADR 0023).
 */
export const SuggestionLinksContext = createContext(true)

/** Il nome del piatto di un pasto: la ricetta approvata, la prima suggerita o gli alimenti. */
export function dishName(meal: PlannedMeal): string {
  if (meal.recipe) return meal.recipe.title
  const first = meal.suggestions[0]
  if (first) return 'recipe' in first ? first.recipe.title : first.title
  return meal.components.map((item) => item.name).join(', ')
}

/* -------------------------------------------------------------- /piano ---- */

/**
 * La voce "Piano": apre il piano in lavorazione o da attivare, se c'e',
 * altrimenti quello attivo; senza piani, l'invito a crearne uno.
 */
export function PlanHomePage() {
  const { data: plans } = usePlans()
  const { data: current, isPending } = useCurrentPlan()
  if (!plans || isPending) return <Skeleton className="m-5 h-64 rounded-card md:m-8" />
  const pending = plans.find((plan) => ['generating', 'draft', 'failed'].includes(plan.status))
  const target = pending ?? current
  if (target) return <Navigate to={`/piano/${target.id}`} replace />
  return (
    <Page className="px-5 pt-5 md:px-8 md:pt-8">
      <h1 className="mb-4 text-[28px] font-medium leading-9 md:text-headline-small">
        {gettext('Piano')}
      </h1>
      <DietPlanCard />
      <EmptyState
        illustration={<EmptyPlateIllustration />}
        title={gettext('Ancora nessuna preparazione')}
        description={gettext(
          'Metto il tuo piano nei giorni: per ogni pasto ingredienti e quantità, con il meal prep che preferisci, e sotto le ricette per cucinarli.',
        )}
        action={
          <Link to="/piano/nuovo" className="btn-filled">
            <Icon name="auto_awesome" size={20} />
            {gettext('Prepara le settimane')}
          </Link>
        }
      />
      <SharedWithMe />
    </Page>
  )
}

/**
 * Il piano alimentare, cioè cosa dovresti mangiare (ADR 0023): quello in uso,
 * o come averne uno. La preparazione delle settimane lo segue.
 */
export function DietPlanCard() {
  const { data: diets } = useNutritionistPlans()
  if (!diets) return <Skeleton className="mb-4 h-20 rounded-card" />
  const shown = diets.find((diet) => diet.status === 'confirmed') ?? diets[0]
  if (!shown) {
    return (
      <section className="mb-4 grid gap-3 rounded-card bg-surface-container-low p-4">
        <div className="flex items-start gap-4">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[14px] bg-primary-container text-on-primary-container">
            <Icon name="nutrition" size={24} />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="text-title-medium">{gettext('Prima, cosa dovresti mangiare')}</h2>
            <p className="text-body-small text-on-surface-variant">
              {gettext(
                'Il piano alimentare dice alimenti, quantità e frequenze. Caricalo dal tuo nutrizionista o lo scrivo io dalle linee guida per una sana alimentazione e dal tuo profilo.',
              )}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <GuidelinesButton />
          <Link to="/piano/nutrizionista" className="btn-outlined">
            <Icon name="clinical_notes" size={20} />
            {gettext('Dal nutrizionista')}
          </Link>
        </div>
      </section>
    )
  }
  return (
    <Link
      to={`/piano/nutrizionista/${shown.id}`}
      className="state mb-4 flex items-center gap-4 rounded-card bg-surface-container-low p-4"
    >
      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[14px] bg-primary-container text-on-primary-container">
        <Icon name={shown.source === 'guidelines' ? 'nutrition' : 'clinical_notes'} size={24} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-label-medium text-on-surface-variant">
          {gettext('Il tuo piano alimentare')}
        </span>
        <span className="block truncate text-body-large font-medium">{shown.title}</span>
        <span className="block text-body-small text-on-surface-variant">
          {shown.status === 'draft'
            ? gettext('Da rivedere e confermare')
            : shown.source === 'guidelines'
              ? gettext('Dalle linee guida e dal tuo profilo')
              : gettext('Dal tuo nutrizionista')}
        </span>
      </span>
      <Icon name="chevron_right" size={22} />
    </Link>
  )
}

/* ---------------------------------------------------------- /piano/:id ---- */

export function PlanPage() {
  const { planId } = useParams()
  const { data: plan, error } = usePlan(planId)
  if (error) {
    return (
      <Page className="px-5 pt-5 md:px-8 md:pt-8">
        <ErrorBanner error={error} />
      </Page>
    )
  }
  if (!plan) return <Skeleton className="m-5 h-72 rounded-card md:m-8" />
  return <PlanView plan={plan} />
}

function PlanView({ plan }: { plan: MealPlanDetail }) {
  const navigate = useNavigate()
  const confirm = useConfirm()
  const activate = useActivatePlan()
  const regenerate = useRegeneratePlan()
  const retry = useRetryPlan()
  const remove = useDeletePlan()
  // Riprendere o rifare il piano scrive le settimane: funzione grande.
  const resumeGate = useAiGate('plan_week', {
    count: plan.weeks_total - plan.weeks_done,
    enabled: plan.status === 'failed',
  })
  const redoGate = useAiGate('plan_week', {
    count: plan.weeks_total,
    enabled: plan.status === 'failed' || plan.status === 'draft',
  })
  const [view, setView] = useState<'eat' | 'cook'>('eat')
  const [shopping, setShopping] = useState(false)
  const [repeating, setRepeating] = useState(false)
  const [sharing, setSharing] = useState(false)
  const repeated = repeatLabel(plan)
  const today = todayIso()
  const days = useMemo(
    () => Array.from({ length: plan.days }, (_, offset) => addDays(plan.start_date, offset)),
    [plan.start_date, plan.days],
  )
  // La settimana che contiene oggi, se c'e'; altrimenti la prima.
  const [week, setWeek] = useState(() => {
    const index = days.indexOf(today)
    return index >= 0 ? Math.floor(index / 7) : 0
  })
  const weekDays = days.slice(week * 7, week * 7 + 7)
  const prep = PREP_OPTIONS.find((option) => option.value === plan.settings.prep_mode)
  // Spesa e meal prep (ADR 0035): sessioni e preparazioni invece dei pasti.
  const batch = plan.settings.style === 'batch'
  const mutationError = activate.error ?? regenerate.error ?? retry.error ?? remove.error

  return (
    <Page className="px-5 pb-8 pt-5 md:px-8 md:pt-8">
      <header className="relative mb-4 overflow-hidden rounded-panel bg-primary px-5 py-5 text-on-primary md:px-7">
        <FoodPattern tone="dark" opacity={0.3} />
        <div className="relative flex flex-wrap items-start gap-3">
          {/* Almeno 14rem: su telefono vanno a capo i bottoni, non il titolo in colonna. */}
          <div className="min-w-[14rem] flex-1">
            <p className="text-body-medium opacity-90">
              {plan.status === 'active'
                ? gettext('La tua preparazione')
                : plan.status === 'draft'
                  ? gettext('Bozza da attivare')
                  : plan.status === 'archived'
                    ? gettext('Preparazione archiviata')
                    : gettext('Preparazione in corso')}
            </p>
            <h1 className="text-[26px] font-medium leading-8">
              {formatRange(plan.start_date, plan.end_date)}
            </h1>
            <p className="mt-1 flex flex-wrap items-center gap-x-3 text-body-small opacity-90">
              {batch && (
                <span className="inline-flex items-center gap-1">
                  <Icon name="shopping_basket" size={16} />
                  {gettext('Spesa e meal prep')}
                </span>
              )}
              <span className="inline-flex items-center gap-1">
                <Icon name={prep?.icon ?? 'kitchen'} size={16} />
                {prep?.label}
              </span>
              {plan.nutritionist && (
                <Link
                  to={`/piano/nutrizionista/${plan.nutritionist.id}`}
                  className="inline-flex items-center gap-1 underline-offset-2 hover:underline"
                >
                  <Icon
                    name={
                      plan.nutritionist.source === 'guidelines' ? 'nutrition' : 'clinical_notes'
                    }
                    size={16}
                  />
                  {plan.nutritionist.title}
                </Link>
              )}
              <span className="inline-flex items-center gap-1">
                <Icon name="group" size={16} />
                {interpolate(ngettext('%s porzione', '%s porzioni', plan.settings.servings), [
                  plan.settings.servings,
                ])}
              </span>
              {repeated && (
                <button
                  type="button"
                  className="inline-flex items-center gap-1 underline-offset-2 hover:underline"
                  onClick={() => setRepeating(true)}
                >
                  <Icon name="event_repeat" size={16} />
                  {repeated}
                </button>
              )}
            </p>
          </div>
          <div className="flex gap-1">
            {(plan.status === 'active' || plan.status === 'draft') && (
              <IconButton
                icon="receipt_long"
                size="md"
                inheritColor
                label={gettext('Manda a Scontrino')}
                onClick={() => setShopping(true)}
              />
            )}
            {(plan.status === 'active' || plan.status === 'draft') && (
              <IconButton
                icon="event_repeat"
                size="md"
                inheritColor
                label={gettext('Ripeti il piano')}
                onClick={() => setRepeating(true)}
              />
            )}
            <IconButton
              icon="group_add"
              size="md"
              inheritColor
              label={gettext('Fallo vedere a qualcuno')}
              onClick={() => setSharing(true)}
            />
            <IconButton
              icon="add"
              size="md"
              inheritColor
              label={gettext('Nuova preparazione')}
              onClick={() => navigate('/piano/nuovo')}
            />
            <IconButton
              icon="delete"
              size="md"
              inheritColor
              label={gettext('Elimina la preparazione')}
              onClick={async () => {
                const ok = await confirm({
                  title: gettext('Eliminare la preparazione?'),
                  message: gettext(
                    'Spariscono i pasti e le ricette scritte per questi giorni che non hai salvato. Il piano alimentare resta.',
                  ),
                  confirmLabel: gettext('Elimina'),
                  icon: 'delete',
                  destructive: true,
                })
                if (!ok) return
                await remove.mutateAsync(plan.id)
                navigate('/piano', { replace: true })
              }}
            />
          </div>
        </div>
      </header>

      <ErrorBanner error={mutationError} />
      {shopping && <ScontrinoDialog plan={plan} onClose={() => setShopping(false)} />}
      {repeating && <RepeatDialog plan={plan} onClose={() => setRepeating(false)} />}
      <SharePlanDialog open={sharing} onClose={() => setSharing(false)} />

      {plan.status === 'generating' && <Generating plan={plan} />}

      {plan.status === 'failed' && (
        <section className="mb-4 grid gap-3 rounded-card bg-surface-container-low p-5">
          <ErrorBanner error={plan.error || gettext('La preparazione si è interrotta.')} />
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="btn-filled"
              disabled={!resumeGate.allowed || retry.isPending}
              onClick={() => retry.mutate(plan.id)}
            >
              <Icon name="refresh" size={20} />
              {gettext('Riprendi')}
              {resumeGate.large && <AiKeyIcon />}
            </button>
            <button
              type="button"
              className="btn-outlined"
              disabled={!redoGate.allowed || regenerate.isPending}
              onClick={() => regenerate.mutate(plan.id)}
            >
              {gettext('Rifai da capo')}
              {redoGate.large && <AiKeyIcon />}
            </button>
            <AiCost feature="plan_week" count={plan.weeks_total - plan.weeks_done} />
          </div>
        </section>
      )}

      {plan.status === 'draft' && (
        <section className="mb-4 flex flex-wrap items-center gap-3 rounded-card bg-tertiary-container p-4 text-on-tertiary-container">
          <Icon name="rate_review" size={24} />
          {/* Almeno 12rem: su telefono i bottoni vanno a capo, non il testo in colonna. */}
          <p className="min-w-[12rem] flex-1 text-body-medium">
            {batch
              ? gettext(
                  'Controlla sessioni e spesa: togli le preparazioni che non ti tornano, poi attiva: comparirà in “Oggi”.',
                )
              : gettext(
                  'Controlla i pasti: cambia gli alimenti che non ti tornano, scegli le ricette, poi attiva: comparirà in “Oggi”.',
                )}
          </p>
          <button
            type="button"
            className="btn-outlined btn-sm"
            disabled={!redoGate.allowed || regenerate.isPending}
            title={redoGate.message || undefined}
            onClick={async () => {
              const ok = await confirm({
                title: gettext('Rifare la preparazione?'),
                message: gettext('Ricompongo tutte le settimane con le stesse scelte.'),
                confirmLabel: gettext('Rifai'),
                icon: 'refresh',
              })
              if (ok) regenerate.mutate(plan.id)
            }}
          >
            <Icon name="refresh" size={18} />
            {gettext('Rifai')}
            {redoGate.large && <AiKeyIcon size={16} />}
          </button>
          <button
            type="button"
            className="btn-filled btn-sm"
            disabled={activate.isPending}
            onClick={() => activate.mutate(plan.id)}
          >
            <Icon name="check" size={18} />
            {gettext('Attiva')}
          </button>
        </section>
      )}

      {batch && plan.prep_sessions.length > 0 && (
        <>
          {plan.weeks_total > 1 && (
            <div className="no-scrollbar mb-4 flex gap-2 overflow-x-auto">
              {Array.from({ length: plan.weeks_total }, (_, index) => (
                <Chip
                  key={index}
                  label={interpolate(gettext('Settimana %s'), [index + 1])}
                  selected={week === index}
                  onClick={() => setWeek(index)}
                />
              ))}
            </div>
          )}
          <BatchView
            plan={plan}
            week={week}
            days={weekDays}
            today={today}
            onScontrino={
              plan.status === 'active' || plan.status === 'draft'
                ? () => setShopping(true)
                : undefined
            }
          />
        </>
      )}

      {!batch && plan.meals.length > 0 && (
        <>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <Segmented
              value={view}
              onChange={setView}
              options={[
                { value: 'eat', label: gettext('Cosa mangi') },
                { value: 'cook', label: gettext('Cosa cucini') },
              ]}
            />
            {plan.weeks_total > 1 && (
              <div className="no-scrollbar flex gap-2 overflow-x-auto">
                {Array.from({ length: plan.weeks_total }, (_, index) => (
                  <Chip
                    key={index}
                    label={interpolate(gettext('Settimana %s'), [index + 1])}
                    selected={week === index}
                    onClick={() => setWeek(index)}
                  />
                ))}
              </div>
            )}
          </div>
          <WeekFrequencies plan={plan} days={weekDays} />
          {view === 'eat' ? (
            <EatView plan={plan} days={weekDays} today={today} />
          ) : (
            <CookView plan={plan} days={weekDays} today={today} />
          )}
        </>
      )}
      <div className="mt-4">
        <DietPlanCard />
      </div>
      <SharedWithMe />
    </Page>
  )
}

/**
 * "Legumi 3/3 · pesce 1/2": le frequenze del piano alimentare contate sui
 * pasti della settimana (un pranzo-avanzo conta come la sua cena).
 */
export function WeekFrequencies({ plan, days }: { plan: MealPlanDetail; days: string[] }) {
  const weekly = plan.nutritionist?.weekly ?? []
  const visible = new Set(days)
  // Il pasto libero non conta: si mangia fuori dal piano.
  const meals = plan.meals.filter((meal) => visible.has(meal.date) && !meal.free)
  if (!weekly.length || !meals.some((meal) => meal.components.length)) return null
  return (
    <p className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-body-small text-on-surface-variant">
      <span className="inline-flex items-center gap-1 font-medium text-on-surface">
        <Icon name="event_repeat" size={16} />
        {gettext('Frequenze della settimana:')}
      </span>
      {weekly.map((item) => {
        const target = Math.round((item.times * days.length) / 7)
        const count = meals.filter((meal) => meal.diet_foods.includes(item.food)).length
        return (
          <span
            key={item.food}
            className={clsx('whitespace-nowrap', count !== target && 'font-medium text-error')}
          >
            {item.food} {count}/{target}
          </span>
        )
      })}
    </p>
  )
}

function Generating({ plan }: { plan: MealPlanDetail }) {
  return (
    <EmptyState
      illustration={
        <div className="relative">
          <CookbookIllustration />
          <span className="absolute -right-2 -top-2 flex h-12 w-12 animate-pulse items-center justify-center rounded-pill bg-primary text-on-primary shadow-fab-mobile">
            <Icon name="auto_awesome" size={26} />
          </span>
        </div>
      }
      title={
        plan.settings.style === 'batch'
          ? gettext('Sto preparando spesa e sessioni…')
          : gettext('Sto componendo le settimane…')
      }
      description={
        plan.error
          ? gettext('In pausa: Gemini è sovraccarico, riprovo da solo tra qualche minuto.')
          : interpolate(gettext('Settimana %s di %s. Puoi uscire: continuo io.'), [
              Math.min(plan.weeks_done + 1, plan.weeks_total),
              plan.weeks_total,
            ])
      }
      action={
        <div className="w-56">
          {plan.weeks_total > 1 ? (
            <Progress value={plan.weeks_done} max={plan.weeks_total} label={gettext('Settimane')} />
          ) : (
            <div className="progress-indeterminate" />
          )}
        </div>
      }
    />
  )
}

/* ----------------------------------------------------------- cosa mangi ---- */

function mealsByDay(plan: MealPlanDetail) {
  const out = new Map<string, PlannedMeal[]>()
  for (const meal of plan.meals) {
    out.set(meal.date, [...(out.get(meal.date) ?? []), meal])
  }
  for (const list of out.values()) {
    list.sort((a, b) => SLOT_ORDER.indexOf(a.slot) - SLOT_ORDER.indexOf(b.slot))
  }
  return out
}

export function EatView({
  plan,
  days,
  today,
  editable = true,
}: {
  plan: MealPlanDetail
  days: string[]
  today: string
  /** Falso per il piano condiviso di un altro: si guarda e basta. */
  editable?: boolean
}) {
  const byDay = useMemo(() => mealsByDay(plan), [plan])
  // La matita apre gli alimenti; il libro la ricetta.
  const [editing, setEditing] = useState<{ meal: PlannedMeal; foods: boolean } | null>(null)
  return (
    <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
      {days.map((day) => (
        <section
          key={day}
          className={clsx(
            'rounded-card bg-surface-container-low p-4',
            day === today && 'ring-2 ring-primary',
          )}
        >
          <h2 className="mb-2 flex items-center gap-2 text-title-medium">
            {formatDayLong(day)}
            {day === today && (
              <span className="rounded-pill bg-primary px-2 py-0.5 text-label-small text-on-primary">
                {gettext('Oggi')}
              </span>
            )}
          </h2>
          <ul className="grid gap-2">
            {(byDay.get(day) ?? []).map((meal) => (
              <MealRow
                key={meal.id}
                meal={meal}
                onEdit={editable ? () => setEditing({ meal, foods: false }) : undefined}
                onFoods={editable ? () => setEditing({ meal, foods: true }) : undefined}
              />
            ))}
          </ul>
        </section>
      ))}
      {editing && (
        <ChangeMealDialog
          plan={plan}
          meal={editing.meal}
          onlyFoods={editing.foods}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  )
}

/** "pasta 80 g · zucchina ½ pz": le grammature, moltiplicate per ``factor``. */
/** Le dosi a persona della dieta del nutrizionista: valgono al posto delle
 * quantita' della ricetta (che nei ricettari PDF spesso mancano). */
function DietPortion({ text }: { text: string }) {
  return (
    <p className="mt-1 text-body-small text-on-surface">
      <span className="inline-flex items-center gap-0.5 font-medium text-primary">
        <Icon name="clinical_notes" size={14} />
        {gettext('Dieta, a persona:')}
      </span>{' '}
      {text}
    </p>
  )
}

export function Portion({
  lines,
  factor = 1,
  label,
}: {
  lines: PortionLine[]
  factor?: number
  label: string
}) {
  if (!lines.length) return null
  return (
    <p className="mt-1 text-body-small text-on-surface">
      <span className="font-medium text-primary">{label}</span>{' '}
      {lines.map((line, index) => (
        <Fragment key={`${line.name}-${index}`}>
          {index > 0 && <span className="text-on-surface-variant"> · </span>}
          {/* Si va a capo fra un alimento e l'altro, mai dentro "80 g". */}
          <span>
            {line.name}{' '}
            <span className="amount whitespace-nowrap font-medium">
              {line.quantity === null
                ? gettext('a volontà')
                : formatQuantity(line.quantity, line.unit as Unit, factor)}
              {line.approx && (
                <span className="font-normal text-on-surface-variant">
                  {' '}
                  (~{formatQuantity(line.approx.quantity, line.approx.unit, factor)})
                </span>
              )}
            </span>
          </span>
        </Fragment>
      ))}
    </p>
  )
}

export function MealRow({
  meal,
  onEdit,
  onFoods,
}: {
  meal: PlannedMeal
  /** La ricetta (o, nei piani di prima, il pasto). */
  onEdit?: () => void
  /** Gli alimenti del pasto (piani per ingredienti). */
  onFoods?: () => void
}) {
  const recipeLink = useContext(RecipeLinkContext)
  const slot = MEAL_OPTIONS.find((option) => option.value === meal.slot)
  const recipe = meal.recipe
  // Per ingredienti (ADR 0023): prima cosa si mangia, poi come cucinarlo.
  const byIngredients = meal.components.length > 0
  const restrictions = recipe?.warnings.filter((item) => item.kind !== 'dislike') ?? []
  if (meal.free) {
    // Fuori dal piano: niente alimenti né ricetta da mostrare, solo come
    // tornare indietro (il dialog del pasto).
    return (
      <li className="flex items-center gap-3 rounded-row bg-surface p-2">
        <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-[14px] bg-tertiary-container">
          <Icon name="local_dining" size={22} className="text-on-tertiary-container" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-label-small text-on-surface-variant">{slot?.label}</p>
          <p className="text-body-large font-medium">{gettext('Pasto libero')}</p>
          <p className="text-body-small text-on-surface-variant">
            {gettext('Fuori dal piano: niente spesa né frequenze')}
          </p>
        </div>
        {onEdit && (
          <IconButton icon="swap_horiz" label={gettext('Cambia il pasto')} onClick={onEdit} />
        )}
      </li>
    )
  }
  return (
    <li className="flex items-start gap-3 rounded-row bg-surface p-2">
      <div className="relative h-12 w-12 shrink-0 overflow-hidden rounded-[14px]">
        {recipe ? (
          <RecipeCover recipe={recipe} size={28} />
        ) : (
          <div className="flex h-full w-full items-center justify-center bg-surface-container-high">
            <Icon name={slot?.icon ?? 'restaurant'} size={22} className="text-on-surface-variant" />
          </div>
        )}
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-label-small text-on-surface-variant">{slot?.label}</p>
        {byIngredients ? (
          <>
            <Ingredients lines={meal.portion} />
            {recipe ? (
              <p className="mt-1 text-body-small">
                <span className="font-medium text-primary">{gettext('Ricetta:')}</span>{' '}
                <Link to={recipeLink(recipe.id)} className="font-medium hover:underline">
                  {recipe.title}
                </Link>
              </p>
            ) : (
              <Suggestions meal={meal} onOpen={onEdit} />
            )}
          </>
        ) : recipe ? (
          <Link
            to={recipeLink(recipe.id)}
            className="block truncate text-body-large font-medium hover:underline"
          >
            {recipe.title}
          </Link>
        ) : (
          <p className="text-body-medium italic text-on-surface-variant">
            {meal.note || gettext('Nessuna ricetta')}
          </p>
        )}
        <p className="flex flex-wrap items-center gap-x-2 text-body-small text-on-surface-variant">
          {recipe && recipe.total_minutes > 0 && <span>{formatMinutes(recipe.total_minutes)}</span>}
          {meal.cooked_on !== meal.date && (
            <span className="inline-flex items-center gap-0.5 text-primary">
              <Icon name="kitchen" size={14} />
              {interpolate(gettext('cucinato %s'), [formatWeekday(meal.cooked_on)])}
            </span>
          )}
          {recipe && !recipe.in_cookbook && (
            <span className="inline-flex items-center gap-0.5">
              <Icon name={recipe.book ? 'library_books' : 'auto_awesome'} size={14} />
              {recipe.book ? gettext('dal PDF') : gettext('nuova')}
            </span>
          )}
          {restrictions.length > 0 && (
            <span className="inline-flex items-center gap-0.5 text-error">
              <Icon name="warning" size={14} filled />
              {gettext('da controllare')}
            </span>
          )}
        </p>
        {!byIngredients &&
          (meal.diet_portion ? (
            <DietPortion text={meal.diet_portion} />
          ) : (
            <Portion lines={meal.portion ?? []} label={gettext('A porzione:')} />
          ))}
        {(byIngredients || recipe) && meal.note && (
          <p className="mt-1 flex items-start gap-1 text-body-small text-on-surface-variant">
            <Icon name="info" size={14} className="mt-0.5 shrink-0" />
            {meal.note}
          </p>
        )}
      </div>
      {byIngredients && (onFoods || onEdit) ? (
        <div className="flex shrink-0 flex-col">
          {onFoods && (
            <IconButton icon="edit" label={gettext('Cambia gli alimenti')} onClick={onFoods} />
          )}
          {onEdit && (
            <IconButton icon="menu_book" label={gettext('Scegli la ricetta')} onClick={onEdit} />
          )}
        </div>
      ) : (
        onEdit && (
          <IconButton icon="swap_horiz" label={gettext('Cambia il pasto')} onClick={onEdit} />
        )
      )}
    </li>
  )
}

/** Gli alimenti del pasto a persona, in evidenza: sono il piano. */
function Ingredients({ lines, factor = 1 }: { lines: PortionLine[]; factor?: number }) {
  return (
    <p className="text-body-medium md:text-body-large">
      {lines.map((line, index) => (
        <Fragment key={`${line.name}-${index}`}>
          {index > 0 && <span className="text-on-surface-variant"> · </span>}
          <span>
            <span className="amount whitespace-nowrap font-medium">
              {line.quantity === null
                ? gettext('a volontà')
                : formatQuantity(line.quantity, line.unit as Unit, factor)}
            </span>{' '}
            {line.name}
          </span>
        </Fragment>
      ))}
    </p>
  )
}

/** "Ricette suggerite: Zuppa di ceci · ✨ Pasta e ceci". */
function Suggestions({ meal, onOpen }: { meal: PlannedMeal; onOpen?: () => void }) {
  const recipeLink = useContext(RecipeLinkContext)
  const linkable = useContext(SuggestionLinksContext)
  if (!meal.suggestions.length) return null
  return (
    <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-body-small">
      <span className="text-on-surface-variant">
        {ngettext('Ricetta suggerita:', 'Ricette suggerite:', meal.suggestions.length)}
      </span>
      {meal.suggestions.map((item, index) =>
        'recipe' in item ? (
          linkable ? (
            <Link
              key={index}
              to={recipeLink(item.recipe.id)}
              className="font-medium text-primary hover:underline"
            >
              {item.recipe.title}
            </Link>
          ) : (
            <span key={index} className="font-medium">
              {item.recipe.title}
            </span>
          )
        ) : onOpen ? (
          <button
            key={index}
            type="button"
            className="inline-flex items-center gap-0.5 font-medium text-primary hover:underline"
            onClick={onOpen}
          >
            <Icon name="auto_awesome" size={14} />
            {item.title}
          </button>
        ) : (
          <span key={index} className="inline-flex items-center gap-0.5 font-medium">
            <Icon name="auto_awesome" size={14} />
            {item.title}
          </span>
        ),
      )}
    </p>
  )
}

/* ---------------------------------------------------------- cosa cucini ---- */

/**
 * Cosa fa di due pasti lo stesso piatto: gli alimenti, non le grammature (la
 * cena e il suo pranzo-avanzo hanno quelle del proprio pasto nel piano).
 */
export function dishKey(meal: PlannedMeal): string {
  return meal.components
    .map((item) => item.name.trim().toLowerCase())
    .sort()
    .join('|')
}

/** Le quantità da cucinare per un piatto: ogni pasto con le sue grammature e porzioni. */
function cookLines(meals: PlannedMeal[]): PortionLine[] {
  const lines = new Map<string, PortionLine>()
  const sum = (a: string | null | undefined, b: string, servings: number) =>
    String((a == null ? 0 : Number(a)) + Number(b) * servings)
  for (const meal of meals) {
    for (const line of meal.portion ?? []) {
      const key = `${line.name.trim().toLowerCase()}|${line.unit}`
      const current = lines.get(key)
      if (!current) {
        lines.set(key, {
          ...line,
          quantity: line.quantity === null ? null : sum(null, line.quantity, meal.servings),
          approx: line.approx && {
            ...line.approx,
            quantity: sum(null, line.approx.quantity, meal.servings),
          },
        })
        continue
      }
      if (current.quantity !== null && line.quantity !== null) {
        current.quantity = sum(current.quantity, line.quantity, meal.servings)
      }
      if (current.approx && line.approx && current.approx.unit === line.approx.unit) {
        current.approx = {
          ...current.approx,
          quantity: sum(current.approx.quantity, line.approx.quantity, meal.servings),
        }
      }
    }
  }
  return [...lines.values()]
}

export function CookView({
  plan,
  days,
  today,
}: {
  plan: MealPlanDetail
  days: string[]
  today: string
}) {
  const recipeLink = useContext(RecipeLinkContext)
  // Le sessioni: i pasti raggruppati per giorno di cottura; dentro, una riga
  // per piatto con le porzioni sommate. Per ingredienti (ADR 0023) un piatto
  // sono gli stessi alimenti cucinati insieme (la cena e il pranzo-avanzo).
  const sessions = useMemo(() => {
    const visible = new Set(days)
    const byDay = new Map<
      string,
      Map<string, { meal: PlannedMeal; servings: number; for: PlannedMeal[] }>
    >()
    for (const meal of plan.meals) {
      if (!visible.has(meal.date) || meal.free) continue
      let key: string
      if (meal.components.length) {
        key = `c:${dishKey(meal)}:${meal.recipe?.id ?? ''}`
      } else if (meal.recipe) {
        key = `r:${meal.recipe.id}`
      } else {
        continue
      }
      const day = byDay.get(meal.cooked_on) ?? new Map()
      const entry = day.get(key) ?? { meal, servings: 0, for: [] }
      entry.servings += meal.servings
      entry.for.push(meal)
      day.set(key, entry)
      byDay.set(meal.cooked_on, day)
    }
    return [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b))
  }, [plan, days])

  if (!sessions.length) {
    return <EmptyState icon="skillet" title={gettext('Niente da cucinare in questa settimana')} />
  }
  return (
    <div className="grid gap-3 md:grid-cols-2">
      {sessions.map(([day, dishes]) => {
        const items = [...dishes.entries()]
        const minutes = items.reduce(
          (total, [, item]) => total + (item.meal.recipe?.total_minutes ?? 0),
          0,
        )
        return (
          <section
            key={day}
            className={clsx(
              'rounded-card bg-surface-container-low p-4',
              day === today && 'ring-2 ring-primary',
            )}
          >
            <header className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-title-medium">{formatDayLong(day)}</h2>
              <span className="text-body-small text-on-surface-variant">
                {interpolate(ngettext('%s piatto', '%s piatti', items.length), [items.length])}
                {minutes > 0 && ` · ~${formatMinutes(minutes)}`}
              </span>
            </header>
            <ul className="grid gap-2">
              {items.map(([key, item]) => {
                const recipe = item.meal.recipe
                const byIngredients = item.meal.components.length > 0
                const slot = MEAL_OPTIONS.find((o) => o.value === item.meal.slot)
                return (
                  <li key={key} className="flex items-start gap-3 rounded-row bg-surface p-2">
                    <div className="relative h-12 w-12 shrink-0 overflow-hidden rounded-[14px]">
                      {recipe ? (
                        <RecipeCover recipe={recipe} size={28} />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center bg-surface-container-high">
                          <Icon
                            name={slot?.icon ?? 'skillet'}
                            size={22}
                            className="text-on-surface-variant"
                          />
                        </div>
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      {recipe ? (
                        <Link
                          to={recipeLink(recipe.id)}
                          className="block truncate text-body-large font-medium hover:underline"
                        >
                          {recipe.title}
                        </Link>
                      ) : (
                        <p className="truncate text-body-large font-medium">
                          {dishName(item.meal)}
                        </p>
                      )}
                      <p className="text-body-small text-on-surface-variant">
                        {interpolate(ngettext('%s porzione', '%s porzioni', item.servings), [
                          item.servings,
                        ])}
                        {' · '}
                        {interpolate(gettext('per %s'), [
                          item.for
                            .map(
                              (meal) =>
                                `${formatDayShort(meal.date)} ${MEAL_OPTIONS.find((o) => o.value === meal.slot)?.label.toLowerCase()}`,
                            )
                            .join(', '),
                        ])}
                      </p>
                      {byIngredients || !item.meal.diet_portion ? (
                        <Portion lines={cookLines(item.for)} label={gettext('Da cucinare:')} />
                      ) : (
                        <DietPortion text={item.meal.diet_portion} />
                      )}
                      {byIngredients && !recipe && <Suggestions meal={item.meal} />}
                    </div>
                  </li>
                )
              })}
            </ul>
          </section>
        )
      })}
    </div>
  )
}

/* ---------------------------------------------------------- cambio pasto ---- */

type Source = 'cookbook' | 'books' | 'ai'

function ChangeMealDialog({
  plan,
  meal: initial,
  onlyFoods = false,
  onClose,
}: {
  plan: MealPlanDetail
  meal: PlannedMeal
  /** Aperto dalla matita: solo gli alimenti, e salvando si chiude. */
  onlyFoods?: boolean
  onClose: () => void
}) {
  // Il pasto aggiornato: dopo un cambio di alimenti il dialog resta aperto.
  const meal = plan.meals.find((item) => item.id === initial.id) ?? initial
  const [editingFoods, setEditingFoods] = useState(onlyFoods && meal.components.length > 0)
  const update = useUpdateMeal(plan.id)
  const [servings, setServings] = useState(meal.servings)
  const { data: cookbook } = useRecipes({})
  const { data: books } = useBooks()
  const readyBooks = (books ?? []).filter((book) => book.recipe_count > 0)
  const [source, setSource] = useState<Source | null>(null)
  // Con il ricettario vuoto si apre direttamente su "Inventa".
  const active: Source = source ?? (cookbook && cookbook.count === 0 ? 'ai' : 'cookbook')
  const slot = MEAL_OPTIONS.find((option) => option.value === meal.slot)
  const byIngredients = meal.components.length > 0

  const save = async (changes: {
    recipe_id?: string | null
    servings?: number
    free?: boolean
  }) => {
    try {
      await update.mutateAsync({ id: meal.id, ...changes })
      onClose()
    } catch {
      // L'errore si vede nel dialog.
    }
  }

  const tabs: { value: Source; label: string; icon: string }[] = [
    { value: 'cookbook', label: gettext('Il mio ricettario'), icon: 'menu_book' },
    ...(readyBooks.length
      ? [{ value: 'books' as const, label: gettext('Ricettari PDF'), icon: 'library_books' }]
      : []),
    { value: 'ai', label: gettext('Inventa'), icon: 'auto_awesome' },
  ]

  const title = `${formatDayLong(meal.date)} · ${slot?.label ?? ''}`
  if (meal.free) {
    return (
      <Modal open onClose={onClose} title={title}>
        <div className="grid gap-4">
          <div className="flex items-start gap-3 rounded-row bg-surface-container-low p-3">
            <Icon name="local_dining" size={22} className="mt-0.5 text-tertiary" />
            <p className="text-body-medium">
              {gettext(
                'È un pasto libero: mangi fuori dal piano. Non entra nella spesa, in Scontrino e nelle frequenze della settimana.',
              )}
            </p>
          </div>
          <ErrorBanner error={update.error} />
          <div className="flex flex-wrap justify-between gap-2">
            <button type="button" className="btn-tonal" onClick={() => save({ free: false })}>
              <Icon name="undo" size={20} />
              {gettext('Torna al piano')}
            </button>
            <button type="button" className="btn-text" onClick={onClose}>
              {gettext('Chiudi')}
            </button>
          </div>
        </div>
      </Modal>
    )
  }
  if (editingFoods) {
    return (
      <Modal open onClose={onClose} title={title}>
        <FoodsEditor
          plan={plan}
          meal={meal}
          onDone={onlyFoods ? onClose : () => setEditingFoods(false)}
        />
      </Modal>
    )
  }

  return (
    <Modal open onClose={onClose} title={title}>
      <div className="grid gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="text-body-large">{gettext('Porzioni')}</span>
          <Stepper
            label={gettext('Porzioni')}
            value={servings}
            min={1}
            max={50}
            onChange={setServings}
          />
        </div>
        {servings !== meal.servings && (
          <button type="button" className="btn-tonal w-fit" onClick={() => save({ servings })}>
            {gettext('Salva le porzioni')}
          </button>
        )}
        {byIngredients && (
          <>
            <div className="rounded-row bg-surface-container-low p-3">
              <div className="mb-1 flex flex-wrap items-center justify-between gap-x-2">
                <p className="text-label-medium text-on-surface-variant">
                  {gettext('Cosa mangi, a persona')}
                </p>
                <button
                  type="button"
                  className="btn-text btn-sm -mr-2"
                  onClick={() => setEditingFoods(true)}
                >
                  <Icon name="edit" size={18} />
                  {gettext('Cambia gli alimenti')}
                </button>
              </div>
              <Ingredients lines={meal.portion} />
            </div>
            <SuggestionPicker plan={plan} meal={meal} onPick={(id) => save({ recipe_id: id })} />
            <p className="text-label-large text-on-surface-variant">
              {meal.suggestions.length
                ? gettext('Oppure un’altra ricetta con questi ingredienti')
                : gettext('Una ricetta con questi ingredienti')}
            </p>
          </>
        )}
        <div className="flex flex-wrap gap-2">
          {tabs.map((tab) => (
            <Chip
              key={tab.value}
              icon={tab.icon}
              label={tab.label}
              selected={active === tab.value}
              onClick={() => setSource(tab.value)}
            />
          ))}
        </div>
        {active === 'cookbook' && (
          <RecipePicker
            meal={meal}
            onPick={(id) => save({ recipe_id: id })}
            empty={gettext(
              'Il tuo ricettario è vuoto: prova un ricettario PDF o fatti inventare una ricetta.',
            )}
            placeholder={gettext('Cerca nel tuo ricettario')}
          />
        )}
        {active === 'books' && (
          <BookPicker meal={meal} books={readyBooks} onPick={(id) => save({ recipe_id: id })} />
        )}
        {active === 'ai' && (
          <MealIdeas plan={plan} meal={meal} onPick={(id) => save({ recipe_id: id })} />
        )}
        <ErrorBanner error={update.error} />
        <div className="flex flex-wrap justify-between gap-2">
          <div className="flex flex-wrap gap-1">
            {meal.recipe && (
              <button
                type="button"
                className="btn-text text-error"
                onClick={() => save({ recipe_id: null })}
              >
                <Icon name="do_not_disturb_on" size={20} />
                {gettext('Togli la ricetta')}
              </button>
            )}
            {/* Un pasto fuori dal piano (ADR 0030): al ristorante, da amici, al bar. */}
            <button type="button" className="btn-text" onClick={() => save({ free: true })}>
              <Icon name="local_dining" size={20} />
              {gettext('Pasto libero')}
            </button>
          </div>
          <button type="button" className="btn-text" onClick={onClose}>
            {gettext('Chiudi')}
          </button>
        </div>
      </div>
    </Modal>
  )
}

const MAIN_SLOTS = new Set(['lunch', 'dinner'])
const FOOD_UNITS = ['g', 'ml', 'pz'] as const
const SWAPS_SHOWN = 6

type FoodRow = {
  key: number
  name: string
  quantity: string
  unit: (typeof FOOD_UNITS)[number]
  /** L'alimento del pasto da cui viene la riga: i suoi equivalenti. */
  from: number | null
  /** Il nome (minuscolo) per cui la quantità è già decisa: dal piano, da un
   * chip, scritta a mano o già chiesta. Se il nome cambia si stima di nuovo. */
  known: string
  /** Da dove viene la quantità stimata, mentre la si chiede o dopo. */
  hint?: { loading: true } | ({ loading?: false } & FoodEstimate)
}

// Quanto aspettare dopo l'ultima lettera prima di stimare la quantità.
const ESTIMATE_DELAY_MS = 700

function toRow(component: MealComponent, index: number): FoodRow {
  return {
    key: index,
    name: component.name,
    quantity: component.quantity === null ? '' : String(component.quantity).replace('.', ','),
    unit: component.unit === '' ? 'g' : component.unit,
    from: index,
    known: component.name.trim().toLowerCase(),
  }
}

/** Da dove viene la quantità di un alimento scritto a mano (ADR 0032). */
function EstimateHint({ hint }: { hint: NonNullable<FoodRow['hint']> }) {
  const [icon, text, tone] = hint.loading
    ? ['hourglass_empty', gettext('Stimo la quantità…'), '']
    : hint.problem
      ? ['block', hint.problem, 'text-error']
      : hint.source === 'plan'
        ? ['check', gettext('Quantità dal piano del nutrizionista.'), '']
        : hint.source === 'ai'
          ? [
              'auto_awesome',
              interpolate(gettext('Stima dell’AI, non del nutrizionista: %s'), [hint.note ?? '']),
              '',
            ]
          : ['info', gettext('Il piano non lo nomina: controlla tu la quantità.'), '']
  return (
    <p
      className={clsx(
        'mt-1.5 flex items-start gap-1 px-1 text-body-small',
        tone || 'text-on-surface-variant',
      )}
      aria-live="polite"
    >
      <Icon name={icon} size={16} className="mt-0.5 shrink-0" />
      {text}
    </p>
  )
}

/**
 * Gli alimenti del pasto cambiati a mano (ADR 0023): nome, quantità a persona
 * (vuota = a volontà) e unità. Sotto ogni alimento gli equivalenti delle
 * sostituzioni del piano, con la grammatura già fatta. Vale per tutto il
 * piatto: la cena e il suo pranzo-avanzo cambiano insieme.
 */
function FoodsEditor({
  plan,
  meal,
  onDone,
}: {
  plan: MealPlanDetail
  meal: PlannedMeal
  onDone: () => void
}) {
  const update = useUpdateMeal(plan.id)
  const { data } = useMealSwaps(plan.id, meal.id)
  const [rows, setRows] = useState<FoodRow[]>(() => meal.components.map(toRow))
  const [nextKey, setNextKey] = useState(meal.components.length)
  // Le righe con tutti gli equivalenti aperti: di solito bastano i primi.
  const [expanded, setExpanded] = useState<Set<number>>(new Set())
  const sameDish = plan.meals.filter(
    (other) =>
      other.id !== meal.id &&
      other.cooked_on === meal.cooked_on &&
      (MAIN_SLOTS.has(meal.slot) ? MAIN_SLOTS.has(other.slot) : other.slot === meal.slot) &&
      dishKey(other) === dishKey(meal),
  )
  const change = (key: number, patch: Partial<FoodRow>) =>
    setRows((current) => current.map((row) => (row.key === key ? { ...row, ...patch } : row)))

  // Un alimento scritto a mano: appena si smette di scrivere la quantità si
  // riempie da sola, dal piano o con una stima dell'AI (ADR 0032).
  const estimate = useEstimateFood(plan.id, meal.id).mutateAsync
  const timers = useRef(new Map<number, number>())
  useEffect(() => {
    const pending = timers.current
    for (const row of rows) {
      window.clearTimeout(pending.get(row.key))
      pending.delete(row.key)
      const name = row.name.trim()
      if (!name || name.toLowerCase() === row.known) continue
      const timer = window.setTimeout(() => {
        change(row.key, { known: name.toLowerCase(), hint: { loading: true } })
        estimate({ name, replaces: row.from })
          .then((result) =>
            setRows((current) =>
              current.map((r) => {
                // Cambiato di nuovo, o la quantità scritta a mano nel frattempo.
                if (r.key !== row.key || r.name.trim() !== name || !r.hint?.loading) return r
                if (result.source === null) return { ...r, hint: result }
                return {
                  ...r,
                  quantity:
                    result.quantity === null ? '' : String(result.quantity).replace('.', ','),
                  unit: result.unit === '' ? r.unit : result.unit,
                  hint: result,
                }
              }),
            ),
          )
          .catch(() =>
            setRows((current) =>
              current.map((r) => (r.key === row.key && r.hint?.loading ? { ...r, hint: undefined } : r)),
            ),
          )
      }, ESTIMATE_DELAY_MS)
      pending.set(row.key, timer)
    }
  }, [rows, estimate])
  useEffect(() => {
    const pending = timers.current
    return () => pending.forEach((timer) => window.clearTimeout(timer))
  }, [])
  const filled = rows.filter((row) => row.name.trim())

  const save = async () => {
    const components: MealComponent[] = filled.map((row) => {
      const number = Number(row.quantity.replace(',', '.'))
      const quantity = row.quantity.trim() && Number.isFinite(number) && number > 0 ? number : null
      return { name: row.name.trim(), quantity, unit: quantity === null ? '' : row.unit }
    })
    try {
      await update.mutateAsync({ id: meal.id, components })
      onDone()
    } catch {
      // L'errore (es. un alimento che non puoi mangiare) si vede qui sotto.
    }
  }

  return (
    <div className="grid gap-3">
      <p className="text-label-large text-on-surface-variant">{gettext('Cosa mangi, a persona')}</p>
      <ul className="grid gap-2">
        {rows.map((row) => {
          const all = row.from === null ? [] : (data?.swaps[row.from] ?? [])
          const open = expanded.has(row.key) || all.length <= SWAPS_SHOWN + 1
          const swaps = open ? all : all.slice(0, SWAPS_SHOWN)
          return (
            <li key={row.key} className="rounded-row bg-surface-container-low p-2">
              <div className="flex items-start gap-1">
                {/* Su telefono il nome sta su una riga sua: deve leggersi intero. */}
                <div className="grid min-w-0 flex-1 grid-cols-2 gap-2 sm:grid-cols-[minmax(0,1fr)_5rem_4.75rem]">
                  <label className="field col-span-2 block bg-surface sm:col-span-1">
                    <span className="field-label">{gettext('Alimento')}</span>
                    <input
                      className="field-input"
                      value={row.name}
                      maxLength={80}
                      onChange={(event) => change(row.key, { name: event.target.value })}
                    />
                  </label>
                  <label className="field block bg-surface">
                    <span className="field-label">{gettext('Quantità')}</span>
                    <input
                      className="field-input"
                      inputMode="decimal"
                      placeholder={gettext('a volontà')}
                      value={row.quantity}
                      onChange={(event) =>
                        change(row.key, {
                          quantity: event.target.value.replace(/[^\d.,]/g, ''),
                          // Scritta a mano: vale quella, niente stima.
                          known: row.name.trim().toLowerCase(),
                          hint: undefined,
                        })
                      }
                    />
                  </label>
                  <label className="field block bg-surface">
                    <span className="field-label">{gettext('Unità')}</span>
                    <select
                      className="field-input"
                      value={row.unit}
                      onChange={(event) =>
                        change(row.key, {
                          unit: event.target.value as FoodRow['unit'],
                          known: row.name.trim().toLowerCase(),
                          hint: undefined,
                        })
                      }
                    >
                      {FOOD_UNITS.map((unit) => (
                        <option key={unit} value={unit}>
                          {unitLabel(unit, 2)}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                <IconButton
                  icon="close"
                  label={gettext('Togli l’alimento')}
                  className="mt-2"
                  onClick={() => setRows((current) => current.filter((r) => r.key !== row.key))}
                />
              </div>
              {row.hint && <EstimateHint hint={row.hint} />}
              {swaps.length > 0 && (
                <div className="mt-2 flex flex-wrap items-center gap-1.5 px-1">
                  <span className="text-body-small text-on-surface-variant">
                    {gettext('Al suo posto:')}
                  </span>
                  {swaps.map((swap) => (
                    <Chip
                      key={swap.name}
                      icon="swap_horiz"
                      selected={row.name === swap.name}
                      label={`${swap.name} ${formatQuantity(String(swap.quantity), swap.unit as Unit)}`}
                      onClick={() =>
                        change(row.key, {
                          name: swap.name,
                          quantity: String(swap.quantity).replace('.', ','),
                          unit: swap.unit === '' ? 'g' : swap.unit,
                          known: swap.name.trim().toLowerCase(),
                          hint: undefined,
                        })
                      }
                    />
                  ))}
                  {!open && (
                    <Chip
                      variant="assist"
                      icon="expand_more"
                      label={interpolate(gettext('Altri %s'), [all.length - SWAPS_SHOWN])}
                      onClick={() => setExpanded((current) => new Set(current).add(row.key))}
                    />
                  )}
                </div>
              )}
            </li>
          )
        })}
      </ul>
      <button
        type="button"
        className="btn-text w-fit"
        onClick={() => {
          setRows((current) => [
            ...current,
            { key: nextKey, name: '', quantity: '', unit: 'g', from: null, known: '' },
          ])
          setNextKey(nextKey + 1)
        }}
      >
        <Icon name="add" size={20} />
        {gettext('Aggiungi un alimento')}
      </button>
      {meal.recipe && (
        <p className="flex items-start gap-1 text-body-small text-on-surface-variant">
          <Icon name="info" size={16} className="mt-0.5 shrink-0" />
          {interpolate(
            gettext(
              'Se cambi un alimento si toglie la ricetta scelta (%s): poi ne scegli un’altra.',
            ),
            [meal.recipe.title],
          )}
        </p>
      )}
      {sameDish.length > 0 && (
        <p className="flex items-start gap-1 text-body-small text-on-surface-variant">
          <Icon name="info" size={16} className="mt-0.5 shrink-0" />
          {interpolate(gettext('Cambia anche %s: è lo stesso piatto.'), [
            sameDish
              .map(
                (other) =>
                  `${formatDayShort(other.date)} ${MEAL_OPTIONS.find((o) => o.value === other.slot)?.label.toLowerCase()}`,
              )
              .join(', '),
          ])}
        </p>
      )}
      <ErrorBanner error={update.error} />
      <div className="flex justify-end gap-2">
        <button type="button" className="btn-text" onClick={onDone}>
          {gettext('Annulla')}
        </button>
        <button
          type="button"
          className="btn-filled"
          disabled={update.isPending || filled.length === 0}
          onClick={save}
        >
          <Icon name="check" size={20} />
          {gettext('Salva gli alimenti')}
        </button>
      </div>
    </div>
  )
}

/** Ricerca nel ricettario o in un ricettario PDF (``book``) e scelta. */
function RecipePicker({
  meal,
  book,
  onPick,
  empty,
  placeholder,
}: {
  meal: PlannedMeal
  book?: string
  onPick: (id: string) => void
  empty: string
  placeholder: string
}) {
  const [text, setText] = useState('')
  const [query, setQuery] = useState('')
  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(text.trim()), 250)
    return () => window.clearTimeout(timer)
  }, [text])
  const { data: recipes, isPending } = useRecipes({ q: query, book })
  return (
    <div className="grid gap-2">
      <label className="flex items-center gap-3 rounded-pill bg-surface-container-high px-5 py-3">
        <Icon name="search" size={22} className="text-on-surface-variant" />
        <input
          className="min-w-0 flex-1 bg-transparent text-body-large outline-none"
          placeholder={placeholder}
          value={text}
          onChange={(event) => setText(event.target.value)}
          type="search"
        />
      </label>
      {!isPending && !recipes?.results.length && (
        <p className="px-1 text-body-medium text-on-surface-variant">
          {query ? gettext('Nessuna ricetta trovata.') : empty}
        </p>
      )}
      <ul className="grid max-h-72 gap-1 overflow-y-auto">
        {recipes?.results.map((recipe) => (
          <li key={recipe.id}>
            <PickRow recipe={recipe} current={recipe.id === meal.recipe?.id} onPick={onPick} />
          </li>
        ))}
      </ul>
    </div>
  )
}

function BookPicker({
  meal,
  books,
  onPick,
}: {
  meal: PlannedMeal
  books: RecipeBook[]
  onPick: (id: string) => void
}) {
  const [bookId, setBookId] = useState(books[0]?.id)
  return (
    <div className="grid gap-2">
      {books.length > 1 && (
        <div className="flex flex-wrap gap-2">
          {books.map((book) => (
            <Chip
              key={book.id}
              label={book.title}
              selected={book.id === bookId}
              onClick={() => setBookId(book.id)}
            />
          ))}
        </div>
      )}
      {bookId && (
        <RecipePicker
          key={bookId}
          meal={meal}
          book={bookId}
          onPick={onPick}
          empty={gettext('Questo ricettario non ha ricette.')}
          placeholder={gettext('Cerca nel ricettario PDF')}
        />
      )}
    </div>
  )
}

function PickRow({
  recipe,
  current,
  onPick,
}: {
  recipe: RecipeSummary
  current: boolean
  onPick: (id: string) => void
}) {
  return (
    <button
      type="button"
      className={clsx(
        'state flex w-full items-center gap-3 rounded-row px-3 py-2 text-left',
        current && 'bg-primary-container',
      )}
      onClick={() => onPick(recipe.id)}
    >
      <span className="relative h-9 w-9 shrink-0 overflow-hidden rounded-[10px]">
        <RecipeCover recipe={recipe} size={20} />
      </span>
      <span className="min-w-0 flex-1 truncate text-body-large">{recipe.title}</span>
      {recipe.warnings.some((item) => item.kind !== 'dislike') && (
        <span title={gettext('Tocca un’allergia o un’intolleranza del profilo')}>
          <Icon name="warning" size={18} filled className="text-error" />
        </span>
      )}
      {recipe.total_minutes > 0 && (
        <span className="text-body-small text-on-surface-variant">
          {formatMinutes(recipe.total_minutes)}
        </span>
      )}
    </button>
  )
}

/**
 * Le ricette suggerite per gli ingredienti del pasto (ADR 0023): quelle vere
 * si approvano con un tocco; un'idea si fa scrivere per intero e poi si approva.
 */
function SuggestionPicker({
  plan,
  meal,
  onPick,
}: {
  plan: MealPlanDetail
  meal: PlannedMeal
  onPick: (id: string) => void
}) {
  const client = useQueryClient()
  const write = useWriteSuggestion(plan.id)
  // Una ricetta col modello veloce: funzione piccola (ADR 0023).
  const gate = useAiGate('meal_recipe', { fast: true })
  const [jobs, setJobs] = useState<Record<number, string>>({})
  if (!meal.suggestions.length) return null
  return (
    <div className="grid gap-1">
      <p className="text-label-large text-on-surface-variant">
        {gettext('Ricette suggerite: tocca quella che cucini')}
      </p>
      <ul className="grid gap-1">
        {meal.suggestions.map((item, index) => (
          <li key={index}>
            {'recipe' in item ? (
              <PickRow
                recipe={item.recipe}
                current={item.recipe.id === meal.recipe?.id}
                onPick={onPick}
              />
            ) : (
              <IdeaRow
                title={item.title}
                idea={item.idea}
                jobId={jobs[index]}
                disabled={!gate.allowed || write.isPending}
                large={gate.large}
                onWrite={async () => {
                  try {
                    const job = await write.mutateAsync({ mealId: meal.id, index })
                    setJobs((current) => ({ ...current, [index]: job.id }))
                  } catch {
                    // Errore sotto.
                  }
                }}
                onWritten={() => void client.invalidateQueries({ queryKey: keys.plan(plan.id) })}
                onPick={onPick}
              />
            )}
          </li>
        ))}
      </ul>
      <ErrorBanner error={write.error} />
    </div>
  )
}

function IdeaRow({
  title,
  idea,
  jobId,
  disabled,
  large,
  onWrite,
  onWritten,
  onPick,
}: {
  title: string
  idea: string
  jobId?: string
  disabled: boolean
  large: boolean
  onWrite: () => void
  onWritten: () => void
  onPick: (id: string) => void
}) {
  const { data: job } = useJob(jobId)
  const working = !!jobId && (!job || job.status === 'queued' || job.status === 'running')
  const written = job?.status === 'ready' ? job.result.recipe : undefined
  useEffect(() => {
    if (written) onWritten()
    // Solo quando arriva la ricetta.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [written?.id])
  if (written) {
    return (
      <div className="grid gap-1">
        <PickRow recipe={written} current={false} onPick={onPick} />
        <Link to={`/ricette/${written.id}`} className="btn-text btn-sm w-fit">
          <Icon name="open_in_new" size={18} />
          {gettext('Leggi la ricetta')}
        </Link>
      </div>
    )
  }
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-row px-3 py-2">
      <Icon name="auto_awesome" size={20} className="text-primary" />
      <span className="min-w-0 flex-1">
        <span className="block text-body-large">{title}</span>
        {idea && <span className="block text-body-small text-on-surface-variant">{idea}</span>}
        {working && (
          <span className="block text-body-small text-on-surface-variant">
            {gettext('Scrivo la ricetta con questi ingredienti…')}
          </span>
        )}
        {job?.status === 'failed' && (
          <span className="block text-body-small text-error">{job.error}</span>
        )}
      </span>
      <button
        type="button"
        className="btn-tonal btn-sm"
        disabled={disabled || working}
        onClick={onWrite}
      >
        {gettext('Scrivi la ricetta')}
        {large && <AiKeyIcon size={16} />}
      </button>
      <AiCost feature="meal_recipe" fast />
    </div>
  )
}

/** "Inventa": due ricette nuove per questo pasto, scritte dall'AI in un job. */
function MealIdeas({
  plan,
  meal,
  onPick,
}: {
  plan: MealPlanDetail
  meal: PlannedMeal
  onPick: (id: string) => void
}) {
  const ask = useMealIdeas(plan.id)
  const [hint, setHint] = useState('')
  const [jobId, setJobId] = useState<string>()
  const { data: job } = useJob(jobId)
  const working = ask.isPending || job?.status === 'queued' || job?.status === 'running'
  const ideas = job?.status === 'ready' ? (job.result.ideas ?? []) : []
  return (
    <div className="grid gap-3">
      <Field
        label={gettext('Hai un desiderio? (facoltativo)')}
        hint={gettext('Es. “qualcosa col pesce”, “leggero”, “da portare in ufficio”.')}
      >
        <input
          className="field-input"
          maxLength={200}
          value={hint}
          onChange={(event) => setHint(event.target.value)}
        />
      </Field>
      <button
        type="button"
        className="btn-filled w-fit"
        disabled={working}
        onClick={async () => {
          try {
            const started = await ask.mutateAsync({ mealId: meal.id, hint })
            setJobId(started.id)
          } catch {
            // Errore sotto.
          }
        }}
      >
        <Icon name="auto_awesome" size={20} />
        {ideas.length ? gettext('Altre idee') : gettext('Proponimi due ricette')}
      </button>
      {working && (
        <p className="flex items-center gap-2 text-body-medium text-on-surface-variant">
          <Icon name="hourglass_top" size={20} className="animate-pulse" />
          {gettext('Scrivo due ricette adatte a questo pasto…')}
        </p>
      )}
      {job?.status === 'ready' && !ideas.length && (
        <p className="text-body-medium text-on-surface-variant">
          {gettext('Questa volta niente di adatto: riprova, magari con un desiderio.')}
        </p>
      )}
      {ideas.length > 0 && (
        <ul className="grid gap-1">
          {ideas.map((recipe) => (
            <li key={recipe.id}>
              <PickRow recipe={recipe} current={false} onPick={onPick} />
            </li>
          ))}
        </ul>
      )}
      <ErrorBanner error={ask.error ?? (job?.status === 'failed' ? job.error : null)} />
    </div>
  )
}
