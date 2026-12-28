import { defineConfig } from 'eslint/config';
import tseslint from 'typescript-eslint';
import importPlugin from 'eslint-plugin-import';

export default defineConfig([
  { ignores: ['node_modules/*', '.wrangler/*', 'worker-configuration.d.ts'] },
  ...tseslint.configs.recommended,
  {
    plugins: { import: importPlugin },
    rules: {
      // One import statement per module (merge `import { a }` and `import { b }`).
      'import/no-duplicates': ['error', { 'prefer-inline': true }],
      // Write `{ bold }`, not `{ bold: bold }`.
      'object-shorthand': ['error', 'always'],
      // No two switch cases with the same test.
      'no-duplicate-case': 'error',
      // Optional fields (root CLAUDE.md, rule 14).
      'no-restricted-syntax': [
        'error',
        {
          selector:
            'TSPropertySignature[optional=false] > TSTypeAnnotation > TSUnionType > TSUndefinedKeyword',
          message: 'Write `name?: Type`, not `name: Type | undefined` (react-practices skill).',
        },
      ],
    },
  },
]);
