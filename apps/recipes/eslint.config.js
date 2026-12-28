// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

module.exports = defineConfig([
  expoConfig,
  {
    ignores: ['dist/*', 'uniwind-types.d.ts'],
  },
  {
    rules: {
      // One import statement per module (merge `import { a }` and `import { b }`).
      'import/no-duplicates': ['error', { 'prefer-inline': true }],
      // Component props must be read-only (`Readonly<Props>` or `readonly` fields).
      'react/prefer-read-only-props': 'error',
      // Write `{ bold }`, not `{ bold: bold }`.
      'object-shorthand': ['error', 'always'],
      // No two switch cases with the same test.
      'no-duplicate-case': 'error',
    },
  },
  {
    // Theme colors only (root CLAUDE.md, rule 10): colors come from theme
    // tokens in src/global.css, used through classes such as `bg-primary`,
    // `text-muted-foreground` or `accent-favorite` (for icon colors).
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/**/__tests__/**'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: 'Literal[value=/^#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/]',
          message: 'Use a theme color class (e.g. bg-primary, accent-favorite), not a hex color.',
        },
        {
          selector: 'Literal[value=/^(?:rgba?|hsla?)\\(/i]',
          message: 'Use a theme color class (e.g. bg-primary, accent-favorite), not rgb()/hsl().',
        },
        {
          selector: 'TemplateElement[value.raw=/^(?:rgba?|hsla?)\\(/i]',
          message: 'Use a theme color class (e.g. bg-primary, accent-favorite), not rgb()/hsl().',
        },
        // Optional fields (root CLAUDE.md, rule 14).
        {
          selector:
            'TSPropertySignature[optional=false] > TSTypeAnnotation > TSUnionType > TSUndefinedKeyword',
          message: 'Write `name?: Type`, not `name: Type | undefined` (react-practices skill).',
        },
      ],
    },
  },
  {
    // Every field looks the same: screens use the app's own fields, not the generic ones.
    files: ['src/**/*.{ts,tsx}'],
    ignores: [
      'src/components/fields/**',
      'src/components/ui/**',
      'src/components/gesture-root.tsx',
    ],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: ['react-native-gesture-handler', 'react-native-reanimated'].map((name) => ({
            name,
            message: 'It weighs a lot on web, where nothing uses it (see gesture-root.web.tsx).',
          })),
          patterns: [
            {
              group: ['**/components/ui/input', '**/components/ui/select'],
              message: 'Use the fields in src/components/fields (or FormField) instead.',
            },
          ],
        },
      ],
    },
  },
]);
