import { isUnanswered, MAX_MESSAGE_LENGTH, MAX_MESSAGES, messagesForApi } from '../chat-history';
import type { ChefMessage } from '../types';

describe('messagesForApi', () => {
  it('keeps a short conversation as it is', () => {
    const history: ChefMessage[] = [
      { role: 'user', content: 'Hola' },
      { role: 'assistant', content: 'Hola, ¿qué cocinamos?' },
      { role: 'user', content: 'Algo con huevo' },
    ];
    expect(messagesForApi(history)).toEqual(history);
  });

  it('sends only the latest messages when the conversation is long', () => {
    const history: ChefMessage[] = Array.from({ length: MAX_MESSAGES + 5 }, (_, index) => ({
      role: index % 2 === 0 ? 'user' : 'assistant',
      content: `mensaje ${index}`,
    }));
    const sent = messagesForApi(history);
    expect(sent).toHaveLength(MAX_MESSAGES);
    expect(sent.at(-1)).toEqual(history.at(-1));
    expect(sent[0]).toEqual(history[5]);
  });

  it('cuts a message that is longer than the API accepts', () => {
    const sent = messagesForApi([
      { role: 'assistant', content: 'a'.repeat(MAX_MESSAGE_LENGTH + 50) },
    ]);
    expect(sent[0].content).toHaveLength(MAX_MESSAGE_LENGTH);
  });
});

describe('isUnanswered', () => {
  it('is true only when the last message is a question', () => {
    const question: ChefMessage = { role: 'user', content: 'Hola' };
    const answer: ChefMessage = { role: 'assistant', content: 'Hola' };
    expect(isUnanswered([])).toBe(false);
    expect(isUnanswered([question])).toBe(true);
    expect(isUnanswered([question, answer])).toBe(false);
    expect(isUnanswered([question, answer, question])).toBe(true);
  });
});
