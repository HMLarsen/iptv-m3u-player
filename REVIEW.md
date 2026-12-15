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
   Extend `tests/ui/hostile.js` to any new screen. Check the CodeQL
   results on GitHub if the owner can share them.
6. **Dependencies (SCA).** `npm outdated`, update, `npm run audit` with zero
   vulnerabilities, regenerate `package-lock.json`. Check the pinned
   hls.js version and recompute its integrity hash if it changes. Check
   the versions of the GitHub Actions in `.github/workflows/`.
7. **Layout.** `tests/ui/layout.js` at the three interface sizes; look at a
   few of its screenshots.
8. **Screen sweep.** Run `npm run sweep` (standard size) and
   `npm run sweep 2` (enlarged). It photographs every screen and state
   into `tests/sweep/out/` (about 65 shots per size). Look at all of them,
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

**Version 3.3.2, December 2026** (reviewed code; later versions add features only). Numbers from `npm run perf` (mock
catalogue of 20,000 films, 6,000 series and 1,800 channels; CPU slowed 6×;
a sandbox, not the TV). Two runs of the same code differ by up to a third,
so small differences mean nothing.

| | 3.0.0 | 3.3.1 (start of this review) | 3.3.2 |
|---|---|---|---|
| Start from cache: longest freeze | about 190 ms | 153 ms | 149 ms |
| Start from cache: total time frozen | about 0.7 s | 0.58 s | 0.64 s |
| First visit to Films | about 85 ms | 91 ms | 68 ms |
| Opening the general search | about 135 ms | 167 ms | 93 ms |
| 40 rows down the films grid: freezes | 16 (before 3.1) | 0 | 0 |
| Hourly refresh with nothing new: total time frozen | about 0.5 s | 0.39 s | 0.37 s |
| Memory after loading everything | 20 MB | 20 MB | 20 MB |
| Memory across 4 rounds of `soak.js` | | 2.6 → 2.8 MB, 790 nodes, flat | |

Outcome: the features added since 3.0 (settings card, backup, new and
watched marks, recent channels, up-next card, one-line toolbar) cost nothing
measurable at start-up, in the lists or in memory. No speed change was kept
in this review, because none held up when measured.

What changed:

- Hostile-data test extended to the screens added since 3.0 (settings
  account and reminder cards, recent channels, up-next card): nothing from
  the provider is rendered as markup.
- Dead code removed: three unused functions and eight unused style rules.
- Repository guard added to `npm run check` and CI (`tests/repo-check.js`):
  no private file or list address with a login tracked, one version
  everywhere.

Tried and dropped:

- `contain: layout` on the two list boxes: four alternating profiles showed
  no consistent gain (455–552 ms against 465–468 ms for 30 grid rows).

Checked, nothing to do:

- Platform table: 2024 TVs are still Tizen 8.0 / M108; the newest row is
  2026, Tizen 10.0 / M130. Syntax stays at ES2020.
- Dependencies: every dev dependency at its latest version, `npm audit`
  0 vulnerabilities, hls.js 1.7.5 still the latest.
- ESLint with security rules: 0 findings. Markup still goes only through
  `setHtml` / `addHtml`.
- `tizen_web_project.yaml` lists every file under `app/`; nothing to add.
- Screen sweep (added in 3.3.5): 42 screens looked at; four defects fixed
  (saved list address shown on the set-up screen, oversized player panels,
  notices over the fullscreen menu, half rows in settings).
- Layout tests at the three interface sizes pass, including the new
  settings card and toolbar.

Not verified, or left for next time:

- Nothing since 3.0 was run on a real TV. First things to confirm there:
  the backup file (does `documents` survive a reinstall, is the USB stick
  found), the settings card, the one-line toolbar.
- CodeQL only runs on GitHub; its results have not been seen.
- The desktop hls.js path could not be exercised in the sandbox.
- The largest remaining freeze at start (about 140 ms, throttled) is the
  background refresh hashing the provider's answer on the main thread. A
  worker would remove it; the owner chose to leave the refresh as it is.
- `style.css` has grown by appended override blocks; folding them into the
  original rules would make it easier to read, with no speed to gain.
- `required_version` in `config.xml` is still 3.0 although the code needs
  Tizen 7.0 or later.
