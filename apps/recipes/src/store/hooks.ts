import * as UiReact from 'tinybase/ui-react/with-schemas';

import type { AppSchemas } from './create-store';

// Type assertion kept on purpose: TinyBase ships its React hooks untyped and
// documents this cast as the way to type them for an app's schema
// (https://tinybase.org/guides/schemas/schema-based-typing/). It lives only here.
const TypedUiReact = UiReact as UiReact.WithSchemas<AppSchemas>;

/**
 * Reactive reads from the app store. Each hook re-renders only the component
 * that calls it, and only when the data it reads changes.
 */
export const {
  Provider: TinyBaseProvider,
  useHasRow,
  useRowIds,
  useTable,
  useValue,
} = TypedUiReact;
