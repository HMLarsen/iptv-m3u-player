# Mugar IPTV: working notes

IPTV player for Samsung Smart TVs (Tizen). Plain HTML/CSS/JS, no build, no
dependencies. Video on the TV goes through AVPlay (`webapis.avplay`); in a
desktop browser it falls back to `<video>` + hls.js for UI work only.
Overview and install steps are in `README.md`.

## Rules that do not change

- **Never ask for, read, print or overwrite the list URL or any password.**
  `app/js/config.js` holds the URL with the provider credentials and is
  git-ignored. Do not open it. `app/Debug/`, `app/.tizen-rds/` and any
  `.wgt` carry a copy of it: do not read or share those either.
- **Do not rewrite from scratch or change the stack.**
- **On every change:** maximum performance, light transitions only
  (transform and opacity), polished UI. The app must never freeze.
- **No colour-button functions.** Arrows, OK and Back only; long-press OK
  for favourites.
- **Pagination is always infinite scroll**, through the windowed-list
  helpers.
- **Numbers in Brazilian format** (`fmt()`: 1678 → 1.678).
- **Language:** code, comments, docs and tests are English. UI text is
  Brazilian Portuguese.

## Critical: one stream connection at a time

Provider accounts commonly allow **one simultaneous connection**
(`max_connections: 1`). The limit is enforced by the provider's server, not
by the app. So, for anything touching
playback:

- **Never** have two streams open: `stopVideo` (stop + close) always runs
  before another open. No preloading the next channel, no video thumbnails,
  no parallel preview.
- Fast channel changes must not become one connection per channel: `zap`
  closes the current stream at once and opens the new one only after
  `ZAP_DELAY` without another press.
- Automatic attempts are sequential and spaced (`OPEN_TIMEOUT`,
  `scheduleAutoRetry`: 10 s for the first 3 rounds, then 30 s, giving up
  after `RETRY_GIVE_UP`).
- Catalogue, guide and title details use only the API (`player_api.php`),
  which opens no stream. So does the hourly `refreshCatalog`.
- If someone else is watching with the same account, the provider drops or
  refuses one connection. That cannot be fixed in the app and must not be
  worked around.

## Resilience and memory (the app stays open for hours)

- Every network call goes through `fetchT` (timeout). `setLoading` has a
  100 s safety net: no "loading" screen can get stuck.
- In-memory caches are capped (`capEpgCache`, `capInfoCache`, `capResume`)
  and `dropStaleIndexes` releases old catalogues after each list swap.
- `keydown`/`keyup` run inside a `guard`: an error in a key handler cannot
  lock the remote; the last error is kept in `ui.lastError`, shown in
  diagnostics and written to the error history.
- Anything that runs many times (zap, category switch, search, opening a
  title) must not accumulate DOM nodes, timers or listeners. Long lists use
  the windowed helpers; events are delegated.

## How the project is put together

- `app/tizen_web_project.yaml` lists the packaged files one by one. Prefer
  keeping everything in the existing files; a new file must be added there.
- Deploy: VS Code + Tizen extensions, **Build Project** then **Run Project**
  on the `app` project. The owner does the clicking.
- The version lives in two places: `VERSION` in `app/js/app.js` and
  `version` in `app/config.xml`.

## Map of `app.js`

- **Source:** `parseXtreamUrl` → `loadXtream` (API `player_api.php`); if the
  API fails it falls back to M3U (`applyM3u`).
- **Cache:** IndexedDB `mugar-iptv` (`cacheGet/cachePut`), keyed by
  `sourceId()` (a hash, no credentials). Opens from cache; `fetchLive` /
  `fetchVod` refresh in the background and swap at a safe moment
  (`applyPendingLive`, `queueVodSwap`). `schedulePreload` fetches movies and
  series while the remote is idle.
- **Index:** `getIndex(items)` gives the sorted list, visible and adult
  items, items per category and a key map. Nothing else should scan the
  whole catalogue.
- **Windowed lists:** `winSetup/winAppend/winPrepend/winEnsure/winOnFocus`
  keep about three screens of items in the DOM. Rows have a fixed height
  (`--row-h`): the box shows a whole number of rows (3 poster rows; the
  columns follow) and scrolls only by whole rows (`w.top`, `winScroll`),
  so nothing is ever cut. Never call `scrollIntoView` on these rows.
  Removed rows become a `::before` spacer (never padding on the scroll
  box: a flex item cannot shrink below its padding and the page would
  scroll). Any new long list must use them.
- **Tabs:** `switchTab` rebuilds the screen and returns to the channel or
  title that was selected (`ui.focusedLive`, `ui.vodState[kind].last`);
  no hidden DOM is kept for the other tabs.
- **Covers:** posters are written with `data-src`; `loadCovers` /
  `loadStripCovers` set `src` for the visible items plus the next row.
- **Grouping:** channels by `parseQuality` (`rebuildLive`); movies and
  series by cleaned title + year with union-find (`groupVod`). A shared
  poster only merges entries whose name or year also match.
- **Adult content:** `looksAdult` (category and name); excluded everywhere
  except the PIN-protected category. Never store an adult channel as the
  "last channel".
- **Navigation:** zones (`data-zone`, `data-zone-item`, exits via
  `data-up/down/left/right` and `ZONE_EXITS`); OK is handled on keyup,
  650 ms means long press.
- **Guide:** memory only, 5 minutes per channel (`getEpg`); never on disk.
- **Playback:** `playItem` → `startAvPlay`/`startHtml5`. Each open has a
  `player.token`; callbacks from older opens are ignored. Failure tries the
  other container (ts ↔ m3u8), then the next quality **with the same
  audio**. `SET_MODE_4K` is set on every open. `showPreviewCover` and
  `updateFullStatus` render the opening/failed states.
- **Fullscreen live:** Left `lastChannel` (only channels that started,
  tracked in `ui.goodLive`/`ui.prevLive`), Right `openChannelPanel`; the
  overlay headline is the programme (`updateOverlay`).
- **Reminders:** `toggleReminder`, `checkReminders` (from `tick`, every
  20 s; fires `REMIND_AHEAD` before the start, `ui.reminder` is the list
  on screen); `gotoChannel` jumps to a channel from any screen.
- **Search:** `openSearch(scope)`, scope `all` (top bar) or one section;
  zones `sr-live/sr-movies/sr-series` (rows for `all`, a grid otherwise);
  `searchLive` also matches programme titles from the in-memory guide.
- **Titles:** `renderDetailInfo` (fact sheet), `similarTo`, `nextToWatch`,
  `seen` (watched episodes), grid filters in `applyVodFilter`.
- **UI size:** `applyUiScale` (transform on `body`; no-op at default).
  `applyRect` compensates for the scale.
- **Audit:** `audit(kind, text)` appends to the error history (memory,
  persisted lazily). Never log stream URLs.
- **Diagnostics:** settings → diagnostics (`openDiag`), credentials
  redacted.

## Provider behaviour the code is built around

- Lists usually carry no TMDB id; there is `year`, artwork on `image.tmdb.org`,
  `category_ids[]`, `added`. Movies have no genre in the list; series do.
- No catch-up (`tv_archive: 0`) and a single simultaneous connection are the
  normal case.
- Tens of thousands of movies: any loop over the catalogue must be sliced
  (`chunked`) or go through the index.
- Provider-side HLS segmenting tends to stall on high-bitrate channels;
  MPEG-TS is stable, which is why it is the default.
- The guide is only available per channel (`get_short_epg`), so there is no
  global programme search.

## Tests

- `npm test` (parser) and `node --check app/js/app.js` on every change.
- `npm run test:ui` runs the UI tests in `tests/ui/` (mock provider + fake
  AVPlay). When behaviour changes, update or add a script.
- Those tests prove nothing about the real TV. Do not claim something works
  on the TV before it has been confirmed on a real device.

## Open items

- Trailer: launch mode 1 (payload `{"values":"v=ID"}`) is the one confirmed on a real TV.
- Deferred: manual ordering of favourites, EPG grid, favourites
  backup, profiles, in-app trailer.
