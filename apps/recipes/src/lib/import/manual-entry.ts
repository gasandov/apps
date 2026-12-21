import { emptyDraft, type RecipeDraft } from '../recipe-draft';
import { sourceTypeFromUrl } from './source-type';
import type { SourceType } from '@/store/recipes';

/** An empty "Nueva receta" form that keeps the post link of an import that found nothing. */
export function manualEntryStart(url: string | undefined): Readonly<{
  draft: RecipeDraft;
  sourceType: SourceType;
}> {
  const sourceUrl = url?.trim() ?? '';
  return { draft: { ...emptyDraft(), sourceUrl }, sourceType: sourceTypeFromUrl(sourceUrl) };
}
