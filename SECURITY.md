# Security

## What the app handles

- The list URL, which contains the provider username and password. It lives
  in the TV's local storage, and encrypted on the owner's remote server
  (`remote/`), which cannot read it. It is
  never written to the disk cache, the error history or the diagnostics
  screen.
- Provider data (names, artwork addresses, guide, synopses). It is treated
  as untrusted: it is escaped before reaching the page, and
  `tests/ui/hostile.js` checks that.

- The owner's remote server and portal (`remote/`). The server holds only
  encrypted lists and names; the owner's password and the keys never reach it;
  each TV's key is agreed with the portal (ECDH) and the TV's QR code holds
  nothing secret. Wrong passwords lock the address that typed them, with locks
  that double up to a day. Nothing is readable without the password. Details
  and the limits of the free plan: `remote/README.md`, "Protection against
  outsiders".

## Checks

- `npm run lint`: ESLint with `eslint-plugin-security` and
  `eslint-plugin-no-unsanitized`; zero findings required.
- `npm run audit`: `npm audit` on the development dependencies; the app
  itself ships no third-party code to the TV, and the portal none to the phone.
- `npm run test:remote`: the server in Cloudflare's runtime and the portal in
  a phone browser; checks what an outsider can do, that nothing readable is on
  the wire or in the database, and that the data stays consistent.
- GitHub: CI on every push and pull request, CodeQL (`security-extended`)
  weekly and on changes, Dependabot for npm and for the workflow actions.

## Reporting

Open a GitHub issue. Do not include a list URL, username or password in it.
