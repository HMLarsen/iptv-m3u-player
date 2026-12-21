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
      ecmaVersion: 2020, sourceType: 'script',
      globals: { ...globals.browser, tizen: 'readonly', webapis: 'readonly', module: 'readonly' },
    },
    rules: {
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
