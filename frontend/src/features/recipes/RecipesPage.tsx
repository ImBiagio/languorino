import clsx from 'clsx'
import { useEffect, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'

import {
  useJobs,
  useRecipeFacets,
  useRecipes,
  useStartImport,
  useTags,
  useToggleFavorite,
} from '../../api/hooks'
import { AiKeyIcon, useAiGate } from '../../components/Ai'
import { AiCost } from '../../components/AiCost'
import { Page, PageHeader } from '../../components/Layout'
import { CookbookIllustration, RecipeCover } from '../../components/illustrations'
import {
  Chip,
  EmptyState,
  ErrorBanner,
  Fab,
  Icon,
  Modal,
  Skeleton,
  Switch,
} from '../../components/ui'
import { gettext, interpolate, ngettext } from '../../lib/i18n'
import { formatSeconds, useRecorder } from '../../lib/recorder'
import type {
  Course,
  Difficulty,
  Job,
  MealSlot,
  RecipeFilters,
  RecipeOrdering,
  RecipeSource,
  RecipeSummary,
} from '../../lib/types'
import { MEAL_OPTIONS, preferenceLabel } from '../profile/options'
import { RecipeTabs } from './BooksPages'
import {
  COURSE_OPTIONS,
  DIFFICULTY_OPTIONS,
  SOURCE_OPTIONS,
  courseLabel,
  difficultyLabel,
  formatMinutes,
} from './options'

/** Le soglie del filtro "Tempo". */
const TIME_OPTIONS = [15, 30, 60]

const ORDERING_OPTIONS: { value: RecipeOrdering; label: string }[] = [
  { value: 'recent', label: gettext('Modificate di recente') },
  { value: 'created', label: gettext('Aggiunte di recente') },
  { value: 'title', label: gettext('Dalla A alla Z') },
  { value: 'quick', label: gettext('Le più veloci') },
]

/**
 * I filtri stanno nell'indirizzo (ADR 0034): tornando indietro da una ricetta
 * il ricettario resta com'era, e un filtro si puo' salvare nei preferiti.
 */
function useFilterParams() {
  const [params, setParams] = useSearchParams()
  const filters: RecipeFilters = {
    q: params.get('q') ?? '',
    tag: params.getAll('tag'),
    course: params.getAll('portata') as (Course | 'none')[],
    source: params.getAll('da') as RecipeSource[],
    slot: (params.get('pasto') as MealSlot | null) ?? undefined,
    difficulty: (params.get('difficolta') as Difficulty | null) ?? undefined,
    max_minutes: Number(params.get('minuti')) || undefined,
    favorite: params.get('preferite') === '1',
    meal_prep: params.get('prep') === '1',
    safe: params.get('perme') === '1',
    ordering: (params.get('ordine') as RecipeOrdering | null) ?? undefined,
  }
  const update = (changes: Partial<RecipeFilters>) => {
    const next = { ...filters, ...changes }
    const out = new URLSearchParams()
    if (next.q) out.set('q', next.q)
    next.course?.forEach((value) => out.append('portata', value))
    next.tag?.forEach((value) => out.append('tag', value))
    next.source?.forEach((value) => out.append('da', value))
    if (next.slot) out.set('pasto', next.slot)
    if (next.difficulty) out.set('difficolta', next.difficulty)
    if (next.max_minutes) out.set('minuti', String(next.max_minutes))
    if (next.favorite) out.set('preferite', '1')
    if (next.meal_prep) out.set('prep', '1')
    if (next.safe) out.set('perme', '1')
    if (next.ordering && next.ordering !== 'recent') out.set('ordine', next.ordering)
    setParams(out, { replace: true })
  }
  return { filters, update }
}

/** Quanti filtri del pannello "Filtri" sono accesi (portate e ricerca a parte). */
function sheetCount(filters: RecipeFilters) {
  return (
    (filters.tag?.length ?? 0) +
    (filters.source?.length ?? 0) +
    Number(Boolean(filters.slot)) +
    Number(Boolean(filters.difficulty)) +
    Number(Boolean(filters.max_minutes)) +
    Number(Boolean(filters.meal_prep)) +
    Number(Boolean(filters.safe))
  )
}

function toggle<T>(list: T[] | undefined, value: T): T[] {
  const current = list ?? []
  return current.includes(value) ? current.filter((item) => item !== value) : [...current, value]
}

/** Il ricettario: ricerca, portate, filtri, ordinamento e griglia di card. */
export function RecipesPage() {
  const { filters, update } = useFilterParams()
  const [text, setText] = useState(filters.q ?? '')
  const [adding, setAdding] = useState(false)
  const [sheet, setSheet] = useState(false)
  const { data: jobs } = useJobs(['queued', 'running', 'ready'], 'import_recipes')
  const { data: facets } = useRecipeFacets()

  // La ricerca parte quando si smette di scrivere, non a ogni lettera.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (text.trim() !== (filters.q ?? '')) update({ q: text.trim() })
    }, 250)
    return () => window.clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text])

  const { data, error, isPending } = useRecipes(filters)
  const extra = sheetCount(filters)
  const filtering = Boolean(filters.q || filters.course?.length || filters.favorite || extra)
  const recipes = data?.results ?? []
  const total = facets?.total ?? data?.count ?? 0
  const courses = COURSE_OPTIONS.filter((option) => (facets?.courses[option.value] ?? 0) > 0)
  const withoutCourse = facets?.courses.none ?? 0
  const reset = () => {
    setText('')
    update({
      q: '',
      course: [],
      tag: [],
      source: [],
      slot: undefined,
      difficulty: undefined,
      max_minutes: undefined,
      favorite: false,
      meal_prep: false,
      safe: false,
    })
  }

  return (
    <Page>
      <PageHeader
        title={gettext('Ricette')}
        subtitle={
          total
            ? interpolate(
                ngettext('%s ricetta nel ricettario', '%s ricette nel ricettario', total),
                [total],
              )
            : gettext('Il tuo ricettario')
        }
      />
      <div className="grid gap-4 px-5 md:px-8">
        <RecipeTabs />
        {jobs?.map((job) => (
          <JobBanner key={job.id} job={job} />
        ))}
        <div className="flex items-center gap-2">
          <label className="flex min-w-0 flex-1 items-center gap-3 rounded-pill bg-surface-container-high px-5 py-3 focus-within:ring-2 focus-within:ring-primary">
            <Icon name="search" size={22} className="text-on-surface-variant" />
            <input
              className="min-w-0 flex-1 bg-transparent text-body-large outline-none placeholder:text-on-surface-variant"
              placeholder={gettext('Cerca per nome, ingrediente o tag')}
              value={text}
              onChange={(event) => setText(event.target.value)}
              type="search"
            />
          </label>
          <button
            type="button"
            className={clsx(
              'state relative flex h-12 shrink-0 items-center gap-2 rounded-pill px-4 text-label-large',
              extra
                ? 'bg-secondary-container text-on-secondary-container'
                : 'bg-surface-container-high text-on-surface',
            )}
            onClick={() => setSheet(true)}
            aria-label={gettext('Filtri')}
          >
            <Icon name="tune" size={22} />
            <span className="hidden sm:inline">{gettext('Filtri')}</span>
            {extra > 0 && (
              <span className="flex h-5 min-w-5 items-center justify-center rounded-pill bg-primary px-1.5 text-label-small text-on-primary">
                {extra}
              </span>
            )}
          </button>
        </div>

        {total > 0 && (
          <div className="no-scrollbar -mx-5 flex gap-2 overflow-x-auto px-5 md:mx-0 md:flex-wrap md:px-0">
            <Chip
              icon={!filters.course?.length && !filters.favorite ? 'check' : 'menu_book'}
              label={gettext('Tutte')}
              selected={!filters.course?.length && !filters.favorite}
              onClick={() => update({ course: [], favorite: false })}
            />
            {(facets?.favorites ?? 0) > 0 && (
              <Chip
                icon="favorite"
                label={interpolate(gettext('Preferite · %s'), [facets?.favorites ?? 0])}
                selected={filters.favorite}
                onClick={() => update({ favorite: !filters.favorite })}
              />
            )}
            {courses.map((option) => {
              const active = filters.course?.includes(option.value) ?? false
              return (
                <Chip
                  key={option.value}
                  icon={active ? 'check' : option.icon}
                  label={`${option.label} · ${facets?.courses[option.value] ?? 0}`}
                  selected={active}
                  onClick={() => update({ course: toggle(filters.course, option.value) })}
                />
              )
            })}
            {withoutCourse > 0 && courses.length > 0 && (
              <Chip
                icon={filters.course?.includes('none') ? 'check' : 'help'}
                label={`${gettext('Senza portata')} · ${withoutCourse}`}
                selected={filters.course?.includes('none')}
                onClick={() => update({ course: toggle(filters.course, 'none') })}
              />
            )}
          </div>
        )}

        {(filtering || recipes.length > 1) && (
          <div className="flex flex-wrap items-center gap-2">
            <ActiveFilters filters={filters} update={update} />
            <label className="ml-auto flex items-center gap-1 text-label-large text-on-surface-variant">
              <Icon name="sort" size={20} />
              <span className="sr-only">{gettext('Ordina')}</span>
              <select
                className="cursor-pointer rounded-pill bg-transparent py-1 pr-1 text-label-large text-on-surface outline-none focus-visible:ring-2 focus-visible:ring-primary"
                value={filters.ordering ?? 'recent'}
                onChange={(event) => update({ ordering: event.target.value as RecipeOrdering })}
              >
                {ORDERING_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
        )}

        <ErrorBanner error={error} />

        {isPending && (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {Array.from({ length: 6 }, (_, index) => (
              <Skeleton key={index} className="h-52 rounded-card" />
            ))}
          </div>
        )}

        {!isPending && recipes.length === 0 && !filtering && (
          <EmptyState
            illustration={<CookbookIllustration />}
            title={gettext('Il ricettario è vuoto')}
            description={gettext(
              'Manda le ricette dei reel, fotografa quelle di casa o scrivile tu: il piano alimentare partirà da queste.',
            )}
            action={
              <div className="flex flex-wrap justify-center gap-2">
                <Link to="/condividi" className="btn-tonal">
                  <Icon name="link" size={20} />
                  {gettext('Da un link')}
                </Link>
                <Link to="/ricette/importa" className="btn-tonal">
                  <Icon name="photo_camera" size={20} />
                  {gettext('Da foto o PDF')}
                </Link>
                <Link to="/ricette/nuova" className="btn-filled">
                  <Icon name="add" size={20} />
                  {gettext('Scrivi la prima ricetta')}
                </Link>
              </div>
            }
          />
        )}

        {!isPending && recipes.length === 0 && filtering && (
          <EmptyState
            icon="search_off"
            title={gettext('Nessuna ricetta trovata')}
            description={gettext('Prova a togliere un filtro o a cercare un’altra parola.')}
            action={
              <button type="button" className="btn-tonal" onClick={reset}>
                {gettext('Togli i filtri')}
              </button>
            }
          />
        )}

        {recipes.length > 0 && (
          <div
            className={clsx(
              'grid grid-cols-2 gap-3 transition-opacity sm:grid-cols-3 lg:grid-cols-4',
              data && isPending && 'opacity-60',
            )}
          >
            {recipes.map((recipe) => (
              <RecipeCard key={recipe.id} recipe={recipe} showFavorite />
            ))}
          </div>
        )}
      </div>
      <Fab icon="add" label={gettext('Nuova ricetta')} onClick={() => setAdding(true)} />
      <AddSheet open={adding} onClose={() => setAdding(false)} />
      <FilterSheet
        open={sheet}
        onClose={() => setSheet(false)}
        filters={filters}
        update={update}
        count={data?.count}
        sources={facets?.sources ?? {}}
      />
    </Page>
  )
}

/** I filtri del pannello accesi, da togliere con un tocco. */
function ActiveFilters({
  filters,
  update,
}: {
  filters: RecipeFilters
  update: (changes: Partial<RecipeFilters>) => void
}) {
  const chips: { key: string; label: string; icon: string; clear: () => void }[] = []
  if (filters.safe)
    chips.push({
      key: 'safe',
      label: gettext('Adatte a me'),
      icon: 'verified_user',
      clear: () => update({ safe: false }),
    })
  if (filters.meal_prep)
    chips.push({
      key: 'prep',
      label: gettext('Per il meal prep'),
      icon: 'kitchen',
      clear: () => update({ meal_prep: false }),
    })
  if (filters.slot) {
    const slot = MEAL_OPTIONS.find((option) => option.value === filters.slot)
    chips.push({
      key: 'slot',
      label: slot?.label ?? filters.slot,
      icon: slot?.icon ?? 'restaurant',
      clear: () => update({ slot: undefined }),
    })
  }
  if (filters.max_minutes)
    chips.push({
      key: 'time',
      label: interpolate(gettext('Entro %s'), [formatMinutes(filters.max_minutes)]),
      icon: 'schedule',
      clear: () => update({ max_minutes: undefined }),
    })
  if (filters.difficulty)
    chips.push({
      key: 'difficulty',
      label: difficultyLabel(filters.difficulty),
      icon: 'signal_cellular_alt',
      clear: () => update({ difficulty: undefined }),
    })
  for (const source of filters.source ?? []) {
    const option = SOURCE_OPTIONS.find((item) => item.value === source)
    chips.push({
      key: `source-${source}`,
      label: option?.label ?? source,
      icon: option?.icon ?? 'input',
      clear: () => update({ source: toggle(filters.source, source) }),
    })
  }
  for (const tag of filters.tag ?? []) {
    chips.push({
      key: `tag-${tag}`,
      label: `#${tag}`,
      icon: 'sell',
      clear: () => update({ tag: toggle(filters.tag, tag) }),
    })
  }
  if (!chips.length) return null
  return (
    <div className="flex flex-wrap gap-2">
      {chips.map((chip) => (
        <Chip
          key={chip.key}
          icon={chip.icon}
          label={chip.label}
          trailingIcon="close"
          selected
          onClick={chip.clear}
        />
      ))}
    </div>
  )
}

/** Il pannello "Filtri": cambia la lista subito, il bottone in fondo chiude. */
function FilterSheet({
  open,
  onClose,
  filters,
  update,
  count,
  sources,
}: {
  open: boolean
  onClose: () => void
  filters: RecipeFilters
  update: (changes: Partial<RecipeFilters>) => void
  count?: number
  sources: Partial<Record<RecipeSource, number>>
}) {
  const { data: allTags } = useTags()
  const usedTags = (allTags ?? []).filter((tag) => tag.recipe_count > 0)
  const usedSources = SOURCE_OPTIONS.filter((option) => (sources[option.value] ?? 0) > 0)
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={gettext('Filtri')}
      headerRight={
        sheetCount(filters) > 0 ? (
          <button
            type="button"
            className="btn-text"
            onClick={() =>
              update({
                tag: [],
                source: [],
                slot: undefined,
                difficulty: undefined,
                max_minutes: undefined,
                meal_prep: false,
                safe: false,
              })
            }
          >
            {gettext('Azzera')}
          </button>
        ) : undefined
      }
    >
      <div className="grid gap-5">
        <div className="grid gap-3">
          <SwitchRow
            label={gettext('Adatte a me')}
            description={gettext('Senza le tue allergie, intolleranze e quello che non ti piace')}
            checked={Boolean(filters.safe)}
            onChange={(safe) => update({ safe })}
          />
          <SwitchRow
            label={gettext('Per il meal prep')}
            description={gettext('Durano almeno 3 giorni in frigo, o si congelano')}
            checked={Boolean(filters.meal_prep)}
            onChange={(meal_prep) => update({ meal_prep })}
          />
        </div>

        <FilterGroup title={gettext('Per quale pasto')}>
          {MEAL_OPTIONS.map((option) => (
            <Chip
              key={option.value}
              icon={filters.slot === option.value ? 'check' : option.icon}
              label={option.label}
              selected={filters.slot === option.value}
              onClick={() =>
                update({ slot: filters.slot === option.value ? undefined : option.value })
              }
            />
          ))}
        </FilterGroup>

        <FilterGroup title={gettext('Tempo')}>
          {TIME_OPTIONS.map((minutes) => (
            <Chip
              key={minutes}
              icon={filters.max_minutes === minutes ? 'check' : 'schedule'}
              label={interpolate(gettext('Entro %s'), [formatMinutes(minutes)])}
              selected={filters.max_minutes === minutes}
              onClick={() =>
                update({ max_minutes: filters.max_minutes === minutes ? undefined : minutes })
              }
            />
          ))}
        </FilterGroup>

        <FilterGroup title={gettext('Difficoltà')}>
          {DIFFICULTY_OPTIONS.map((option) => (
            <Chip
              key={option.value}
              icon={filters.difficulty === option.value ? 'check' : undefined}
              label={option.label}
              selected={filters.difficulty === option.value}
              onClick={() =>
                update({
                  difficulty: filters.difficulty === option.value ? undefined : option.value,
                })
              }
            />
          ))}
        </FilterGroup>

        {usedSources.length > 1 && (
          <FilterGroup title={gettext('Da dove vengono')}>
            {usedSources.map((option) => {
              const active = filters.source?.includes(option.value) ?? false
              return (
                <Chip
                  key={option.value}
                  icon={active ? 'check' : option.icon}
                  label={`${option.label} · ${sources[option.value]}`}
                  selected={active}
                  onClick={() => update({ source: toggle(filters.source, option.value) })}
                />
              )
            })}
          </FilterGroup>
        )}

        {usedTags.length > 0 && (
          <FilterGroup title={gettext('Tag')}>
            {usedTags.map((tag) => {
              const active = filters.tag?.includes(tag.name) ?? false
              return (
                <Chip
                  key={tag.id}
                  icon={active ? 'check' : 'sell'}
                  label={tag.name}
                  selected={active}
                  onClick={() => update({ tag: toggle(filters.tag, tag.name) })}
                />
              )
            })}
          </FilterGroup>
        )}

        <button type="button" className="btn-filled justify-center" onClick={onClose}>
          {count === undefined
            ? gettext('Mostra le ricette')
            : interpolate(ngettext('Mostra %s ricetta', 'Mostra %s ricette', count), [count])}
        </button>
      </div>
    </Modal>
  )
}

function SwitchRow({
  label,
  description,
  checked,
  onChange,
}: {
  label: string
  description: string
  checked: boolean
  onChange: (checked: boolean) => void
}) {
  return (
    <div className="flex items-center gap-4">
      <div className="min-w-0 flex-1">
        <p className="text-body-large">{label}</p>
        <p className="text-body-small text-on-surface-variant">{description}</p>
      </div>
      <Switch label={label} checked={checked} onChange={onChange} />
    </div>
  )
}

function FilterGroup({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h3 className="mb-2 text-title-small text-on-surface-variant">{title}</h3>
      <div className="flex flex-wrap gap-2">{children}</div>
    </section>
  )
}

/**
 * La card di una ricetta. `showSaved`: nei ricettari PDF, il segno su quelle
 * gia' salvate nel proprio ricettario. `showFavorite`: nel ricettario, il
 * cuore per metterla fra le preferite.
 */
export function RecipeCard({
  recipe,
  showSaved,
  showFavorite,
}: {
  recipe: RecipeSummary
  showSaved?: boolean
  showFavorite?: boolean
}) {
  const favorite = useToggleFavorite()
  const restrictions = recipe.warnings.filter((item) => item.kind !== 'dislike')
  const dislikes = recipe.warnings.filter((item) => item.kind === 'dislike')
  return (
    <Link
      to={`/ricette/${recipe.id}`}
      className="state card-elevated flex flex-col overflow-hidden bg-surface-container-low"
    >
      <div className="relative h-28 sm:h-32">
        <RecipeCover recipe={recipe} size={56} />
        {restrictions.length > 0 && (
          <span
            className="absolute left-2 top-2 inline-flex max-w-[calc(100%-3.5rem)] items-center gap-1 rounded-pill bg-error px-2.5 py-1 text-label-small text-white"
            title={restrictions.map(preferenceLabel).join(', ')}
          >
            <Icon name="warning" size={14} filled />
            <span className="truncate">{restrictions.map(preferenceLabel).join(', ')}</span>
          </span>
        )}
        {showFavorite && (
          <button
            type="button"
            className="state absolute right-2 top-2 flex h-9 w-9 items-center justify-center rounded-pill bg-surface/90 text-on-surface shadow-fab"
            aria-pressed={recipe.favorite}
            aria-label={
              recipe.favorite ? gettext('Togli dalle preferite') : gettext('Metti fra le preferite')
            }
            onClick={(event) => {
              // Dentro il link della card: il cuore non apre la ricetta.
              event.preventDefault()
              event.stopPropagation()
              favorite.mutate({ id: recipe.id, favorite: !recipe.favorite })
            }}
          >
            <Icon
              name="favorite"
              size={20}
              filled={recipe.favorite}
              className={recipe.favorite ? 'text-error' : ''}
            />
          </button>
        )}
        {showSaved && recipe.in_cookbook && (
          <span className="absolute bottom-2 right-2 inline-flex items-center gap-1 rounded-pill bg-primary px-2.5 py-1 text-label-small text-on-primary">
            <Icon name="bookmark_added" size={14} filled />
            {gettext('Nel tuo ricettario')}
          </span>
        )}
      </div>
      <div className="flex flex-1 flex-col gap-1.5 p-3.5">
        <h2 className="line-clamp-2 text-body-large font-medium">{recipe.title}</h2>
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-body-small text-on-surface-variant">
          {recipe.total_minutes > 0 && (
            <span className="inline-flex items-center gap-1">
              <Icon name="schedule" size={16} />
              {formatMinutes(recipe.total_minutes)}
            </span>
          )}
          <span className="inline-flex items-center gap-1">
            <Icon name="signal_cellular_alt" size={16} />
            {difficultyLabel(recipe.difficulty)}
          </span>
          {recipe.source === 'link' && (
            <span className="inline-flex items-center gap-1" title={gettext('Da un link')}>
              <Icon name="link" size={16} />
            </span>
          )}
        </p>
        {recipe.course && (
          <p className="text-label-small text-on-surface-variant">{courseLabel(recipe.course)}</p>
        )}
        {dislikes.length > 0 && (
          <p className="inline-flex items-center gap-1 text-body-small text-on-surface-variant">
            <Icon name="thumb_down" size={14} />
            <span className="truncate">{dislikes.map((item) => item.label).join(', ')}</span>
          </p>
        )}
        {recipe.tags.length > 0 && (
          <p className="mt-auto truncate pt-1 text-label-small text-primary">
            {recipe.tags.map((tag) => `#${tag}`).join(' ')}
          </p>
        )}
      </div>
    </Link>
  )
}

/** Un import in corso o da rivedere, sopra il ricettario. */
function JobBanner({ job }: { job: Job }) {
  const ready = job.status === 'ready'
  return (
    <Link
      to={`/ricette/importa/${job.id}`}
      className={clsx(
        'state flex items-center gap-3 rounded-row px-4 py-3',
        ready
          ? 'bg-tertiary-container text-on-tertiary-container'
          : 'bg-surface-container-high text-on-surface',
      )}
    >
      <Icon
        name={ready ? 'rate_review' : 'auto_awesome'}
        size={22}
        className={ready ? '' : 'animate-pulse'}
      />
      <span className="min-w-0 flex-1 text-body-medium">
        {ready
          ? (job.result.recipes?.length ?? 0) > 0
            ? interpolate(
                ngettext(
                  '%s ricetta letta da rivedere',
                  '%s ricette lette da rivedere',
                  job.result.recipes?.length ?? 0,
                ),
                [job.result.recipes?.length ?? 0],
              )
            : gettext('Lettura finita: guarda il risultato')
          : gettext('Sto leggendo le tue ricette…')}
      </span>
      <Icon name="chevron_right" size={22} />
    </Link>
  )
}

/** Il FAB "Nuova ricetta" offre le strade: da foto/PDF, a voce o a mano. */
function AddSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const navigate = useNavigate()
  const go = (to: string) => {
    onClose()
    navigate(to)
  }
  return (
    <Modal open={open} onClose={onClose} title={gettext('Aggiungi una ricetta')}>
      <div className="grid gap-2">
        <button
          type="button"
          className="state flex items-center gap-4 rounded-row bg-surface-container-low p-4 text-left"
          onClick={() => go('/condividi')}
        >
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[14px] bg-accent text-white">
            <Icon name="link" size={24} />
          </span>
          <span>
            <span className="block text-body-large font-medium">
              {gettext('Da un link o un reel')}
            </span>
            <span className="block text-body-small text-on-surface-variant">
              {gettext('Instagram, TikTok, YouTube o un sito di ricette')}
            </span>
          </span>
        </button>
        <VoiceRecipe onStarted={(job) => go(`/ricette/importa/${job}`)} />
        <button
          type="button"
          className="state flex items-center gap-4 rounded-row bg-surface-container-low p-4 text-left"
          onClick={() => go('/ricette/importa')}
        >
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[14px] bg-primary text-on-primary">
            <Icon name="photo_camera" size={24} />
          </span>
          <span>
            <span className="block text-body-large font-medium">{gettext('Da foto o PDF')}</span>
            <span className="block text-body-small text-on-surface-variant">
              {gettext('Quaderno di casa, ricettario, piano del nutrizionista')}
            </span>
          </span>
        </button>
        <button
          type="button"
          className="state flex items-center gap-4 rounded-row bg-surface-container-low p-4 text-left"
          onClick={() => go('/ricette/nuova')}
        >
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[14px] bg-secondary-container text-on-secondary-container">
            <Icon name="edit_note" size={24} />
          </span>
          <span>
            <span className="block text-body-large font-medium">{gettext('Scrivila a mano')}</span>
            <span className="block text-body-small text-on-surface-variant">
              {gettext('Ingredienti dal catalogo, passi, tag')}
            </span>
          </span>
        </button>
      </div>
    </Modal>
  )
}

/**
 * Una ricetta raccontata a voce (ADR 0013): si registra qui, la registrazione
 * parte come lettura (stesso job delle foto, ma su cornhub e' la funzione
 * grande ``import_recipe_voice``, con capability audio) e si rivede la bozza
 * prima di salvarla.
 */
function VoiceRecipe({ onStarted }: { onStarted: (job: string) => void }) {
  const start = useStartImport()
  const gate = useAiGate('import_recipe_voice')
  const recorder = useRecorder(async (file) => {
    try {
      const job = await start.mutateAsync([file])
      onStarted(job.id)
    } catch {
      // Errore sotto.
    }
  })
  if (!recorder.supported) return null
  return (
    <div className="grid gap-2">
      <button
        type="button"
        className={clsx(
          'state flex items-center gap-4 rounded-row p-4 text-left disabled:cursor-not-allowed disabled:opacity-40',
          recorder.recording
            ? 'bg-error-container text-on-error-container'
            : 'bg-surface-container-low',
        )}
        onClick={() => (recorder.recording ? recorder.stop() : recorder.start())}
        disabled={start.isPending || (!recorder.recording && !gate.allowed)}
      >
        <span
          className={clsx(
            'flex h-11 w-11 shrink-0 items-center justify-center rounded-[14px]',
            recorder.recording
              ? 'bg-error text-white'
              : 'bg-tertiary-container text-on-tertiary-container',
          )}
        >
          <Icon name={recorder.recording ? 'stop' : 'mic'} size={24} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5 text-body-large font-medium">
            {recorder.recording
              ? interpolate(gettext('Ti ascolto… %s'), [formatSeconds(recorder.seconds)])
              : start.isPending
                ? gettext('Carico…')
                : gettext('Raccontala a voce')}
            {gate.large && !recorder.recording && <AiKeyIcon />}
          </span>
          <span className="block text-body-small opacity-80">
            {recorder.recording
              ? gettext('Tocca di nuovo quando hai finito')
              : gettext('Ingredienti e passi come li diresti a qualcuno: li scrivo io')}
          </span>
        </span>
      </button>
      {!recorder.recording && <AiCost feature="import_recipe_voice" />}
      {(recorder.error || start.error) && <ErrorBanner error={recorder.error || start.error} />}
    </div>
  )
}
