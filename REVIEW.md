# Full review

A complete pass over the app. To run it, open the project with the assistant
and say:

> Run the full review in REVIEW.md.

The assistant then follows this file from top to bottom. It is the owner's
standing request, kept here so it can be repeated at any time.

## The request

Review the whole app and improve whatever is found, with these priorities:

1. **Loading and robustness.** Rewrite parts when that makes loading faster
   or the app more robust. It must run for many hours without being
   restarted and must never freeze.
2. **Processing and memory.** Use less of both while keeping every feature.
3. **Libraries and tools up to date, with zero findings** in static
   analysis (SAST) and in dependency analysis (SCA).
4. **Modern techniques**, in line with the latest Tizen versions and still
   compatible with the owner's TV.

At the end: update the documentation and `CLAUDE.md`, and update this file.

## Fixed constraints

Everything under "Rules that do not change" and "Critical: one stream
connection at a time" in `CLAUDE.md` applies. In particular:

- Never ask for, read or print the list URL or any password; never open
  `app/js/config.js`, `app/Debug/`, `app/.tizen-rds/` or a `.wgt`.
- Every feature keeps working. A rewrite needs a measured reason and must
  leave the tests passing.
- **An update never loses what the user saved** (owner's rule, 23 December 2026). `tests/ui/extras.js` covers the copy
  and the reinstall; any new thing the user can save must be in the copy and in that test.
- **A list on screen never blinks** (owner's rule, 23 December 2026: "this cannot happen again"). When an
  item enters or leaves a list, only that item is created or removed; the rest of the list, the categories and
  the banner keep the same elements and pictures. See step 9.
- The interface stays polished: light transitions only, fixed-row lists,
  line icons, Brazilian Portuguese text.
- The owner builds and installs on the TV. Nothing is "working on the TV"
  until the owner confirms it there.

## Procedure

1. **Baseline.** Look at the last runs on GitHub (`gh run list`): red there is the first thing to explain. Run `npm run check`, `npm run test:ui`, `npm run test:remote`,
   `npm run test:update` (an update from older versions) and `npm run perf`, also with `OLD_TV=2020`, and keep the numbers. Read `CLAUDE.md` and the "Last review" section
   below.
2. **Platform: three TVs.** The app must work perfectly on all of them (see
   `CLAUDE.md`, "Three TVs"): the owner's 2024 TV (Tizen 8.0, Chromium 108),
   his mother's 2021 TV (Tizen 6.0, Chromium 76) and his sister's 2020 TV
   (Tizen 5.5, Chromium 69). Look up the current
   Samsung TV web engine table (Tizen version → Chromium version). Use
   Chromium 108 features with a fallback for 76 and 69 where needed
   (`app/js/compat.js`, `app/css/old.css`, `npm run build:old`); lint parses
   the app as ES2019 and blocks the usual newer built-ins, and
   `npm run check:features` looks every name up in MDN's data (update the versions at its top). Run
   `npm run test:old` (every screen in the engine of each TV and in today's, at the three interface
   sizes) and look at every side-by-side picture it writes, and `OLD_TV=2024 npm run test:ui`, the same with `2021` and
   with `2020` (the UI scripts in Chromium 108, 76 and 69). Check `config.xml`
   (privileges, content security policy) and `tizen_web_project.yaml`.
3. **Measure before changing.** Profile start-up (cold and from cache), the
   first visit to each tab, list scrolling, search and the hourly refresh
   with the bulk catalogue (`npm run perf`, and a CPU profile where a
   number looks high). Look for: long tasks, work repeated on every start,
   anything fetched or parsed that is then thrown away, memory that grows
   in `tests/ui/soak.js` (`ROUNDS=20 OLD_TV=2020` for a night of use on the oldest TV), and **anything still drawn with the app
   left alone** (`tests/old/rest.js`, at the end of the soak and all along the random keys): it wastes the TV hour after hour, and
   neither the pictures nor the memory show it.
   What follows the clock is tried at other times too: `CLOCK=2026-12-31T23:59:45 OLD_TV=2020 npm run test:ui` (over midnight, with
   the year of the day), and `guide reminders list-slide` at a few minutes of the hour, 24 and 54 among them.
   Then **random keys** (`npm run test:keys`, a few minutes each): several seeds in the engine of each TV, and some with
   `BAD_NET=1`, where the provider's answers stop half way, are cut, late or refused. It presses keys all over the app while
   lists change, reminders come and streams fall, and says which rule was broken, where, and by which keys.
4. **Improve**, biggest measured cost first. Re-measure after each change
   and keep only what the numbers support.
5. **Security (SAST).** `npm run lint` with zero findings. Read every new
   or changed place that builds markup: provider data must pass
   `escapeHtml`, and markup is written only through `setHtml` / `addHtml`.
   Extend `tests/ui/hostile.js` to any new screen. Then run CodeQL, the scanner GitHub runs on
   every push, in the review workspace (the owner approved this on 17 December
   2026; never on his PC):
   - get `codeql-bundle-linux64.tar.gz` from the latest release of
     `github/codeql-action` (about 700 MB) and unpack it outside the project;
   - copy `app/` (never `config.js`), `tests/`, `package.json` and `remote/` (without `node_modules`,
     `.wrangler` or `test/out`) to a folder;
   - `codeql database create db --language=javascript-typescript --source-root=<folder>`
   - `codeql database analyze db codeql/javascript-queries:codeql-suites/javascript-security-extended.qls --format=sarif-latest --output=out.sarif`
     (the suite `.github/workflows/codeql.yml` asks for).
   Two results are known and expected (see "Last review"). For anything
   else answer the owner's three questions before touching code: does it
   need fixing, can it be fixed here, does it make sense. Re-scan after a fix:
   a fix that the scan does not confirm is not done.
6. **Dependencies (SCA).** `npm outdated` (Wrangler included), update, `npm run audit` with zero
   vulnerabilities, regenerate `package-lock.json`. Bump `compatibility_date` in `remote/wrangler.toml`
   when Wrangler moves on, and run `npm run test:remote` after. `overrides` in `package.json` holds a fixed version of a
   package that a tool still asks for in a bad one (`ws`, of Wrangler's local server, 30 Dec 2026): take out what the tool brings by itself.
   GitHub's own list (Security → Dependabot) can know hours before `npm audit`. Check the pinned
   hls.js version and recompute its integrity hash if it changes. Check
   the versions of the GitHub Actions in `.github/workflows/`.
7. **Layout.** At the **three interface sizes** (normal, reduced, enlarged), always, on the three
   engines: `tests/ui/layout.js`; look at a
   few of its screenshots.
8. **Screen sweep.** Run `npm run sweep 0`, `npm run sweep 1` and
   `npm run sweep 2` (normal, reduced, enlarged: all three, always). It
   photographs every screen and state into `tests/sweep/out/` (about 119
   shots per size); `OLD_TV=2024`, `2021` or `2020` does the same in that TV's engine, and
   `npm run test:old` compares them. Look at all of them, **those of the older engines too** (the percentage does not see
   something small that is missing; `marks.js` looks for the arrows, the faded ends and the notices, and for nothing else),
   a few at a time, as a user would on the TV, and note:
   - text cut, overlapping or misaligned; rows cut in half; empty boxes
     much larger than their content;
   - notices or panels covering controls;
   - anything private on screen (list address, login, access code);
   - labels that do not say what the thing does; states with no feedback
     (loading, empty, failed);
   - screens the script does not reach yet: add them to
     `tests/sweep/screens.js`.
   Fix what is clearly a defect, with a test where one fits, and list the
   rest for the owner to decide: design choices are his. The sweep uses
   the mock catalogue and a fake player in desktop Chromium, so it finds
   layout, wording and flow problems, not video or Tizen-only ones.
9. **No list blinks.** `tests/ui/vod-rows.js` must be green: it marks every element, changes something and fails if
   anything but the item that entered or left was created, removed or loaded again (favourite, watched, "Continuar
   assistindo", title page closed, channels, hourly list; films and series, "Início" and category, three sizes).
   Then look for what the test does not know yet:
   - `grep` every call of `renderCats`, `renderVod`, `renderVodGrid`, `renderRails`, `renderLiveList` and every
     `setHtml` on a list. Each one must be for new content (another category, section, search, filter, or a patch
     that returned false). A change of part of a list goes through `patchList`, `winPatch`, `patchRails`,
     `patchStrip` or `patchCats`.
   - any new list, or new thing the user can mark, gets a case in that test in the same change.
   - on the TV: favourite and unfavourite in "Início", in a category and in "Favoritos"; open and close a title page; go
     along a row of "Início" to its end and back, press by press and with the arrow held (`row-slide` checks the places,
     only the TV shows whether the slide is smooth); the same along a season (`episode-slide`); down the rows of "Início", a
     category, the channels and the guide, and sideways in the guide (`list-slide`); down the results of each search
     (`search-rows`). The 2020 TV is the slowest: judge it there.
10. **Remote server and portal.** Read `remote/README.md` and check each point of "Protection against
   outsiders" and "Data safety" against the code (`remote/src/worker.js`, `remote/public/portal.js`):
   - every owner endpoint needs a session; device endpoints need the TV's token; nothing readable without
     the password; ids never in URLs; bodies limited; every id and blob checked by shape;
   - wrong tries per address with growing locks; `SETUP_CODE` deleted on the real server (ask the owner);
   - changes that touch several rows in one `db.batch`, with conditions; new schema only as a new step;
   - the QR code holds nothing secret; only `mugar: 1` + 404 unpairs a TV; the TV keeps its list always;
   - the live connection: who may listen, the per-address and total limits;
   - `npm run test:remote` and `tests/ui/remote-tv.js` green, extended to anything new; look at the phone
     screenshots in `remote/test/out/` (320 px to 430 px): fields at 16 px or more, nothing sideways,
     buttons easy to tap, states with feedback (loading, empty, failed, live).
   - Cloudflare's free plan limits (Workers, Durable Objects, D1) still fit what the TVs use.
11. **Everything green:** `npm run check`, `npm run test:ui`, the same with `OLD_TV=2024`, `2021` and `2020`,
   `npm run test:remote`, `npm run test:old`, `npm run test:update`, `npm run test:keys`, `npm run perf`.
12. **Write up.** Update `README.md`, `CLAUDE.md`, `remote/README.md`, `tests/ui/README.md`, `SECURITY.md`
   and the section below. Bump `VERSION` (`app/js/app.js`), `version` (`app/config.xml`) and `package.json`.
   If `remote/` changed, remind the owner to run `npx wrangler deploy`.
   Tell the owner what changed, what was measured, what could not be
   verified, and what to check on the TV.

## Last review

**Full review of the whole app, 30 December 2026 (3.19.2 to 3.19.4),** from the first line to the last, hours before the first install on the 2020 TV. `app.js`,
the server and the portal were read again from beginning to end, and the app was then attacked in two ways it had never been:
a provider that stops in the middle of an answer, and random keys all over the app. What was found, each thing reproduced first:

- **An answer that stopped half way left the app waiting for ever.** Every request had a limit for its first part only. On a first
  start: "Conectando ao provedor…" for 100 s, then an empty screen for good. Films: empty for the whole session. The hourly refresh:
  never again. Now every request has a limit for each piece (`fetchT`), and **what did not come is asked for again by itself**: the
  list (`openAgain`), films and series (`vodAgain`), a new list from the portal whose server did not answer (it was refused for good), and
  a refresh that failed, in 5 minutes or as soon as the network is back (a TV that woke before its network showed the saved list for an hour).
  Reading the answers in pieces costs nothing: 105 ms against 104 for 6 MB in the 2020 engine. A slow list says how much has come.
- **"Recarregar lista" with the provider down** erased the list kept on the disk, asked for the whole M3U file, and put the pairing
  screen over everything. Now it only says so, and nothing is lost. An empty answer no longer replaces a good list.
- **What the user did was lost when the provider touched the versions of a title** (`moveMarks`, test `regroup`): a film or a series that got a second version
  lost its watched marks; one that lost a version lost everything (favourite, stopping point, watched); a channel left with one quality
  was no longer a favourite; an entry put in again with another number took everything with it; and **a favourite taken out came back by
  itself at the next start**, because it was kept under two keys. With random catalogues refreshed 40 times, 7.5 % of the looks at a
  title found the wrong marks in 3.19.1 (714 of 9,510), and none now (0 of 76,000).
- **OK on one film could open another:** two films of the same name and year, each with two versions, had the same key.
- The version chosen of a title was not in the backup: after an update, a series with two versions could open in the other one, with
  its episodes as if never watched. It is per list and in the copy now. Leaving with Back twice writes the copy before closing.
- **When the provider moves to another address** (or gives another account on the same server) the list was a new one, with nothing of the
  user's. It starts with what he had now (`carryOver`).
- A section whose films had not come said "Esta lista não tem filmes" and showed zeros.
- **Random keys** (`npm run test:keys`, new): about 5,000 bursts of keys in the engines of the three TVs and in today's, at the three sizes,
  1,100 of them over a bad line: nothing stuck, nothing cut, the cursor never lost, one stream at most, nothing growing. The only trouble it met came
  from its own shortcuts, which no key can reach (a film opened with no page behind it left no cursor for four seconds; closed anyway).
- **The app left alone went on drawing 60 times a second (3.19.3):** found in a page of the 2020 engine forgotten open after the soak. An animation
  whose element goes away just as it begins is waited for for ever by the engines of 2020 and 2021. The guide of the favourites closed in the
  middle of a slide did it about once in 150 times, and it lasted until the app was closed, video in full screen included. Not in the 2024
  engine. Now `glide` cancels what did not end and the clock begins a tiny animation every 20 s, which frees the engine
  (`nudge`): 10 times out of 10 in 45 rounds. The soak and the random keys look at it now. In 3.19.4 that tiny animation is above everything:
  under the bar of the video it made the engine give the whole screen a layer of its own for a moment.
- **The clock:** 31 of the UI scripts in the 2020 engine over midnight of 31 December, and guide, reminders and slides at eight minutes of the
  hour (`CLOCK`, new, in `tests/ui/run.js`): nothing wrong in the app. Two checks of the tests themselves failed at certain times, minute 24
  and midnight, and are fixed.
- Checks: 39 UI scripts in today's engine and in the engine of each TV; 123 screens per size in the four engines, those of the 2020 engine
  looked at one by one at the three sizes; an update from eight older versions, uninstalled in between, with nothing lost; the server and the portal; opened from a file with the rules of the package, as on
  the TV, in the three engines; CodeQL with
  the two known results; no vulnerability in the dependencies, all at their latest version (`ws`, used only by Wrangler's local
  server, had one announced that evening: held at the fixed version until Wrangler brings it).
- Measured: the same times as before. In the 2020 engine, CPU six times slower: channels in 1.6 s, everything in 4.8 s the first time and 4.4 s from
  the disk, 32.1 MB at the end. 19 rounds of the soak in that engine: 848 nodes from the first to the last, 8.6 to 9.7 MB, flat at the end.
- **Not verified, needs the TVs:** everything on the 2020 one (its first install): picture in the preview and in full screen, 4K, sound, the
  certificate of the server, the slides. Left as it is: the watched episodes of a series are kept by the id of the episode, so
  another version of it (dubbed, subtitled) shows none of them watched. The main button now goes on from the same season and number.

**The channel that is on, in the guide of the favourites, 30 December 2026 (3.19.1),** at the owner's request, after he confirmed
3.19.0 on the 2021 TV (updated straight from 3.12.3). Only a purple background told it from the others, lost among the purple of the
programmes. It has the red dot of the list of channels now, and its name in white: his choice among four pictures (dot on the
logo, a label "AO VIVO", a red band). Test: `guide`.

**The results of the searches, 30 December 2026 (3.19.0),** at the owner's request, from photos of his TV, after he confirmed there
everything of 3.17 to 3.18.1.

- General search: going down a row moved the whole column up to the top and left up to 700 px empty under it. The covers now have the
  size that lets three rows stand whole at every interface size: nothing moves but the cursor. A fourth row comes in whole.
- The searches of channels, films and series cut the names of the first row and the covers of the last, and did not slide.
  They are windowed grids now, like the other long lists: whole rows, the slide, and down to the last result (it stopped at 120).
- **Found on the way, there since those searches exist:** at the enlarged size, going down in them scrolled the page itself by
  146 px: the top of the keyboard gone and a strip with nothing drawn at the bottom, in every engine. No picture had shown it
  because the sweep never went down there; it does now, and `gaps.js` fails when the page is not at its place. In the search of
  channels, the cards found by their programme were three times as wide as the others.
- "Tirar de Continuar" now takes a series out of "Episódios novos" too (his rule), and a watched mark given and taken back no longer
  leaves a series among the ones he follows.
- **The start could wait for ever for the disk cache.** Two scripts failed on GitHub because the channels came later than the fixed
  time they gave them (same errors with the provider made 2.6 s late here: the app was right, the scripts now wait for the lists).
  Looking for what could make a start late showed that a store that never answers left the app on its opening screen for good.
  It has a limit now (`STORE_WAIT`): 8 s, then the list comes from the provider (`cache`).
- Random keys, held and not, in the four searches, 3,900 runs of keys over the engines of the three TVs and today's, at the three
  sizes: the cursor always on the screen, no cover or name cut, never fewer than three whole rows in the general search.
- Time of a step in a search of one section: 13 ms in the 2020 engine here, the same as in the covers of a category and the channels.
- Tests: `search-rows` (every search, the three sizes, press by press), `your-lists`, `list-slide`.

**Full review on the three TVs, 29 and 30 December 2026 (3.18.1),** the night before the app was installed on the 2020 TV for the
first time and updated on the 2021 one, neither of them tried there first. So it looked for what only a real, older TV shows.

- **A held key.** The app trusted `event.repeat`, and some TVs never set it (another IPTV app met the same): holding an arrow
  would then count as many presses. `isHeld` finds out by itself. Found on the way: holding play/pause paused and went on again and
  again, and holding "next" opened one episode after another, each a new stream at the provider. Now one press is one.
- **An older TV paired for real.** `remote-tv` ran only in today's engine; now the TVs of that test are the 2021 and the 2020 engine
  too: pairing by the code, a wrong list refused, the server gone and back, removed and paired again, two TVs on one list. The app
  of 3.12.3 was also run against today's server: deploying first breaks no TV.
- **Opened from a file, as on the TV** (`file://`, any address allowed, the security policy of `config.xml`), in both old engines: keys,
  database, list and screens work and the policy refuses nothing of the app's.
- **Nothing newer than Chromium 69:** every name of the CSS and the scripts was looked up in MDN's data. Two were missing their
  fallback: `overflow-wrap: anywhere` (a very long word in a reminder or in a question was cut on the older TVs) and the `.gz` guide
  (written down as a limitation). `npm run check:features` now fails on the next one. Every Samsung call the app makes exists in Tizen 5.5.
- **Missing from the picture in the two older TVs, with the interface enlarged:** the arrow under the channel list and the faded
  right end of a row of covers standing at its start. They were in the page, at the right place, and the engine did not paint
  them (it misjudges, in a scaled page, what lies over a list with a layer of its own). Found by looking at all the pictures of
  the 2020 engine; the comparison had passed them. Now they have a layer too, and `marks.js` looks for each one in the pictures.
- **No cursor on the live preview in the two older TVs, at every size.** Right from the channels goes to the preview (OK there: full
  screen), but its frame had no width there, so nothing seemed to be selected. It had been so since the first version for the 2021
  TV. `boxes.js` now compares the place and the size of everything that is drawn, element by element, between the engines; it also
  found two spaces 14 and 12 pixels too wide (the name beside the star of a title, the notice under a reminder). All fixed.
- **The engine of the 2024 TV itself.** Until now today's Chromium stood in for it. Chromium 108 (Electron 22) now runs the UI
  scripts and the 345 screens like the two others, here and on GitHub. The page of these engines was also one pixel smaller than
  a TV's (1919x1079, a habit of Chromium on a screen of the window's size): enough to move the rows by ten pixels at the reduced
  size. It is now exactly 1920x1080, and a run stops if it is not. The sweeps also share one clock: two engines photographed on
  each side of a half hour drew two different guides, and the comparison failed for nothing.
- **An update from six older versions** (3.9.6 to 3.17.1), uninstalled in between as the tool does: nothing was lost. It is now
  `npm run test:update`.
- The held slide was turned off until the next start by three late frames, which reading the lists at the start could cause: now it
  tries again after ten minutes. The pairing screen opened its live connection twice.
- The sweep uses the three sizes before it photographs one: the defect of 3.18.0 in the 2020 engine came from changing size.
- **Measured:** 20 rounds of the soak in the 2020 engine: 8.5 to 9.6 MB, 843 nodes from the first to the last; what grows is the
  browser's own recording for the test (looked at in two heap snapshots). `npm run perf` in the 2020 engine, CPU six times
  slower: channels in 1.5 s, everything in 4.5 s, longest stretch without answering 74 ms, 31.9 MB at the end (19.7 MB in today's).
- Checks: 36 UI scripts in today's engine and in the engine of each TV, 115 screens per size in the four engines (no box out of
  place, every cursor and mark painted, largest difference 5.3 %, all of it text), the server and the portal, CodeQL, no
  vulnerability in the dependencies (`minimatch`, used by lint only, had one announced that night).
- **Not verified, needs the TVs:** everything of 3.17 and 3.18 on any of them; on the 2020 one also the picture in the preview,
  4K, sound, the certificate of the server and the copy after a reinstall.

**A third TV and lists that slide, 29 December 2026 (3.18.0).** The owner's sister gets the app too: Samsung QN50Q60TAGXZD, 2020,
Tizen 5.5, **Chromium 69** (Samsung's table), the oldest of the three. The tests now run that engine as well (Electron 4), here
and on GitHub: `OLD_TV=2020 npm run test:ui`, `npm run test:old`. **Never seen on the real TV yet.** Found in that engine, all fixed:

- a row (flex) inside a full column shrank below its own content, which later engines do not allow: after changing the
  interface size the search line of films and series was gone and the banner went up 68 px; the heading of the channel list lost its
  height after a reminder. Rows that need it are listed in `style.css` ("Rows inside a column keep their height") and
  `gaps.js` finds a new one. **The pictures had not shown it:** the sweep opens each size from the start; `vod-rows` and
  `scroll-marks` change it on the way.
- `sort()` may shuffle equal items there: replaced in `compat.js`, on such engines only (20,000 items: 22 ms instead of 14).
- a synopsis that is cut ends a few px short of its line (the empty space under the letters, by the font): nothing to see, the test allows it.

Lists that move by a step slide (`glide` in `CLAUDE.md`), at the owner's request, and the guide and the episodes go back to the
first item like the channels. Work per step with the CPU six times slower, before and now: key on a channel 11 and 20 ms, on a row of
covers 23 and 40 ms; with the arrow held, all the work of a step on the channels 63 and 94 ms. So a TV that cannot keep up stops
sliding while the arrow is held (`glideLate`). The times of `npm run perf` changed only there; 19.7 MB at the end.

- Checks: 36 UI scripts in today's engine, 35 in each of the two old ones, 339 screens of each old TV against today's (all within 6 %,
  the differences are text and the clock), CodeQL with the two known results.
- **To confirm on the three TVs:** the slides, pressed and held (the 2020 one first), and everything on the 2020 TV: picture in the
  preview, 4K, sound, the backup after a reinstall, pairing.

**Full review, 29 December 2026 (3.17.1),** of the whole app and of what was built the same day (3.17.0).

- Every line changed since 3.16.2 was read again. Found and fixed, all of them in the new code: from the 121st favourite on
  the guide stayed at "Carregando" for ever; a channel whose provider sends little guide was asked about again every ten
  minutes in the background; the guide could fail if opened before the first load; a channel renamed by the provider kept its
  old name there until the guide was reopened; "Episódios novos" kept a series for as long as the app stayed open; a channel
  given up and opened again by hand did not start its attempts over; on the portal each refused try still wrote to the
  database (Cloudflare enforces D1's daily limit since September 2026), now a locked address writes nothing.
- **An update was rehearsed for real:** 3.16.2 saved favourites, progress, watched marks, "Assistir depois", reminders and
  searches in a browser profile and the new version opened it. Everything was there, with the same keys and versions; the only
  difference is that films gained the year that was in their names. **Do this whenever `VOD_FORMAT` or a key changes.**
- The guide was tried with every way in and out: search over it, a channel chosen there, a reminder answered, another size,
  the hourly list, another app on screen, the picture following its box. Its pictures in the sweep no longer depend on the
  clock (one passed the 6 % by it). `hostile` now covers the guide, the question with three answers and the new episodes.
- **On the 2021 TV the guide was 20 px narrower than the page:** the margin that stands in for `gap` also reaches an absolutely
  placed box. The comparison only said 5 %, under its limit: **a new screen well above the others deserves a look at the pair.** `gaps.js` now looks for
  this too; no other box had it.
- Platform and dependencies: 2024 = M108, 2021 = M76 (newest 2026 = M130); everything at its latest version, hls.js 1.7.5, 0
  vulnerabilities. No style, id or function without use.
- Checks: 35 UI scripts in today's engine and 34 in Chromium 76, 113 screens per size in both engines, all looked at, server and
  portal, CodeQL with the two known results.

**Guide of the favourites and what an outside review found, 29 December 2026 (3.17.0).** Another AI reviewed the project; each of
its claims was reproduced before anything was changed, and the owner chose what to do (what he refused is in `CLAUDE.md`, "Open
items"). Confirmed and fixed, each with a test:

- One empty entry in the provider's answer, or a channel called "constructor", left the TV with no channels at all.
- A channel closed by the provider every few seconds was reopened for ever (40 falls, 41 opens); a film that never opened
  waited for ever.
- The login of an M3U list was in the backup file and on the diagnostics screen (never on an Xtream list, which is the owner's).
- Portal: 60 wrong passwords at the same time were all checked before the lock; another site could spend the owner's tries.
  **He has to redeploy.**
- `js/compat.js` and `css/old.css` were missing from the list of packaged files; `tests/repo-check.js` now compares the
  list with what the page loads.
- The UI scripts now run in the 2021 TV's engine on GitHub too.

New: the guide, its programmes loaded in the background, new episodes of the user's series, a title out of "Continuar", the
list of episodes that slides. Found while looking at the pictures: the column of categories did not grow when a category came
in while it was on screen (`patchCats` measures again now).

- Measured with the CPU slowed 6x: open the guide 30 ms, one channel down 6 ms, one programme aside 7 ms, one episode down 8 ms
  (medians); the slide of the episodes adds about 7 ms of work to a step. The other times of `npm run perf` are those of 3.16.2,
  measured side by side on the same machine (one run alone varies up to twice: compare several). The guide of 100 favourites arrives in 3 s from the test provider. Four long rounds: 837 nodes after the first
  and after the last.
- Checks: 35 UI scripts in today's engine and 34 in Chromium 76, 113 screens per size in both engines, server and portal, CodeQL with
  the two known results. The comparison found the preview 20 px out of place on the 2021 TV: a hidden item after the last
  column. **A new item in a row goes before its last visible one** (`gaps.js` says so).
- **When reviewing: anything new on the live screen must be tried with the guide open** (`ui.guide`).

**Full review, 28 December 2026 (3.16.2),** after a week of requests (3.13.0 to 3.16.1).

- Every line changed since 3.12.2 was read again. Found: a film (or a whole series) already watched and put in "Assistir
  depois" to be watched again never left the list; it leaves now when watched again (a series, with its last episode).
  Going back to a cover uses one path only (`focusEl`), so the browser never scrolls a row by itself.
- **Texts of the settings had not followed the new features:** the shortcut "Segurar OK" and the two backup cards said
  nothing of "Assistir depois". **A new feature is only done when `SET_INFO` was read for what it now says wrong.**
- The card of reminders stood 6 px outside the column; the sweep showed it empty, now it shows three reminders. With them on
  screen the sweep found the icon of "Apagar todos" too near its text on the 2021 TV; fixed in `old.css`.
- Dead code out: two functions, one style, a counter nobody read.
- Measured with the CPU slowed 6x: open Films 107 ms, every film 81 ms, 40 rows down 2.9 s, 40 covers along a row 2.7 s
  with one long task of 56 ms (new line of `npm run perf`), general search 117 ms, a series page 50 ms, hourly refresh in
  five pieces. Heap 20.4 MB at the end. The soak now also goes along rows, puts titles in and out of both lists and
  searches with suggestions: four rounds, 832 nodes from the first to the last.
- Platform and dependencies: 2024 = M108, 2021 = M76 (newest 2026 = M130); everything at its latest version, hls.js 1.7.5, 0
  vulnerabilities, GitHub Actions current; Cloudflare still gives 100,000 requests a day free. `remote/` did not change.
- CodeQL (2.27.7) on app, tests, server and portal: the two known results. It needs `--ram=6000` on a small machine.
- 104 screens per size, all looked at, both engines within 6 %.

**Main button of a film, 28 December 2026 (3.16.1).** It had the least width of the series' button ("Assistir T1 E1"), so "Assistir"
stood in a box too large (seen by the owner on the TV). In a film it is now as wide as its text; a series keeps the least width.
The pictures of that page showed the card of details stopping 70 px short of the edge on the 2021 TV when the film has no
similar titles: the margin that stands in for `gap` stayed after the card with the box beside it hidden. `gaps.js` now looks
for that too and found it in five more places ("next" rows of the channel sheet, guide over the video, name over a film,
progress of a series, pairing card); all fixed in `old.css`, nothing changed on the 2024 TV.

**Rows of covers that slide, 28 December 2026 (3.16.0).** The cursor keeps its place and the row moves under it, with the cut
covers fading (owner's request, from a video of Stremio's TV app, whose slide takes about 0.25 s). Covered by `row-slide` in both
engines at the three sizes. CPU slowed 6x, 20 single presses: 60 frames a second before and after; style work per press goes
from 3 to 15 ms, spread over the slide. Not measurable here: how smooth it is on the two TVs.

**"Assistir depois", 28 December 2026 (3.15.0).** New list of films and series to watch one day, at the owner's request. Built
on the same functions as the favourites; covered by `watch-later` and by the no-blink checks of `vod-rows`.

**New left side of the search, 28 December 2026 (3.14.0).** At the owner's request, from a picture of Netflix's: actions as
drawings, numbers apart, suggestions under the keyboard, and last searches. With 40,000
films on a 6 times slower processor: results in 90 to 155 ms, suggestions in 0.1 to 0.6 s, no long task. Covered by
`search-side`. Search by voice was tried
the same day and removed in 3.14.1: the remote's microphone opens the TV's assistant (see `CLAUDE.md`).

**The next-episode card learns when the credits start, 28 December 2026 (3.13.0).** One number per season, taken when the user
asks for the next episode by hand in the last stretch; since 3.14.1 the card comes 5 s before that point. Found on the way: skipping by hand before 90 % did not mark the
episode as watched; now it does. The card keeps no empty place for a
picture that was not sent or does not open. Covered by `end-cards` (what teaches and what does not, seasons, refusals, backup, limit).
**When reviewing: nothing may change the episode before its real end without an answer.**

**Arrows of the channel list out of place, 24 December 2026 (3.12.3).** Seen on the owner's TV: both arrows at the left edge
of the column and the last row cut. A reminder answered over the video goes to its channel and draws the list while
the page is hidden, where every size reads zero. `scroll-marks` now does it from a channel and from a film, at the three
sizes, and compares every place with the list opened by hand. **When reviewing: anything that draws a list must be tried
with a video on the whole screen too.**

**Full review, 24 December 2026 (3.12.2),** after the new series and film pages went to `main`.

- **Marking a whole season froze the app.** The history was written once per episode: 40 episodes with a long history took
  up to 1.4 s with the CPU slowed 6x. `setSeen` takes the whole list and writes once: 33 ms.
- **Channels and programmes over the video cut rows at both edges,** at the three sizes, with no arrow to say there was
  more. Rows of one height, whole ones only, with the arrows (`panelRows`). The sweep had shown it in every review;
  **look at the edges of every list, not only at its rows.** `scroll-marks` covers both now.
- The limit of stopping points per series (30) could drop the episode that was playing: number-like keys come in number
  order, not by age. The search moved up to a section that did not reach the top and showed half a row above it.
- Dead code out: the shortcut bar removed in 3.0, two unused styles, one unused colour.
- **Portal: a phone with wide letters scrolled sideways** at 320 px ("Nova lista"). Found because GitHub's machine has other
  fonts: **the CI had been red since the morning. Look at the state of CI on GitHub (`gh run list`) at the start of a
  review and after every push.** The buttons now wrap, and the check runs with letters 10 % wider. Needs a deploy.
- Sweep: the "channel failed" shot showed a channel playing; it shows the failure now. New: a film stopped halfway with
  every button of its row. 93 screens per size, all looked at.
- Platform and dependencies: Samsung's table still 2024 = M108, 2021 = M76 (newest 2026 = M130); everything at its latest
  version, hls.js 1.7.5, 0 vulnerabilities; Cloudflare's free limits unchanged (100,000 requests a day).
- "No list blinks": every call that draws a list was read; all are for new content or a patch that said no.
- Checks: 28 UI scripts in today's engine and 27 in Chromium 76, 279 screens compared at the three sizes (all within 6 %),
  server and portal green, lint 0, CodeQL on everything: the two known results.
- `npm run perf`: open Films 154 ms, every film 89 ms, 40 rows down 3.7 s, general search 118 ms, a series page 78 ms, another
  season 69 ms, 39 episodes down one long task, hourly refresh 407 ms in five pieces, heap 20.3 MB at the end. Same as
  3.9.2 within the noise.
- For the owner to decide: the search shows a part of its last section at the bottom of the screen; hiding it (whole rows
  only) would leave that space empty.

**Card of the next episode seen on the owner's TV, 24 December 2026 (3.12.1).** At his request "Episódios" stands at the
left and "Assistir agora" at the right, the two across the whole card.

**Title page: poster on the left, star beside the title, 24 December 2026 (3.12.0).** The owner's layout, for films and
series. The wide picture moved to the right and got larger; it was tried over a scene with a bright moon behind the
synopsis, which is what set the dark layer and the width of the text: **look at the page with a bright, detailed picture,
the mock one is a flat colour.** Found by the tests: OK on the star did nothing (its zone was not one of the buttons').
Genres that come in English give way to the Portuguese names of the title's categories. Full UI suite green, eight
scripts also in Chromium 76, 92 screens compared at the three sizes, CodeQL with the two known results, series page 58 ms
with the CPU six times slower. **To confirm on both TVs:** the text over real pictures.

**Films on the page of the series, 24 December 2026 (3.11.0).** Asked by the owner. Films and series now share one page
(`#show`); the old film page, its styles and its placeholders are gone. Found while looking at the pictures and fixed: six
buttons ran under the poster (it now ends above them) and the longest synopsis showed a cut line at the reduced size.
Full UI suite green; nine scripts that touch the page also in Chromium 76; both engines compared over 91 screens at the
three sizes (no page errors, none over the limit); CodeQL only with the two known results; `npm run perf`: series page
53 ms with the CPU six times slower, no memory growth. **To confirm on both TVs:** the film page.

**Settings by whole rows, main button of a series, 24 December 2026 (3.10.3).** Headings and options of the settings are now
rows of one height and the list moves by whole rows (`tests/ui/settings-card.js` goes down and back up at the three sizes
and fails on a cut row). The main button of a series goes on after the furthest episode watched: marking 1 after 10 sent
it back to 2, because it followed the last one marked.

**Series page after the first look on the TV, 24 December 2026 (3.10.2).** Three requests of the owner: the row of seasons
fades out over a pill cut in half where there are more (nothing said so before); date and time at the top right instead
of the app's name; Detalhes with the facts in a card of their own, names as pills and lines between the groups.
**To confirm on both TVs:** the fade of the seasons (a CSS mask, seen in both engines here).

**Versions on the series page, 24 December 2026 (3.10.1).** Seen on the owner's TV: the tags of all versions stood together
beside the episode count, so "LEG" showed with "Padrão" chosen. Now every version is there with the one in use filled, and the
button says only "Versões". Episode numbers from 100 up are smaller: they almost touched the picture.

**Series: new page, episode rows and end cards, 24 December 2026 (3.10.0).** From the owner's specification and six mockups
(made with another AI, checked against his earlier rules). What it replaced: the panel of episodes beside the title, the
episode in the place of the synopsis, the season pills over the video, the small "up next" card. The main button now goes on
after the last episode watched, and the top bar opens a section only with OK. Measured with the CPU slowed 6x and a catalogue
of 6,000 series: page open in 58 ms, another season in 36 ms, 39 episodes down with no long task (elements on the page
do not grow with the season). 27 UI scripts green in both engines, 91 screens at three sizes with no page error and no
screen over the limit between the two engines, CodeQL with the same two expected results. Where it leaves the mockups, and why: holding
OK marks the episode at once (no menu), the app's own amber, three rows and not two and a piece at the enlarged size (whole
rows only), the reduced size is 88 % and not 80 %, OK on a pill opens that season (the sheet has its own button), versions
have a button in the hero (the text had lost it), no names under the covers of "Início".
**To confirm on both TVs:** the wide picture and its fade; moving fast through a long season; the card at the end of an
episode, a season, a series and a film, above all the video ending with the countdown stopped; "Assistir" after marking an
episode by hand.

**New portal layout, 24 December 2026 (server files only, app still 3.9.6).** From the owner's specification: side column,
summary, cards in a grid, windows and menus (`remote/README.md`, "The page"). Only the drawing part of `portal.js`
changed: passwords, keys, requests, the live connection and pairing are the same code. `npm run shots:portal` (new) fails on
anything cut, too small to tap or needing sideways scroll; its pictures are looked at in step "Remote server and portal".
A list can be renamed without typing its address again (asked by the owner the same day): `remote-tv` checks that the TV does
not start again for it. 104 server and portal checks, `remote-tv` green. Not tried on a real iPhone (windows over the keyboard).

**"Last seen" in the portal, 23 December 2026 (server, with 3.9.6).** The owner saw an old time for a TV left with Home: the
server wrote it only when the TV asked for its list. The Hub now writes it when the connection goes (`left`), or the last
ping for a TV that went silent (tried here with a TV that stopped pinging: off after 75 s, right time). Needs a deploy.

**Nothing opens with another app on screen, 23 December 2026 (3.9.6).** Leaving with Home already closed the stream. One gap:
a channel that had dropped and was waiting for its next attempt could still open it in the background. Now it waits and
is tried at once on coming back. `tests/ui/reconnect.js` leaves and returns in five states and counts the opens. **To
confirm on a TV:** Home during a channel, then open one elsewhere with the same one-screen account.

**Black preview on the 2021 TV, 23 December 2026 (3.9.5).** First run on the Q80A: the live preview was black, the same
channel played in fullscreen. Other apps report the same on 2020 and 2021 sets: AVPlay's letterbox method draws nothing
in a window smaller than the screen. On engines marked `old-engine` the preview now uses the "fill" method and the whole
screen keeps the chosen format (`FILL_SMALL`, `applyAspect`); the 2024 TV is unchanged. The fake player cannot show this:
**any change to the video's place or format must be looked at on both TVs**, preview and fullscreen. Cost: a 4:3 channel is
stretched in the preview of that TV only. **Confirmed on the Q80A by the owner the same day.**

**Nothing lost in an update, 23 December 2026 (3.9.4).** The tool uninstalls the app before installing it, so
what the user saved lives on in the copy alone. That copy took up to 10 minutes, was a single file, and an app that had failed
to read it would write over it. Now: 3 minutes, two files in turns read back after writing, never an empty copy over a
good one, never a write over copies that could not be read; the clean start of 3.7.1 is gone. The largest copy
(676 KB) causes no long task with the CPU slowed 6x. **Confirmed on the Q80A by the owner the same day:** installed
again, the favourites came back by themselves.

**Placeholders and episode pictures, 23 December 2026 (3.9.3).** From the owner's photos: on a cover with no
picture the name touched the mark; both now have a fixed place with a clear space between them. An episode picture
that is not 16:9 fills the box instead of leaving empty sides.

**Full review, 23 December 2026 (3.9.2),** before the app goes to the 2021 TV. The owner confirmed 3.9.1 on the
2024 TV.

- **New: the UI scripts also run in Chromium 76** (`OLD_TV=1 npm run test:ui`). Until now that engine was only
  photographed. The first run found two defects no picture showed, both fixed: a synopsis kept the cut of the
  title before it (`webkitLineClamp = 'none'` is ignored there), and a long channel name grew past its box in the
  full-screen channel list (a flex column in a `<button>` with `align-items: flex-start`). `compat.js` also keeps
  the page from ever being scrolled where `overflow: clip` is unknown.
- **New: spaces are measured** (`tests/old/gaps.js`, after every screen of the sweep). Looking at the pictures showed
  text stuck to its icon or picture on the 2021 TV, a few pixels the 6% comparison lets through. Eight places fixed
  in `old.css` (search button, episode picture and its notes, numbered steps, channel group, the settings' small
  pictures). The sweep fails on a missing space now.
- The sweep shows the pairing screens (QR code, paired TV); before, it photographed an error in their place, whose
  text also blamed the TV when the app had no portal address.
- "No list blinks" became a fixed constraint and step 9 (owner's request). Looking for more of the same: search
  results were written again at every letter, and marking one episode wrote the whole season and moved the list.
  Both now touch only what differs.
- More room between the line of chips and the synopsis (owner's request).
- Test tools: `run.js` cut its output and could hide which check failed; the remote test left its server running
  when it crashed, and the next run talked to that one. Both fixed.
- Platform: Samsung's table confirmed (2024 = Chromium 108, 2021 = Chromium 76). Dependencies: Wrangler 4.177.0,
  globals 17.15.1, esbuild 0.28.2 (new, used by the old-engine tests); hls.js 1.7.5 and the Actions are current.
  0 vulnerabilities, lint 0, CodeQL on everything: the 2 known results.
- Server and portal: read again against "Protection against outsiders", no change, 87 checks green.
- `npm run perf`: open Films 151 ms, a category with every film 117 ms, 40 rows down 3.6 s, heap 20.1 MB at the end
  (3.9.1 on the same machine: 142, 108, 2.9 s, 20.0; it was busier this time). Search timed side by side, 4 letters in
  the general search: 422 to 573 ms before, 358 to 389 ms now.
- Checks: 25 UI scripts in today's engine and 24 in Chromium 76, 228 screens compared at the three sizes, 87 server
  checks. Not verified here: the reminder sound next to a playing channel on the TVs.

**No blinking lists, whole synopsis, 23 December 2026 (3.9.1).** Reported on the 2024 TV: the screen blinked
when a title was favourited in "Início" and the synopsis ended in "…" with room left under it. Cause of the
first: any change drew every row, the categories and the banner again, and the pictures loaded again. Now only
what enters or leaves is touched (`patchList`, `winPatch`, `patchRails`, `patchCats`); closing a title page no
longer redraws a category; the hourly channel list is patched too. The synopsis uses all the banner's room
(`fitPlot`), series keep 900 characters of it instead of 360 (saved lists are read again once,
`SERIES_FORMAT`). Covers of films and series lost the name under them and are bigger. Reminder sound lowered
(0.9 to 0.4). When reviewing: a change to a list must not recreate the elements that stay (`vod-rows`
measures it), and the synopsis at the three sizes.
Checks: 25 UI scripts, `npm run test:old` (225 screens in both engines, all within 6%), CodeQL on `app/` and
`tests/` (the 2 known results). CPU slowed 6x: a favourite in "Início" 40 ms before, 10 ms now; in a category 38 and 8; a title
page closed 48 and 20. `npm run perf`: open Films 142 ms, 40 rows down 2.9 s, heap 20.0 MB at the end.

**Layout and lists, 23 December 2026 (3.9.0).** Films and series: the banner is always on top and one row of
covers shows at a time (two at the reduced size), in "Início" and in every category (owner's request, after a
photo of another app that puts one title in focus). Lists follow the user at once (`listsChanged`): the
reported case was a favourite added from the search not showing in the favourites page until another visit.
The reminder notice is now one card per reminder with two buttons ("Cancelar" left, "Assistir" right), a chip
with the minutes left, a scrolling column for many and a sound (Web Audio, six choices); layout picked by the
owner from six pictures. New test `vod-rows` (57 checks);
`reminders` extended. When reviewing these screens: check the three sizes on both engines, that no row is cut,
that the banner follows the selection and that the arrows stay on the heading line.
Checks: 25 UI scripts, `npm run test:old` (225 screens in both engines, largest difference 5.5%, the same
monospace text as before), CodeQL (the 2 known results). `npm run perf`, measured on the same machine as 3.8.0
(a slower one than on 21 December, so compare only these): open Films 180 ms (3.8.0: 165), a category with
every film 60 to 125 ms (115 to 165), 40 rows down the grid 3.5 s (3.7 to 4.2 s), heap 20.2 MB (20.3).
Not verified here: the reminder sound mixing with the video on the TVs (Web Audio next to AVPlay).

**Two TVs, 21 December 2026 (3.8.0).** The app now runs on the owner's mother's TV too (2021, Tizen 6.0,
Chromium 76), with no change for the 2024 TV (Chromium 108). Found by running the app in Chromium 76
(Electron 6): flex `gap` (114 rules), `inset` (17), `aspect-ratio` (10), `overflow: clip` and `:has()` were
unknown there, so the page was half a screen tall with everything stuck together. Fix: `app/js/compat.js`
marks what is missing and only then loads `app/css/old.css` (generated part by `npm run build:old`, plus a
hand-written part). JavaScript was already fine (ES2019 syntax, no newer built-ins); lint now enforces it.
New test `npm run test:old`: pairing keys and QR code in Chromium 76, then every screen of the sweep in both
engines at the three interface sizes, compared pixel by pixel (after the fix: 219 screens, the largest
difference 5.5%, monospace text in "Dados do provedor"; most under 2.5%). `npm run perf` unchanged (open
Films 93 ms, 20.2 MB heap at the end). Portal: the account's end date on each TV and list, and "Recarregar o
app na TV". CodeQL: the 2 known results.

**Fix, 21 December 2026 (3.7.1).** The QR code opened only the portal on Hugo's TV (cause not reproduced:
the link format is verified end to end; most likely the TV still ran the old app). The portal now says so
when it cannot read a QR code. "TV sem o app" removed (portal, server, schema step 3 drops old rows). One
clean start per TV. CodeQL alert #12 (`js/client-side-request-forgery`, `?url=` read by the app) closed:
the test list now comes from the test server as `window.MUGAR_TEST_LIST`. CodeQL: 2 results, both
`js/xss-through-dom` (cover and image loading, known).
CI: `per-list` and `remote-tv` failed only on GitHub because the mock server listened on `localhost`, which
is `::1` there, so the second list server (`127.0.0.1`) never answered. It now listens on both loopback addresses.

**Remote review, 21 December 2026 (3.7.0).** Not a full review: the remote server and portal, and the TV's
side of them, reviewed on their own after they were first built (3.5.0 to 3.6.0).

- Pairing redone so that the QR code holds nothing secret (ECDH key agreement); a short code on the TV and
  the portal confirms the TV. A paired TV's code read again changes nothing; a reinstalled TV can replace the
  old one keeping name and list. The "Parear de novo" button is gone.
- Live updates through a Durable Object (WebSocket hibernation): TVs and portal are rung at once; presence
  (online / last seen) and what each TV did with its list shown live.
- Hardening: per-address locks that double up to 24 h (login and set-up), sign out everywhere, change
  password, body limit, constant request paths (closes CodeQL alert #11, `js/client-side-request-forgery` in
  the portal), atomic transactions with conditions for every multi-row change, schema steps, `mugar: 1`
  answers so that no stray page can unpair a TV, a change held while a film plays.
- Phone: fields at 16 px (no zoom on typing), 48 px controls, from 320 px wide, chips for TVs on a list,
  paste button, home-screen manifest, safe areas.
- Tests in Cloudflare's runtime (`wrangler dev`): `npm run test:remote` (74 checks) and
  `tests/ui/remote-tv.js` (11 scenarios). The test server's address no longer comes from the page address
  (it was a new CodeQL finding in the app).
- CI #39 failed in `npm run test:ui`; the log needs a GitHub login and could not be read here. The likely
  cause, a reload started inside `page.evaluate()` in `tests/ui/per-list.js`, is fixed; if it fails again,
  the log of that step is needed.
- CodeQL after the changes: 3 results, the known ones (below); nothing in `remote/`.



**Version 3.4.40, 18 December 2026** (started from 3.4.39). Numbers from
`npm run perf`, two runs each (mock catalogue of 20,000 films, 6,000 series
and 1,800 channels; CPU slowed 6×; a sandbox, not the TV).

| | 3.4.12 (last review) | 3.4.39 (start) | 3.4.40 |
|---|---|---|---|
| Start from cache: longest freeze | 163–197 ms | 139–222 ms | 176–260 ms |
| Start from cache: total time frozen | 0.64–0.70 s | 0.49–0.78 s | 0.70–0.71 s |
| First visit to Films | 81–88 ms | 109–123 ms | 91–112 ms |
| Opening the general search | 111–113 ms | 100–102 ms | 86–141 ms |
| 40 rows down the films grid: freezes | 0–1 | 0, 3 | 0, 0 |
| 60 channels down: freezes | – | 0, 0 | 0, 1 |
| Hourly refresh with nothing new: total time frozen | 0.46–0.47 s | 0.39–0.52 s | 0.32–0.53 s |
| Memory after loading everything | 20 MB | 20 MB | 20 MB |

Nothing in these numbers moved beyond the noise between runs, and no
speed change was made. CPU profiles of opening Films, opening Series and
the hourly refresh: the first two are dominated by the one layout the new
screen needs (reported under `isVisible`, which is only where it is asked
for); the refresh by hashing the provider's answer (kept by the owner's
choice). No cost worth a rewrite was found.

What changed in this review:

- **Title page leaves nothing behind when it closes.** `closeDetail` now
  stops the episode-picture and season-cover timers, drops the kept episode
  pictures (`epPics`) and clears the handlers on the two images. Before, a
  picture could still be asked for after the page was closed and up to 16
  decoded pictures stayed in memory until the next page.
- **Season cover handlers no longer pile up.** Each season change added a
  `load` and an `error` listener to the cover; the `error` one only went
  away on an error. It is now one handler slot, replaced each time.
- A change that ended the settings rows at the "more below" arrow was made here and undone the same day
  (3.4.41): the owner prefers the arrow over the last row, as in the other lists. Do not redo it.
- **Hostile-data test** now poisons the season and episode fields added
  since the last review (`overview`, `air_date`, `release_date`, `added`)
  and checks the season with its own description and the episode block.
- **Sweep** has three new shots (episode with no picture, picture hidden by
  the setting, season change waiting for its cover): 73 per size.
- Playwright 1.66.0 → 1.66.1 in the lock file.

Checked, nothing to do:

- Platform table: 2024 TVs are still Tizen 8.0 / M108; newest row is 2026,
  Tizen 10.0 / M130.
- Dependencies at their latest version, `npm audit` 0 vulnerabilities,
  hls.js 1.7.5 still the latest.
- ESLint 0 findings. CodeQL 2.27.7 (security-extended) on this code: the
  same 3 expected results and nothing else (`js/client-side-request-forgery`
  on the list address, by design; two `js/xss-through-dom` false positives
  at `loadCovers` and `bindImages`).
- 22 UI scripts pass before and after.

Screen sweep: 70 screens at each size looked at, and the three new shots. Left for the owner to decide (design, not defects):

- On a title page with a short synopsis there is now empty room under it
  (the cover grew to 320 × 480 in 3.4.38 so that nothing moves).

- A reminder notice at the bottom centre covers the programme rows for its
  few seconds (the owner's choice of place, 3.4.13).

Not verified, or left for next time:

- 3.4.19 to 3.4.40 ran only in the simulator, except what the owner
  confirmed on the TV ("tudo está perfeito" on 3.4.39). The episode
  pictures of the real provider (their shape, how fast they come) can only
  be judged on the TV.
- Versions of the GitHub Actions were not looked up this time (Dependabot
  watches them). The state of the CodeQL alerts on GitHub was not seen: the
  two false positives and the by-design one are to be dismissed there.
- The older notes below still stand: the refresh hashing on the main
  thread, `style.css` growing by appended blocks (now about 1,340 lines),
  `required_version` 3.0 in `config.xml`, the desktop hls.js path.

### Previous review

**Version 3.4.12, December 2026** (follow-up 3.4.13 the same day: the
changes asked for during the review were swept again at both sizes, and
the film's year in the fullscreen row now comes from the title's details
when the list does not carry it). Numbers from `npm run perf` (mock
catalogue of 20,000 films, 6,000 series and 1,800 channels; CPU slowed 6×;
a sandbox, not the TV; it varies from run to run).

| | 3.3.2 | 3.4.2 (last review) | 3.4.11 (start) | 3.4.12 |
|---|---|---|---|---|
| Start from cache: longest freeze | 149 ms | 178 ms | 153–211 ms | 163–197 ms |
| Start from cache: total time frozen | 0.64 s | 0.70 s | 0.68–0.80 s | 0.64–0.70 s |
| First visit to Films | 68 ms | 100 ms | 101 ms | 81–88 ms |
| Opening the general search | 93 ms | 125 ms | 150 ms | 111–113 ms |
| 40 rows down the films grid: freezes | 0 | 0 | 3, 8, 8, 9 | 0, 0, 0, 0, 0, 1 |
| Hourly refresh with nothing new: total time frozen | 0.37 s | 0.58 s | 0.43 s | 0.46–0.47 s |
| Memory after loading everything | 20 MB | 20 MB | 20 MB | 20 MB |

Memory across 4 rounds of `soak.js`: 2.7 → 2.8 MB, 832 nodes, flat.

One real slowdown found and removed:

- The cover placeholder added in 3.4.6 was an SVG picture as the background
  of every card. Scrolling the films grid went from no freezes to 3–9 per
  40 rows (three runs with it, three without: 0, 0, 0). The mark is now
  drawn with plain gradients; the SVG stays only on the single large
  poster of the title page. Lesson: no SVG or image backgrounds on
  elements that repeat in a list.
- Showing pictures only after they load (3.4.10) was measured on its own:
  no cost above the noise.

What else changed in this review:

- Switching version on a title page (dubbed, subtitled, 4K) no longer
  redraws the page: the synopsis, facts, pictures and similar titles stay,
  only the file details, the trailer and, for a series, the episode panel
  are replaced. Before, the whole page showed loading placeholders and the
  "Parecidos" row jumped.
- Film and episode in fullscreen: nothing at the top left; the year and
  the audio language are text in the bottom row, after the buttons.
- Help texts corrected: shortcuts (OK on the bar pauses) and picture
  format (the icon beside the star; the choice applies to everything -
  the old text said it applied to one title only, which was never true).
- Sweep extended with the episode list showing another season.

Screen sweep: 69 screens at the standard size and 69 enlarged, every one
looked at. No cut text, overlap or half rows found. Left for the owner to
decide (design, not defects):

- Decided by the owner after this review (3.4.13): notices on the
  browsing screens went back to the bottom centre; in fullscreen they
  stay at the top right. Four rows in the episode list at the enlarged
  size is fine.
- The cover placeholder is an open clapperboard (3.4.17): a board and one
  slanted band, plain gradients. The striped version of 3.4.15 cost a
  little (0–5 short freezes per 40 rows against 0–2); the slanted band
  measured the same as no mark at all (four alternating runs each:
  1, 0, 0, 2 against 0, 1, 0, 3).

Checked, nothing to do:

- Platform table: 2024 TVs are still Tizen 8.0 / M108; newest row is 2026,
  Tizen 10.0 / M130. Nothing added this month needs more than M108.
- Dependencies: all at their latest version, `npm audit` 0 vulnerabilities,
  hls.js 1.7.5 still the latest.
- ESLint with security rules: 0 findings. 20 UI scripts pass (new since
  the last review: `vod-fullscreen`, `routes`, `skeleton`). Hostile-data
  test covers the new panels (episode list, About).

Not verified, or left for next time:

- 3.4.5 to 3.4.12 were only run in the simulator, except what the owner's
  photos of the TV showed (title pages and fullscreen of 3.4.4–3.4.11).
  First things to confirm on the TV: grid scrolling with titles that have
  no cover, switching version on a title page, the fullscreen row.
- 3.4.18 added the `tv.inputdevice` privilege and key registration one by
  one: only the TV can show that the remote's play/pause button, the
  on-screen media keys and channel up/down now reach the app ("Dados do
  provedor" lists the keys granted).
- Versions of the GitHub Actions could not be looked up from here this
  time (checkout v7, setup-node v7, upload-artifact v7, codeql-action v4
  were current on 15 December; Dependabot watches them).
- CodeQL only runs on GitHub. On 17 December the owner showed its 9 open
  alerts (3.4.19): 8 fixed (sub-title tag stripping, image addresses
  through `webUrl`, imgur host check, parser parameters in a `Map`,
  test server on localhost only and kept inside `app/`, file read in
  `repo-check`), 1 is by design and should be dismissed there (request
  to the list address). ESLint does not follow data through the code
  the way CodeQL does, so ask for the CodeQL screen at every review.
- CodeQL 2.27.7 was run here on 3.4.28 (security-extended): 3 results,
  all expected. `js/client-side-request-forgery` on the list address is by
  design (dismissed on GitHub). Two `js/xss-through-dom` on image addresses
  (`loadCovers`, `bindImages`) are false positives: the address is checked
  by `webUrl` and goes to `img.src`. The rule accepts no check for that
  path (tried: rebuilding the address from a fixed start, `startsWith`
  guards); only hiding the flow would silence it (an attribute not named
  `data-*`), which changes nothing real. Dismiss them as false positives.
  The parser alert (`js/remote-property-injection`) is gone with the `Map`.
- 3.4.19 (arrows on every list, whole-row category lists, season marked
  by holding OK, star badge, notices without full stop) ran only in the
  simulator.
- The desktop hls.js path could not be exercised in the sandbox.
- With one screen allowed by the provider and two TVs watching, each
  reconnection may close the other TV's stream; the app cannot fix that.
- The largest remaining freeze at start (the background refresh hashing
  the provider's answer on the main thread) is still there by the owner's
  choice.
- `style.css` keeps growing by appended override blocks (about 1,150
  lines); folding them into the original rules would make it easier to
  read, with no speed to gain.
- `required_version` in `config.xml` is still 3.0 although the code needs
  Tizen 7.0 or later.
