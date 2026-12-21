import { gettext, interpolate } from '../lib/i18n'
import { useInstallOffer } from '../lib/pwa'
import { Icon } from './ui'

/**
 * Invito a installare l'app per chi la apre dal browser (lib/pwa.ts).
 *
 * Card in basso: su mobile sopra la barra di navigazione, su desktop
 * nell'angolo a destra. Sparisce se l'app e' gia' installata, dopo
 * l'installazione e per un mese dopo "Non ora". File identico in tutte le app
 * della suite: cambia solo il nome passato da App.tsx.
 */
export function InstallPrompt({ app }: { app: string }) {
  const { offer, install, dismiss } = useInstallOffer()
  if (!offer) return null

  return (
    <div
      role="dialog"
      aria-labelledby="install-prompt-title"
      className="safe-bottom fixed inset-x-3 bottom-3 z-50 md:inset-x-auto md:bottom-6 md:right-6 md:w-96 md:pb-0"
    >
      <div className="flex gap-3 rounded-[20px] bg-surface-container-high p-4 text-on-surface shadow-sheet">
        <img
          src="/icon-192.png"
          alt=""
          width={48}
          height={48}
          className="h-12 w-12 shrink-0 rounded-[12px]"
        />
        <div className="min-w-0 flex-1">
          <p id="install-prompt-title" className="text-body-large font-semibold">
            {interpolate(gettext('Installa %s'), [app])}
          </p>
          {offer === 'ios' ? (
            <p className="mt-1 text-body-medium text-on-surface-variant">
              {gettext('Tocca')}{' '}
              <Icon name="ios_share" size={18} className="align-[-3px]" />{' '}
              {gettext('Condividi e poi «Aggiungi alla schermata Home».')}
            </p>
          ) : (
            <p className="mt-1 text-body-medium text-on-surface-variant">
              {gettext("La apri dalla schermata Home come un'app, a tutto schermo.")}
            </p>
          )}
          <div className="mt-3 flex justify-end gap-2">
            <button type="button" className="btn-text btn-sm" onClick={dismiss}>
              {gettext('Non ora')}
            </button>
            {offer === 'prompt' && (
              <button type="button" className="btn-filled btn-sm" onClick={() => void install()}>
                <Icon name="install_mobile" size={18} />
                {gettext('Installa')}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
