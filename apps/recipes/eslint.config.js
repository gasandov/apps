// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

const FIELD_CLASS_NAME =
  'JSXOpeningElement[name.name=/^(?:Input|SelectTrigger)$/] > JSXAttribute[name.name="className"]';
/** A class that sets a height: `h-10`, `min-h-11`, `md:max-h-20`, `size-12`. */
const HEIGHT_CLASS = '/(?:^|[\\s:!])(?:(?:min-|max-)?h|size)-/';
const FIELD_HEIGHT_MESSAGE =
  'Fields share one height (src/components/ui/field-height.ts). Use `multiline` for a taller Input.';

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
        // Every field has the same height, set in src/components/ui/field-height.ts. Kept in this
        // list because a second `no-restricted-syntax` would replace the color rules.
        {
          selector: `${FIELD_CLASS_NAME} Literal[value=${HEIGHT_CLASS}]`,
          message: FIELD_HEIGHT_MESSAGE,
        },
        {
          selector: `${FIELD_CLASS_NAME} TemplateElement[value.raw=${HEIGHT_CLASS}]`,
          message: FIELD_HEIGHT_MESSAGE,
        },
      ],
    },
  },
]);
