/** What the «Nueva receta» dialog is doing, as far as closing it matters. */
export type AddRecipeState =
  | 'choosing'
  /** Dictation is open, but nothing is recorded yet. */
  | 'dictation-ready'
  /** The import step, empty or with a link, text or file not sent yet. */
  | 'import-draft'
  | 'importing'
  | 'recording'
  | 'reviewing'
  /** The recording was sent and its recipe is being made. */
  | 'building';

/** `outside` is a tap on the backdrop; `explicit` is X, Escape or Android's back button. */
export type CloseRequest = 'outside' | 'explicit';

/** `ask` means: confirm with the user first. */
export type CloseAction = 'close' | 'ignore' | 'ask';

const ALWAYS_CLOSES = { outside: 'close', explicit: 'close' } as const;
/** There is something to lose: a stray tap does nothing, a clear request asks first. */
const ASKS_FIRST = { outside: 'ignore', explicit: 'ask' } as const;

/** `Record` makes a state without its row a type error. */
const CLOSING_TABLE: Readonly<Record<AddRecipeState, Readonly<Record<CloseRequest, CloseAction>>>> =
  {
    choosing: ALWAYS_CLOSES,
    'dictation-ready': ALWAYS_CLOSES,
    'import-draft': ALWAYS_CLOSES,
    importing: ASKS_FIRST,
    recording: ASKS_FIRST,
    reviewing: ASKS_FIRST,
    building: ASKS_FIRST,
  };

/** What a request to close the dialog must do in each state. */
export function closeAction(state: AddRecipeState, request: CloseRequest): CloseAction {
  return CLOSING_TABLE[state][request];
}
