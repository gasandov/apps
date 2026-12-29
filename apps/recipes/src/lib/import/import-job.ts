import { chefClient } from '@/lib/chef/chef-client';
import { ChefApiError, LinkImportError, type LinkImportErrorKind } from '@/lib/chef/client';
import type { ChefErrorKind } from '@/lib/chef/types';
import { cleanPostUrl } from '@apps/shared';

import { recipeDraftFromImport } from './draft-from-import';
import type { ImportFile, ImportRequest } from './import-content';
import { fileProblem, type FileProblem } from './import-file';
import { setImportedDraft } from './import-handoff';
import { sourceTypeFromUrl } from './source-type';

/** Why an import did not produce a draft; each has a Spanish message in `es.importRecipe.errors`. */
export type ImportError =
  ChefErrorKind | FileProblem | LinkImportErrorKind | 'bad_link' | 'nothing_found';

export type ImportState = Readonly<{ pending: boolean; error: ImportError | null }>;

async function loadFile(file: ImportFile): Promise<Blob> {
  const res = await fetch(file.uri);
  return res.blob();
}

/** The picked file is not one the API accepts; checked before uploading anything. */
class FileRejected extends Error {
  readonly problem: FileProblem;

  constructor(problem: FileProblem) {
    super(problem);
    this.problem = problem;
  }
}

async function send(request: ImportRequest, url: string, signal: AbortSignal) {
  if (request.kind === 'link') return chefClient.importLink(url, signal);
  if (request.kind === 'text') return chefClient.importText(url, request.text, signal);
  const { file } = request;
  const blob = await loadFile(file);
  const problem = fileProblem(request.kind, file.mimeType, blob.size);
  if (problem) throw new FileRejected(problem);
  return request.kind === 'image'
    ? chefClient.importImage(url, blob, file.name, signal)
    : chefClient.importVideo(url, blob, file.name, request.caption.trim(), signal);
}

function importFailure(failure: unknown): ImportError {
  if (failure instanceof FileRejected) return failure.problem;
  if (failure instanceof LinkImportError) return failure.kind;
  return failure instanceof ChefApiError ? failure.kind : 'unavailable';
}

/**
 * Runs one import at a time. It is outside React because a second tap can come before `pending` is
 * on screen, and it would spend an import.
 */
export function createImportJob() {
  const watchers = new Set<() => void>();
  let state: ImportState = { pending: false, error: null };
  // Aborted when the user leaves: an import not sent yet is cancelled, a late result is dropped.
  let visit: AbortController | undefined;

  function setState(changes: Partial<ImportState>) {
    state = { ...state, ...changes };
    watchers.forEach((watcher) => watcher());
  }

  async function start(request: ImportRequest, onDraft: () => void) {
    if (state.pending || !visit) return;
    const { signal } = visit;
    // The link is optional: blank means "no link", anything else must be a real http(s) link.
    // The link-only path has nothing else to read, so there the link is required.
    const blank = request.url.trim() === '';
    const url = blank && request.kind !== 'link' ? '' : cleanPostUrl(request.url);
    if (url === null) {
      setState({ error: 'bad_link' });
      return;
    }
    setState({ pending: true, error: null });
    let error: ImportError | null = null;
    try {
      const result = await send(request, url, signal);
      if (signal.aborted) return; // A late draft must not pull the user into "Nueva receta".
      if (result.status === 'none') {
        error = 'nothing_found';
        return;
      }
      setImportedDraft({
        draft: recipeDraftFromImport(result.draft, url),
        missing: result.missing,
        sourceType: sourceTypeFromUrl(url),
      });
      onDraft();
    } catch (failure) {
      error = importFailure(failure);
    } finally {
      setState({ pending: false, error: signal.aborted ? null : error });
    }
  }

  return {
    /** The same object until something changes. */
    getState: () => state,
    watch(watcher: () => void) {
      watchers.add(watcher);
      return () => void watchers.delete(watcher);
    },
    /** While its screen is mounted. Returns what to do on leaving. */
    open() {
      const controller = new AbortController();
      visit = controller;
      return () => controller.abort();
    },
    /** Starts the import; `onDraft` runs once a draft is ready for "Nueva receta". */
    start: (request: ImportRequest, onDraft: () => void) => void start(request, onDraft),
    reset: () => setState({ error: null }),
  };
}
