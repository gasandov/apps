/**
 * How Jest finds what each file uses, for `--findRelatedTests`. Its own way misses
 * `jest.requireActual<typeof Card>('…')`, which is how many tests load the component they test.
 */
const TYPED_CALL = /\b(requireActual|requireMock)<[\s\S]*?>\(/g;

module.exports = {
  extract: (code, filePath, defaultExtract) =>
    defaultExtract(code.replace(TYPED_CALL, '$1('), filePath),
  // Jest keeps what it found until this changes.
  getCacheKey: () => 'typed-calls-1',
};
