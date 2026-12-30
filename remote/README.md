# Mugar IPTV remote

A small server and a portal to choose, from a phone or a computer, which list each TV uses, from anywhere.

- **Portal** (`public/`): one owner signs in, keeps a set of lists and a set of TVs, and links a list to each
  TV. Built for phones: no zoom when typing, large tap targets, works from 320 px wide, can be added to the
  home screen.
- **Server** (`src/worker.js`): a Cloudflare Worker with a D1 database, and one Durable Object (the *Hub*)
  that holds the live connections of the TVs and the portal.
- **TV**: with no list the app shows a QR code and nothing else. After pairing it asks for its list when it
  starts, when it comes back to the screen, once an hour, on Settings → "Recarregar lista", and **at once**
  when the server rings.

Everything below runs on Cloudflare's free plan.

## Live updates

The Hub keeps one WebSocket per TV and per open portal (hibernating: an idle connection costs nothing) and
rings them when something they show changes: a TV when its list is chosen, edited or removed, or when it is
paired or removed; the portal when a TV reports back, comes online or goes off. A ring carries no data, only
"ask again"; the answer always comes over HTTPS. So a missed ring (a dropped connection, a TV that was off)
only delays an update until the next check, never loses it, and every reconnection checks once.

**The page.** On a computer, a column at the left (Visão geral, TVs, Listas, and the owner's name, which opens
"Conta e segurança" upwards) and the content beside it; on a phone, one column under a bar with the same name.
In order: a summary (TVs and how many are on, the next end date, channels, films and series), the TVs, the
lists. TVs always come before lists. What deletes is never a button on a card: it is in the card's "⋯" menu and
asks first. Questions and forms are windows (a sheet from the bottom on a phone) that close with Cancel, X,
Escape or a tap outside. Editing a list starts with its name alone; the address field opens with "Trocar", and
the saved address is never shown, only its server. A TV that receives the same address with another name takes
the name and goes on playing. The summary adds up one report per list, not per TV.

The portal shows per TV, live: online or when it was last seen, the list chosen, and what the TV did with it
(on its way, applied with how many channels, films and series, waiting for the video to stop, or why it could
not open it), plus its app version and the short code it shows on screen. Each list shows its server (never
the rest of the address) and a chip for every TV on it.

**Last seen.** The Hub writes it when a TV goes: the moment its connection closes (Home, another app, the app
closed, the TV turned off), or its last ping (every 25 s) when it went silent without closing. Before 23 December
2026 it was only written when the TV asked for its list, so a TV left with Home showed an old time.

**End date of the account.** With an Xtream list the TV reads, from the provider, when the account ends and
sends it in its report (again when the hourly re-read finds a new date, after a renewal). The list's card
shows "Vence em N dias · dd/mm/aaaa" with a bar (full from 90 days on), amber under 45 days, red "Venceu em"
after, or "Sem vencimento"; the summary shows the nearest one. Plain M3U lists have no such date.

**Recarregar o app na TV.** On a TV that is on, the portal can restart the Mugar app (a stuck TV, or to read
the list again now) after a confirmation. The server sends only `{"t":"reload"}` over that TV's live
connection; at most once every 20 seconds per TV, and never to a TV that is off (`409`).

## Pairing and keys

A TV makes its identity on first use: an id, a token and an ECDH key pair (P-256). Its QR code holds
`<portal>/#p=<id>.<token hash>.<public key>` and a short code (`ABCD-1234`, from the public key) shown on
the TV and in the portal, to confirm it is the right TV.

**Nothing in the QR code is secret.** Reading it, or photographing the TV's screen, gives no way to read what
is sent to that TV or to act as it: the owner's portal answers with a public key of its own, and only the TV
and the portal can reach the shared key (ECDH + HKDF). The token itself never leaves the TV; the server keeps
the hash the owner registered from the code.

Reading the code of a TV that is already paired changes nothing ("já está pareada"). A reinstalled TV makes a
new identity; when pairing it, the portal offers to replace the old one, keeping its name and list, in one
transaction.

A TV only considers itself unpaired on an answer that is certainly the server's (`"mugar": 1` and status
404). A wrong address, an outage, a page of the host, never. In every case it keeps the list it has. If the
server twice refuses its token, it makes a new identity and shows its new code (only when opened).

## What the server can and cannot see

It cannot see a list address, the owner's password, a list or TV name, or a TV's key.

- The password is turned into two keys in the browser (PBKDF2-SHA256, 600,000 rounds). One unwraps the vault
  key; the other is sent as proof of identity, and the server keeps only its hash.
- Lists and TV names are encrypted with the vault key (AES-GCM) before they are sent.
- What a TV downloads is encrypted with that TV's key (above).

It can see: how many lists and TVs exist, which list id each TV points at, when each TV last asked or was
online, and which network addresses typed wrong passwords (hashed).

A forgotten password cannot be reset: the vault key is lost with it. Delete the database and start again.

## Protection against outsiders

- Nothing is readable without the password. The page and its script are public and hold no data. Every data
  endpoint needs a session (30 days, stored hashed); a visitor gets the same short "entre de novo".
- Wrong passwords (and set-up codes) are counted per network address (the address Cloudflare reports, which
  a client cannot choose): 5 wrong, then a lock of 15 minutes that doubles each time, up to 24 hours. A
  stranger guessing locks out only himself, not the owner.
- Each try is counted before the password is looked at, in one statement (`tries`): any number of them sent at the
  same moment still gets five answers. The owner's endpoints take JSON only, so a page of another site cannot send
  wrong passwords from the owner's own address to lock him out.
- Each guess also costs the guesser 600,000 PBKDF2 rounds, and the server never holds anything that would let
  a guess be checked offline.
- The set-up code works only while there is no account. **After creating the account, delete it:**
  `npx wrangler secret delete SETUP_CODE`. Then nobody can ever create one.
- The owner's name (bottom left on a computer, top right on a phone) opens "Conta e segurança": sign out here, sign out every device (closes their live connections at
  once), change the password (other devices are signed out).
- Requests: bodies over 64 KB refused before reading; every id and blob checked by shape; all SQL bound;
  ids travel in the body, never in the URL; changes that touch several rows are one D1 transaction.
- Live connections: only the owner (session) or a TV (its token) can listen for their own rings; a TV waiting
  to be paired can listen only for its own id. At most 12 connections per network address, 20 waiting TVs and
  200 in all.
- Headers: a strict Content-Security-Policy (`script-src 'self'`, no inline code), no framing, no referrer,
  no MIME sniffing, `noindex`. Every answer of the API is `no-store`.
- What cannot be prevented on the free plan with a `workers.dev` address: someone who knows the address can
  spend the day's request quota (100,000). The TVs then keep the list they have; nothing leaks and nothing is
  billed. A custom domain on Cloudflare would allow a rate-limiting rule in front.

## Data safety

- Changes that must go together (a list and every TV's copy of it; pairing a TV and removing the one it
  replaces; removing a list and clearing it from its TVs) are single D1 transactions, with conditions that
  make a stale request (a list deleted meanwhile) fail instead of writing half.
- Each TV's copy has a version number that only grows; the TV's reports name the version they are about.
- The schema is set up and upgraded by the server itself, step by step (`STEPS` in `worker.js`, version in
  the `meta` table). Each step is safe to run twice. A new step is added at the end, never edited.
  Step 3 (3.7.1) removes TVs that were only notes and TVs paired before 3.7.0: a TV is added only by
  reading its QR code.
- Backups: D1 keeps every change for 7 days on the free plan (Time Travel). To go back:
  `npx wrangler d1 time-travel info mugar-remote` and
  `npx wrangler d1 time-travel restore mugar-remote --timestamp=2026-12-21T10:00:00-03:00`.
  The restore answers with a bookmark that undoes it. A copy to keep: `npx wrangler d1 export mugar-remote
  --remote --output=backup.sql` (everything in it is encrypted except the structure).

## Set-up (once, about 10 minutes, free)

You need a Cloudflare account (free plan) and Node.js.

```sh
cd remote
npx wrangler login
npx wrangler d1 create mugar-remote     # prints a database_id: paste it into wrangler.toml
npx wrangler deploy                     # prints the address, e.g. https://mugar-remote.<you>.workers.dev
npx wrangler secret put SETUP_CODE      # any phrase, used once to create the account
```

Open the address, type the set-up code and choose a password (12 characters or more). Then
`npx wrangler secret delete SETUP_CODE`.

Put the address in `REMOTE_URL` in `app/js/app.js` and build the app. It is not a secret.

**After any change under `remote/`: `npx wrangler deploy` again.** The first deploy after this version
creates the Hub (the `[[migrations]]` block in `wrangler.toml`) and upgrades the database by itself.

Free plan limits (100,000 requests a day for the Worker and for the Hub, D1 row limits per day) are far above
what a few TVs use: each TV pings its live connection every 25 s (pings cost nothing) and asks for its list
only when rung, on start and once an hour. Past a limit the free plan answers with an error until the next
day; it does not bill.

## Tests

```sh
npm run test:remote     # server + portal
npm run shots:portal    # every screen, window and menu of the portal at 1440, 1024, 390 and 320 px
npm run test:ui         # includes tests/ui/remote-tv.js: TV app + portal + server
```

Both run the server in Cloudflare's own runtime on this machine (`wrangler dev`: workerd with a local D1 and
Durable Object, `test/dev.mjs`), the portal in a phone-sized browser, and real TVs (the app) or TVs played by
the test speaking the same protocol. They cover outsiders (no session, forged sessions and tokens, guessed
codes, oversized and malformed requests, abuse of the live connection), everything on the wire and in the
database (nothing readable), the data staying consistent through every change and refusal, live updates both
ways, dropped connections, the server going away and coming back, removal and re-pairing, replacement of a
reinstalled TV, two TVs on one list, a change held during a film, and the phone layout from 320 px wide.

## Protocol (what the TV app does)

All requests are `POST` with a JSON body and `Authorization: Bearer <token>`; ids are never in the URL.

- First run: `id` = 16 random bytes, `token` = 32 random bytes (both base64url), an ECDH P-256 key pair.
  `tokenHash = base64url(SHA-256(token)[0..16])`; short code = first 4 bytes of SHA-256(public key), hex.
- QR code: `<portal>/#p=<id>.<tokenHash>.<public key, raw, base64url>`.
- `POST /api/device/check {id}` → `404 {mugar:1, paired:false}`, `401 {mugar:1}` (not this TV's token) or
  `{mugar:1, paired:true, pub, payload, at}`. `pub` is the portal's public key; the TV's key is
  `HKDF-SHA256(ECDH(tv private, pub), salt "mugar-pair-v2", info "tv|" + id)`. `payload` is
  base64url(iv ‖ AES-GCM) of `{url, name}`, or `null`.
- `POST /api/device/status {id, status}`, status sealed the same way:
  `{for: <at>, ok, pending?, live, movies, series, exp?, app, error?}` (`exp`: when the provider account
  ends, Unix seconds, `0` for never; only for Xtream lists). Sent when films and series are in too; after 90 s with
  what there is, and once more when the rest has come.
- Live: `wss://<portal>/api/live` with subprotocols `mugar.v1` and `tv.<id>.<token>` (paired) or
  `wait.<id>` (showing its code). Send `ping` every 25 s (answered `pong` without waking the Hub). Messages:
  `{"t":"check"}` (ask again), `{"t":"reload"}` (restart the app: sent by the owner from the portal).
