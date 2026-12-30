# Mugar IPTV

An IPTV player for Samsung Smart TVs (Tizen), written in plain HTML, CSS and
JavaScript with no build step and no runtime dependencies on the TV. It loads the user's own
list (Xtream Codes or M3U by URL) and plays it with **AVPlay**, Samsung's
native video API.

> The app ships with no list. You choose each TV's list on your own portal (`remote/`); the address travels
> encrypted and is readable only in your browser and on the TV.

The interface is in Brazilian Portuguese. It is driven entirely with the
arrows, OK and Back; there are no colour-button functions.

## Features

**Live TV**
- Categories and channels, alphabetical or in provider order.
- OK plays the channel in a preview box; OK again (or OK on the box) goes
  fullscreen. The programme guide (now and next) shows as soon as a channel
  is focused.
- Quality and audio variants of a channel (4K, FHD, HD, SD, H265, subtitled)
  are grouped into one entry with a quick switcher. Subtitled is a
  per-channel choice.
- Fullscreen: Up/Down change channel, **Left returns to the previous
  channel** (the last one that actually played, in the quality it was
  playing), **Right opens a channel strip** over the video. The programme on
  air is the headline; the channel is a chip in the corner.
- **Reminders:** OK on an upcoming programme creates or removes a reminder
  (the focused row shows which). Two minutes before it starts a notice
  appears on any screen, top right, and stays until answered (also after
  the programme has started), with a sound of your choice (Ajustes >
  Lembretes > Som do lembrete: six sounds or none). Its two buttons:
  "Cancelar" (left) dismisses it, "Assistir" (right, selected at first)
  opens the channel; Left/Right choose, OK presses, Back also dismisses.
  A chip counts the minutes left ("começa em 2 min", "em 1 min") and turns
  red once it has started ("já começou", "começou há 3 min"). Long titles
  wrap. Several due at once are separate cards in a column (up to 12,
  whole cards only, moving with the selection); Up/Down moves between them
  and each answer removes only its own card.
- Resilience: a channel that does not start within 10 s moves to the next
  quality with the same audio. A channel that was playing and dropped is
  reopened automatically (every 10 s, then 30 s) for up to 5 minutes.
- MPEG-TS by default, with HLS as a per-channel fallback.
- Reopens on the last channel and category.
- **Guide of the favourites** (first entry of the categories): the favourite channels one under the other with
  what is on now and what comes next, hour by hour, and the preview beside the programme selected. OK on what is on
  opens the preview, OK again the full screen; OK on a later programme sets its reminder; holding OK takes the channel out of
  the favourites. The programmes of the favourites are loaded in the background as soon as the app opens.

**Movies and series**
- One layout for "Início" and for every category: the banner of the
  selected title on top (title, year, length, rating, synopsis, wide
  picture), and under it one row of covers at a time (two rows at the
  reduced interface size). "Início" has a row per list (continue watching,
  favourites, recently added, releases, categories); a category page shows
  its titles row by row. The synopsis uses all the room of the banner, and the
  covers have no name under them (the banner says it). A row of "Início" slides under the cursor, which keeps
  its place at the left; the covers cut at the ends fade out, never at the start or at the end of the list. Two small arrows on the heading line say there
  are more rows above or below.
- When a title enters or leaves a list, only its cover changes: nothing
  else on the screen is drawn again.
- Favourites, "Continuar assistindo", the "Vistos" filter and the numbers
  beside the categories follow every change at once (or as soon as the
  title page, the search or the video closes); the selection stays put.
- **Grid filters:** sort (default, newest, rating, year), year, rating and,
  for series, genre.
- Versions of the same title (dubbed, subtitled, 4K, extended) are grouped
  and chosen on the title page.
- **Film page**, on the same layout as the series: poster on the left, then genres,
  title with the favourite star beside it, year,
  rating, length, age rating and versions (the one in use filled), the
  synopsis and one row of buttons: watch ("Continuar · faltam
  1h 30min"), from the start, watched, versions, trailer. Two
  tabs: **Detalhes** (release, country, cast, genres, direction, category,
  file) and **Relacionados**. A field appears only when the provider sends it.
- **Series page:** poster on the left (the season's when it has one), wide picture on the right, title with
  the favourite star, year, rating, seasons and versions (the one in use filled),
  synopsis, and a main button that names the episode it opens
  ("Continuar T1 E3 · faltam 12 min"): the one stopped halfway, else the
  one after the last watched. Three tabs, opened with OK, and nothing on
  the page scrolls: **Episódios**, **Detalhes** (whole synopsis, cast,
  release, versions, category) and **Relacionados**.
- **Episodes** are wide rows: number, picture, name, date, length,
  rating, version, synopsis, a green tick when watched or a bar and "faltam
  N min". The one under the cursor is taller. Whole rows only, any
  number of episodes. The panel over the video uses the same rows.
- **Seasons** are pills; from 5 on, a side sheet lists them all with
  year, episodes and how much was watched. Title, synopsis and cover
  follow the season when the provider sends its own.
- **Still placeholders while things load:** a cover that has not arrived
  (or failed) shows a film mark; one that has no picture also shows the
  name; the title page shows grey blocks where the synopsis, facts,
  seasons and episodes will appear, and blank cards in "Você também pode gostar".
  None of them is animated.
- **Notifications:** the reminder card appears at the top right, under
  the clock, on every screen. Short notices (channel did not open,
  trying another quality, saved, and so on) appear there too while a
  video is in fullscreen, stacked under the reminder; on the browsing
  screens they appear at the bottom centre.
- **Remote control keys:** the play/pause button, the TV's on-screen
  media keys (pause, forward, back, next, previous) and channel up/down
  work in the app. Next / previous change channel on live TV and episode
  in a series.
- **Removing a favourite asks first** (channel, film or series); "Não"
  is selected, so a stray OK changes nothing.
- **Back retraces the way:** a title opened from "Você também pode gostar" (or from the
  card at the end of a film) returns to the title it came from, with the
  focus on the card that was opened, then to the grid or the search.
- **Film or episode in fullscreen:** the clock at the top right and the
  title as the big line at the bottom; the year and the audio language
  are shown as text in the bottom row, after the buttons; an episode adds its own
  line under it ("T1 E3 · title"); then the time the title ends. Play/pause is a round icon left of the time and
  the picture format an icon beside the favourite star, followed by the
  signal panel (antenna icon). OK over the video pauses and shows the
  bar; Down shows the bar without pausing. The row starts
  with "Próximo episódio" and the audio choice, and always says which
  audio is playing. The episode menu
  has **Episódios** (the season's list, and a button to change season; OK plays another one, from where it stopped) and the
  star favourites the series. **Sobre** shows year, runtime, rating,
  synopsis, genres, direction and cast.
- **Watched episodes** are ticked. Long-press OK toggles the mark; on a
  season it marks every episode of it.
- Auto-play of the next episode, trailer in
  the TV's YouTube app when the provider supplies one.
- **The card learns when the credits start:** skip to the next episode by
  hand during the credits once, and from then on the card comes 5 seconds
  before that point in every episode of the season (and in the seasons that have no
  time of their own). The video still runs to its end unless you answer.
  Sending the early card away in two episodes in a row undoes it.
- **Card over the last 25 seconds:** the next episode (or season) with
  its picture (when there is one) and a countdown, "Assistir agora" and "Episódios". Any arrow
  stops the countdown, and then nothing starts by itself; Back sends the
  card away. The last episode of a series and a film get a card with
  "watch again", details, close and three similar titles, with no
  countdown; it stays after the end until answered.
- **New episodes:** an episode added by the provider in the last 7 days
  shows "novo" (and so does its season) until it is watched.
- **Series sampler** (Ajustes → Analisar dados das séries): checks 30
  series and reports which optional data the provider really sends.
- **Every episode keeps its own stopping point:** an unfinished episode
  shows a bar and "faltam N min" and resumes from there, so two people
  at different points of a series do not lose their place.
- **Spoilers:** Ajustes → "Esconder spoilers de episódio não visto"
  hides picture and synopsis of the episodes not watched yet.
- **"Episódios novos das suas séries":** a row in "Início" (and a category) with the series you follow (favourite, "Assistir
  depois", started or with a watched episode) that got an episode in the last 7 days you have not watched.
- **Out of "Continuar assistindo":** hold OK on a title there. The point where it stopped is kept; watching it again brings it
  back. A series taken out is not suggested in "Episódios novos" either, unless it is a favourite or in "Assistir depois".
- **The list of episodes slides under the cursor**, like the rows of covers: the episode before stays in view. Down on the last
  episode returns to the first, with the same stop and notice as the channels.
- **Arrows on lists:** every list that scrolls (channels, categories,
  films, series, episodes, settings) shows a small floating arrow at the
  edge where there is more to see; category lists never cut a row.
- **Fullscreen bar:** Back hides it; Up on its top row or Down on its
  bottom row hide it too.
- **Back to the top:** on the last channel or category, Down shows
  "Fim da lista" and a second press goes back to the first item.
- **Watched films** get a tick on the cover (set at 90 % or by hand on the
  title page) and can be hidden with a grid filter.
- **New since your last visit:** titles the provider added after you last
  opened Films or Series carry a "Novo" tag, with a count on the home
  screen and a dot on the tab.
- **Recent channels:** the last 12 channels watched for at least 20
  seconds, as a category under Favourites.
- **Backup:** favourites, watch later, progress, watched marks, recent channels
  and searches, reminders and settings are copied to the TV's storage by themselves and
  come back on a fresh install; settings can also save the copy to a USB
  stick and restore it on another TV. See [Backup](#backup).
- **Settings that explain themselves:** options are grouped in sections;
  the card beside the list says what the option under the cursor does,
  shows the current value and, where it helps, a small drawn example.
  Reminders are managed there (delete one, delete all). Account details
  and remote shortcuts are entries of their own.
- **Grid toolbar on one line:** search, filter chips and the count. A chip
  names what it filters while off and shows the chosen value while on.
- Seek bar with accelerating steps: OK applies, Back cancels.

**Everywhere**
- Moving the focus, changing tab and opening a layer are instant. Only a list
  that moves by a step slides (0.22 s, 0.1 s with the arrow held): rows of
  "Início", covers of a category, channels, guide (channels and hours), episodes,
  seasons, search.
- Lists never cut an item: the channel list and the poster grid show whole
  rows and scroll row by row. Down on the last item of the channels, the
  categories, the guide of the favourites or a season stops and says so; another
  press returns to the first.
- Switching tabs returns to the channel or title that was selected.
- **Back** in a list jumps to its search box, then to the categories.
- **Search:** a fullscreen layer with its own on-screen keyboard. The
  **Buscar** button in the top bar searches everything, one row each for
  channels, movies and series; the search field inside a section searches
  only that section and shows a grid. Channels are also found by the
  programme on air (for favourites and channels already visited). Covers
  and names are always whole: the rows of the general search fill the screen
  and move only when the chosen one is not on it, a grid goes down by whole
  rows to the last result, and what moves slides, in every search.
- **Typing less in the search:** suggestions under the keyboard while you
  type (channel, film or series, each with its icon; only the section's
  own when searching inside one), and your last searches when nothing is
  typed (hold OK to remove one). Capitals, accents, the cedilla and
  hyphens make no difference.
- Favourites per TV: long-press OK on a channel. On a movie or series it
  asks which list: favourites or "Assistir depois".
- **Assistir depois (watch later):** its own category and its own row in
  "Início", after "Continuar assistindo", newest first. Also a marker
  beside the star on the title page. A film leaves it once watched, a
  series when no episode is left.
- Adult content is kept out of everything and only shown in a category
  protected by an access code, which can be changed in settings.
- Virtual lists: only the items near the screen are kept in the page, so a
  category with 30,000 titles costs the same as one with 200.
- Disk cache: opens instantly with the saved catalogue and refreshes it in
  the background.
- Splash screen (up to 3 s), UI size (default, reduced, enlarged), screen
  saver after 10 idle minutes on a menu.
- A live stream that the provider closes while it is playing (typical when
  another screen uses the same subscription) is reopened at once **in the
  same quality**. Only a reconnection that fails, or a stream that keeps
  ending right after it starts, moves to the next quality.
- Error history in settings, as a table: time, kind, channel, quality and
  format, how long it had played, the reason and what the app did next,
  with today's totals and a note when drops come at a steady pace.
  Provider diagnostics beside it.

## One list, its own data

Favourites, stopping points, watched marks, recent channels, reminders and chosen qualities belong to the list
they were made on. Change to another list and they are set aside; come back and they are there again (the four
lists used most recently are kept). Settings and the access code belong to the TV.

A list is its server and its account. When the provider moves to another address, or gives you another account on the same
server, the list that is new to the TV starts with what you have in the one in use. Another provider starts from nothing.

Inside a list, what you did follows the title: when the provider adds another version of a film (dubbed, 4K...), another quality
of a channel, takes one away or puts it in again with another number, the favourite, the stopping point and the watched marks go
to the entry that holds it now.

## Choosing each TV's list from a phone

`remote/` holds a small server (Cloudflare Worker + D1 + one Durable Object, all on the free plan) and a
portal made for phones: keep your lists, pair your TVs with a QR code, and choose which list each TV uses, from
anywhere. Changes reach a TV at once (a live connection rings it), and the portal shows each TV live: online,
which list, whether it applied it and what it found, or why not. The server stores only encrypted blobs and
never sees a list address or your password; the QR code holds nothing secret. See `remote/README.md` for the
design, the protection against outsiders, backups and the protocol.

## Caching

| Data | Where | Lifetime | Refresh |
|---|---|---|---|
| Channel, movie and series catalogue | IndexedDB | no expiry | Shown from cache on launch and re-fetched in the background; repeated every hour while the app stays open and on resume. A changed list is swapped in when nothing is playing; an empty answer, or one with no categories, is ignored. "Reload list" reads everything again (if it fails, the one in use stays). |
| Account info (expiry date) | with the channel catalogue | no expiry | Every launch. |
| Programme guide | memory | 5 minutes per channel, up to 1 hour while it still covers what is on and the next three programmes (30 minutes for a channel with no guide) | The favourites are loaded in the background when the app opens and kept fresh; other channels when focused. Never written to disk. |
| Synopsis, cast, seasons, episodes | memory | until the app closes | Fetched the first time a title is opened. |
| Artwork | the TV browser's HTTP cache | set by the image server | Automatic. |
| Favourites, resume points, watched episodes, reminders, settings, last channel, chosen quality/version, error history | localStorage | permanent (size-capped) | User actions and normal use. |

The cache holds no username or password; lists are told apart by a hash.

## Backup

What the user builds up in the app lives in localStorage, which goes away
when the app is uninstalled. To survive that, the app keeps a copy in
`documents/mugar-iptv-backup.json` (the TV's own storage):

- two files written in turns (the second is `mugar-iptv-backup-2.json`),
  at most once every 3 minutes after something changed, and when the app
  goes to the background or is closed; never while nothing changed. Each is read back
  after it is written, so one cut short never costs the other;
- read by themselves on a start with no saved data (a fresh install),
  after which the app starts again with everything in place. If they
  cannot be read at that moment, nothing is written over them and the app
  tries again;
- an app with nothing saved never replaces a copy that has something.
  The pairing with the portal is not in the copy: a reinstalled TV shows
  its code again, and the portal replaces the old one;
- **Settings → Salvar cópia no pendrive** writes the same file to the
  first USB stick; **Restaurar cópia** reads it from the stick (or, with
  no stick, from the TV's copy) after a second OK to confirm.

The file holds favourites, resume points, watched episodes and films,
recent channels, reminders, settings and the chosen quality or version.
It never holds the list address (which carries the provider login) or the
access code. A restore accepts only the known keys with the expected
shape, so a damaged or foreign file changes nothing. Needs the
`filesystem.read` and `filesystem.write` privileges in `config.xml`.
Stream URLs are built at play time and never stored.

Revalidation is cheap when nothing changed: the provider's raw answer is
hashed (SHA-256 by the browser) and compared with the last one; if equal,
nothing is decoded, parsed, regrouped or written to disk. Lists are stored
as JSON text in parts of 1,000 items, one record per part, so no single
read or write is large.

## Performance and robustness

Provider lists run to tens of thousands of entries and a TV processor is
slow, so the rule is that the interface must always be able to react:

- Every pass over a catalogue (mapping, grouping versions, sort keys,
  sorting, indexing) runs in slices of about 10 ms and yields in between.
- The index of a list is built in the background as soon as it loads, so
  the first visit to Films or Series is as fast as the next ones.
- No request can wait for ever: there is a limit for an answer to begin and
  another for it to go on (a connection can stop half way without closing).
  With nothing on the screen the list is asked for again by itself until it
  opens; films and series that did not come are too. A slow list says how
  much has arrived.
- Nothing is loaded from the network at start-up except the provider API:
  no CDN scripts. A `.gz` guide is inflated by the browser
  (`DecompressionStream`, 2024 TV only). hls.js exists only for desktop testing and is
  fetched on first use, pinned and verified with Subresource Integrity.
- `npm run perf` measures start-up, navigation and memory with a
  provider-sized mock catalogue and a slowed-down CPU (`OLD_TV=2020 npm run perf`:
  in the engine of the oldest TV).
- A key that is held counts as one press where more would do harm: pausing, going
  back to the start of a list, opening the next episode. The app finds out by
  itself, because some TVs do not mark the repeats of a held key.

## Security

- The app has two places that write markup (`setHtml`, `addHtml`);
  everything that comes from the provider goes through `escapeHtml`.
  `tests/ui/hostile.js` feeds markup through every provider field and
  checks that none of it is rendered or run.
- The backup file never contains the list address, the provider login or
  the access code, and a restore ignores anything it does not know.
- No inline script or inline event handlers; the content security policy
  in `config.xml` allows scripts from the package only.
- `npm run check:repo` fails if `config.js`, build output or a list
  address with a real login is tracked, or if the version differs between
  `app.js`, `config.xml` and `package.json`. CI runs it on every push.
- `npm run sweep [0|1|2]` photographs every screen and state into
  `tests/sweep/out/`, to be looked at by eye (see `REVIEW.md`).
- `npm run lint` runs ESLint with security rules and must report nothing;
  `npm run audit` checks the development dependencies. On GitHub, CI runs
  both plus the tests, CodeQL scans the code and Dependabot proposes
  updates. See [SECURITY.md](SECURITY.md).

## Project layout

```
app/
  config.xml               Tizen manifest (id, version, privileges)
  tizen_web_project.yaml   Tizen extension project (lists the packaged files)
  index.html               screens
  css/style.css            styles for a 1080p TV
  js/parser.js             M3U, EPG and name parsers (testable in Node)
  js/app.js                UI, remote control, catalogue and playback
  js/qr.js                 QR code encoder for the pairing screen
remote/                    server and portal that give each TV its list (see remote/README.md)
tests/
  parser.test.js           parser tests
  ui/                      UI tests (mock provider + fake AVPlay)
  perf/load.js             load and memory measurements
  sweep/screens.js         photographs every screen and state
  old/                     the engines of the 2021 and 2020 TVs
  update/rehearsal.js      an update from older versions: nothing may be lost
eslint.config.mjs          lint and static security rules
.github/                   CI, CodeQL and Dependabot
REVIEW.md                  the full-review checklist (see below)
```

`tizen_web_project.yaml` lists every packaged file explicitly. A new file
under `app/` must be added there.

## Give a TV its list

The address of a list is never typed on the TV. With no list the app shows a QR code and nothing else:

1. Set up the remote server once (`remote/README.md`, about 10 minutes, free) and put its address in
   `REMOTE_URL` in `app/js/app.js`.
2. Read the TV's code with a phone, sign in to the portal, check that the short code matches, name the TV.
3. Add a list on the portal and choose it for that TV.

A TV is added to the portal only this way: there is no entry for a TV without the app. A QR code the portal
cannot read (from an older app, or cut short by the camera app) shows a message instead of the plain portal.

Accepted list addresses:

- `http://host/get.php?username=USER&password=PASS&type=m3u_plus&output=m3u8`
- `xc://USER:PASS@host`
- any `.m3u` / `.m3u8` URL

With an Xtream URL the app uses the provider API (`player_api.php`) and gets movies, series, guide and
artwork. If that address has no such API (or it failed three times), the same account is read as an M3U file. With a plain
M3U it uses whatever the list carries.

A new list is tried before it is adopted; if it does not open, the TV keeps the one it has and the portal
shows why. If a film or episode is playing in full screen, the change waits for it to stop. The TV keeps its
list through anything that happens to the server, and only an answer that is certainly the server's can mark
it as not paired (Settings → "Controle pelo celular" then shows its code again).

## Install on the TV

Tizen Studio is discontinued; the current path is VS Code.

1. **VS Code** with the **Tizen Extension** and **Tizen TV Extension**
   (Samsung). They download the SDK on first use.
2. **TV:** Apps → type `12345` → Developer mode **On** → set *Host PC IP* to
   your computer's IP → power the TV off by holding the power button, then
   on again. TV and computer must be on the same network.
3. **Device Manager** (extension): connect to the TV's IP.
4. **Certificate Manager** (extension): create a **Samsung → TV** profile
   with your Samsung account. The distributor certificate carries the TV's
   DUID.
5. Open the `app` folder as a Tizen project, then **Build Project** and
   **Run Project**.

Developer mode turns itself off after a while; the installed app keeps
working. Turn it back on to install a new version.

**Another TV.** The same steps, with two things to watch:

- The computer must be on that TV's own network (a laptop, if it is in
  another house), and *Host PC IP* is the computer's address there.
- The certificate only installs on the TVs whose DUID it carries. Connect
  the new TV in the Device Manager first, then create a new Samsung
  certificate profile **with your existing author certificate** and the new
  TV's DUID ticked. Type the DUIDs of your other TVs in the same box, even
  when they are not connected: one certificate then serves them all, and the
  next update does not need another one. Make it the active profile and run
  Build Project again. A different author certificate would refuse to update
  an app already installed with the first one.

## Development

```bash
npm ci                           # once: lint and test tooling (includes Wrangler)
npx playwright install chromium  # once: browser for the UI tests
npm run check                    # lint + parser tests + repository guard + nothing newer than the oldest TV + audit
npm run test:ui                  # UI tests (see tests/ui/README.md)
npm run test:remote              # remote server + phone portal in Cloudflare's runtime
npm run perf                     # load and memory measurements
npm run test:update              # an update from older versions loses nothing (needs the git history)
npm run test:keys                # random keys all over the app; BAD_NET=1 for a bad line, OLD_TV=2020 for a TV's engine
cd app && python3 -m http.server 8000
# http://localhost:8000/?demo=1  (UI in a desktop browser, <video> + hls.js)
```

The code is a classic script (ES2019: `const`/`let`, arrow functions,
`async`/`await`) with no transpiling. It runs on three TVs and is checked on
all of them: a 2024 Samsung (Tizen 8.0, Chromium 108), a 2021 one (Tizen
6.0, Chromium 76) and a 2020 one (Tizen 5.5, Chromium 69). Written for the newest; what an older engine lacks is
added there only: `app/js/compat.js` finds the missing features and loads
`app/css/old.css` (`npm run build:old` makes its first part from
`style.css`). `npm run test:old` photographs every screen in the engine of each TV and in today's,
at the three interface sizes, and compares them; `OLD_TV=2024 npm run test:ui`
(or `2021`, `2020`) runs the UI tests in that TV's engine.

**Full review.** `REVIEW.md` is the checklist for a complete pass over the
app and the remote server and portal (performance, memory, security,
dependencies, platform, phone layout). Ask the assistant to "run the full
review in REVIEW.md".

**Remote server.** After any change under `remote/`, deploy it again with
`npx wrangler deploy` (from `remote/`). See `remote/README.md`.

In a desktop browser real lists usually fail on CORS; on the TV they do not,
because the app has its own network access and AVPlay does the playback.

When bumping the version, update `VERSION` in `app/js/app.js`, `version`
in `app/config.xml` and `version` in `package.json` (and the lock file).

## Known limitations

- Made for three TVs: a 2024 Neo QLED (Tizen 8.0, Chromium 108), a 2021
  QLED (Tizen 6.0, Chromium 76) and a 2020 QLED (Tizen 5.5, Chromium 69).
  Models older than 2020 are unverified.
- One stream at a time. If the provider account allows a single connection
  and someone else is watching with it, the provider drops one of the two;
  the app cannot fix that.
- Search by programme only covers channels whose guide is already in memory.
- A guide published as a `.gz` file (only used by lists without the provider's
  API) is not read by the 2021 and 2020 TVs, whose engines cannot inflate it.
- No search by voice: the remote's microphone belongs to the TV's assistant
  (Alexa, Bixby) and never reaches an app like this one.
- Movies carry no genre in the provider list, so the genre filter is
  series-only and "similar titles" is weaker for movies.
- Trailers cannot play inside the app: YouTube's embedded player refuses
  locally packaged pages (error 153).
- No catch-up/timeshift and no multiple lists.

## License

Public domain, under [The Unlicense](LICENSE). Use, copy, modify, publish,
sell or redistribute it for any purpose, with no conditions and no
attribution required. It comes with no warranty.

The app is only a player: it includes no channels, lists or content, and
you are responsible for the sources you load into it.
