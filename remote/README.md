# Mugar IPTV remote

A small server and a portal to choose, from a phone or a computer, which list each TV uses.

- **Portal** (`public/`): one owner signs in, keeps a set of lists and a set of TVs, and links a list to each TV.
- **Server** (`src/worker.js`): a Cloudflare Worker with a D1 database. It stores opaque blobs and hands each
  one to whoever proves they may have it.
- **TV**: the app shows a QR code once (Settings → "Controle pelo celular"). After pairing it asks the server
  for its list when it starts and once an hour.

## What the server can and cannot see

It cannot see a list address, the owner's password, a TV's name or a TV's key.

- The password is turned into two keys in the browser (PBKDF2-SHA256, 600,000 rounds). One unwraps the
  vault key; the other is sent as proof of identity, and the server keeps only its hash.
- Lists and TV names are encrypted with the vault key (AES-GCM) before they are sent.
- A TV makes its own secret and shows it in the QR code, after the `#` of the link, a part of an address
  browsers never send. Its server token and its encryption key both come from that secret. The list a TV
  downloads is encrypted with that TV's key.

It can see: how many lists and TVs exist, which list id each TV points at, and when each TV last asked.

A forgotten password cannot be reset: the vault key is lost with it. Delete the database and start again.

## Set-up (once, about 10 minutes, free)

You need a Cloudflare account (free plan) and Node.js.

```sh
cd remote
npx wrangler login                      # opens the browser; sign in to Cloudflare
npx wrangler d1 create mugar-remote     # prints a database_id
```

Paste that `database_id` into `wrangler.toml`, then:

```sh
npx wrangler deploy                     # prints the address, e.g. https://mugar-remote.<you>.workers.dev
npx wrangler secret put SETUP_CODE      # type any phrase; it is asked once, to create the account
```

Open the address, type the set-up code and choose a password (12 characters or more). The tables are
created by the server on first use.

On each TV, put the address in `app/js/config.js` (never committed):

```js
window.MUGAR_CONFIG = { playlistUrl: '...', remoteUrl: 'https://mugar-remote.<you>.workers.dev' };
```

Free plan limits (100,000 requests a day; D1 row limits per day) are far above what a few TVs asking once
an hour use. Past a limit the free plan answers with an error until the next day; it does not bill.

## Tests

```sh
node --experimental-sqlite remote/test/remote.test.mjs
```

Runs the Worker on this machine (Node's SQLite stands in for D1), drives the portal in a browser and plays
the TV's part of the protocol.

## Protocol (what the TV app does)

- First run: `id` = 16 random bytes (hex), `secret` = 32 random bytes (base64url).
  `token = base64url(SHA-256("mugar-tv-token|" + secret))`, `key = SHA-256("mugar-tv-key|" + secret)`.
- QR code: `<remoteUrl>/#p=<id>.<secret>`.
- `GET /api/tv/<id>` with `Authorization: Bearer <token>` → `404` (not paired), `401` (wrong token) or
  `{ paired, payload, at }`. `payload` is base64url(iv ‖ AES-GCM ciphertext) of `{ url, name }`, or `null`.
- `POST /api/tv/<id>/status` with `{ status }`, the same sealing of
  `{ for: <at>, ok, live, movies, series, app, error? }`.
