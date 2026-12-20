import { createAppStore } from '../create-store';
import { addRecipeMessage, clearRecipeChat, recipeChatFromTable } from '../recipe-chat';
import { deleteRecipe } from '../recipes';
import { testDeps } from './helpers';

const read = (store: ReturnType<typeof createAppStore>, recipeId: string) =>
  recipeChatFromTable(store.getTable('recipeMessages'), recipeId).map(
    ({ role, content }) => `${role}: ${content}`,
  );

describe('recipe chat store', () => {
  it('keeps one conversation per recipe, in order', () => {
    const store = createAppStore();
    const deps = testDeps();
    addRecipeMessage(store, 'a', { role: 'user', content: '¿Sin horno?' }, deps);
    addRecipeMessage(store, 'b', { role: 'user', content: 'Otra receta' }, deps);
    addRecipeMessage(store, 'a', { role: 'assistant', content: 'Sí, en sartén.' }, deps);
    expect(read(store, 'a')).toEqual(['user: ¿Sin horno?', 'assistant: Sí, en sartén.']);
    expect(read(store, 'b')).toEqual(['user: Otra receta']);
  });

  it('trims a message and refuses an empty one', () => {
    const store = createAppStore();
    addRecipeMessage(store, 'a', { role: 'user', content: '  hola  ' }, testDeps());
    expect(read(store, 'a')).toEqual(['user: hola']);
    expect(() => addRecipeMessage(store, 'a', { role: 'user', content: ' ' })).toThrow();
  });

  it('clears only the conversation of that recipe', () => {
    const store = createAppStore();
    addRecipeMessage(store, 'a', { role: 'user', content: 'uno' }, testDeps());
    addRecipeMessage(store, 'b', { role: 'user', content: 'dos' }, testDeps());
    clearRecipeChat(store, 'a');
    expect(read(store, 'a')).toEqual([]);
    expect(read(store, 'b')).toEqual(['user: dos']);
  });

  it('is deleted together with its recipe', () => {
    const store = createAppStore();
    store.setRow('recipes', 'r1', { title: 'Sopa', baseServings: 4 });
    addRecipeMessage(store, 'r1', { role: 'user', content: 'hola' }, testDeps());
    deleteRecipe(store, 'r1');
    expect(read(store, 'r1')).toEqual([]);
  });
});
