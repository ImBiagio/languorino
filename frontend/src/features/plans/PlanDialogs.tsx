// I dialog del piano per la spesa su Scontrino (ADR 0026, 0028) e per la
// ripetizione (ADR 0029). La spesa di Languorino non c'e' piu': il cibo del
// piano va nella lista della casa su Scontrino, a mano o da solo qualche
// giorno prima che il piano cominci.

import clsx from 'clsx'

import {
  useProfile,
  useRepeatPlan,
  useSendPlanToScontrino,
  useUpdateProfile,
} from '../../api/hooks'
import { Chip, ErrorBanner, Icon, Modal } from '../../components/ui'
import { ApiError } from '../../lib/api'
import { gettext, interpolate, ngettext } from '../../lib/i18n'
import type { MealPlan } from '../../lib/types'
import { addDays, formatDayLong } from './dates'

/** Quanti giorni prima si puo' scegliere per l'invio automatico. */
const AUTO_DAYS = [1, 2, 3, 5, 7]
/** Ogni quante settimane si puo' ripetere un piano. */
const REPEAT_WEEKS = [1, 2, 3, 4, 6, 8]

export function ScontrinoDialog({ plan, onClose }: { plan: MealPlan; onClose: () => void }) {
  const send = useSendPlanToScontrino()
  const info = plan.scontrino
  const result = send.data
  const title = result?.list.title ?? info.list_title
  const url = result?.list.url ?? info.list_url
  const sent = Boolean(result ?? info.sent_at)
  const notLinked =
    send.error instanceof ApiError &&
    (send.error.data as { code?: string } | null)?.code === 'not_linked'

  return (
    <Modal open onClose={onClose} title={gettext('Manda a Scontrino')}>
      <div className="grid gap-4">
        {!info.enabled ? (
          <p className="text-body-large text-on-surface-variant">
            {gettext('Scontrino non è collegato: la spesa si fa lì, nella lista della casa.')}
          </p>
        ) : (
          <section className="grid gap-3 rounded-card bg-secondary-container p-4 text-on-secondary-container">
            <div className="flex items-start gap-3">
              <Icon name="receipt_long" size={22} />
              <span className="min-w-0 flex-1">
                <span className="block text-body-large font-medium">
                  {sent
                    ? gettext('Il cibo del piano è su Scontrino')
                    : gettext('La spesa del piano')}
                </span>
                <span className="block text-body-small opacity-90">
                  {sent && title
                    ? interpolate(
                        gettext('È in «%s» e si aggiorna da solo quando cambi i pasti.'),
                        [title],
                      )
                    : gettext(
                        'Tutto il cibo del piano nella lista di casa, con le cose per la casa e i ricorrenti di Scontrino.',
                      )}
                </span>
                {result && (
                  <span className="mt-1 block text-body-small font-medium">
                    {interpolate(
                      ngettext('%s voce nella lista', '%s voci nella lista', result.added),
                      [result.added],
                    )}
                  </span>
                )}
              </span>
            </div>
            {notLinked ? (
              <p className="text-body-small">
                {gettext('Apri Scontrino una volta con il tuo account, poi riprova.')}{' '}
                <a
                  href={info.app_url}
                  target="_blank"
                  rel="noreferrer"
                  className="font-medium underline"
                >
                  {gettext('Apri Scontrino')}
                </a>
              </p>
            ) : (
              <ErrorBanner error={send.error} />
            )}
            <div className="flex flex-wrap justify-end gap-2">
              {url && (
                <a href={url} target="_blank" rel="noreferrer" className="btn-text btn-sm">
                  <Icon name="open_in_new" size={18} />
                  {gettext('Apri la lista')}
                </a>
              )}
              <button
                type="button"
                className="btn-filled btn-sm"
                disabled={send.isPending}
                onClick={() => send.mutate(plan.id)}
              >
                <Icon name={sent ? 'sync' : 'send'} size={18} />
                {sent ? gettext('Rimanda ora') : gettext('Manda')}
              </button>
            </div>
          </section>
        )}
        {info.enabled && <AutoSend />}
      </div>
    </Modal>
  )
}

/** Invio automatico (ADR 0028): vale per tutti i piani, si salva nel profilo. */
function AutoSend() {
  const { data: profile } = useProfile()
  const update = useUpdateProfile()
  if (!profile) return null
  const current = profile.scontrino_auto_days
  return (
    <section className="grid gap-2">
      <div className="flex items-start gap-3">
        <Icon name="schedule_send" size={22} className="text-on-surface-variant" />
        <span className="min-w-0 flex-1">
          <span className="block text-body-large">{gettext('Mandalo da solo')}</span>
          <span className="block text-body-small text-on-surface-variant">
            {current === null
              ? gettext(
                  'Ogni piano va su Scontrino da solo, i giorni che scegli prima che cominci.',
                )
              : interpolate(
                  ngettext(
                    'Ogni piano va su Scontrino da solo %s giorno prima che cominci.',
                    'Ogni piano va su Scontrino da solo %s giorni prima che cominci.',
                    current,
                  ),
                  [current],
                )}
          </span>
        </span>
      </div>
      <div className="flex flex-wrap gap-2 pl-9">
        <Chip
          label={gettext('No, a mano')}
          selected={current === null}
          onClick={() => update.mutate({ scontrino_auto_days: null })}
        />
        {AUTO_DAYS.map((days) => (
          <Chip
            key={days}
            label={interpolate(ngettext('%s giorno prima', '%s giorni prima', days), [days])}
            selected={current === days}
            onClick={() => update.mutate({ scontrino_auto_days: days })}
          />
        ))}
      </div>
      <ErrorBanner error={update.error} />
    </section>
  )
}

/** Testo breve della ripetizione, per l'intestazione del piano. */
export function repeatLabel(plan: MealPlan): string | null {
  if (plan.repeat.weeks) {
    return interpolate(
      ngettext('Si ripete ogni settimana', 'Si ripete ogni %s settimane', plan.repeat.weeks),
      [plan.repeat.weeks],
    )
  }
  if (plan.repeat.next_plan) return gettext('Ripetuto')
  return null
}

export function RepeatDialog({ plan, onClose }: { plan: MealPlan; onClose: () => void }) {
  const repeat = useRepeatPlan()
  const minimum = Math.ceil(plan.days / 7)
  const weeks = plan.repeat.weeks
  const next = plan.repeat.next_plan

  return (
    <Modal open onClose={onClose} title={gettext('Ripeti il piano')}>
      <div className="grid gap-4">
        {next ? (
          <p className="text-body-large">
            {interpolate(
              gettext('Si è già ripetuto: il prossimo comincia %s. Cambia la ripetizione da lì.'),
              [formatDayLong(next.start_date).toLowerCase()],
            )}
          </p>
        ) : (
          <>
            <p className="text-body-medium text-on-surface-variant">
              {gettext(
                'Qualche giorno prima te ne preparo uno nuovo con le stesse scelte: pasti, porzioni, meal prep, piano alimentare. Quando comincia diventa quello in uso.',
              )}
            </p>
            <div className="flex flex-wrap gap-2">
              <Chip
                label={gettext('Non ripetere')}
                selected={weeks === null}
                onClick={() => repeat.mutate({ id: plan.id, weeks: null })}
              />
              {REPEAT_WEEKS.filter((value) => value >= minimum).map((value) => (
                <Chip
                  key={value}
                  label={interpolate(ngettext('Ogni settimana', 'Ogni %s settimane', value), [
                    value,
                  ])}
                  selected={weeks === value}
                  onClick={() => repeat.mutate({ id: plan.id, weeks: value })}
                />
              ))}
            </div>
            {weeks !== null && (
              <p
                className={clsx(
                  'flex items-center gap-2 rounded-row bg-surface-container-low px-4 py-3 text-body-medium',
                )}
              >
                <Icon name="event_repeat" size={20} className="text-primary" />
                {interpolate(gettext('Il prossimo comincia %s.'), [
                  formatDayLong(
                    plan.repeat.next_start ?? addDays(plan.start_date, weeks * 7),
                  ).toLowerCase(),
                ])}
              </p>
            )}
          </>
        )}
        <ErrorBanner error={repeat.error} />
      </div>
    </Modal>
  )
}
