import { useCallback, useEffect, useRef, useState } from 'react';

import { chefClient } from '@/lib/chef/chef-client';
import { ChefApiError, LinkImportError, type LinkImportErrorKind } from '@/lib/chef/client';
import type { ChefErrorKind } from '@/lib/chef/types';
import { recipeDraftFromImport } from '@/lib/import/draft-from-import';
import { setImportedDraft } from '@/lib/import/import-handoff';
import { sourceTypeFromUrl } from '@/lib/import/source-type';
import { fileProblem, type FileProblem } from '@/lib/import/import-file';
import { cleanPostUrl } from '@apps/shared';

/** A picked screenshot or video. */
export type ImportFile = Readonly<{ uri: string; name: string; mimeType: string }>;

export type ImportRequest =
  | Readonly<{ kind: 'link'; url: string }>
  | Readonly<{ kind: 'text'; url: string; text: string }>
  | Readonly<{ kind: 'image'; url: string; file: ImportFile }>
  | Readonly<{ kind: 'video'; url: string; file: ImportFile; caption: string }>;

/** Why an import did not produce a draft; each has a Spanish message in `es.importRecipe.errors`. */
export type ImportError =
  ChefErrorKind | FileProblem | LinkImportErrorKind | 'bad_link' | 'nothing_found';

export type RecipeImport = Readonly<{
  pending: boolean;
  error: ImportError | null;
  /** Starts the import; `onDraft` runs once a draft is ready for "Nueva receta". */
  start: (request: ImportRequest, onDraft: () => void) => void;
  reset: () => void;
}>;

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

/** Runs one import (link, text, screenshot or video). One of the guest's daily imports per call. */
export function useRecipeImport(): RecipeImport {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<ImportError | null>(null);
  // Aborted when the user leaves: an import not sent yet is cancelled, a late result is dropped.
  const visit = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    visit.current = controller;
    return () => controller.abort();
  }, []);

  const start = useCallback(
    (request: ImportRequest, onDraft: () => void) => {
      const signal = visit.current?.signal;
      if (pending || !signal) return;
      // The link is optional: blank means "no link", anything else must be a real http(s) link.
      // The link-only path has nothing else to read, so there the link is required.
      const blank = request.url.trim() === '';
      const url = blank && request.kind !== 'link' ? '' : cleanPostUrl(request.url);
      if (url === null) {
        setError('bad_link');
        return;
      }
      setPending(true);
      setError(null);
      send(request, url, signal)
        .then(
          (result) => {
            // The user left: a late draft must not pull them into "Nueva receta".
            if (signal.aborted) return;
            if (result.status === 'none') {
              setError('nothing_found');
              return;
            }
            setImportedDraft({
              draft: recipeDraftFromImport(result.draft, url),
              missing: result.missing,
              sourceType: sourceTypeFromUrl(url),
            });
            onDraft();
          },
          (failure: unknown) => {
            if (signal.aborted) return;
            if (failure instanceof FileRejected) setError(failure.problem);
            else if (failure instanceof LinkImportError) setError(failure.kind);
            else setError(failure instanceof ChefApiError ? failure.kind : 'unavailable');
          },
        )
        .finally(() => setPending(false));
    },
    [pending],
  );

  const reset = useCallback(() => setError(null), []);

  return { pending, error, start, reset };
}
