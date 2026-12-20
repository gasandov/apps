import {
  MEALS,
  type ChatReply,
  type CookPick,
  type CookReply,
  type MenuItem,
  type MenuReply,
  type Meal,
  type Usage,
} from './types';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isMeal(value: unknown): value is Meal {
  return MEALS.some((meal) => meal === value);
}

function parseItem(raw: unknown): MenuItem | undefined {
  if (!isRecord(raw)) return undefined;
  const { day, meal, recipeId, servings } = raw;
  if (
    typeof day !== 'number' ||
    !isMeal(meal) ||
    typeof recipeId !== 'string' ||
    typeof servings !== 'number'
  ) {
    return undefined;
  }
  return { day, meal, recipeId, servings };
}

/** The chat reply text, or undefined when the body is not what the API promises. */
export function parseChatReply(raw: unknown, remaining: number | undefined): ChatReply | undefined {
  if (!isRecord(raw) || typeof raw.reply !== 'string') return undefined;
  return { reply: raw.reply, remaining };
}

export function parseMenuReply(raw: unknown): MenuReply | undefined {
  if (!isRecord(raw) || !Array.isArray(raw.items) || typeof raw.note !== 'string') return undefined;
  const items: MenuItem[] = [];
  for (const entry of raw.items) {
    const item = parseItem(entry);
    if (!item) return undefined;
    items.push(item);
  }
  const repeated = Array.isArray(raw.repeated)
    ? raw.repeated.filter((id): id is string => typeof id === 'string')
    : [];
  return { items, note: raw.note, repeated };
}

export function parseUsage(raw: unknown): Usage | undefined {
  if (!isRecord(raw) || typeof raw.remaining !== 'number' || typeof raw.limit !== 'number') {
    return undefined;
  }
  return { remaining: raw.remaining, limit: raw.limit };
}

export function parseCookReply(raw: unknown): CookReply | undefined {
  if (!isRecord(raw) || !Array.isArray(raw.picks)) return undefined;
  const picks: CookPick[] = [];
  for (const entry of raw.picks) {
    if (!isRecord(entry) || typeof entry.recipeId !== 'string' || typeof entry.tip !== 'string') {
      return undefined;
    }
    picks.push({ recipeId: entry.recipeId, tip: entry.tip });
  }
  return { picks };
}
