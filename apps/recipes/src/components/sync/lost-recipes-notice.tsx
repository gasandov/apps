import { BannerFrame, DismissButton, Notice } from '@/components/storage-banner';
import { useLostRecipes } from '@/components/sync/app-sync';
import { lostRecipesText } from '@/lib/sync/lost-recipes-text';

/** Says which recipes with recent changes were deleted on another device (decision 0024). */
export function LostRecipesNotice() {
  const { recipes, dismiss } = useLostRecipes();
  const text = lostRecipesText(recipes);
  if (text === undefined) {
    return null;
  }
  return (
    <BannerFrame actions={<DismissButton onPress={dismiss} />}>
      <Notice {...text} icon="circle-info" role="status" />
    </BannerFrame>
  );
}
