import { act } from 'react';

import { BackupProgress } from '../backup-progress';

import { createTestRoot } from '../../sync/__tests__/react-root';

const mockSeen: object[] = [];
const mockNote = (props: object) => void mockSeen.push(props);
jest.mock('react-native', () => ({
  View(props: object) {
    mockNote(props);
    return null;
  },
}));
jest.mock('@/components/ui/text', () => ({ Text: () => null }));

it('can be reached by the screen readers of phones', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const root = createTestRoot();
  await act(async () => root.render(<BackupProgress label="Copia" percent={40} />));
  expect(mockSeen).toContainEqual(
    expect.objectContaining({
      accessible: true,
      role: 'progressbar',
      'aria-label': 'Copia',
      'aria-valuenow': 40,
    }),
  );
  await act(async () => root.unmount());
});
