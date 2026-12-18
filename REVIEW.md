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
- The interface stays polished: light transitions only, fixed-row lists,
  line icons, Brazilian Portuguese text.
- The owner builds and installs on the TV. Nothing is "working on the TV"
  until the owner confirms it there.

## Procedure

1. **Baseline.** Run `npm run check`, `npm run test:ui` and `npm run perf`
   and keep the numbers. Read `CLAUDE.md` and the "Last review" section
   below.
2. **Platform.** Look up the current Samsung TV web engine table
   (Tizen version → Chromium version) and the TV's model year. Do not use
   a web feature newer than the TV's browser. Check `config.xml`
   (privileges, content security policy) and `tizen_web_project.yaml`.
3. **Measure before changing.** Profile start-up (cold and from cache), the
   first visit to each tab, list scrolling, search and the hourly refresh
   with the bulk catalogue (`npm run perf`, and a CPU profile where a
   number looks high). Look for: long tasks, work repeated on every start,
   anything fetched or parsed that is then thrown away, memory that grows
   in `tests/ui/soak.js`.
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
   - copy `app/` (never `config.js`), `tests/` and `package.json` to a folder;
   - `codeql database create db --language=javascript-typescript --source-root=<folder>`
   - `codeql database analyze db codeql/javascript-queries:codeql-suites/javascript-security-extended.qls --format=sarif-latest --output=out.sarif`
     (the suite `.github/workflows/codeql.yml` asks for).
   Three results are known and expected (see "Last review"). For anything
   else answer the owner's three questions before touching code: does it
   need fixing, can it be fixed here, does it make sense. Re-scan after a fix:
   a fix that the scan does not confirm is not done.
6. **Dependencies (SCA).** `npm outdated`, update, `npm run audit` with zero
   vulnerabilities, regenerate `package-lock.json`. Check the pinned
   hls.js version and recompute its integrity hash if it changes. Check
   the versions of the GitHub Actions in `.github/workflows/`.
7. **Layout.** `tests/ui/layout.js` at the three interface sizes; look at a
   few of its screenshots.
8. **Screen sweep.** Run `npm run sweep` (standard size) and
   `npm run sweep 2` (enlarged). It photographs every screen and state
   into `tests/sweep/out/` (about 70 shots per size). Look at all of them,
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
9. **Everything green:** `npm run check`, `npm run test:ui`, `npm run perf`.
10. **Write up.** Update `README.md`, `CLAUDE.md` and the section below.
   Bump `VERSION` (`app/js/app.js`) and `version` (`app/config.xml`).
   Tell the owner what changed, what was measured, what could not be
   verified, and what to check on the TV.

## Last review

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
