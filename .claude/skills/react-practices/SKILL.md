---
name: react-practices
description: React and prop-type rules of this repo - when useRef is wrong and what to use instead, effects, derived state, optional props. Read before writing, changing or reviewing a React component or hook.
---
# React practices

The apps use React 19 with the **React Compiler**. It memoizes components and hooks by itself, as long as they follow the rules of React. ESLint already blocks reading or writing a ref while rendering (`react-hooks/refs`) and setting state directly in an effect. What follows is what it can't judge.

## `useRef`: only when nothing else fits
Why to be careful:
- Changing a ref **doesn't render again**, so the screen can show something old and nobody notices.
- It is hidden, mutable state: what a handler does depends on the order in which things ran, not on what you can read in the props and state.
- React can't keep it consistent: a render may be thrown away or run twice, but a write to a ref stays.
- It hides mistakes, such as a dependency left out of an effect, instead of fixing them.

**Fine without a second thought:** a handle to an element or native view, starting at `null`, to focus, scroll or measure it. Use it only in handlers and effects.

**Anything else is suspicious.** Look for the row that matches before writing one:

| The ref would hold | Use instead |
|---|---|
| Something shown on screen, or that decides what is shown | `useState` |
| Something that can be worked out from props or state | Work it out while rendering |
| The previous value, to react to a change | Do it in the handler that causes the change. If only the render knows it, compare with state while rendering (`if (value !== seen) setSeen(value)`) |
| The latest props or state, for an effect's callback | `useEffectEvent` |
| A callback, so that it doesn't change | Nothing: the compiler does it |
| "Is it still mounted or wanted?" | An `AbortController`, or a local variable in the effect, ended by its cleanup |
| A timer or subscription | A local variable in the effect that starts it, ended by its cleanup |
| An object made once | `useState(() => create())` |
| A state shared outside React (storage, a connection) | A small plain store with `getState` and `watch`, read with `useSyncExternalStore`, such as `createSyncSwitch` |
| The next ID of a list | Part of the same state as the list, or `newId()` |
| "Do this after the next layout" | State that says what is pending, or do it in `onLayout` itself |
| A lock against a second press | First, a pending state that disables the button. If the action itself must never run twice, put the lock in the plain function or store that does the work, where it can be tested |

If a value ref is still the simplest correct answer (for example, a request started in a handler that a later handler must cancel), keep it inside a hook, never pass it around, and add a comment that says why state doesn't work there.

## Effects
- An effect is for syncing with something outside React: a subscription, a timer, the DOM. Not for reacting to a press (use its handler) nor for working out a value (do it while rendering).
- Each effect undoes what it started. In development React runs it twice on purpose.
- Never leave a dependency out or silence `exhaustive-deps`. If one shouldn't start the effect again, use `useEffectEvent`.
- To start a component again from zero, change its `key`. Don't reset its state from an effect.

## State and components
- Keep the least state possible, in the lowest component that needs it. Don't copy props into state.
- States that can't happen together are one union (`{ status: 'pending' } | { status: 'failed'; error }`), not several booleans.
- When the next state depends on the last one, use the updater: `setItems((items) => …)`.
- Don't add `useMemo`, `useCallback` or `memo` for speed: the compiler does it. Keep them only for a measured problem that it doesn't solve.
- `ref` is a normal prop: no `forwardRef`. Avoid `useImperativeHandle`: pass props instead.
- Keys come from the data, never from the index of a list that can change.
- Don't define a component inside another one.
- Logic goes in pure functions or small stores with tests. Components only show it.

## Optional props and fields
Write `code?: string`, not `code: string | undefined`. Callers can leave it out, and they don't have to write `code={undefined}`. ESLint enforces it in types and interfaces.

- It doesn't apply to a function's parameter that has required ones after it: there TypeScript needs `| undefined`. With several of those, take an object.
- Use `null` only when "there is nothing" is an answer different from "not given", or when an API returns it.
- If leaving a field out would be a dangerous mistake, make it impossible to forget with a union: `{ status: 'saved' } | { status: 'failed'; code: string }`.

## When reviewing
Ask of each new `useRef`: what would break if this were state, or didn't exist? If there is no clear answer, it is a finding. Say which row of the table applies and what the person would see when it goes wrong.
