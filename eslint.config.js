import js from '@eslint/js';
import ts from 'typescript-eslint';

export default ts.config(
  { ignores: ['dist', 'dist-single', 'node_modules', 'play'] },
  js.configs.recommended,
  ...ts.configs.recommended,
  {
    files: ['src/**/*.ts', 'tests/**/*.ts'],
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      'prefer-const': 'error',
      eqeqeq: ['error', 'smart'],
    },
  },
  {
    // The simulation must stay renderer-free so it can run headless in tests.
    files: ['src/sim/**/*.ts', 'src/data/**/*.ts', 'src/state/**/*.ts'],
    rules: { 'no-restricted-imports': ['error', { patterns: ['three', 'three/*', '**/render/*', '**/ui/*'] }] },
  },
  {
    files: ['tests/e2e/**/*.mjs', 'tools/**/*.mjs'],
    languageOptions: { globals: { process: 'readonly', console: 'readonly', window: 'readonly', document: 'readonly', localStorage: 'readonly', setTimeout: 'readonly', URL: 'readonly', Buffer: 'readonly', innerWidth: 'readonly', innerHeight: 'readonly', navigator: 'readonly' } },
  },
);
