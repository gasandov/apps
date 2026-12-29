import { releasePickedPhoto } from './photo-storage';
import { withTimeLimit } from './time-limit';

/** What came of a pick. Nothing if it was cancelled, or if nobody wants it any more. */
type Picked = Readonly<{ uri?: string; hasFailed?: boolean }>;

type Pick = {
  readonly result: Promise<Picked>;
  /** Once it came. */
  uri?: string;
  /** A save gave up on it. If it comes it is shown, but nobody waits for it again. */
  isLate?: boolean;
};

/** The photo that a save must use, if one was coming, or why it can't go on. */
export type AwaitedPhoto =
  Readonly<{ status: 'ready'; uri?: string }> | Readonly<{ status: 'failed' | 'late' }>;

/**
 * The photos that a form still waits for. A phone closes its picker before it has the photo, which
 * may have to be downloaded, and a browser reads it first: saving meanwhile must not leave it out.
 */
export function createPhotoPicks() {
  /** The oldest first, each until the form shows it. */
  let coming: readonly Pick[] = [];

  function settle(pick: Pick, picked: Picked): Picked {
    const { uri } = picked;
    const position = coming.indexOf(pick);
    if (position === -1) {
      if (uri !== undefined) releasePickedPhoto(uri);
      return {};
    }
    if (uri === undefined) {
      coming = coming.filter((other) => other !== pick);
      return picked;
    }
    Object.assign(pick, { uri, isLate: false });
    coming = coming.slice(position); // The last one picked wins, also over one that takes longer.
    return picked;
  }

  return {
    /** Resolves with the photo to show, if any. `photo` gives undefined if it was cancelled. */
    async add(photo: Promise<string | undefined>): Promise<string | undefined> {
      const pick: Pick = {
        result: photo.then(
          (uri) => settle(pick, { uri }),
          () => settle(pick, { hasFailed: true }),
        ),
      };
      coming = [...coming, pick];
      return (await pick.result).uri;
    },
    /** For a save. It has a limit because some browsers never say that nothing was picked. */
    async wait(limitMs: number): Promise<AwaitedPhoto> {
      const awaited = coming.filter(({ isLate }) => !isLate).reverse();
      try {
        return await withTimeLimit(limitMs, async (): Promise<AwaitedPhoto> => {
          for (const { result } of awaited) {
            const { uri, hasFailed } = await result;
            if (hasFailed) return { status: 'failed' };
            if (uri !== undefined) return { status: 'ready', uri };
          }
          return { status: 'ready' };
        });
      } catch {
        for (const pick of awaited) pick.isLate = true;
        return { status: 'late' };
      }
    },
    /** The form shows it, so a save reads it from there. */
    shown(uri: string) {
      const position = coming.findIndex((pick) => pick.uri === uri);
      if (position !== -1) coming = coming.slice(position + 1);
    },
    /** Whatever comes later is ignored: a save has read the form, or the form closed. */
    drop() {
      coming = [];
    },
  };
}
