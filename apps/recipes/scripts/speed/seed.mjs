/**
 * Makes the text that the web app keeps in IndexedDB, with the app's own code, for a device
 * with the samples and some mock recipes. A production build has no mock recipes to turn on.
 */
import { existsSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';

const SRC = new URL('../../src/', import.meta.url);

/** Lets Node import the app's files as Metro does: `@/`, and no file extensions. */
registerHooks({
  resolve(specifier, context, nextResolve) {
    // Only for native code, which nothing here needs.
    if (specifier === 'expo-crypto') {
      return {
        url: 'data:text/javascript,export const randomUUID=()=>crypto.randomUUID()',
        shortCircuit: true,
      };
    }
    const base = specifier.startsWith('@/')
      ? new URL(specifier.slice(2), SRC)
      : specifier.startsWith('.') && context.parentURL?.startsWith('file:')
        ? new URL(specifier, context.parentURL)
        : undefined;
    if (base !== undefined && !existsSync(fileURLToPath(base))) {
      const file = new URL(`${base.href}.ts`);
      if (existsSync(fileURLToPath(file))) {
        return nextResolve(file.href, context);
      }
    }
    return nextResolve(specifier, context);
  },
});

/** The content for `size` recipes (a size of `MOCK_SIZES`) besides the samples. */
export async function savedContent(size) {
  const { createAppStore } = await import('../../src/store/create-store.ts');
  const { exportContent } = await import('../../src/store/mergeable-content.ts');
  const { addSampleRecipes } = await import('../../src/store/sample-recipes.ts');
  const { setMockRecipes } = await import('../../src/dev/seed-mock-recipes.ts');
  const store = createAppStore();
  addSampleRecipes(store);
  setMockRecipes(store, size);
  // The mock photos are on a website, which nothing here may ask for.
  for (const id of store.getRowIds('recipes')) {
    store.setCell('recipes', id, 'photoUri', '');
  }
  // Whoever has this many recipes has read the notice about where they are stored.
  store.setValue('storageNoticeDismissed', true);
  const recipes = store.getRowCount('recipes');
  if (recipes < size) {
    throw new Error(`Only ${recipes} recipes were made, not ${size}`);
  }
  return { text: exportContent(store).text, recipes };
}
