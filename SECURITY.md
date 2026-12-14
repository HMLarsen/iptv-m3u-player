# Security

## What the app handles

- The list URL, which contains the provider username and password. It lives
  in `app/js/config.js` (git-ignored) or in the TV's local storage. It is
  never written to the disk cache, the error history or the diagnostics
  screen.
- Provider data (names, artwork addresses, guide, synopses). It is treated
  as untrusted: it is escaped before reaching the page, and
  `tests/ui/hostile.js` checks that.

## Checks

- `npm run lint`: ESLint with `eslint-plugin-security` and
  `eslint-plugin-no-unsanitized`; zero findings required.
- `npm run audit`: `npm audit` on the development dependencies; the app
  itself ships no third-party code to the TV.
- GitHub: CI on every push and pull request, CodeQL (`security-extended`)
  weekly and on changes, Dependabot for npm and for the workflow actions.

## Reporting

Open a GitHub issue. Do not include a list URL, username or password in it.
