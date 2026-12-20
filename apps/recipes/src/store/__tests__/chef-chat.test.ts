import { addChatMessage, chatFromTable, clearChat } from '../chef-chat';
import { createAppStore } from '../create-store';
import { testDeps } from './helpers';

describe('chef chat store', () => {
  it('returns the messages in the order they were added', () => {
    const store = createAppStore();
    const deps = testDeps();
    addChatMessage(store, { role: 'user', content: 'Hola' }, deps);
    addChatMessage(store, { role: 'assistant', content: 'Hola, ¿qué cocinamos?' }, deps);
    const chat = chatFromTable(store.getTable('chefMessages'));
    expect(chat.map(({ role, content }) => ({ role, content }))).toEqual([
      { role: 'user', content: 'Hola' },
      { role: 'assistant', content: 'Hola, ¿qué cocinamos?' },
    ]);
  });

  it('trims a message and refuses an empty one', () => {
    const store = createAppStore();
    addChatMessage(store, { role: 'user', content: '  pozole  ' }, testDeps());
    expect(chatFromTable(store.getTable('chefMessages'))[0].content).toBe('pozole');
    expect(() => addChatMessage(store, { role: 'user', content: '   ' })).toThrow();
  });

  it('clears the conversation', () => {
    const store = createAppStore();
    addChatMessage(store, { role: 'user', content: 'Hola' }, testDeps());
    clearChat(store);
    expect(chatFromTable(store.getTable('chefMessages'))).toEqual([]);
  });
});
