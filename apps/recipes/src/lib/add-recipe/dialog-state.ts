import { type AddRecipeState, closeAction, type CloseRequest } from './close-action';

export type AddRecipeStep = 'choose' | 'import' | 'dictate';

/** Where the user is going: out of the dialog, or back to the choices. */
export type Leaving = 'close' | 'back';

export type AddRecipeDialogState = Readonly<{
  visible: boolean;
  /** These stay as they were while the dialog closes, because it is still drawn while it fades out. */
  step: AddRecipeStep;
  activity: AddRecipeState;
  /** What the user asked for, while the dialog confirms it; null when it isn't asking. */
  asking: Leaving | null;
}>;

export type AddRecipeEvent =
  | Readonly<{ type: 'open' | 'choose'; step: AddRecipeStep }>
  /** The step shown tells what it is doing. */
  | Readonly<{ type: 'report'; activity: AddRecipeState }>
  | Readonly<{ type: 'leave'; to: Leaving; request: CloseRequest }>
  /** The answers to the question. */
  | Readonly<{ type: 'stay' | 'confirm' }>
  /** Closes without asking: the recipe goes on in the form. */
  | Readonly<{ type: 'finish' }>;

const FIRST_ACTIVITY: Readonly<Record<AddRecipeStep, AddRecipeState>> = {
  choose: 'choosing',
  import: 'import-draft',
  dictate: 'dictation-ready',
};

function atStep(step: AddRecipeStep): AddRecipeDialogState {
  return { visible: true, step, activity: FIRST_ACTIVITY[step], asking: null };
}

export const CLOSED: AddRecipeDialogState = { ...atStep('choose'), visible: false };

function left(state: AddRecipeDialogState, to: Leaving): AddRecipeDialogState {
  return to === 'back' ? atStep('choose') : { ...state, visible: false };
}

function askedToLeave(
  state: AddRecipeDialogState,
  to: Leaving,
  request: CloseRequest,
): AddRecipeDialogState {
  switch (closeAction(state.activity, request)) {
    case 'close':
      return left(state, to);
    case 'ask':
      return { ...state, asking: to };
    case 'ignore':
      return state;
  }
}

/** The «Nueva receta» dialog. Going back to the choices follows the same rules as closing. */
export function addRecipeDialog(
  state: AddRecipeDialogState,
  event: AddRecipeEvent,
): AddRecipeDialogState {
  // Once open, a second opening changes nothing; once closed, only opening does.
  if (state.visible === (event.type === 'open')) return state;

  switch (event.type) {
    case 'open':
    case 'choose':
      return atStep(event.step);
    case 'report': {
      const { activity } = event;
      // An import that fails while the dialog asks leaves nothing to ask about.
      const asking = closeAction(activity, 'explicit') === 'ask' ? state.asking : null;
      return activity === state.activity ? state : { ...state, activity, asking };
    }
    case 'leave':
      return state.asking ? state : askedToLeave(state, event.to, event.request);
    case 'stay':
      return { ...state, asking: null };
    case 'confirm':
      return state.asking ? left(state, state.asking) : state;
    case 'finish':
      return { ...state, visible: false };
  }
}

/** Whether leaving now, by a clear request, needs an answer from the user first. */
export function asksBeforeLeaving({ visible, activity }: AddRecipeDialogState): boolean {
  return visible && closeAction(activity, 'explicit') === 'ask';
}

/** The question to ask before losing what the step is doing; each has its text in `es.addRecipe`. */
export type LeaveQuestion = 'importing' | 'recording' | 'building';

export function leaveQuestion(activity: AddRecipeState): LeaveQuestion {
  return activity === 'importing' || activity === 'building' ? activity : 'recording';
}
