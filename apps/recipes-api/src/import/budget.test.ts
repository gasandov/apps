import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MONTHLY_BUDGET_USD,
  isBudgetSpent,
  isImportPaused,
  parseBudget,
  parseMonthlyUsage,
} from './budget';

const usage = (value: unknown) => ({ data: { current: { monthlyUsageUsd: value } } });
const answering =
  (body: unknown, status = 200): typeof fetch =>
  async () =>
    Response.json(body, { status });

describe('parseBudget', () => {
  it('reads a positive number', () => expect(parseBudget('2.5')).toBe(2.5));
  it.each([undefined, '', ' ', 'abc', '0', '-1'])('falls back for %j', (raw) => {
    expect(parseBudget(raw)).toBe(DEFAULT_MONTHLY_BUDGET_USD);
  });
});

describe('isBudgetSpent', () => {
  it('is spent at and above the budget only', () => {
    expect(isBudgetSpent(0.99, 1)).toBe(false);
    expect(isBudgetSpent(1, 1)).toBe(true);
    expect(isBudgetSpent(3, 1)).toBe(true);
  });
});

describe('parseMonthlyUsage', () => {
  it('reads the usage figure', () => expect(parseMonthlyUsage(usage(0.06))).toBe(0.06));
  it.each([null, {}, { data: {} }, usage('1'), usage(-1)])('rejects %j', (body) => {
    expect(parseMonthlyUsage(body)).toBeNull();
  });
});

describe('isImportPaused', () => {
  const env = { APIFY_API_TOKEN: 't' };
  it('runs while usage is under budget', async () => {
    expect(await isImportPaused(env, answering(usage(0.5)))).toBe(false);
  });
  it('pauses once the budget is spent', async () => {
    expect(await isImportPaused(env, answering(usage(4.2)))).toBe(true);
  });
  it('uses the configured budget', async () => {
    const custom = { ...env, AUTO_IMPORT_MONTHLY_BUDGET_USD: '2' };
    expect(await isImportPaused(custom, answering(usage(1.5)))).toBe(false);
  });
  it('pauses when usage cannot be read', async () => {
    expect(await isImportPaused(env, answering({}, 500))).toBe(true);
    expect(await isImportPaused(env, answering({ nope: 1 }))).toBe(true);
    expect(
      await isImportPaused(env, async () => {
        throw new Error('offline');
      }),
    ).toBe(true);
  });
  it('pauses without a token', async () => {
    expect(await isImportPaused({}, answering(usage(0)))).toBe(true);
  });
});
