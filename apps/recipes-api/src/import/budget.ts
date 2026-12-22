/** Default monthly Apify budget in USD (owner, 2026-12-22): about 200 Facebook imports. */
export const DEFAULT_MONTHLY_BUDGET_USD = 4;

const LIMITS_URL = 'https://api.apify.com/v2/users/me/limits';
const TIMEOUT_MS = 10_000;
/** The usage figure is reused this long so that repeated requests do not each call Apify. */
export const USAGE_CACHE_MS = 60_000;

export interface BudgetEnv {
  readonly APIFY_API_TOKEN?: string;
  readonly AUTO_IMPORT_MONTHLY_BUDGET_USD?: string;
}

/** Reads the budget setting; falls back to the default when missing or not a number above zero. */
export function parseBudget(raw: string | undefined): number {
  const value = Number(raw);
  return raw !== undefined && raw.trim() !== '' && Number.isFinite(value) && value > 0
    ? value
    : DEFAULT_MONTHLY_BUDGET_USD;
}

/** True once the month's usage has reached the budget. */
export function isBudgetSpent(usageUsd: number, budgetUsd: number): boolean {
  return usageUsd >= budgetUsd;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** The month's usage in USD from Apify's limits reply; null when the reply has no usable figure. */
export function parseMonthlyUsage(body: unknown): number | null {
  const usage =
    isRecord(body) && isRecord(body.data) && isRecord(body.data.current)
      ? body.data.current.monthlyUsageUsd
      : undefined;
  return typeof usage === 'number' && Number.isFinite(usage) && usage >= 0 ? usage : null;
}

/** Reads this month's Apify usage in USD; null when it cannot be read. */
export async function fetchMonthlyUsage(
  token: string,
  fetcher: typeof fetch = fetch,
): Promise<number | null> {
  try {
    const response = await fetcher(LIMITS_URL, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    return response.ok ? parseMonthlyUsage(await response.json()) : null;
  } catch {
    return null;
  }
}

/**
 * Says whether automatic import is paused. Paused also when the usage cannot be read, so a failing
 * check can never let spending run past the budget (the app then offers manual entry).
 */
export async function isImportPaused(
  env: BudgetEnv,
  fetcher: typeof fetch = fetch,
): Promise<boolean> {
  if (!env.APIFY_API_TOKEN) return true;
  const usage = await fetchMonthlyUsage(env.APIFY_API_TOKEN, fetcher);
  return usage === null || isBudgetSpent(usage, parseBudget(env.AUTO_IMPORT_MONTHLY_BUDGET_USD));
}
