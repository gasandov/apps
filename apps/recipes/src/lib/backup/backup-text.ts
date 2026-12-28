import { es } from '@/i18n/es';
import { quoteTitle } from '@/lib/sync/lost-recipes-text';

import type { BackupProblem } from './backup-json';
import type { BackupState } from './backup-job';
import type { RestoreCounts } from './restore-summary';

/** More names than this would fill the screen of a phone. */
const MAX_NAMES = 3;

/** Typed so that a new kind of `RestoreAction` doesn't compile until it has a text. */
const COUNT_TEXTS: Readonly<Record<keyof RestoreCounts, (count: number) => string>> =
  es.backup.counts;
const isCounted = (key: string): key is keyof RestoreCounts => key in COUNT_TEXTS;

/** One line for each thing that a restore does or leaves as it is. */
export function countLines(counts: RestoreCounts): string[] {
  return Object.keys(COUNT_TEXTS)
    .filter(isCounted)
    .filter((key) => counts[key] > 0)
    .map((key) => COUNT_TEXTS[key](counts[key]));
}

/** The names of those that have one: «Mole», «Pozole» y 3 más. */
function namesOf(names: readonly string[]): string {
  const shown = names.filter((name) => name !== '').slice(0, MAX_NAMES);
  if (shown.length === 0) {
    return '';
  }
  const list = shown.map(quoteTitle).join(', ');
  const rest = names.length - shown.length;
  return `: ${rest > 0 ? es.backup.andMore(list, rest) : list}`;
}

const KINDS = ['recipe', 'photo', 'week', 'duplicate'] as const;

/** One line for each kind of problem, with some of the names. */
export function problemLines(
  problems: readonly BackupProblem[],
  when: 'making' | 'restoring',
): string[] {
  const texts = { ...es.backup.problems, ...(when === 'making' ? es.backup.makingProblems : {}) };
  return KINDS.flatMap((kind) => {
    const names = problems.filter((problem) => problem.kind === kind).map(({ name }) => name);
    // The name of a week is only its date, in the way of the file.
    const list = kind === 'week' ? '' : namesOf(names);
    return names.length === 0 ? [] : [`${texts[kind](names.length)}${list}.`];
  });
}

/** What a backup that was made has. Damaged recipes don't count, as they can't be restored. */
export function contentsText({
  written: { recipes, recentlyDeleted, photos },
}: Extract<BackupState, { step: 'made' }>): string {
  const { contents, recentlyDeleted: deletedText } = es.backup.made;
  const text = contents(recipes, photos);
  return recentlyDeleted > 0 ? `${text} ${deletedText(recentlyDeleted)}` : text;
}

/**
 * Which photos aren't in a backup that was made. Recipes that came from another device
 * have no photo here, and nothing tells which of them have one there.
 */
export function photoLines(
  { linkedPhotos, lacksPhotos }: Extract<BackupState, { step: 'made' }>,
  hasOtherDevices: boolean,
): string[] {
  const { made } = es.backup;
  return [
    ...(hasOtherDevices ? [made.otherDevices] : lacksPhotos ? [made.photosElsewhere] : []),
    ...(linkedPhotos > 0 ? [made.linkedPhotos(linkedPhotos)] : []),
  ];
}

/** Whether a restore changes something that syncs. Photos don't. */
export function reachesOtherDevices(counts: RestoreCounts): boolean {
  const { new: added, update, repaired, comesBack, recentlyDeleted, weeks, favorites } = counts;
  return added + update + repaired + comesBack + recentlyDeleted + weeks + favorites > 0;
}

/** The day a backup was made: "27 de diciembre de 2026". */
export function dayOfBackup(createdAt: number): string {
  const date = new Date(createdAt);
  const day = es.week.dayMonth(date.getDate(), es.week.months[date.getMonth()] ?? '');
  return es.backup.summary.madeOn(day, date.getFullYear());
}
