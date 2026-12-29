import { createContext } from 'react';

/**
 * True while the form is being saved: what is typed or picked then would not be in the recipe.
 * A context, so that no field can be forgotten. Fields can still be read, and keep the focus.
 */
export const FormLockContext = createContext(false);
