// Tipi allineati agli serializer DRF (`npm run api:generate` produce il client
// tipizzato completo da OpenAPI, se un giorno servira').

export type UUID = string
export type Money = string // Decimal serializzato: mai un number, mai float.

export interface User {
  id: UUID
  email: string
  display_name: string
  /** Indirizzo del profilo pubblico `/u/<handle>` (ADR 0017). */
  handle?: string | null
  avatar: string | null
  email_verified_at?: string | null
  /** Lingua dell'interfaccia e delle mail ('it' | 'en'). */
  language?: string
}

/** Dove stanno login, account e chiavi AI su cornhub (ADR 0021). */
export interface AuthConfig {
  login_url: string
  account_url: string
  ai_url: string
  register_url: string
}

/** Stima di cornhub per una funzione AI (vedi components/AiCost.tsx). */
export interface AiQuoteItem {
  feature: string
  label?: string
  tier?: 'small' | 'large'
  allowed: boolean
  billed_to?: 'house' | 'user'
  provider?: string
  model?: string
  code?: string
  message?: string
  note?: string
  estimate_eur?: string
  estimate_label?: string
  estimate_pannocchie?: number
}

export interface AiQuote {
  items: AiQuoteItem[]
  total_label: string
  pannocchie_left: number
  account_url: string
}

/** Portafoglio AI dell'utente su cornhub (contatore delle pannocchie). */
export interface AiWallet {
  pannocchie_left?: number
  pannocchie_day?: number
  own_keys?: string[]
  house_large?: boolean
  spent_today_eur?: string
  daily_limit_eur?: string
  account_url?: string
}

/* ------------------------------------------------------ profilo alimentare -- */

export type Sex = 'f' | 'm' | 'other'
export type Goal =
  | 'lose_weight'
  | 'gain_muscle'
  | 'maintain'
  | 'more_protein'
  | 'eat_better'
  | 'more_variety'
  | 'save_time'
  | 'save_money'
export type ActivityLevel = 'sedentary' | 'light' | 'moderate' | 'intense'
export type MealSlot = 'breakfast' | 'morning_snack' | 'lunch' | 'afternoon_snack' | 'dinner'
export type PreferenceKind = 'like' | 'dislike' | 'allergy' | 'intolerance'
/** I 14 allergeni UE (backend `profiles/allergens.py`). */
export type Allergen =
  | 'gluten'
  | 'crustaceans'
  | 'eggs'
  | 'fish'
  | 'peanuts'
  | 'soy'
  | 'milk'
  | 'nuts'
  | 'celery'
  | 'mustard'
  | 'sesame'
  | 'sulphites'
  | 'lupin'
  | 'molluscs'

export interface FoodPreference {
  id: UUID
  kind: PreferenceKind
  label: string
  /** Vuoto se l'etichetta non corrisponde con sicurezza a un allergene. */
  allergen: Allergen | ''
}

export interface Profile {
  first_name: string
  last_name: string
  /** YYYY-MM-DD */
  birth_date: string | null
  age: number | null
  sex: Sex | ''
  height_cm: number | null
  /** Decimale serializzato ("61.5"). */
  weight_kg: string | null
  goals: Goal[]
  goals_note: string
  activity_level: ActivityLevel | ''
  sport_sessions_per_week: number | null
  conditions: string[]
  /** `null` finche' non ha risposto. */
  followed_by_nutritionist: boolean | null
  meal_slots: MealSlot[]
  household_size: number
  /** Come risponde "Chiedi a Languorino" (ADR 0027). */
  ask_settings: AskSettings
  /** Manda il piano a Scontrino da solo tanti giorni prima (ADR 0028); null = solo a mano. */
  scontrino_auto_days: number | null
  /** Gli strumenti in cucina (ADR 0035): l'ultima scelta fatta creando un piano. */
  kitchen_tools: KitchenTool[]
  onboarding_completed: boolean
  preferences: FoodPreference[]
}

export interface AskSettings {
  /** plan: solo il piano; flexible: anche fuori dal piano, con sostituzioni stimate. */
  mode: 'plan' | 'flexible'
  /** Dice quando quello che racconti esce dal piano. */
  warn_off_plan: boolean
  tone: 'friendly' | 'direct'
  length: 'short' | 'detailed'
  read_aloud: boolean
}

/** I campi che si salvano con PATCH /api/profile (le preferenze hanno la loro API). */
export type ProfileDraft = Omit<Profile, 'age' | 'onboarding_completed' | 'preferences'>

/* ---------------------------------------------------------------- ricette -- */

export type Category =
  | 'produce'
  | 'meat'
  | 'fish'
  | 'dairy'
  | 'bakery'
  | 'pantry'
  | 'spices'
  | 'frozen'
  | 'drinks'
  | 'other'
export type Unit =
  | 'g'
  | 'kg'
  | 'ml'
  | 'l'
  | 'pz'
  | 'tbsp'
  | 'tsp'
  | 'cup'
  | 'pinch'
  | 'clove'
  | 'slice'
  | 'bunch'
  | 'can'
  | 'to_taste'
export type Difficulty = 'easy' | 'medium' | 'hard'

export interface Ingredient {
  id: UUID
  /** Nella lingua dell'interfaccia quando il catalogo ce l'ha. */
  name: string
  category: Category
  allergens: Allergen[]
  default_unit: Unit
  grams_per_piece: number | null
  staple: boolean
  /** Aggiunto dall'utente: reparto e allergeni non curati. */
  custom: boolean
}

export interface RecipeLine {
  id: number
  ingredient: Ingredient
  /** Decimale serializzato; `null` per "q.b." o quando non c'e'. */
  quantity: string | null
  unit: Unit
  note: string
  optional: boolean
}

/** Una preferenza del profilo che la ricetta tocca (allergia, intolleranza, antipatia). */
export interface RecipeWarning {
  id: UUID
  kind: PreferenceKind
  label: string
  allergen: Allergen | ''
}

export interface RecipeSummary {
  id: UUID
  title: string
  /** `/media/...`: foto vera o disegnata dall'AI; vuota = disegno per categoria. */
  image: string | null
  image_source: '' | 'photo' | 'ai' | 'book' | 'link'
  servings: number
  total_minutes: number
  difficulty: Difficulty
  meal_slots: MealSlot[]
  /** La portata (ADR 0034); vuota = non classificata. */
  course: Course | ''
  favorite: boolean
  source: RecipeSource
  tags: string[]
  allergens: Allergen[]
  warnings: RecipeWarning[]
  /** Reparto dell'ingrediente principale: sceglie il disegno della card. */
  main_category: Category
  ingredient_count: number
  in_cookbook: boolean
  /** `draft`: letta da un ricettario PDF e non ancora rivista. */
  status: 'draft' | 'confirmed'
  /** Il ricettario PDF da cui viene, se viene da li'. */
  book: { id: UUID; title: string } | null
  updated_at: string
}

export interface Recipe extends RecipeSummary {
  description: string
  prep_minutes: number
  cook_minutes: number
  steps: string[]
  keeps_days: number | null
  freezable: boolean
  ingredients: RecipeLine[]
  /** Il reel, il video o la pagina da cui e' stata mandata (ADR 0034). */
  source_url: string
  /** Link di condivisione `/r/<token>`, se acceso (ADR 0012). */
  share_token: string | null
  /** Privata, con il link o pubblica nel profilo (ADR 0017). */
  visibility: Visibility
  /** Voti degli altri, solo se condivisa. */
  rating: RatingSummary | null
  comment_count: number
  copied_from: UUID | null
  /** Valori a porzione (ADR 0018); null = non calcolati. */
  kcal: number | null
  protein_g: string | null
  carbs_g: string | null
  fat_g: string | null
  nutrition_source: NutritionSource
  /** La stima dell'AI ingrediente per ingrediente, per tutta la ricetta. */
  nutrition_detail: NutritionDetail | Record<string, never>
  created_at: string
}

export type NutritionSource = '' | 'recipe' | 'ai' | 'manual'

export interface NutritionDetail {
  ingredients: {
    name: string
    grams: number
    kcal: number
    protein_g: number
    carbs_g: number
    fat_g: number
  }[]
  note: string
  servings: number
}

/** I valori a porzione: li condividono ricetta, pagina pubblica e form. */
export type Nutrition = Pick<
  Recipe,
  'kcal' | 'protein_g' | 'carbs_g' | 'fat_g' | 'nutrition_source'
>

/** La ricetta vista dal link pubblico. */
export interface SharedRecipe {
  id: UUID
  title: string
  image: string | null
  description: string
  servings: number
  prep_minutes: number
  cook_minutes: number
  total_minutes: number
  difficulty: Difficulty
  meal_slots: MealSlot[]
  keeps_days: number | null
  freezable: boolean
  steps: string[]
  tags: string[]
  allergens: Allergen[]
  main_category: Category
  ingredients: RecipeLine[]
  kcal: number | null
  protein_g: string | null
  carbs_g: string | null
  fat_g: string | null
  nutrition_source: NutritionSource
  author: string
  /** Profilo pubblico dell'autore, se ne ha uno. */
  author_handle: string | null
  visibility: Visibility
  rating: RatingSummary
  comment_count: number
  is_mine: boolean
}

export type Visibility = 'private' | 'unlisted' | 'public'

export interface RatingSummary {
  /** Media delle stelle (1-5), null senza voti. */
  average: number | null
  count: number
  /** Il voto di chi guarda, se ha votato. */
  mine?: number | null
}

export interface RecipeComment {
  id: UUID
  /** Null per un commento eliminato che tiene in piedi delle risposte. */
  author: { name: string; handle: string | null; is_recipe_author: boolean } | null
  text: string
  /** `/media/...` WebP. */
  images: string[]
  /** Le stelle che l'autore del commento ha dato alla ricetta. */
  stars: number | null
  created_at: string
  can_delete: boolean
  is_deleted: boolean
  replies: RecipeComment[]
}

export interface PublicProfile {
  handle: string
  name: string
  since: string
  is_me: boolean
  recipes: (Omit<RecipeSummary, 'warnings'> & {
    share_token: string
    rating_average: number | null
    rating_count: number
  })[]
}

/** Una riga del form: dal catalogo (`ingredient_id`) o scritta a mano (`name`). */
export interface RecipeLinePayload {
  ingredient_id?: UUID | null
  name?: string
  quantity: string | null
  unit: Unit
  note: string
  optional: boolean
}

export type RecipePayload = Pick<
  Recipe,
  | 'title'
  | 'description'
  | 'servings'
  | 'prep_minutes'
  | 'cook_minutes'
  | 'difficulty'
  | 'meal_slots'
  | 'steps'
  | 'keeps_days'
  | 'freezable'
  | 'tags'
  | 'course'
> &
  Partial<Nutrition> & { ingredients: RecipeLinePayload[] }

export interface Tag {
  id: UUID
  name: string
  recipe_count: number
}

export interface Paginated<T> {
  count: number
  next: string | null
  previous: string | null
  results: T[]
}

export type Course =
  | 'starter'
  | 'first'
  | 'main'
  | 'side'
  | 'single'
  | 'soup'
  | 'salad'
  | 'breakfast'
  | 'dessert'
  | 'bread'
  | 'snack'
  | 'sauce'
  | 'drink'

export type RecipeSource =
  'manual' | 'photo' | 'pdf' | 'voice' | 'plan' | 'fridge' | 'copy' | 'link'

export type RecipeOrdering = 'recent' | 'created' | 'title' | 'quick'

export interface RecipeFilters {
  /** Solo le ricette di un ricettario PDF (salvate o no). */
  book?: UUID
  q?: string
  tag?: string[]
  max_minutes?: number
  slot?: MealSlot
  /** Portate; `none` = le ricette senza portata (ADR 0034). */
  course?: (Course | 'none')[]
  source?: RecipeSource[]
  difficulty?: Difficulty
  favorite?: boolean
  /** Tre o piu' giorni in frigo, o congelabili. */
  meal_prep?: boolean
  /** Niente allergie, intolleranze o antipatie del profilo. */
  safe?: boolean
  ordering?: RecipeOrdering
}

/** Quante ricette per portata e provenienza: i filtri mostrano solo quelle piene. */
export interface RecipeFacets {
  total: number
  favorites: number
  courses: Partial<Record<Course | 'none', number>>
  sources: Partial<Record<RecipeSource, number>>
}

/** Da dove viene una ricetta mandata da un link. */
export interface LinkSource {
  url: string
  site: string
  title: string
  author: string
}

/* ------------------------------------------------------ lavori e import -- */

export type JobStatus = 'queued' | 'running' | 'ready' | 'confirmed' | 'failed'

/** Una ricetta letta da foto o PDF, prima della revisione (backend `recipes/importing.py`). */
export interface ImportedRecipeDraft extends Partial<Nutrition> {
  title: string
  description: string
  servings: number
  prep_minutes: number
  cook_minutes: number
  difficulty: Difficulty
  meal_slots: MealSlot[]
  keeps_days: number | null
  freezable: boolean
  course: Course | ''
  steps: string[]
  tags: string[]
  ingredients: {
    ingredient_id: UUID | null
    name: string
    category: Category | null
    quantity: string | null
    unit: Unit
    note: string
    optional: boolean
  }[]
  /** I campi che l'LLM ha dedotto perche' il testo non li diceva. */
  inferred: string[]
}

export interface Job {
  id: UUID
  kind:
    | 'import_recipes'
    | 'fridge_scan'
    | 'cook_ideas'
    | 'nutritionist_plan'
    | 'recipe_image'
    | 'interview'
    | 'meal_ideas'
    | 'ask'
    | 'recipe_nutrition'
    | 'guidelines_plan'
    | 'meal_recipe'
  status: JobStatus
  result: {
    recipes?: ImportedRecipeDraft[]
    /** Perche' non c'e' nessuna ricetta (foto sfocata, non e' una ricetta). */
    problem?: string
    /** Dopo la conferma: le ricette create. */
    created?: UUID[]
    /** Ricetta da un link (ADR 0034): da dove viene. */
    link?: LinkSource | null
    /** La descrizione non bastava: si puo' ascoltare l'audio del video. */
    can_listen?: boolean
    listened?: boolean
    /** Foto del frigo: gli alimenti riconosciuti. */
    ingredients?: string[]
    /** Cosa cucino oggi: le ricette nuove scritte dall'LLM. */
    ideas?: RecipeSummary[]
    /** Piano del nutrizionista o dalle linee guida: la bozza creata. */
    nutritionist_plan?: UUID
    /** Ricetta suggerita scritta per un pasto (ADR 0023). */
    recipe?: RecipeSummary
    /** Intervista e chat: la risposta; per l'intervista anche voce e proposte. */
    reply?: string
    heard?: string
    updates?: Partial<ProfileDraft>
    preferences?: { kind: PreferenceKind; label: string; allergen: string }[]
    done?: boolean
  }
  error: string
  files: { id: UUID; content_type: string; original_name: string; size: number }[]
  /** Import da un link (ADR 0034): il link mandato e se si sta ascoltando il video. */
  link: { url: string; listen: boolean } | null
  created_at: string
  started_at: string | null
  finished_at: string | null
}

/* ---------------------------------------------------------- ricettari -- */

export type BookStatus = 'queued' | 'reading' | 'ready' | 'failed'

/** Un ricettario PDF letto a pezzi (ADR 0006). */
export interface RecipeBook {
  id: UUID
  title: string
  original_name: string
  size: number
  page_count: number
  /** Fin dove e' arrivata la lettura. */
  pages_done: number
  status: BookStatus
  error: string
  recipe_count: number
  /** Quante delle sue ricette sono gia' nel ricettario dell'utente. */
  saved_count: number
  /** Immagini delle ricette (ADR 0015): foto dal PDF, poi illustrazioni AI. */
  without_image: number
  images_status: '' | 'searching' | 'drawing' | 'done' | 'failed'
  images_pages_done: number
  images_found: number
  images_error: string
  /** La lettura in corso e' una rilettura (ADR 0022). */
  rereading: boolean
  /** Ultima rilettura: ricette ritrovate e aggiornate, e quelle nuove. */
  reread_updated: number
  reread_added: number
  created_at: string
  finished_at: string | null
}

/* ------------------------------------------------------- piano alimentare -- */

export type PrepMode = 'none' | 'evening_before' | 'every_2' | 'every_3' | 'weekend'
/** Pasto per pasto o solo spesa e sessioni di meal prep (ADR 0035). */
export type PlanStyle = 'meals' | 'batch'
export type KitchenTool =
  | 'stove'
  | 'oven'
  | 'air_fryer'
  | 'microwave'
  | 'pressure_cooker'
  | 'food_processor'
  | 'steamer'
  | 'slow_cooker'
  | 'grill'
  | 'blender'
export type PlanStatus = 'generating' | 'draft' | 'active' | 'archived' | 'failed'

/** Le scelte della procedura "Nuovo piano" (backend `PlanSettingsSerializer`). */
export interface PlanPayload {
  start_date: string
  days: 7 | 14 | 21 | 28
  slots: MealSlot[]
  servings: number
  prep_mode: PrepMode
  style: PlanStyle
  tools: KitchenTool[]
  minutes: number
  difficulty: Difficulty
  use_cookbook: boolean
  books: UUID[]
  include_tags: string[]
  exclude_tags: string[]
  goal_note: string
  /** Il piano alimentare da seguire (del nutrizionista o dalle linee guida). */
  nutritionist_plan: UUID
  /** Piano ricorrente (ADR 0029): ogni quante settimane ne nasce uno uguale. */
  repeat_weeks?: number | null
}

export interface PlannedMeal {
  id: number
  date: string
  slot: MealSlot
  recipe: RecipeSummary | null
  servings: number
  /** Il giorno in cui si cucina: prima di `date` se viene dal meal prep. */
  cooked_on: string
  /** Perche' il pasto e' vuoto o e' stato cambiato. */
  note: string
  eaten: boolean
  /** Pasto libero (fuori dal piano): fuori da spesa, frequenze e
   * "cosa cucini"; alimenti e ricetta restano per tornare indietro. */
  free: boolean
  /** Quanto mangia una persona: gli alimenti del piano o, nei piani di prima,
   * gli ingredienti della ricetta (senza q.b. e facoltativi). */
  portion: PortionLine[]
  /** Piani di prima col nutrizionista: le dosi a persona come testo. */
  diet_portion: string
  /** Il pasto per ingredienti (ADR 0023); vuoto nei piani di prima. */
  components: MealComponent[]
  /** Gli alimenti delle frequenze settimanali che il pasto contiene. */
  diet_foods: string[]
  /** Fino a due ricette suggerite: vere o idee da scrivere. */
  suggestions: MealSuggestion[]
}

/** Un alimento del pasto a persona; `quantity` null = a volonta'. */
export interface MealComponent {
  name: string
  quantity: number | null
  unit: 'g' | 'ml' | 'pz' | ''
}

/** Un alimento con cui cambiarne uno del pasto, dalle sostituzioni del piano. */
export interface MealSwap extends MealComponent {
  group: string
}

/** Quanto mettere di un alimento scritto a mano (ADR 0032). */
export interface FoodEstimate {
  quantity: number | null
  unit: 'g' | 'ml' | 'pz' | ''
  /** "plan" dalle tabelle del piano, "ai" stima dell'AI, null nessuna. */
  source: 'plan' | 'ai' | null
  note?: string
  /** Se non puoi mangiarlo (allergia, alimento da evitare). */
  problem?: string
}

export type MealSuggestion = { recipe: RecipeSummary } | { title: string; idea: string }

export interface PortionLine {
  name: string
  /** null = a volonta'. */
  quantity: string | null
  unit: Unit | ''
  /** Per pezzi e cucchiai: il peso o il volume, se il catalogo lo sa. */
  approx?: { quantity: string; unit: Unit }
}

export interface MealPlan {
  id: UUID
  start_date: string
  end_date: string
  days: number
  status: PlanStatus
  settings: {
    slots: MealSlot[]
    servings: number
    prep_mode: PrepMode
    /** Assente nei piani nati prima: pasto per pasto. */
    style?: PlanStyle
    tools?: KitchenTool[]
    minutes: number
    difficulty: Difficulty
    sources: { cookbook: boolean; books: UUID[] }
    include_tags: string[]
    exclude_tags: string[]
    goal_note: string
    nutritionist_plan?: UUID | null
  }
  /** Il piano alimentare seguito (del nutrizionista o dalle linee guida). */
  nutritionist: {
    id: UUID
    title: string
    source: DietSource
    weekly: { food: string; times: number }[]
  } | null
  weeks_done: number
  weeks_total: number
  error: string
  created_at: string
  finished_at: string | null
  /** Il cibo del piano nella lista di casa su Scontrino (ADR 0026). */
  scontrino: PlanScontrino
  /** Piano ricorrente (ADR 0029). */
  repeat: PlanRepeat
}

export interface PlanRepeat {
  /** Ogni quante settimane ne nasce uno uguale; null = non si ripete. */
  weeks: number | null
  /** Quando comincia il prossimo (se si ripete). */
  next_start: string | null
  /** Il piano gia' nato da questo. */
  next_plan: { id: UUID; start_date: string } | null
  /** Il piano da cui e' nato questo. */
  from_plan: UUID | null
}

export interface PlanScontrino {
  enabled: boolean
  app_url: string
  /** Invio automatico: quanti giorni prima che il piano cominci (null = spento). */
  auto_days: number | null
  /** Ultimo invio: da allora ogni cambio di pasti si rimanda da solo. */
  sent_at: string | null
  list_title: string
  list_url: string
}

export interface ScontrinoPush {
  list: { id: UUID; title: string; url: string }
  added: number
  removed: number
  kept_edited: number
  sent_at: string
}

export interface MealPlanDetail extends MealPlan {
  meals: PlannedMeal[]
  /** Il piano "spesa e meal prep" (ADR 0035): sessioni invece di pasti. */
  prep_sessions: PrepSession[]
}

/** Una sessione di meal prep; `stock` sono le scorte (colazioni, spuntini). */
export interface PrepSession {
  id: number
  date: string
  stock: boolean
  covers: { slot: MealSlot; dates: string[] }[]
  ideas: { title: string; uses: string[] }[]
  note: string
  items: Preparation[]
}

/** Una preparazione: grammature a porzione (una persona, un pasto). */
export interface Preparation {
  id: number
  title: string
  components: MealComponent[]
  /** Quanti pasti a persona copre. */
  portions: number
  slots: MealSlot[]
  keeps_days: number | null
  tools: KitchenTool[]
  method: string
  diet_foods: string[]
  note: string
  done: boolean
}

/** Una voce della spesa del piano, sommata come in Scontrino. */
export interface PlanShoppingItem {
  label: string
  quantity: string | null
  unit: Unit | ''
  category: string
  in_pantry: boolean
  sources: string[]
}

/** Piano fatto vedere a un altro account (ADR 0019). */
export interface PlanShares {
  /** A chi faccio vedere il mio piano. */
  given: { id: UUID; name: string; email: string; share: UUID }[]
  /** Chi mi fa vedere il suo. */
  received: { id: UUID; name: string; share: UUID; has_plan: boolean }[]
}

/** Il piano di un altro, in sola lettura: ``settings`` ha solo pasti, porzioni e prep. */
export interface SharedPlan {
  owner: { id: UUID; name: string }
  plan: MealPlanDetail | null
}

/* -------------------------------------------------------- cosa cucino oggi -- */

export interface CookMatch {
  recipe: RecipeSummary
  /** Ingredienti principali che ci sono gia'. */
  have: string[]
  /** Ingredienti principali che mancano. */
  missing: string[]
}

export interface CookSuggestions {
  ingredients: string[]
  matches: CookMatch[]
  /** Il lavoro che scrive le idee nuove; `null` se non chieste o LLM spento. */
  job: Job | null
}

/* ---------------------------------------------- piano del nutrizionista -- */

export interface NutritionistRules {
  meals: { slot: MealSlot; options: string[] }[]
  /** Alimenti equivalenti, ognuno con la sua grammatura ("80 g pasta", "100 g pane"). */
  substitutions?: SubstitutionGroup[]
  weekly: { food: string; times: number }[]
  free_foods: string[]
  avoid_foods: string[]
  notes: string
}

export interface SubstitutionGroup {
  group: string
  equivalents: string[]
  note: string
}

/** Da dove viene il piano alimentare (ADR 0023). */
export type DietSource = 'nutritionist' | 'guidelines'

export interface NutritionistPlan {
  id: UUID
  title: string
  source: DietSource
  status: 'draft' | 'confirmed'
  /** Alla lettera: solo le opzioni del nutrizionista. */
  strict: boolean
  valid_from: string | null
  valid_to: string | null
  rules: NutritionistRules
  files: { original_name: string; content_type: string }[]
  created_at: string
  updated_at: string
}
