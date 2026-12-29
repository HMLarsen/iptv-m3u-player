// Lint and static security checks (npm run lint).
import js from '@eslint/js';
import globals from 'globals';
import noUnsanitized from 'eslint-plugin-no-unsanitized';
import security from 'eslint-plugin-security';

export default [
  { ignores: ['node_modules/', 'tests/ui/out/', 'app/Debug/', 'app/Release/', 'app/.tizen-rds/', 'app/js/config.js'] },
  js.configs.recommended,
  security.configs.recommended,
  {
    rules: {
      'no-empty': ['error', { allowEmptyCatch: true }],
      'no-unused-vars': ['error', { vars: 'local', args: 'none', caughtErrors: 'none' }],
      // Reports every obj[key]; here keys are the app's own ids and field names, and the noise hides real findings.
      'security/detect-object-injection': 'off',
      // Flags any comparison near the word "pin". The parental code is typed on the remote and checked on the TV itself.
      'security/detect-possible-timing-attacks': 'off',
      // The test tooling reads its own fixed paths.
      'security/detect-non-literal-fs-filename': 'off',
    },
  },
  {
    // The app: classic scripts sharing one global scope, running in the TV browser.
    files: ['app/js/**/*.js'],
    plugins: { 'no-unsanitized': noUnsanitized },
    languageOptions: {
      // ES2019: the oldest TV the app runs on, a 2020 model (Tizen 5.5, Chromium 69), parses nothing newer
      // (no ?. or ??). Today's TV (Chromium 108) runs the same code.
      ecmaVersion: 2019, sourceType: 'script',
      globals: { ...globals.browser, tizen: 'readonly', webapis: 'readonly', module: 'readonly' },
    },
    rules: {
      // built-ins newer than Chromium 69: use them only behind a check, with a fallback
      'no-restricted-properties': ['error',
        ...['replaceAll', 'findLast', 'findLastIndex', 'toSorted', 'toReversed', 'toSpliced', 'replaceChildren', 'hasOwn', 'randomUUID', 'groupBy',
          'fromEntries', 'matchAll', 'allSettled']
          .map(property => ({ property, message: 'Newer than Chromium 69 (2020 TVs): use an older way, or check for it and fall back (see CLAUDE.md, "Three TVs").' })),
        { object: 'Promise', property: 'any', message: 'Newer than Chromium 69 (2020 TVs).' },
        { object: 'AbortSignal', property: 'timeout', message: 'Newer than Chromium 69 (2020 TVs).' }],
      // .at() (Chromium 92) as a call; `.at` as a plain property (backup.at) is fine
      'no-restricted-syntax': ['error', { selector: "CallExpression[callee.property.name='at']", message: '.at() is newer than Chromium 69 (2020 TVs): use [i] or [length - 1].' }],
      'no-restricted-globals': ['error',
        ...['structuredClone', 'WeakRef', 'FinalizationRegistry', 'AggregateError', 'globalThis', 'queueMicrotask']
          .map(name => ({ name, message: 'Newer than Chromium 69 (2020 TVs): see CLAUDE.md, "Three TVs".' }))],
      // Markup is written only by setHtml/addHtml in app.js (see the comment there).
      'no-unsanitized/property': 'error',
      'no-unsanitized/method': 'error',
      'no-implicit-globals': 'off',
      'no-eval': 'error', 'no-implied-eval': 'error', 'no-new-func': 'error', 'no-script-url': 'error',
    },
  },
  {
    // The remote server (a Cloudflare Worker) and the portal it serves.
    files: ['remote/src/**/*.js'],
    languageOptions: { ecmaVersion: 2022, sourceType: 'module', globals: { ...globals.serviceworker, WebSocketPair: 'readonly', WebSocketRequestResponsePair: 'readonly' } },
  },
  {
    files: ['remote/public/**/*.js'],
    plugins: { 'no-unsanitized': noUnsanitized },
    languageOptions: { ecmaVersion: 2022, sourceType: 'script', globals: { ...globals.browser } },
    rules: { 'no-unsanitized/property': 'error', 'no-unsanitized/method': 'error', 'no-eval': 'error', 'no-implied-eval': 'error', 'no-new-func': 'error' },
  },
  {
    files: ['remote/test/**/*.mjs'],
    languageOptions: { ecmaVersion: 2022, sourceType: 'module', globals: { ...globals.node, ...globals.browser } },
    // the tests build patterns from their own fixed strings
    rules: { 'no-undef': 'off', 'no-unused-vars': 'off', 'security/detect-non-literal-regexp': 'off' },
  },
  {
    files: ['tests/**/*.js'],
    languageOptions: { ecmaVersion: 2022, sourceType: 'commonjs', globals: { ...globals.node, ...globals.browser } },
    rules: { 'no-undef': 'off', 'no-unused-vars': 'off', 'security/detect-child-process': 'off', 'no-global-assign': 'off' },
  },
];
