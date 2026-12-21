import clsx from 'clsx'
import { useState } from 'react'

import { usePlanShopping, useUpdatePreparation } from '../../api/hooks'
import { useConfirm } from '../../components/ConfirmDialog'
import { Chip, ErrorBanner, Icon, IconButton, Skeleton } from '../../components/ui'
import { gettext, interpolate, intlLocale, ngettext } from '../../lib/i18n'
import type {
  Category,
  MealComponent,
  MealPlanDetail,
  MealSlot,
  PlanShoppingItem,
  Preparation,
  PrepSession,
} from '../../lib/types'
import { MEAL_OPTIONS } from '../profile/options'
import { formatDayLong, formatDayShort } from './dates'
import { TOOL_OPTIONS } from './options'

/**
 * Il piano "spesa e meal prep" (ADR 0035): niente menu pasto per pasto. Per
 * ogni settimana la spesa, le sessioni in cui cucinare le basi (con le
 * quantita' gia' per tutti i pasti e tutte le persone) e le scorte per
 * colazioni e spuntini; i pasti si compongono con le idee della sessione.
 */
export function BatchView({
  plan,
  week,
  days,
  today,
  onScontrino,
  readOnly = false,
}: {
  plan: MealPlanDetail
  week: number
  days: string[]
  today: string
  onScontrino?: () => void
  readOnly?: boolean
}) {
  const visible = new Set(days)
  const sessions = plan.prep_sessions.filter((session) => visible.has(session.date))
  const stock = sessions.filter((session) => session.stock)
  const cooking = sessions.filter((session) => !session.stock)
  return (
    <div className="grid gap-4">
      <BatchFrequencies plan={plan} sessions={sessions} days={days} />
      {cooking.map((session) => (
        <SessionCard
          key={session.id}
          plan={plan}
          session={session}
          today={today}
          readOnly={readOnly}
        />
      ))}
      {stock.map((session) => (
        <SessionCard
          key={session.id}
          plan={plan}
          session={session}
          today={today}
          readOnly={readOnly}
        />
      ))}
      {!readOnly && <ShoppingCard plan={plan} week={week} onScontrino={onScontrino} />}
    </div>
  )
}

const SLOT_LABEL = Object.fromEntries(MEAL_OPTIONS.map((option) => [option.value, option.label]))
const TOOLS = Object.fromEntries(TOOL_OPTIONS.map((option) => [option.value, option]))

/** "Pranzo: lun 14, mar 15 · Cena: lun 14" */
function coversText(session: PrepSession): string {
  return session.covers
    .map(
      (cover) =>
        `${SLOT_LABEL[cover.slot as MealSlot]}: ${cover.dates.map(formatDayShort).join(', ')}`,
    )
    .join(' · ')
}

function mealsOf(session: PrepSession): number {
  return session.covers.reduce((total, cover) => total + cover.dates.length, 0)
}

/** La quantita' da cucinare: a porzione x porzioni x persone. */
function totalLine(component: MealComponent, portions: number, servings: number): string {
  if (component.quantity === null) return `${component.name} ${gettext('a volontà')}`
  const total = component.quantity * portions * servings
  const unit = component.unit || 'g'
  if (unit === 'g' && total >= 1000) return `${component.name} ${formatNumber(total / 1000)} kg`
  if (unit === 'ml' && total >= 1000) return `${component.name} ${formatNumber(total / 1000)} l`
  return `${component.name} ${formatNumber(total)} ${unit}`
}

function formatNumber(value: number): string {
  return new Intl.NumberFormat(intlLocale(), { maximumFractionDigits: 1 }).format(value)
}

function SessionCard({
  plan,
  session,
  today,
  readOnly,
}: {
  plan: MealPlanDetail
  session: PrepSession
  today: string
  readOnly: boolean
}) {
  const servings = plan.settings.servings
  const meals = mealsOf(session)
  const done = session.items.filter((item) => item.done).length
  return (
    <section
      className={clsx(
        'grid gap-3 rounded-card p-4 md:p-5',
        session.date === today && !session.stock
          ? 'bg-primary-container text-on-primary-container'
          : 'bg-surface-container-low',
      )}
    >
      <header className="flex flex-wrap items-start gap-3">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[14px] bg-primary text-on-primary">
          <Icon name={session.stock ? 'shopping_basket' : 'skillet'} size={24} />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-title-medium">
            {session.stock
              ? gettext('Scorte della settimana')
              : session.date === today
                ? gettext('Oggi cucini')
                : interpolate(gettext('Sessione di %s'), [formatDayLong(session.date).toLowerCase()])}
          </h2>
          <p className="text-body-small opacity-80">
            {session.stock
              ? interpolate(gettext('Da avere in casa per %s'), [
                  session.covers
                    .map((cover) => SLOT_LABEL[cover.slot as MealSlot]?.toLowerCase())
                    .join(', '),
                ])
              : [
                  interpolate(ngettext('%s pasto a persona', '%s pasti a persona', meals), [
                    meals,
                  ]),
                  coversText(session),
                ].join(' · ')}
          </p>
        </div>
        {session.items.length > 0 && (
          <span className="rounded-full bg-surface px-3 py-1 text-label-medium text-on-surface">
            {done}/{session.items.length}
          </span>
        )}
      </header>
      {session.note && (
        <p className="flex items-start gap-2 rounded-row bg-tertiary-container px-3 py-2 text-body-small text-on-tertiary-container">
          <Icon name="info" size={18} className="mt-0.5 shrink-0" />
          {session.note}
        </p>
      )}
      <ul className="grid gap-2">
        {session.items.map((item) => (
          <PreparationRow
            key={item.id}
            planId={plan.id}
            item={item}
            servings={servings}
            stock={session.stock}
            readOnly={readOnly}
          />
        ))}
      </ul>
      {session.ideas.length > 0 && (
        <div className="grid gap-2">
          <h3 className="flex items-center gap-2 text-title-small">
            <Icon name="lightbulb" size={18} />
            {gettext('Come comporre i pasti')}
          </h3>
          <div className="flex flex-wrap gap-2">
            {session.ideas.map((idea) => (
              <span
                key={idea.title}
                title={idea.uses.join(' + ')}
                className="rounded-row bg-surface px-3 py-2 text-body-medium text-on-surface"
              >
                {idea.title}
              </span>
            ))}
          </div>
        </div>
      )}
    </section>
  )
}

function PreparationRow({
  planId,
  item,
  servings,
  stock,
  readOnly,
}: {
  planId: string
  item: Preparation
  servings: number
  stock: boolean
  readOnly: boolean
}) {
  const update = useUpdatePreparation(planId)
  const confirm = useConfirm()
  const [open, setOpen] = useState(false)
  return (
    <li
      className={clsx(
        'grid gap-2 rounded-row bg-surface px-3 py-3 text-on-surface',
        item.done && 'opacity-70',
      )}
    >
      <div className="flex items-start gap-3">
        <button
          type="button"
          role="checkbox"
          aria-checked={item.done}
          disabled={readOnly || update.isPending}
          aria-label={
            stock ? gettext('Segna come comprata') : gettext('Segna come fatta')
          }
          onClick={() => update.mutate({ id: item.id, done: !item.done })}
          className="state -m-1 rounded-full p-1 text-primary"
        >
          <Icon
            name={item.done ? 'check_circle' : 'radio_button_unchecked'}
            size={24}
            filled={item.done}
          />
        </button>
        <button
          type="button"
          className="min-w-0 flex-1 text-left"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          <span
            className={clsx('block text-body-large font-medium', item.done && 'line-through')}
          >
            {item.title}
          </span>
          <span className="block text-body-small text-on-surface-variant">
            {item.components
              .map((component) => totalLine(component, item.portions, servings))
              .join(', ')}
          </span>
          <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-label-medium text-on-surface-variant">
            <span className="inline-flex items-center gap-1">
              <Icon name="restaurant" size={14} />
              {stock
                ? interpolate(ngettext('%s volta', '%s volte', item.portions), [item.portions])
                : interpolate(ngettext('%s pasto', '%s pasti', item.portions), [item.portions])}
            </span>
            {item.tools.map((tool) => (
              <span key={tool} className="inline-flex items-center gap-1">
                <Icon name={TOOLS[tool]?.icon ?? 'kitchen'} size={14} />
                {TOOLS[tool]?.label}
              </span>
            ))}
            {item.keeps_days !== null && !stock && (
              <span className="inline-flex items-center gap-1">
                <Icon name="kitchen" size={14} />
                {interpolate(ngettext('%s giorno in frigo', '%s giorni in frigo', item.keeps_days), [
                  item.keeps_days,
                ])}
              </span>
            )}
          </span>
        </button>
        {!readOnly && (
          <IconButton
            icon="delete"
            size="sm"
            label={gettext('Togli la preparazione')}
            onClick={async () => {
              const ok = await confirm({
                title: gettext('Togliere la preparazione?'),
                message: gettext('Esce anche dalla spesa e da Scontrino.'),
                confirmLabel: gettext('Togli'),
                icon: 'delete',
                destructive: true,
              })
              if (ok) update.mutate({ id: item.id, remove: true })
            }}
          />
        )}
      </div>
      {open && (
        <div className="ml-9 grid gap-1 text-body-medium">
          {item.method && <p>{item.method}</p>}
          <p className="text-body-small text-on-surface-variant">
            {interpolate(gettext('A porzione: %s'), [
              item.components
                .map((component) =>
                  component.quantity === null
                    ? `${component.name} ${gettext('a volontà')}`
                    : `${component.name} ${component.quantity} ${component.unit}`,
                )
                .join(', '),
            ])}
          </p>
        </div>
      )}
      {item.note && (
        <p className="ml-9 text-body-small text-tertiary">{item.note}</p>
      )}
      <ErrorBanner error={update.error} />
    </li>
  )
}

/** "Legumi 3/3": le frequenze contate sulle porzioni delle preparazioni. */
function BatchFrequencies({
  plan,
  sessions,
  days,
}: {
  plan: MealPlanDetail
  sessions: PrepSession[]
  days: string[]
}) {
  const weekly = plan.nutritionist?.weekly ?? []
  const items = sessions.flatMap((session) => session.items)
  if (!weekly.length || !items.length) return null
  return (
    <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-body-small text-on-surface-variant">
      <span className="inline-flex items-center gap-1 font-medium text-on-surface">
        <Icon name="event_repeat" size={16} />
        {gettext('Frequenze della settimana:')}
      </span>
      {weekly.map((rule) => {
        const target = Math.round((rule.times * days.length) / 7)
        const count = items
          .filter((item) => item.diet_foods.includes(rule.food))
          .reduce((total, item) => total + item.portions, 0)
        return (
          <span
            key={rule.food}
            className={clsx('whitespace-nowrap', count !== target && 'font-medium text-error')}
          >
            {rule.food} {count}/{target}
          </span>
        )
      })}
    </p>
  )
}

const CATEGORY_LABELS: Record<Category, string> = {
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

function ShoppingCard({
  plan,
  week,
  onScontrino,
}: {
  plan: MealPlanDetail
  week: number
  onScontrino?: () => void
}) {
  const [whole, setWhole] = useState(false)
  const { data: items, error } = usePlanShopping(plan.id, whole ? null : week)
  const toBuy = (items ?? []).filter((item) => !item.in_pantry)
  const pantry = (items ?? []).filter((item) => item.in_pantry)
  const groups = new Map<string, PlanShoppingItem[]>()
  for (const item of toBuy) {
    groups.set(item.category, [...(groups.get(item.category) ?? []), item])
  }
  return (
    <section className="grid gap-3 rounded-card bg-surface-container-low p-4 md:p-5">
      <header className="flex flex-wrap items-center gap-3">
        <Icon name="receipt_long" size={24} className="text-primary" />
        <h2 className="flex-1 text-title-medium">{gettext('La spesa')}</h2>
        {plan.weeks_total > 1 && (
          <div className="flex gap-2">
            <Chip
              label={gettext('Questa settimana')}
              selected={!whole}
              onClick={() => setWhole(false)}
            />
            <Chip label={gettext('Tutto il piano')} selected={whole} onClick={() => setWhole(true)} />
          </div>
        )}
      </header>
      <ErrorBanner error={error} />
      {!items ? (
        <Skeleton className="h-32 rounded-row" />
      ) : !toBuy.length ? (
        <p className="text-body-medium text-on-surface-variant">
          {gettext('Ancora niente da comprare.')}
        </p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          {[...groups.entries()].map(([category, lines]) => (
            <div key={category}>
              <h3 className="mb-1 text-label-large text-on-surface-variant">
                {CATEGORY_LABELS[category as Category] ?? category}
              </h3>
              <ul className="grid gap-1">
                {lines.map((item) => (
                  <li
                    key={`${item.label}-${item.unit}`}
                    title={item.sources.join(', ')}
                    className="flex items-baseline justify-between gap-3 text-body-medium"
                  >
                    <span className="min-w-0 truncate">{item.label}</span>
                    <span className="shrink-0 text-on-surface-variant">
                      {item.quantity ? `${item.quantity} ${item.unit}` : ''}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
      {pantry.length > 0 && (
        <p className="text-body-small text-on-surface-variant">
          {interpolate(gettext('Di solito in casa: %s.'), [
            pantry.map((item) => item.label).join(', '),
          ])}
        </p>
      )}
      {onScontrino && (
        <div className="flex justify-end">
          <button type="button" className="btn-tonal" onClick={onScontrino}>
            <Icon name="receipt_long" size={20} />
            {gettext('Manda a Scontrino')}
          </button>
        </div>
      )}
    </section>
  )
}
