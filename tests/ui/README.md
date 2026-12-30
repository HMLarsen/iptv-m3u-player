# UI tests

Each script opens the app in headless Chromium against a **mock provider**
(`server.js`, a fake Xtream Codes API) and a **fake AVPlay** (`avmock.js`),
and drives it the way the remote control would.

They never touch your list: the app is opened with the mock's address in `?url=` (the test server
passes it to the page as `window.MUGAR_TEST_LIST`; the app never reads it from the address) and
the scripts point at the mock provider (`teste` / `segredo`). `remote-tv` starts its own copy of the remote
server on this machine (`remote/test/dev.mjs`); the app is told about it before it starts
(`window.MUGAR_TEST_REMOTE`) and never talks to the real one.

A script must not trigger a page reload from inside `page.evaluate()` and wait on it there: on a slower
machine (CI) the reload destroys the context while the call is still running. Start it from a timer
(`setTimeout(() => ..., 0)`) and wait for the navigation outside.

After opening the page a script waits for the lists (`waitForFunction(() => data.movies.loaded && data.series.loaded)`),
never for a fixed time: on GitHub's machine the channels once came later than the one or two seconds some scripts
gave them, and what followed worked on an empty list (30 Dec 2026).

```bash
npm install                      # once (installs Playwright)
npx playwright install chromium  # once
npm run test:ui                  # everything
node tests/ui/run.js search reminders   # only some scripts
VERBOSE=1 npm run test:ui        # print what each script observed
OLD_TV=2024 npm run test:ui      # the same scripts in the 2024 TV's engine (needs xvfb-run on Linux)
OLD_TV=2021 npm run test:ui      # in the 2021 TV's
OLD_TV=2020 npm run test:ui      # and in the 2020 TV's
CLOCK=2026-12-31T23:59:45 npm run test:ui   # every script begins at that moment: the turn of the year, minute 24 of an hour...
```

A script fails when the page throws, when the fake AVPlay is called in the
wrong state, or when the app records an internal error. Screenshots go to
`tests/ui/out/` (git-ignored).

| Script | Covers |
|---|---|
| `per-list` | favourites, progress and recent channels kept apart per list; old data adopted by the list in use; backup of every list; only the most recent lists kept; changing list restarts the app; the provider's new address starts with what the user had |
| `remote-tv` | the TV app with the portal and the server in Cloudflare's runtime (needs Wrangler, installed by `npm ci`): only the code on a TV with no list (read back module by module), pairing heard at once, a list that does not open refused and reported, a good one adopted, a change held during a film, stray answers never unpairing, the server going away and back, removal and re-pairing with the same code, two TVs on one list, the identity never in a backup, a refused token making a new identity, the account's end date on the portal, "Recarregar o app na TV" restarting the app and bringing it back online |
| `bad-network` | answers that stop half way, are cut, slow, empty or refused: nothing waits for ever, what is on screen stays, what did not come is asked for again; the M3U file only without the API |
| `regroup` | a version, a quality or another title of the same name comes in or goes away, or an entry is put in again with another number: favourites, stopping points, watched marks, chosen versions, recent channels and reminders stay with their title; the same over random catalogues; another version of a series goes on from the same place |
| `cache` | disk cache format, no parse or write when the provider answers the same, old and damaged records, a store that never answers |
| `hostile` | a provider that sends markup in every text field: nothing is rendered as HTML or run |
| `layout` | every screen at the three interface sizes: text leaving its box or overlapping its neighbour, with the old `<button>` default the TV browser uses |
| `windowed-lists` | virtual lists in the grid and the channel list (down, up, jump) |
| `fullscreen` | previous channel, channel strip, auto-retry time limit |
| `failures-and-fullscreen` | subtitled variants, open timeout, failure state in fullscreen |
| `reconnect` | dropped channel coming back, stall detection, cancellation |
| `single-connection` | fast channel changes open one connection; catalogue revalidation |
| `search` | unified search (channels, movies, series) and search by programme |
| `row-slide` | rows of covers at the three sizes, in "Início" and in the search: the cursor's place, the start, the end, the way back, short rows, the arrow held, fades only over cut covers, a title that leaves, when it slides |
| `episode-slide` | the list of episodes at the three sizes: the cursor's place, the start, the end, the way back, the arrow held, no jump in the middle of a step, a mark and another season that must not slide, short seasons |
| `list-slide` | lists that slide by a step, at the three sizes: rows of "Início", covers of a category, channels, search, seasons, guide (channels and hours): from where they were, never back, held, a step on top of another, no slide on a jump, nothing left behind; and the way back to the first item in the guide and in the episodes (stop and notice, another press, held key, short season); a list left in the middle of a slide leaves nothing going. `GLIDE = 0` turns the slide off in a script that measures places |
| `guide` | guide of the favourites: loaded before it opens and nothing asked twice, layout at the three sizes, arrows, preview, full screen and back, reminders, a favourite that leaves, time going by, empty, provider down, one connection only, the red dot of the channel that is on |
| `your-lists` | a title taken out of "Continuar" (three answers, only its cover goes, stopping point kept, back when watched), and "Episódios novos das suas séries" (who is asked about, once, its place, when it leaves) |
| `odd-lists` | odd entries and names in every answer, clean names and years, the login of an M3U list in no copy or screen, a channel that keeps falling and a film that never opens stop trying |
| `watch-later` | "Assistir depois": the choice when holding OK on a cover (favourites selected, as before; taking out selected inside the list), the marker on the title page, its place and order, only one cover touched, leaving by itself once watched, search, channels unchanged, limits, backup, three sizes |
| `search-rows` | the results of every search at the three sizes, press by press: whole rows (covers and names), nothing left empty under them, moving only when the chosen one is not whole on the screen and then sliding, the fourth row, channels found by their programme from a new row under their own heading, down to the last result with a bounded number of cards, the page itself never scrolled, a list that arrives meanwhile |
| `search-side` | the left side of the search with real keys: actions drawn and named, numbers apart, moving between the groups; suggestions (grouping, one of each kind, nothing written again, choosing one, back to where the results were reached from); capitals, accents and hyphens; last searches (kept, scoped, removed, capped, in the backup); the column whole at the three sizes in the four searches |
| `reminders` | creating, firing, accepting and dismissing reminders; the card's two buttons (Left/Right choose, "Cancelar" only dismisses, a new card starts on "Assistir"); each answer removes only its card; the chip (2 min, 1 min, started, red); a long title wrapping inside the 900 px limit; 12 cards on a transparent column that shows whole cards only and follows the selection; the sound (one short-lived audio context per arrival, none with "Desligado") |
| `vod-rows` | films and series at the three sizes: banner always on top, one whole row under it (two at the reduced size) in "Início" and in a category, banner follows the selection, arrows on the heading line; lists follow the user: favourite from the search / title page / hold OK, favourite removed, watched with the "Vistos" filter, "Continuar assistindo", channel favourited in full screen; nothing blinks: elements are marked before each change and only the covers, rows, categories and channels that enter or leave may be created or removed (also a random run of 180 changes compared with a page drawn from nothing, and the hourly channel list); covers without a name, the name on a cover with no picture, the synopsis reaching its end at the three sizes; the same rule for search results while typing |
| `series-page` | the page of a series with real keys, at the three sizes: which episode the main button opens (after the last watched, halfway, next season, all watched), the way through buttons, tabs, seasons and episodes and back, details and similar titles, the hero following the season, new-episode tags, holding OK on an episode and a season (a season writes the history once), 40 episodes and 13 seasons (whole rows and pills at every step, few elements), the side sheet, a list with only names, spoilers hidden, another version, waiting and failing, no picture asked for while passing by, nothing left after closing |
| `end-cards` | the card over the last seconds: next episode, next season, end of the series, end of a film; the time learned for each season (what teaches it, the last answer wins, refused twice, never changing the episode by itself); the picture asked for before the card, and no place for one that is missing or broken; countdown, stopped by an arrow, Back, the video ending with the card up (connection closed, nothing starts), leaving the app meanwhile, one connection, the card whole at the three sizes |
| `titles-and-filters` | grid filters, film page (button order, main button as wide as its text, versions, card of details), similar titles |
| `skeleton` | cover placeholders, title page placeholders (shaped chips, facts and pills; heading and covers of the similar row) with a slow and a failing provider, nothing animated |
| `remote-keys` | privilege present, keys asked one by one, play/pause, forward/back, next/previous, channel up/down; a held key on a TV that marks its repeats and on one that does not (one pause, one episode, one stream, never back to the start of a list); removing a favourite asks first ("Não" on the left, removal selected) |
| `scroll-marks` | channels and programmes over the video (whole rows, arrows, three sizes); the channel list after a reminder answered over a channel or a film; arrows on channels, film grid, categories and settings (start, middle, end, short list) at two sizes; category rows never cut and filling the column; last item needs two separate presses to go back to the top; notices without full stop; no gradient strip at button edges; removed imgur logo hidden in fullscreen; Up / Down at the edge of the fullscreen bar close it; provider data lists the episode fields without addresses; home banner picture; series sampler; limits of what the app remembers |
| `routes` | Back retraces title pages opened from similar titles, also after playing and from the search |
| `top-bar` | the top bar opens a section only with OK: passing over it opens nothing and stops no preview; Down and Up go to the open section |
| `vod-fullscreen` | film and episode in fullscreen at the three sizes: name and clock, menu fits, episode list, About panel |
| `extras` | recent channels, watched films, new marks, backup and restore (two copies in turns, a write cut short, unreadable copies, an empty app, a reinstall with no list) |
| `settings-card` | settings sections, explained card at the three sizes, reminder actions |
| `history` | closed stream reconnects in the same quality; other failures change quality; history table |
| `settings` | measured resolution, error history, access code change, screen saver |
| `marquee` | sliding text for single-line labels |
| `soak` | repeated heavy use while watching memory and DOM size; fails when they grow after the first round (`ROUNDS=20`: a night of use), or when something goes on being drawn once the app is left alone (`tests/old/rest.js`) |

What these tests **cannot** prove: the behaviour of the real TV player, of a
real provider, or performance on the device.

Load and memory measurements with a provider-sized catalogue are separate:
`npm run perf` (see `tests/perf/load.js`). So is the rehearsal of an update, `npm run test:update` (`tests/update/`): each
older version comes out of git, gets a user's data, is "uninstalled" like the TV tool does, and today's app must find
everything in the copies. And so are the random keys, `npm run test:keys` (`tests/keys/`): bursts of keys all over the app while
lists change, reminders come and streams fall, with the rules checked after each one (`SEED`, `BURSTS`, `OLD_TV`, `BAD_NET=1`).

## The engines of the three TVs (`tests/old/`)

`npm run test:old` runs the screen sweep (`tests/sweep/screens.js`) at the three interface sizes in four engines:
Chromium 108, of the 2024 Samsung TVs (Electron 22), Chromium 76, of the 2021 ones (Electron 6), Chromium 69, of the 2020
ones (Electron 4), all driven by puppeteer-core 1.17 and installed on first use into `tests/old/.engine/<year>`, not project
dependencies, and today's Chromium. `TVS=2020` does only one of the TVs. It compares every
pair pixel by pixel and fails on a screen that differs by 6% or more; the side-by-side pictures (the TV's on the
left) are in `tests/old/out/`. Text is drawn slightly differently by the engines, so a few percent is
normal; a layout defect moves whole blocks. On Linux it needs `xvfb-run`.

During each sweep `gaps.js` also measures the space between the items of every flex container and fails on one that
is missing: a few pixels that the comparison lets through. It fails too on a row squeezed below its own content (engines
before Chromium 72). The sweep uses the three sizes before it photographs one, so what a size leaves behind shows. Its page and
its server share a clock that always starts at 20:10 of 29 December 2026: the guide and the progress of the programmes are the
same in every engine, whenever each one has its turn.

`marks.js` notes where the small things drawn over the lists are (the arrows that say there is more, the faded ends of a
row, notices, reminder cards), and `compare.js` looks for them in the pictures: an engine can have one in the page and
leave it out of the picture, and it is far too small to move the percentage. Each one missing is a `MARK` line and a failure.

`boxes.js` notes the place and the size of everything that is drawn or has the cursor, about 12,000 boxes per size, and
`compare.js` puts them side by side: a `BOX` line is an element that stands more than a few pixels away, has another size, is
only in one of the pages, or has the cursor only in one (`CLOCK` in `compare.js`: what moves with the clock, left out). A text may
take one line more in one engine, which depends on the fonts of the machine. The edge of what has the cursor must be in both
pictures too, like the marks.

`rest.js` counts how many times the page is drawn with nothing going on (the soak and the random keys use it, in any engine).

Pictures show how a screen looks, not how it behaves. `OLD_TV=2021 npm run test:ui` (or `2020`, `2024`) runs the UI scripts above in the
same engine: `tests/old/as-playwright.js` stands in for Playwright. In `remote-tv` the TVs are that engine and the
phone is today's browser: an older TV is paired for real, with the portal and the server. Both are part of the full review.
