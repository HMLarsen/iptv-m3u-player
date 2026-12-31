# Mugar IPTV: working notes

IPTV player for Samsung Smart TVs (Tizen). Plain HTML/CSS/JS, no build, no
runtime dependencies. Video on the TV goes through AVPlay (`webapis.avplay`); in a
desktop browser it falls back to `<video>` + hls.js for UI work only.
Overview and install steps are in `README.md`.

## Rules that do not change

- **After every change, check whether it needs a step in `REVIEW.md` (the full review) and a line in the
  docs (`README.md`, this file, `remote/README.md`, `tests/ui/README.md`, `SECURITY.md`), and do it in the same
  change.** The owner should never have to ask for it.
- **Commit straight to `main`, never to a branch of your own** (owner's rule, 30 Dec 2026). A branch or a pull request only when he
  asks for one. So everything is checked here before the push (`npm run check` and the UI scripts the change touches, in the
  engines of the three TVs), and he is told to pull once GitHub's run on `main` is green.
- **Never ask for, read, print or overwrite the list URL or any password.**
  A leftover `app/js/config.js` on the owner's PC (no longer used by the app, still git-ignored) holds the
  URL with the provider credentials. Do not open it. `app/Debug/`, `app/.tizen-rds/` and any
  `.wgt` carry a copy of it: do not read or share those either.
- **Do not rewrite from scratch or change the stack.** Rewrite a part when
  there is a measured reason (see `REVIEW.md`).
- **Nothing may block the interface.** Any pass over a catalogue goes
  through `sliced` / `mapSliced` or the index; measure with `npm run perf`.
- **Markup is written only by `setHtml` / `addHtml`**, and every value that
  comes from the provider goes through `escapeHtml` first. No inline
  handlers, no `eval`, no remote script on the TV.
- **Three TVs, all must work perfectly (owner's rule, 21 and 29 Dec 2026).** Every
  change and every review is checked against all of them:
  - the owner's TV: Samsung QN55QN85DBGXZD, 2024, Tizen 8.0, **Chromium 108**;
  - his mother's TV: Samsung QN55Q80AAGXZD, 2021, Tizen 6.0, **Chromium 76**;
  - his sister's TV: Samsung QN50Q60TAGXZD, 2020, Tizen 5.5, **Chromium 69**, the
    oldest and the slowest.
  Write for Chromium 108 and use its features; anything newer than
  Chromium 69 needs a fallback that gives the same result there, without
  costing the new TV speed or memory:
  - **JavaScript:** ES2019 syntax (no `?.`, no `??`: lint parses at 2019);
    no built-in newer than Chromium 69 unless checked first (lint blocks
    the usual ones: `.at()`, `replaceAll`, `Object.fromEntries`, `matchAll`,
    `globalThis`, ...; `npm run check:features` looks up every name of the CSS and
    the scripts in MDN's data and fails on anything newer that is not in its list
    with the reason it is safe). `Array.prototype.sort` does not keep the order of equal
    items before Chromium 70: `compat.js` replaces it there, and only there.
  - **CSS:** `app/js/compat.js` runs in `<head>`, marks `<html>` with what
    the engine lacks (`no-fgap`, `no-inset`, `no-ar`, `no-clip`, `no-has`)
    and only then loads `app/css/old.css`. Its first part is generated from
    `style.css` by `npm run build:old` (flex `gap` → margins, `inset` →
    four sides, `overflow: clip` → hidden); the hand-written part below it
    covers `aspect-ratio`, `:has()` and the few cases margins get wrong.
    After any change to `style.css`, run `npm run build:old`
    (`npm run check` fails when it is stale).
  - **Check it:** `npm run test:old` runs the screen sweep in the engine of each TV: Chromium 108, 76
    and 69 (Electron 22, 6 and 4, fetched by the test into `tests/old/.engine`) and in
    today's Chromium, at the three interface sizes, and compares every
    screen; side-by-side pictures of the ones that differ go to
    `tests/old/out/`. Look at them. `OLD_TV=2024 npm run test:ui`, `2021` and
    `2020` run the UI scripts there too: pictures miss what only behaves differently.
  - **What lies over a list with a layer of its own** (`will-change: transform`: the rows of covers, the covers of a category,
    the channels, the episodes) needs a layer too in the older engines: with the interface enlarged, Chromium 76 and 69 left
    the arrow of the channels and the faded end of the rows out of the picture (3.18.1; rule in `old.css`). Anything new
    drawn over those lists goes in that rule and in `tests/old/marks.js`, which looks for each one in the pictures.
  - A `<button>` placed by its four sides (`inset`, or `left` + `right`) needs `width` and `height` too: older engines keep it at
    the size of its content. The cursor on the live preview could not be seen on the 2021 and 2020 TVs because of that (3.18.1).
    `tests/old/boxes.js` compares the box of everything drawn between the engines: a `BOX` line in `npm run test:old`.
  - A `<button>` laid out as a flex column needs `align-items: stretch`:
    with `flex-start` Chromium 76 lets a long line grow past the button.
  - The generated margins that stand in for `gap` do not reach a loose text
    beside an icon, a `::before`, or a box made flex by another rule: those
    go in the hand-written part of `old.css`. `tests/old/gaps.js` measures
    every one during the sweep and fails it. When the last items of a row
    can be hidden, the margin must go before them, or the item that fills
    the row stops short of the edge (`gaps.js`: "after the last item").
  - Look up the Samsung web engine table before using a web feature.
- **Three interface sizes, always (owner's rule).** Normal, reduced and
  enlarged (`settings.uiScale` 0, 1, 2) must all look right on the three TVs.
  Every layout change is checked at the three (`tests/ui/layout.js`,
  `npm run sweep 0|1|2`, `npm run test:old`).
- `npm run lint` must report nothing.
- **On every change:** maximum performance and a polished UI. Navigation
  is instant: no transition on focus, tab change or opening a layer (one
  exception, asked for by the owner: a list that moves by a step slides,
  `stripSnap`, `drawEps` and `glide`).
  Animation only for things that wait or arrive (loading, notices). The
  app must never freeze.
- **No colour-button functions.** Arrows, OK and Back only; long-press OK
  for favourites (on films and series: for favourites or "Assistir depois").
- **Each TV has its own favourites, progress and backup: never sync them between TVs** (owner's rule, 29 Dec 2026: "never do
  this"). The portal carries the list and nothing else.
- **Holding Back leaves the app, on purpose** (owner's choice, 29 Dec 2026: he likes it). Do not "fix" it.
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
- With another app on screen (`document.hidden`) no stream is open and none
  may open: leaving stops the video, and a channel waiting to retry waits
  for the app to come back (`ui.retryNow`). Any new automatic open must
  check it.
- Automatic attempts are sequential and spaced (`OPEN_TIMEOUT`,
  `scheduleAutoRetry`: 10 s for the first 3 rounds, then 30 s, giving up
  after `RETRY_GIVE_UP`).
- Catalogue, guide and title details use only the API (`player_api.php`),
  which opens no stream. So does the hourly `refreshCatalog`.
- If someone else is watching with the same account, the provider drops or
  refuses one connection. That cannot be fixed in the app and must not be
  worked around.

## Resilience and memory (the app stays open for hours)

- Every network call goes through `fetchT`, which reads the whole answer itself: `ms` is the limit for it to begin, `BODY_WAIT`
  (45 s) for the next piece of it. **Never call `fetch` directly, and never read a body outside it**: a connection can stop half
  way without closing (3.19.2: a list that did so left the app waiting for ever). `setLoading` has a 100 s safety net, counted
  from the last piece of a list on its way (`download`), whose size it shows after 4 s.
- **What did not come is asked for again by itself:** the list with nothing on the screen (`openAgain`: 10 s to 1 min, at once
  when the network is back), films and series (`vodAgain`, `vodArrived`), and a refresh that failed after 5 minutes instead of an
  hour (`refreshDue`, `ui.refreshFailed`). A failure with a list on the screen ("Recarregar
  lista") changes nothing: neither the lists nor the disk (`cacheClear` only after the new one came).
- **A poor answer never replaces a good list (`worse`):** nothing in it, or no categories, where the one in use has them.
- The account as an M3U file (`loadM3uUrl`) is only for an address without the API (`noApi`) or the third failure in a row, and never
  with a list on the screen: that file is huge and its items have other keys. Such a list is a stand-in (`standIn`): no mark moves to it.
- The disk cache has a limit too (`STORE_WAIT`, 8 s, in `cacheGet`): the start waits for it, and a store that never answers
  counts as empty (the list comes from the provider). Anything new that the start waits for needs a limit.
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

- **Source:** `openSource` → `parseXtreamUrl` → `loadXtream` (API `player_api.php`), or `loadM3uUrl` → `applyM3u`. Opened
  again meanwhile, only the last one counts (`ui.openRun`).
- **Catalogue pipeline** (comment block above `SLICE_MS`): `sliced` /
  `mapSliced` run any pass in ~10 ms slices. `fetchLive(known)` /
  `fetchVod(kind, known)` hash the raw answer (`bytesSig`) and return
  `{ same: true }` when it matches `rawSig`, so an unchanged list is not
  decoded, parsed or written. `applyVod` is async (`groupVod` is sliced);
  a newer call supersedes an older one.
- **Cache:** IndexedDB `mugar-iptv`, keyed by `sourceId()` (a hash, no
  credentials). A list is a meta record plus JSON text parts under
  `key#n` (`packItems`, `cachePutList`, `cacheGetList`); `saveCache` writes
  it a moment later. Opens from cache; a changed list is swapped at a safe
  moment (`applyPendingLive`, `queueVodSwap`). `schedulePreload` fetches
  movies and series while the remote is idle.
- **Index:** `getIndex(items)` gives the sorted list, visible and adult
  items, items per category and a key map. Nothing else should scan the
  whole catalogue. `warmIndex` builds it in the background after a load
  (`sortSliced`, `indexRange`), so the first tab visit finds it ready.
- **Images:** generated `<img>` carry `data-auto`; `bindImages` handles
  their errors and the imgur placeholder with two captured listeners.
- **Windowed lists:** `winSetup/winAppend/winPrepend/winEnsure/winOnFocus`
  keep about three screens of items in the DOM. Rows have a fixed height
  (`--row-h`): the box shows a whole number of rows (for posters `vodRows()`: one row, two at the
  reduced size; the columns follow) and scrolls only by whole rows (`w.top`, `winScroll`),
  so nothing is ever cut. Never call `scrollIntoView` on these rows.
  Removed rows become a `::before` spacer (never padding on the scroll
  box: a flex item cannot shrink below its padding and the page would
  scroll). Any new long list must use them.
- **Icons:** `ic(name)` (inline SVG in the text colour). No emoji: the
  TV draws them as coloured blocks. Category constants keep their first
  character as part of their identity; display them with `catHtml`.
- **TV browser quirks:** `<button>` defaults to `align-items: flex-start`
  there, so a column-flex button must set `align-items` or its text grows
  past its box. `tests/ui/layout.js` audits every screen with that default.
- **Live screen:** the channel sheet under the preview (`#live-info`) is
  made of fixed-height blocks; `layoutLive` sizes the 16:9 preview from
  the room that is left, at every interface size. The sheet never scrolls
  and shows exactly three "next" rows.
- **Tabs:** `switchTab` rebuilds the screen and returns to the channel or
  title that was selected (`ui.focusedLive`, `ui.vodState[kind].last`);
  no hidden DOM is kept for the other tabs. **Only OK opens a section
  (owner's rule, 24 Dec 2026):** passing over the top bar opens nothing;
  Down goes back to the open section and Up comes in on its tab.
- **Covers:** posters are written with `data-src`; `loadCovers` /
  `loadStripCovers` set `src` for the visible items plus the next row.
- **Grouping:** channels by `parseQuality` (`rebuildLive`); movies and
  series by cleaned title + year with union-find (`groupVod`). A shared
  poster only merges entries whose name or year also match. Two titles of one name and year, each with versions of its own,
  are told apart by TMDB id, in the key too (`Mnduna|2021#438631`): keys are unique, everything finds a title by its key.
- **Adult content:** `looksAdult` (category and name); excluded everywhere
  except the PIN-protected category. Never store an adult channel as the
  "last channel".
- **Navigation:** zones (`data-zone`, `data-zone-item`, exits via
  `data-up/down/left/right` and `ZONE_EXITS`); OK is handled on keyup,
  650 ms means long press.
- **A held key (`isHeld`, `keyRepeat`, 3.18.1):** never read `event.repeat`: some TVs send a held key as a run of key-downs
  that nothing marks. The same key down again with no key-up in between is the same press. A held key never pauses twice,
  never opens a second episode, never goes back to the start of a list, never closes the bar. In a test a press is a
  key-down **and** a key-up.
- **Playback:** `playItem` → `startAvPlay`/`startHtml5`. Each open has a
  `player.token`; callbacks from older opens are ignored. Failure tries the
  other container (ts ↔ m3u8), then the next quality **with the same
  audio**. `SET_MODE_4K` is set on every open. `showPreviewCover` and
  `updateFullStatus` render the opening/failed states.
- **Picture format:** `applyAspect` sets AVPlay's display method, `applyRect`
  the place. On old engines (`FILL_SMALL`) the preview always uses the
  "fill" method: letterbox in a small window is black on 2021 TVs.
- **Fullscreen live:** Left `lastChannel` (only channels that started,
  tracked in `ui.goodLive`/`ui.prevLive`), Right `openChannelPanel`; the
  overlay headline is the programme (`updateOverlay`).
- **Reminders:** `toggleReminder`, `checkReminders` (from `tick`, every
  20 s; fires `REMIND_AHEAD` before the start, `ui.reminder` is the list
  on screen, up to `REM_ON_SCREEN`); `gotoChannel` jumps to a channel from
  any screen. Layout chosen by the owner (23 Dec 2026): one card per
  reminder (`renderReminder`), top right, in a column with no box behind
  it that shows whole cards only and follows the selection card by card
  (`fitReminders`; cards outside the window are hidden, not just clipped,
  and `toast` calls `refitReminders` because over video the short notice
  sits under the cards); bell beside the "Lembrete" label,
  a chip with the minutes left that turns red after the start (`remChip`,
  refreshed from `tick` by `updateReminderChips`), the title wrapping
  (card 560 to 900 px), and two buttons on the selected card, "Cancelar"
  left and "Assistir" right (`ui.remYes`, `pickReminderButton`). It stays
  until answered, with no countdown to go away. Each answer removes only
  its own card (`takeReminder`). Like the yes/no question it never takes
  the focus: Left/Right/Up/Down/OK/Back go to it, the other keys to the
  screen under it.
- **Reminder sound (`REM_SOUNDS`, `playRemSound`, `settings.remSound`):**
  notes synthesised with the Web Audio API; never an `<audio>` element or
  a file (a second media element takes the decoder from the video on
  these TVs). The audio context is created for the sound and closed right
  after it (`closeSound`), so nothing stays open during long use.
  `REM_VOLUME` is the one volume of the notice and of the sample in the
  settings (0.4 since 23 Dec 2026: 0.9 was loud next to the TV's sound).
- **Films and series layout (owner's rule, 23 Dec 2026):** the banner
  (`#hero`) is always on top, in "Início" and in every category, and shows
  the selected title (`setHero` from `onRailFocus` and from the grid's
  focus). Under it one row of covers at a time, two at the reduced size
  (`vodRows()`); never go back to a wall of covers. "Início" (`#rails`,
  `renderRails`): each row is exactly one row high (`--rail-h`, covers
  sized by `--rail-w`) and the box moves by whole rows (`railSnap`). A
  category (`#vod-grid`, `winSetup` with `rows: vodRows()`) has the heading
  `#vod-title` so both views share the same lines. The banner's height is
  set per interface size in CSS (`body.ui-small` / `body.ui-big`, set by
  `applyUiScale`). The two arrows sit on the heading line
  (`placeVodMarks`), never over the covers. An empty category hides the
  banner (`#hero.empty`). The banner names the selected title, so these
  covers have no name under them (`coverHtml`; `posterHtml`, with the
  name, is for search and "Parecidos", which have no banner); a cover with
  no picture shows its name on itself (`.noimg .nm`, `dropPicture`), with
  the mark above it, each in a fixed place whatever the name's length. The
  synopsis takes all the room under the title: `fitPlot` keeps the normal
  text when it fits, else the smaller one (`.long`), and only then cuts on
  the last whole line. Series keep `PLOT_MAX` characters of it in the list.
- **Rows of covers slide under the cursor (`stripSnap`, 3.16.0; owner's request, 28 Dec 2026, from a video of Stremio's):**
  "Início" of films and series and the rows of the general search. From the second cover on the cursor keeps one place
  at the left, a piece of the previous cover before it; the row moves one cover per press. Start: the row against the
  left edge, under its heading, nothing faded there. End: the last cover whole at the page's right margin, nothing
  faded there; only there does the cursor walk. An end with more to show fades over the cut cover only (`.more-l` /
  `.more-r`, two gradients over the row, never a mask), never over a whole one.
  - The strip is moved by `transform` inside its section, never by `scrollLeft` or `scrollIntoView`. A step slides
    (0.22 s; 0.1 s with the arrow held), entering or patching a row does not (`stepIn`).
  - Its place depends only on the cover chosen: call `stripSnap(strip, el)` after anything that changes a row.
  - The covers of a category are a grid moved by whole rows: nothing is cut there, so nothing fades.
- **Lists that move by a step slide (`glide`, `glideRows`, 3.18.0; owner's request, 29 Dec 2026: "pode fazer tudo"):** rows of
  "Início" (`railSnap`), covers of a category, channels and the search of one section (`winOnFocus`), rows of the general search (`searchSnap`), guide
  of the favourites up, down and sideways (`drawGuide`, `glideHours`), season pills (`pillSnap(el, true)`, in CSS). Same feel
  everywhere: 0.22 s, 0.1 s even with the arrow held.
  - The list is put in its new place **at once**, as before (scroll, focus and measures know nothing of the slide); only what is
    on screen is then drawn from where it was, by a transform that the compositor runs alone (`el.animate`). A step on top of
    another starts from where things are seen. Nothing is left on the elements afterwards.
  - With the arrow held, a TV that cannot keep up (`glideLate`: three frames in a row later than 60 ms) stops sliding while it
    is held, for ten minutes (`glideOff`), then tries again. Pressed one by one, lists still slide.
  - Only a step slides: never a jump (another category, back to the top, back from the video, a patch).
  - It never slides: the cursor from item to item, a cover growing, tabs, layers, the lists over the video, the settings and
    the column of categories.
  - Guide: a row that leaves waits in `g.leaving` until it is out of sight; while the hours slide `g.wide` holds the times drawn
    and a programme cut by the left edge carries its text on a way of its own (`data-c`), so no text jumps.
  - **Left alone, the app draws nothing (`nudge`, `endGlide`, 3.19.3):** an animation whose element goes away just as it begins (the
    guide closed in the middle of a slide: about once in 150 times) made the engines of 2020 and 2021 draw the page 60 times a
    second, for nothing, until the app was closed. Now `glide` cancels what did not end, and every turn of the clock begins a
    tiny animation nobody sees, which makes those engines forget the cancelled ones. Never cancel a slide and take its elements away in the same
    breath (that made it 1 in 80), and never call `el.animate` outside these two. `tests/old/rest.js` counts what is
    drawn with nothing going on: in the soak and in the random keys. `#nudge` stays above everything (`z-index`): whatever lies over
    a layer gets one of its own, and over the video that was the whole screen, every 20 s (3.19.4).
  - `GLIDE = 0` in a test that measures places. Test: `list-slide`.
- **Guide of the favourites (`openGuide`, `ui.guide`, class `guiding`, 3.17.0; owner's request, 29 Dec 2026: he goes through
  the channels to see what is on):** the first entry of the live categories (`CAT_GUIDE`, never a list of channels: OK opens the
  guide and `ui.live.cat` stays). It is a state of the live screen, not a layer: the three columns hide and `#preview` goes to
  the top right corner (`layoutLive`), so preview, full screen, Back and the one connection work through the same code.
  - Selected = a row and a moment (`g.row`, `g.t`); Up and Down keep the moment; `g.from` is the time at the left edge.
  - The channel that is on has the red dot after its name, as in the list of channels (`markOnAir`, 3.19.1; chosen by the owner
    from pictures, 30 Dec 2026). `markPlayingRow` sets both, so it goes the moment the channel stops.
  - Only the rows on screen exist (`g.els`), moved by `top`; a row's programmes are written only when their HTML changed
    (`__cells`). `drawGuide` may be called at any time, by anything.
  - OK on what is on: preview, again: full screen (the favourites are the zap list; leaving lands on the channel's row). OK on
    a later programme: reminder. Holding OK: out of the favourites (asks).
  - Everything that draws the live screen asks for `ui.guide` first (`refreshLive`, `applyPendingLive`, `leaveFullscreenUi`,
    `tick`, `drawUnseen`, `layoutLive`); `switchTab` and `gotoChannel` close it (`hideGuide`).
- **Programme guide in memory (`getEpg`, `epgOf`, `rollEpg`, `epgFresh`, `warmGuide`):** the guide of every favourite is asked
  for in the background when the app opens (2.5 s after the list), when the favourites change, every 10 minutes and on coming
  back: two channels at a time, the rows on screen first, API only, never with another app on screen. The first `GUIDE_MAX`
  favourites are kept ready; `drawGuide` asks for a row beyond them when it comes on screen (a row still `.wait`). An answer is
  good for 5 minutes, for an hour while it still says what is on and three more, for half an hour when the channel has no
  guide; the background leaves alone for half an hour whatever says what is on. `rollEpg` moves "now" on as programmes end.
  Read it through `epgOf`, never `data.epgCache` directly.
- **"Episódios novos das suas séries" (`CAT_EPS`, `newEps`, `findNewEps`, 3.17.0):** series of the user (`mySeries`: favourite,
  "Assistir depois", started, with a watched episode) with an episode added in the last 7 days and not watched. After "Continuar".
  Only series whose `added` is that recent are asked about (`get_series_info`), one at a time, 40 at most, waiting while
  the remote is in use, and again only when `added` changes. In memory only. One taken out of "Continuar" by hand is not the
  user's any more, unless it is a favourite or in "Assistir depois" (owner's rule, 30 Dec 2026); watching it brings it back.
- **Out of "Continuar" by hand (`dropContinue`, 3.17.0):** holding OK inside "Continuar" asks with three answers
  (`askConfirm`'s `onLast`, `ui.confirm.at` 0 to 2). It only hides the title there (`h: 1` in its `resume` record): the
  stopping point stays, and watching it again brings it back. Use `continuing()` for that list.
- **Lists follow the user (`listsChanged`, `refreshLists`):** anything
  that changes what a list is built from (favourite, film watched, stopping
  point, episode seen) calls `listsChanged(section)` or sets
  `stale[section]`. The lists are updated at once when on screen, otherwise
  when the layer over them closes (`closeDetail`, `closeSearch`,
  `leaveFullscreenUi`) or the section opens. `vodAnchor` / `vodRestore`
  keep the selection on the same title (or its neighbour when it left the
  list). A new piece of user state that feeds a list must do the same.
- **Never write a list again to change part of it (owner's rule, 23 Dec
  2026):** a list drawn again blinks (its pictures load again) and costs
  time. When items enter or leave a list on screen, use `patchList` (one
  box), `winPatch` (windowed lists), `patchRails` / `patchStrip`
  ("Início") and `patchCats` (categories): every element that stays is the
  same element, with its picture and the focus. `renderCats`,
  `renderRails`, `renderVodGrid` and `renderLiveList` draw from nothing:
  only for another category, section, search or filter, or when a patch
  returns false. Search results (`patchSearchRow`) and episodes marked by
  hand (`epRowPatch`) follow the same rule. Closing a title page with nothing changed writes nothing.
  The hourly channel list is patched the same way (`applyPendingLive`).
  This must never come back: `tests/ui/vod-rows.js` fails on it, it is
  step 9 of `REVIEW.md`, and any new list or new mark gets a case there.
- **Search:** `openSearch(scope)`, scope `all` (top bar) or one section;
  zones `sr-live/sr-now/sr-movies/sr-series` (rows for `all`, one grid otherwise);
  `searchLive` also matches programme titles from the in-memory guide.
- **Results of the search (3.19.0; owner's request, 30 Dec 2026, with photos: the column went up at every row and left the end of
  the screen empty, the grids cut covers and names, and only the general search slid).** Whole rows only, name included, in
  every search; nothing moves while what was chosen is whole on the screen; what moves slides.
  - **Everything (`#sres`, `fitSearch`, `searchSnap`):** the covers get the size that lets three sections stand whole at every
    interface size, so with channels, films and series nothing ever moves but the cursor. With a fourth (`now`: channels found by
    their programme) the column moves by whole sections; three on screen always fill it to the end. The sections are placed by
    `top`, the box never scrolls, and one that does not fit waits outside it. The heights of the texts are counted in JS
    (`SR_TEXT`, `SR_PROG`) and fixed in CSS: change both.
  - **One section (`#sr-grid`, `drawSearchGrid`, `SR_GRID`):** a windowed list (`winSetup`), so it goes to the last result, moves
    by whole rows and slides like the others (`winOnFocus`). Its heading (`#sr-head`) stays over it. Channels found by their
    programme start on a new row, with their heading in the space the row above keeps free (`.sr-mid`); the empty end of the row
    before is `.nil`, which `move` skips; the heading over the grid names the part on top (`searchHead`).
  - The two arrows of either stand at the end of the line that says how many were found. Test: `search-rows`.
  - **Never `scrollIntoView` for a list:** with the interface enlarged it also scrolled the page itself (146 px: the keyboard cut
    at the top, nothing drawn at the bottom). `focusEl` puts the page back, and `tests/old/gaps.js` fails if it ever moves.
- **Left side of the search (3.14.0; owner's request, 28 Dec 2026, after Netflix's):** four zones, `sact` (space,
  erase, erase all: **drawings only**, the name of the focused one is written beside the heading, `KEY_NAMES`; holding
  OK on erase clears all), `skeys` (letters, 7 columns), `snums` (numbers, apart) and `ssug`. Moving between the key
  groups goes to the nearest key (`nearestIn`); Left from the results returns to where they were reached from
  (`ui.search.side`). `ssug` holds as many whole rows as fit (`ui.search.room`) and never scrolls.
  - **Suggestions (`updateSuggestions`, `suggestFrom`)** come from the titles `renderSearch` has just found: no other
    pass over the catalogue, always leading somewhere. The name up to ":" or "(", numbers and quality left out, equal
    ones counted once; the general search keeps a place for the best channel, film and series. Sliced; a newer query
    drops an older one (`st.run`). Written with `patchList`.
  - **Last searches (`searches`, `LS_SEARCHES`, per list, `SEARCHES_KEPT`)** are what was chosen (title opened or
    suggestion), not the letters typed; a scoped search shows only its own; holding OK removes one.
  - **No search by voice (tried and removed, 28 Dec 2026; do not build it again unless Samsung changes this).** There is no
    easy way for a web app to hear the user on these TVs:
    - the remote's microphone belongs to the TV's assistant. On the owner's 2024 TV (Alexa) a real field did open the
      TV's own keyboard, but holding the microphone button closed it and opened Alexa over the app (3.14.0, seen on
      the TV). The manuals describe dictating into that keyboard; it was not tried with Bixby, and asking the user
      to change assistant is not practical;
    - `webapis.voiceinteraction` (since Tizen 6.0) only passes on what Bixby understood; another project reported no
      search text reaching its app on a real TV;
    - `getUserMedia` / `webapis.microphone` are for microphones plugged into the TV, not the remote's;
    - the phone (SmartThings' keyboard, or a page of our own) works around it, but it is not quicker than typing.
  - `words()` is the one way text is compared in a search: no case, accents or punctuation.
- **"Novidades"** (`CAT_NEW`) is the one name of what the provider added last: category, row of "Início", heading of the
  list and empty search ("Novidades em filmes"). Never "Adicionados recentemente" again (owner's request, 28 Dec 2026).
- **"Assistir depois" (`later`, `LS_LATER`, `CAT_LATER`, `toggleLater`, 3.15.0; owner's request, 28 Dec 2026):** films and
  series only, stored as key → time added, per list and in the backup. Its place is after "Continuar" and before
  "Favoritos", in the categories and in "Início" (`vodRails`): started, waiting, loved. Newest first. It is a list like
  the favourites, so it follows the same rules (`refreshFavMarks`, `listsChanged`, never written again).
  - **Holding OK on a film or a series** asks which list (`askList`, the yes/no box with two answers, class `two`):
    favourites on the right and selected, so the old habit is one OK more; Back does nothing. Inside "Assistir depois"
    taking it out is selected. A channel still becomes a favourite at once. Taking a favourite out there does not
    ask again: the choice was the question.
  - **Title page:** `#sh-later` beside the star, a bookmark (never a "+" or a check: the check means watched);
    `#sh-mark` names the round button that has the focus.
  - **It empties itself:** `setWatched` takes a film out, `setSeen` a series with no episode left (specials do not
    count). Starting one does not.
- **Names of films and series (`plainName`, 3.17.0):** year, quality and audio are out of the name on screen (they have their
  own place); two titles with one name and different years carry `twin`, and their covers say the year. The search also
  matches the year. `VOD_FORMAT` changes when what is stored of a title changes: saved lists are then parsed once more.
- **Answers of the provider are not trusted to be well formed (3.17.0):** read lists with `entriesOf` (drops what is not an
  object, takes numbered objects) and key maps by provider text with `bare()` (a channel may be called "constructor").
- **An M3U address holds the login:** keys and ids of its items are `urlId(url)`, a hash; the address stays in `item.url`, in
  memory. `plainKeys` converts what older versions saved, also on the way in and out of the backup.
- **Nothing tries for ever:** a channel closed by the provider more than `FALLS_MAX` times in `FALLS_IN` counts as failing, and
  the retries start over only after `STEADY` of playback, or when the user opens it again; a film or episode has `VOD_TIMEOUT` to start or to come back.
- **Titles:** `renderShowFacts` (card of details), `similarTo`, `nextToWatch`,
  `seen` (watched episodes; `setSeen` takes one id or a list and writes the
  file once), grid filters in `applyVodFilter`.
- **Watched films / recent channels / new marks:** `watched` +
  `setWatched` (90 % or by hand), `recent` + `noteRecent` (after
  `RECENT_AFTER` of playback, never adult), `newSince` + `isNew` /
  `newCount` / `markVisit` (one timestamp per section; fixed for the
  session so the marks outlast the visit).
- **Card over the last seconds (`upNextOf`, `updateUpNext`, `showEndCard`, 3.10.0; layout approved by the owner,
  24 Dec 2026):** real buttons with the focus (zones `un-act`, `un-sim`), so arrows go to the card, not to the
  video. Three kinds: `ep` (next episode or next season, with a countdown; starts by itself), `end` (last of the
  series) and `film` (watch again, details, close, three similar titles): these two never start anything. Any arrow
  stops the countdown (`ui.nextHeld`): then the end of the video starts nothing. In `ep` the two buttons fill the
  card, "Episódios" left and "Assistir agora" right, with the focus on the right one. **`player.ended`** = the video is
  over, its connection closed, and the card waits over black (`restOnCard`); `player.item` is still set, so any
  code that asks "is something playing" must look at both. Back: during the credits only the card goes, after the
  end it leaves the player. While the card is up `showOverlay('brief')` does nothing.
- **Picture of that card (owner's rule, 28 Dec 2026):** no picture, no place for one. `prepareEndPicture` asks for it 20 s
  before the card (`PIC_AHEAD`); `placeEndPicture` shows the box only once a real picture has loaded (`.nopic`
  otherwise: none sent, one that does not open, one hidden as a spoiler). Never a drawing or initials in its place.
- **When the card of the next episode comes (`credits`, `creditsLead`, `askedNext`, 3.13.0; the owner's idea, 28 Dec
  2026):** 25 s before the end (`NEXT_LEAD`) until the app learns better, with no setting for it. Asking for the next
  episode by hand (button, next-track key, list of episodes) in the last 15 % of the episode, 6 minutes at most
  (`CREDITS_PART`, `CREDITS_MAX`), stores how many seconds were **left** (never the minute: lengths differ, credits
  hardly do) for that **season**; the card then comes 5 s before that point (`CREDITS_EARLY`; the owner found the exact
  point late, 28 Dec 2026), while what is stored stays the exact one, so it never drifts; a season with nothing of its own follows the last one learned in the series. The
  last answer wins; asking once the card has come teaches nothing. It only brings the card earlier: **the episode
  never changes by itself before its real end** (scenes after the credits). Back on an early card in two episodes in
  a row takes that season back to 25 s (`creditsRefused`). Any of these also marks the episode as watched
  (`episodeDone`). `ui.nextLead` is the time in use, worked out once per episode. The cards of the last episode and
  of films keep the 25 s.
- **Backup:** `BACKUP_KEYS` is the whole list of what may leave the app.
  **Never add the list address, the pasted list or the access code to
  it.** `saveJson` marks the copy dirty; `backupWrite` (non-blocking
  `tizen.filesystem`), `backupApply` (validates), `autoRestore` on a
  fresh install, `backupToUsb` / `backupRestore` from settings.
  **Nothing may be lost in an update (owner's rule, 23 Dec 2026:** the
  tool uninstalls the app before installing it; pairing again is fine,
  losing favourites is not). Two copies in turns (`BACKUP_HOMES`), at
  most every 3 minutes (`BACKUP_EVERY`: he asked for less than the 10 of
  before, but not at every change) and on leaving, by Home or by Back (`exitApp` waits 1.5 s for it at most); each is read back; an empty
  app never writes over a copy that has something (`backupHolds`); a fresh
  install that cannot read them writes nothing (`backup.hold`,
  `backupRescue`). New user data goes in `LIST_KEYS` and `BACKUP_OWN`.
- **Settings:** rows keep their ids; `SET_INFO` holds the text, drawn
  example (`demo`) and actions of each one, `showSetCard` draws the card
  on focus, `setCardAct` runs card actions (zone `set-card`). A new
  option needs an entry there. Values in the list stay short; detail goes
  in the card.
- **Screen sweep:** `npm run sweep` shoots every screen
  (`tests/sweep/screens.js`). A new screen or state gets a shot there.
  No screen ever shows the saved list address.
- **Stream closed by the provider:** `onLiveEnded` reopens the same
  quality (`QUICK_END` guards against a stream that ends as soon as it
  starts). Every other failure goes through `onPlaybackError`, which
  moves to the other format and then the next quality. Do not merge the
  two: the owner wants the quality kept when the stream was merely closed.
- **History entries:** `auditPlayback` writes the columns (`ch`, `q`,
  `x`, `why`, `ran`, `act`); set `act` on the returned entry once the app
  has decided what to do. `openAudit` draws the table and still reads old
  text-only entries (`auditParts`).
- **Category names:** `catPlain` drops the provider's "Canais |",
  "Filmes |", "Séries |" prefix on screen only; keys keep the full name.
- **Fullscreen menu:** `menuButtons`; entries with `side` are anchored to
  the right (next episode, favourite star without text). Text buttons
  open panels; actions are icon buttons: play/pause is `#ppause`, left of
  the time (zone `ppause`: Left from the first row button reaches it,
  Right goes to the bar; hidden for a channel), and picture format is an
  icon (`only: true`) beside the star, with a notice naming the new
  format. A button whose text changes (quality) declares `long`, its
  widest text: `.fixw[data-long]` keeps that width, so the row never
  moves. After the buttons the row may end with one
  line of plain text (`info`): the channel's audio, or `vodFacts` for a
  film or series (year, single audio language, burnt-in subtitles). The quality panel is narrow (class
  `quality`). When the row
  would not fit (episode menu at the enlarged size) the menu gets the
  class `tight`; that is measured only when the set of buttons (by `long`, never the
  changing text) changes
  (`ui.menuSig`), never on the periodic redraw.
- **Film / episode in fullscreen:** one pattern for both. `#player-chan`
  (top left) is for channels only; `#player-name` carries the film
  or series name, `#player-ep` the episode line (`episodeLabel`),
  `#player-sub` comes from `vodSubline` ("Pausado" or "termina às
  HH:MM"). Panel titles never repeat the channel or title name (only
  "Sobre" shows the title, inside). The clock is
  always the last item of the top row (`margin-left: auto`).
  Side margins of everything in fullscreen are 40 px, like top and bottom.
  `openPanel(id, title, html, head)`: `head` fills `#panel-head`, fixed
  lines above the list built by `panelHead` (title of what is playing,
  or season pills in zone `phead`; the Signal panel has no head). Text in About,
  Signal and Episodes shares one left edge.
  Panels: `episodes` (`openEpisodesPanel(season)`, `data-pep`; the button
  above it opens `seasons`, `data-pseason`; an episode plays through
  `playEpisode`, from where it stopped, so still one stream) and `about` (class `about` on the
  panel: wider, content never scrolls, synopsis clamped to 4 lines).
- **Placeholders (skeletons):** CSS only, never animated, no extra
  elements: gradient backgrounds on `.cover` (an open clapperboard: a
  board and one slanted band, plain gradients; never an SVG, an image or a repeating gradient on
  an element repeated in a list: they made grid scrolling stutter), and
  `#detail.loading` rules on the `:empty` boxes of the title page.
  `loadDetailInfo` sets and clears `.loading` (also on failure).
  Do not put the title text as text of `.cover` again (`.nm` is hidden
  unless the cover has no picture; never while one is loading).
- **Pictures:** an `img[data-auto]` is hidden until its `load` event adds
  the class `ok`, so a missing picture never flashes the browser's
  broken mark; on error it is removed and the placeholder stays.
- **Notifications:** `#notes` (fixed, top right, under the clock) holds
  `#reminder` and `#toast`, stacked. The reminder is always there; the
  notice is there in fullscreen only: `body:not(.fullscreen) #toast`
  puts it at the bottom centre on the browsing screens (owner's choice).
- **Fullscreen row order:** next episode, audio choice (when there is
  more than one track), episodes / quality, guide or about, subtitles;
  then, for films and series only, the text (year and `audioFact`); then
  the icons at the right: picture format, favourite star, signal
  (antenna). Every button is as wide as its own text.
  `player.audioNow` holds the track chosen in the audio panel.
- **Remote keys:** anything beyond arrows, OK and Back reaches the app
  only after `tizen.tvinputdevice.registerKey`, and that needs the
  `tv.inputdevice` privilege in `config.xml` (it was missing until
  3.4.18: every request was refused silently, so play/pause, the TV's
  on-screen media keys and channel up/down did nothing).
  `registerRemoteKeys` asks for each key of `REMOTE_KEYS` on its own,
  only if `getSupportedKeys` has it; `ui.keys` (granted / refused) is
  shown in "Dados do provedor". Next / previous track = channel when
  live, episode in a series (`stepEpisode`).
- **Removing a favourite** always asks first: `toggleFav(item)` opens
  `askConfirm`; `toggleFav(item, true)` removes. The question takes no
  focus: while `ui.confirm` is set `onKeyDown` sends keys only to it,
  "Não" is on the left and the removal is selected at first; an OK that
  was already held when it opened is ignored until released.
- **Arrows on lists (`.more-rows`):** every list that scrolls shows a
  floating arrow at the edge where there is more. One pair of elements
  per list, placed once by `placeMarks`, shown / hidden by `setMarks`
  (class toggle only, nothing animated). Windowed lists (`WIN_MARKS`:
  channels, film / series grid) update in `winScroll` through
  `winMarks` (films and series share one pair, placed on the heading line
  by `placeVodMarks`; the rows of "Início" drive it through `railMarks`); whole-row lists (episodes, categories: `CAT_MARKS`,
  `fitRows` / `snapRows`) through `rowMarks`; settings through
  `settingsSnap`; the channels and the programmes over the video through
  `panelRows` (since 3.12.2: until then their edges showed cut rows). A new
  scrolling list must get its pair too.
- **A list drawn behind the video cannot be measured** (`body.fullscreen` hides `#app`): `winSetup` and `renderCats` note it
  (`drawnUnseen`) and `leaveFullscreenUi` draws it again before it is seen (`drawUnseen`, 3.12.3; a reminder answered
  over the video left the arrows at the edge of the column and a cut row).
- **Category lists** are whole-row lists (`CAT_PITCH`): no row is ever
  cut at the edge, and `fitRows(..., fill)` grows the rows a little
  (`--row-h`) so the last one ends where the column ends, level with
  the channel list.
- **Back to the top (`listWrap`, `wrapOf`):** channels, category lists, the guide of the
  favourites and the episodes of a season (the last two since 3.18.0, owner's request) go back
  to the first item from the last one, but never at once: the first
  Down on the last item stops and shows a notice, a later separate
  press goes to the top. A held key (`keyRepeat`) or presses less than
  `WRAP_PAUSE` apart never wrap, nor does a list that fits on the screen. Over the
  video, Down on the last episode still goes to the buttons under the list. Any new list that wraps gets
  a line in `wrapOf`.
- **Gradient on something with a transparent border** (tabs, chosen
  category, primary buttons): `background-origin: border-box`, set once
  for every button and focusable element. Without it the gradient
  repeats under the border and a strip of another colour shows at the
  left and right edges.
- **Two corner shapes only:** `var(--r)` (14 px) for every box (rows,
  cards, covers, panels, dialogs, fields, tags, the preview frame) and
  `999px` for pills (tabs, season chips, filters) and bars; `50%` for
  round things. Never a literal radius (the small drawings inside the
  settings card are the one exception: they are scaled-down pictures).
- **One grid:** everything in a column starts and ends on the column's
  edges (rows, fields, headings, covers, cards), and the page edges are
  those of the top bar (`--edge`). Lists and grids have no side padding:
  the focus ring is a border of the item itself. The preview frame is
  drawn inside its box, so frame, channel name and programme card share
  the same left and right lines.
- **Preview hole:** `#preview` is transparent and its huge box-shadow is
  the page background, so its `border-radius` is what rounds the video.
- **Fullscreen bar:** Back closes it; so do Up on its top row and Down
  on its bottom row (not with a panel open, not from a held key).
- **imgur's "removed" picture** (161x81, `logoGone`) is never shown: the
  captured `load` listener in `bindImages` removes or hides it for any
  image, and the fullscreen logo shows only after it loaded as a real
  picture.
- **Title page placeholders:** while the provider answers (`#detail.loading`) the empty boxes of the page (line
  above the title, year line, synopsis, seasons, card of details) draw still blocks in CSS, at the size of what will
  come, and also hide what is already known, so the page fills in one step. A film's card waits for `d.ready`
  (set by `renderFilm`). Similar titles wait as `.simcard.sk`. All use `--sk`. If the provider fails, `renderFilm()`
  shows what the list already knew.
- **App images:** `app/icon.png` (512x512, opaque) is the launcher icon
  (`config.xml`) and the favicon; `app/logo.png` (1024x1024, transparent)
  is the mascot shown in the top bar and on the splash, with
  `object-fit: contain` and no box around it. Both are listed in
  `app/tizen_web_project.yaml` so they go into the package. They are
  the owner's artwork: replace the files, never redraw them.
- **Episodes** are not part of the catalogue: `get_series_info` is asked
  per series when its page opens (`loadDetailInfo` -> `fillDetail`).
  The app keeps `id`, `episode_num`, `title`, `container_extension` and
  `info.duration` of each episode. "Dados do provedor" lists every
  field received for the last series opened (`seriesFields`), with
  addresses hidden (`fieldSample`): they can carry the list's login.
- **Channel sheet card (`#info-epg`):** fixed height, 16 px padding all
  round; its placeholder (`#info-load`, `.il-*`) repeats the card's
  blocks at the same heights and is still, like every placeholder.
- **Settings list (`fitSettings`, `settingsSnap`; owner's request, 24 Dec 2026):** headings and options are rows of
  one height, a whole number of them on screen, moved by whole rows: none is ever cut. A heading comes into
  view with the first option under it. (Until 3.10.1 the last row could show cut under the arrow.)
- **Home banner (`setHero` / `fillHero`):** the wide picture of a film
  comes only with `get_vod_info`, asked 300 ms after the cursor stops
  (one request per film, never while passing by). Once seen it is kept
  on the item (`item.backdrop`), so the next visit is immediate. The
  banner is plain until that picture has loaded: never the previous
  film's, never the cover stretched, never an `img` with no picture
  (`#hero-img` is `visibility: hidden` unless `.on`).
  While the request is out, `#hero.loading` draws still blocks for the
  line and the synopsis (CSS only); the title shows at once and the
  picture side stays plain (no block there: the owner found it odd).
- **Preview box:** no "OK para tela cheia" text anywhere; the badge says
  only the channel. On the channel sheet a thin line separates the
  "Legendado" switch from the qualities.
- **New episodes (`epNew`, `EP_NEW` = 7 days):** an episode the provider
  added in the last week and not watched yet gets a green "novo" tag; its
  season too (`.fresh`). Watching it removes both. A series' `added`
  is the provider's `last_modified`, so the series rail "Novidades" and the "Novo" tag on covers already follow new episodes.
- **Series sampler (`surveySeries`, Ajustes → "Analisar dados das
  séries"):** asks `get_series_info` for 30 series, one at a time, and
  reports in "Dados do provedor" how often optional fields come filled
  (episode synopsis, picture, rating, subtitles; season cover...). It
  exists because the list can only be seen on the owner's TV: use its
  numbers before building anything on a field.
- **Stopping point per episode (`epPart`, `resume.series[key].p`):** every
  unfinished episode keeps its own point (`{ id: [pos s, dur s] }`, at
  most `EP_PARTS` = 30 per series, cleared when the episode is watched),
  beside the series' last-watched pointer that "Continuar" uses. Its row
  shows a thin bar on the picture and "faltam N min"; opening it resumes
  there. There is no "parou aqui" label any more.
- **Everything built on a list belongs to that list (3.5.0):** favourites, stopping points, watched marks, recent
  channels, reminders, chosen qualities, last channel and last visit are stored under `base@<LIST_ID>`
  (`listKey`, `LIST_KEYS`). `LIST_ID` is a hash of server + account name (never the password), fixed when the
  app starts; the `LS_*` constants already carry it, so code keeps using them as before. Opening another list
  restarts the app (`listSettled`) rather than swapping state in place. Data from before the split is adopted
  by the list in use (`prepareListData`); only the `LISTS_KEPT` lists used most recently keep their data.
  Settings, the access code and the starter favourites (`LS_SEED`, once per TV, found by name in whatever list
  is first) are per TV, not per list. The backup carries every list's data and still never the address.
  Never store a new per-list thing under a bare key: add its base to `LIST_KEYS`.
  The provider's new address (same login), or another account on the same server, is a list new to the TV with the same
  numbers: it starts with a copy of what the user has in the one in use (`carryOver`, 3.19.2). Another provider starts from nothing.
- **What the user did follows the title (`moveMarks`, `vodStores`, `liveStores`, 3.19.2):** a title with one version has the key of its
  entry (`m123`), with several a key made of the name (`Mnduna`, `Mnduna|2021`), so the key changes when the provider adds or takes away
  a version. `groupVod` finds what is kept under keys that are gone and where the title is now, `applyVod` moves it;
  `rebuildLive` does the same for channels (favourites, recent, reminders, last one, chosen quality; also when "Agrupar
  qualidades" is turned on or off). It moves, never copies: a copy left behind brought a removed favourite back at the next start.
  An entry taken out and put in again with another number is found by its name in the list that was in use (`data[kind].raw`), so
  that list must still be there when the new one is put together.
  **Anything new kept by the key of a title goes in `vodStores`** (or `moveChannels`), and in `tests/ui/regroup.js`.
- **The list comes from the owner's portal (`remote/`, `remote*` and `live*` functions in `app.js`; 3.7.0):**
  no `config.js`, no place on the TV to type an address. With no list the app shows only the pairing screen
  (the `#setup` layer): a QR code and a short code. Design, security and protocol: `remote/README.md`.
  - The TV's identity (`LS_REMOTE`, v2: id, token, ECDH private key as JWK) is per TV and never in a backup.
    **The QR code holds nothing secret** (id, token hash, public key); the key is agreed with the portal
    (ECDH + HKDF). Keep it that way: never put the token or the private key in anything shown or sent,
    except the token in `Authorization` and in the live connection's subprotocol.
  - `remoteCheck()` runs at start, on coming back to the screen, hourly, on "Recarregar lista"
    (`remoteReload`) and when the live connection rings (`liveConnect`, `{"t":"check"}`). A different address
    is probed first (`remoteProbe`); then adopted (saved, app restarts) or held while something plays in full
    screen (`remoteAdopt`, `remote.pending`); a list that does not open is refused, remembered
    (`remote.failed`, until the next start) and reported. One whose server gave no answer, or an error of its own, is tried
    again by itself (`REMOTE_AGAIN`: 1 min, up to 15). Once a list is on screen the TV reports what it found
    (`remoteReportLoaded`: with films and series in, or after 90 s and again when they are), with the account's end date (`accountExp`; sent again by `remoteExpiryCheck`
    when the hourly re-read finds a new one, after a renewal).
  - `{"t":"reload"}` on the live connection (the portal's "Recarregar o app na TV", 3.8.0): `remoteRestart()`
    stops the video, writes the backup and restarts the app.
  - **Only an answer with `mugar: 1` and status 404 marks the TV unpaired**; any other answer is "offline" and
    changes nothing. Two 401s with `mugar: 1` make a new identity. The list on screen is kept in every case.
  - Every request to the server goes to a fixed path (`/api/device/check`, `/status`): ids in the body.
  - Opened from a web server (the tests) the app talks only to `window.MUGAR_TEST_REMOTE` (a local address),
    never to `REMOTE_URL`. A test opens a list with `?url=`: the test server hands it to the page as
    `window.MUGAR_TEST_LIST` (`testList()`), never read from the page address by the app (CodeQL alert #12).
  - The clean start of 3.7.1 (it erased everything once per TV) was removed in 3.9.4: nothing in the app may
    erase what the user saved.
  - TVs reach the portal only by pairing (`tv/note` removed in 3.7.1; schema step 3 dropped notes and TVs
    paired the old way).
  - Server rules (`remote/src/worker.js`): changes that touch several rows are one `db.batch` with conditions
    (never two requests); the schema changes only by adding a step at the end of `STEPS`; every id and blob is
    checked by shape; owner endpoints send no CORS headers; device endpoints answer `mugar: 1`.
  - Portal rules (`remote/public/`): all secrets handled in the browser; ids never in URLs (CodeQL's
    `js/client-side-request-forgery`); fields at 16 px or more (phones zoom in below that); text only through
    `textContent`; no inline script or style (strict CSP).
  - Portal layout (chosen by the owner, 24 Dec 2026; described in `remote/README.md`): TVs before lists
    everywhere; no gear and no "Conta" entry, the owner's name opens that menu; "Remover" and "Apagar" only in
    a card's "⋯" menu; Cancel at the left and the main action at the right in every window. Colours: purple
    surfaces, lime for main buttons and focus, green only for on / in sync, amber only for attention (under 45
    days, waiting, errors), red only for what deletes and an ended list. A reminder that a newer app exists is
    not shown: the server does not know the newest version. Questions go through `ask()`, menus through
    `openMenu()` (placed by script, never cut by an edge), cards through `place()` (only what changed is drawn
    again, with the focus kept). The saved address is never shown: `masked()` gives the server only; a list is
    renamed without it (`showUrl`, `formReady`).
  - Tests: `npm run test:remote` (server + portal), `npm run shots:portal` (pictures at four widths; look at
    them after any change to the page) and `tests/ui/remote-tv.js` (TV + portal + server), both
    in Cloudflare's runtime through `wrangler dev` (`remote/test/dev.mjs`).
  - After changing `remote/`, the owner redeploys with `npx wrangler deploy` (he runs it). After creating the
    account, `SETUP_CODE` should be deleted (`npx wrangler secret delete SETUP_CODE`).
- **Playback speed is not possible on this TV (tested 19 December 2026, do not build it):** AVPlay `setSpeed`
  only takes whole numbers and is trick play by seeking. A web `<video>` with `playbackRate` was tried on the TV
  with a temporary test (3.4.42, removed in 3.4.43): sound only at 1x (silent at 0.5x, 1.5x and 3x), and the real
  speed was wrong (1.5x asked ran at 0.77x, 3x at 1.53x, even 1x at 0.87x).
- **Closing the title page (`closeDetail` → `closeShow`)** stops its timers (`similar`, `epPics`) and empties rows,
  pills, cards and `epPics`. Anything new the page starts must be stopped there too.
- **A boolean passed to `classList.toggle` must be a real boolean**
  (`!!value`): `undefined` makes it flip instead of turning off.
- **Genres (`genreNames`):** nothing is translated (owner's decision). When the provider sends English names, the
  Portuguese names of the title's own categories stand in for them, only those that are a genre (never Legendados,
  Lançamentos or a studio); with none, the English ones stay.
- **Home banner line (`#hero-meta`):** year, length and rating as small
  chips (`.hm-chip`, rating with a comma), then up to three genres and
  the category as plain text, without repeats. While it waits:
  `HERO_SKELETON` (three chips and a bar).
- **Limits of what is remembered (`KEEP`, `EP_PARTS`):** 800 titles with a
  stopping point (films and series each), 600 series with watched
  episodes, 2,800 watched films; the oldest go first. Stopping points per
  series stay at 30: the progress file is rewritten whole every 5 s
  during playback, so its size (worst case under 1 MB) must not grow.
- **One check mark:** every tick in the app is `ic('check')` (the drawn
  icon). Never the "✓" character: it looks different on the TV's font.
- **Notices (`toast`)** never end with a full stop: `toast()` strips one;
  "…" stays for something in progress.
- **Addresses from the provider** (cover, logo) go into `img.src` only
  through `webUrl` (http, https, site path or `data:image/`). The test
  server (`tests/ui/server.js`) listens on localhost only and never
  serves a file outside `app/`.
- **Scanner findings (CodeQL and the like):** before fixing, answer
  three questions for the owner: does it need fixing, can it be fixed
  here, does it make sense. "Client-side request forgery" on the list
  address is by design (the app exists to fetch the address its owner
  typed): dismiss it on GitHub, do not "fix" it.
  The full review runs CodeQL itself (steps in `REVIEW.md`); the two
  `xss-through-dom` results on image addresses are known false positives.
- **Single version:** a title with one version says what it is in the tags under its name (`versionTags`: DUB, LEG,
  FHD...) and has no "Versões" button.
- **OK over a film or episode** with the bar hidden pauses and shows the
  bar; Down shows the bar without pausing. A channel just shows the bar.
- **Versions of a title:** `setVodVariant` calls `loadDetailInfo(true)`.
  It is the same work, so nothing on the page is cleared: `fillDetail`
  merges the new answer over what is shown, takes only the file fields
  strictly from the new version, and leaves pictures and similar titles
  alone. A series keeps its rows, dimmed (`#show.swap`), until the
  episodes of the other version arrive.
- **Routes:** `ui.detailTrail` holds the title pages opened one from
  another. Use `openDetailFrom(item)` for that (never `openDetail(item,
  true)` directly); `goBack` calls `backDetail` first; `closeDetail`
  and a fresh `openDetail(item)` clear the trail.
- **Title page (`#show`, section "page of a film or a series" of `app.js`; 3.10.0 for series, from the owner's
  specification and mockups; 3.11.0 for films, at his request, 24 Dec 2026).** One page for both: `#show.film` marks a
  film, `isSeries()` tells them apart. There is no other film page: never bring one back.
  - **Hero (owner's layout, 24 Dec 2026, 3.12.0):** the poster stands on the left, from the top of the page to the end
    of the buttons (`--pw`, `--ph`, `--pg`: width, height and gap, set per kind, size and `.slim`); all the text is one
    column beside it. The favourite is only a star beside the title (`#sh-fav`): Up from the buttons, never in their row.
    The wide picture is large and far to the right, partly off the screen, so its middle stands clear of the text; the
    dark layer behind the text is what keeps it readable over a bright picture: look at it with one before changing it.
    A title with no poster shows its initials there.
  - **A film** (`renderFilm`) has two tabs, "Detalhes" (open at first) and "Relacionados". With no episodes to list,
    the whole hero stays above the details, with a larger poster and synopsis (`.long` = smaller text before cutting)
    and up to five buttons: watch / go on, from the start, watched, versions, trailer. `.slim` = small poster, no
    synopsis and no buttons (Relacionados; Detalhes of a series). The card drops its last groups if they do not fit.
  - **The page never scrolls.** Hero, three tabs (`showTab`: `eps`, `info`, `rel`), one pane. Every block of the
    hero has a fixed height: a season with other texts moves nothing. **Tabs open with OK**, like the top bar.
  - **Main button (`nextToWatch`, owner's rule):** it goes on after the **furthest** episode watched,
    whatever was marked last (10 watched, then 1 marked: 11). An episode stopped halfway comes first when it is
    beyond that one or was played after the last mark. Specials do not count as the furthest. The button always names the episode it opens.
    Watched marks are kept by episode id, and another version of the series has other ids: with none of its episodes watched, the
    button goes on from the season and number where the other version stopped (3.19.2); the marks themselves stay with the ids.
    In a series it has a least width (its text changes when the episodes arrive); in a film it is as wide as its text.
  - **Seasons:** the hero follows the season when the provider sends its text or cover (`renderShowSeasonText`,
    line "Temporada 2 · 2022"); the picture on screen stays until the next one is ready (`setShowPoster`), and the
    neighbours' covers are fetched ahead. The poster is the season's cover when it has one, else the series'. Specials (season 0) come last and are not counted. OK on a pill opens the season
    with the cursor on its first episode not watched. From 5 seasons on (`SEASON_PILLS`), "Todas as temporadas" and OK
    on the open season show the side sheet (`openSide('seasons')`). While the row of pills goes on
    to a side, that end fades out over a pill cut in half and the chosen one stands whole, clear of the fade
    (`pillSnap`, a CSS mask; owner's request). Versions use
    the same sheet: the button says only "Versões"; the line under the title lists all of them with the one in use
    filled (`renderShowVersions`; owner's request: tags of all versions together read as the one in use).
  - **The list of episodes slides (`epFirst`, 3.17.0; owner's request, 29 Dec 2026, after the rows of covers):** the cursor keeps
    the second place, one episode before it in view; only at the start and at the end of the season does it walk. Rows are
    always whole there, so nothing fades. `drawEps` slides on a step only (0.22 s; 0.1 s held); a season opened, a mark or
    coming back from the video does not. Test: `episode-slide`.
  - **Episode rows (`drawEps`, `showEp`, `EP_ROWS`):** absolutely placed; one row (`d.at`) is tall. Only the rows on
    screen and one beyond each edge exist, whatever the length of the season; moving changes two rows, scrolling
    moves the inner box. 3 rows, 4 at the reduced size, 3 at the enlarged. `epParts` gives the pieces of a row and
    `epRowPatch` writes only the ones that changed (a marked episode keeps its picture). Never focus a row
    with `el.focus()`: use `showEp(index, true)`; inside `#show`, `focusEl` never lets the browser scroll.
  - **Pictures:** asked 140 ms after the cursor rests, only for the rows drawn; 40 kept decoded (`epPics`). No
    picture: gradient and initials (`initials`), never a cross. With "Esconder spoilers" (`settings.hideEpImages`)
    neither picture nor synopsis of an episode not watched, also on the end card.
  - **Detalhes:** the synopsis on its own and, under it, a card (`renderShowFacts`): three facts side by side, then one
    line per group with its label in amber and names as pills, lines between them; only whole pills, on one line. The
    wide picture steps back behind it (`.calm`). Date and time stand at the top right, as on the other screens.
  - **A field nobody sent is not there** (no "sem sinopse"). `cleanEpisodeTitle` drops "Série - S01E02 -".
  - **Hold OK** marks an episode, or a whole season on its pill or card. **Back** from an episode goes to its season,
    from there leaves. Back from the player lands on the episode that was playing (`showAfterPlayer`).
  - **Over the video** the same rows in their small form (`.ep.mini`) and the same season cards.
  - Colours: amber = cursor and action, violet = chosen, green (`--ok`) = watched / new.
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
  (`sliced`, `mapSliced`) or go through the index.
- Provider-side HLS segmenting tends to stall on high-bitrate channels;
  MPEG-TS is stable, which is why it is the default.
- The guide is only available per channel (`get_short_epg`), so there is no
  global programme search.

## Tests

- `npm run check` (lint, parser tests, dependency audit) on every change.
- `npm run test:ui` runs the UI tests in `tests/ui/` (mock provider + fake
  AVPlay). When behaviour changes, update or add a script. `hostile`
  (provider markup), `layout` (text overflow at every size) and `cache`
  guard things that are easy to break without noticing.
- `npm run perf` before and after anything that touches loading or lists (`OLD_TV=2020`: in the oldest TV's engine).
- `npm run test:update` before a version that changes what is stored, or how: nothing the user saved may be lost.
- `npm run test:keys` after a new screen, list or layer: random keys all over the app, in the engine of a TV with `OLD_TV`, over a
  bad line with `BAD_NET=1`. Its rules are in `check` (`tests/keys/random.js`): a new list or layer goes there too.
- **Full review:** when asked for a full review, follow `REVIEW.md` step by
  step and finish by updating it.
- Those tests prove nothing about the real TV. Do not claim something works
  on the TV before it has been confirmed on a real device.

## Open items

- Trailer: launch mode 1 (payload `{"values":"v=ID"}`) is the one confirmed on a real TV.
- Deferred: manual ordering of favourites, profiles, in-app trailer.
- Later, not now: TMDB data. The key is the owner's (never ask to see it) and cannot live in `config.js`, which the app no
  longer reads: the portal would have to carry it.
- Decided against (29 Dec 2026, do not propose again): sleep timer, "Ainda está assistindo?", rows by rating / length / "porque
  você assistiu", learned skip of openings, simple mode, quality cap, subtitle size. The automatic preview (channel opened by
  resting on it) was removed at his request: OK opens it.
- Confirmed by the owner on the 2021 TV (23 Dec 2026, 3.9.6): favourites
  come back by themselves after a reinstall (`documents` survives it) and
  the live preview shows its picture. "Last seen" in the portal is right when
  a TV leaves with Home (24 Dec 2026).
- Confirmed by the owner on both TVs (28 Dec 2026, 3.12.3): the new pages, the cards and the arrows of the channel list.
- Not to be raised again (his decision): the backup to a USB stick will not be tested on a TV.
- Confirmed on the 2024 TV (28 Dec 2026): the next-episode card comes at the learned point (3.13.0).
- Confirmed by the owner (29 Dec 2026): the rows of covers slide with no stutter (3.16).
- Confirmed by the owner on the 2024 TV (30 Dec 2026): everything of 3.17 to 3.18.1 (the update that keeps favourites, the guide of the
  favourites, the lists that slide, back to the first item, new episodes, held keys).
- Confirmed by the owner on the 2021 TV (30 Dec 2026): 3.19.0, updated straight from 3.12.3, and the red dot of 3.19.1.
- Confirmed by the owner on the 2020 TV (30 Dec 2026, its first install, 3.19.4): "tudo funcionou perfeitamente". Paired, opened with his
  list and then changed to one of its own from the portal. To him it feels faster than the other two.
- Not on the 2024 and 2021 TVs yet, as far as he has said: 3.19.2 to 3.19.4.
