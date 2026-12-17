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

**Version 3.4.2, December 2026.** Numbers from `npm run perf` (mock
catalogue of 20,000 films, 6,000 series and 1,800 channels; CPU slowed 6×;
a sandbox, not the TV). The sandbox itself varies a lot from run to run:
during this review the same code gave 0, 5, 9, 18 and 20 freezes for
"40 rows down the grid", and the version reviewed last time gave 4 and 15
on the same machine in the same minutes. Read the table as "no change".

| | 3.0.0 | 3.3.2 (last review) | 3.4.1 (start) | 3.4.2 |
|---|---|---|---|---|
| Start from cache: longest freeze | about 190 ms | 149 ms | 173–195 ms | 178 ms |
| Start from cache: total time frozen | about 0.7 s | 0.64 s | 0.83–0.90 s | 0.70 s |
| First visit to Films | about 85 ms | 68 ms | 110 ms | 100 ms |
| Opening the general search | about 135 ms | 93 ms | 137–183 ms | 125 ms |
| 40 rows down the films grid: freezes | 16 (before 3.1) | 0 | 5–20 | 0 |
| Hourly refresh with nothing new: total time frozen | about 0.5 s | 0.37 s | 0.52–0.71 s | 0.58 s |
| Memory after loading everything | 20 MB | 20 MB | 20 MB | 20 MB |

Memory across 4 rounds of `soak.js`: 2.7 → 2.8 MB, 792 nodes, flat.

Outcome: what was added since the last review (channel search in two
sections, error history as a table, reconnection in the same quality when
the provider closes the stream) costs nothing measurable. No speed change
was made: nothing stood out above the noise.

What changed, all from the screen sweep (67 screens at the standard size
and 67 enlarged, every one looked at):

- Fullscreen notices keep to the left, so they no longer sit under the
  reminder card.
- Player menu buttons never wrap: at the enlarged size the episode menu
  broke each label onto two lines.
- Result grid of the channel search: the fourth row showed empty frames
  because only three rows of pictures were asked for.
- Error history, enlarged: "what the app did" was cut with "…"; it now
  wraps.
- Sweep extended with the reconnecting and dropped-with-countdown states.
- Hostile-data test extended to the error history table.

Left for the owner to decide (design, not defects):

- A notice on the browsing screens appears over the lower rows of a list
  (for example right over the programme a reminder was just created for).
- A dropped channel shows both the notice and the status in the middle of
  the screen, saying nearly the same thing.

Checked, nothing to do:

- Platform table: 2024 TVs are still Tizen 8.0 / M108; newest row is 2026,
  Tizen 10.0 / M130.
- Dependencies: all at their latest version, `npm audit` 0 vulnerabilities,
  hls.js 1.7.5 still the latest.
- ESLint with security rules: 0 findings. 17 UI scripts pass (20 since
  3.4.6, with `vod-fullscreen`, `routes` and `skeleton`).

Not verified, or left for next time:

- 3.4.3 (opening time in the signal panel) and 3.4.4 (title pages and
  film/episode fullscreen reworked) ran on the TV; 3.4.5 (full-width
  title, narrower fullscreen margins, panel headings, season pills,
  Back retracing similar titles) was only run in the simulator.
- 3.4.0 to 3.4.2 have not been run on a real TV yet (3.3.5 was confirmed
  there by the owner). First things to confirm: reconnection in the same
  quality when the stream is closed, the single "Reconectando" indicator,
  the history table.
- With one screen allowed by the provider and two TVs watching, each
  reconnection may close the other TV's stream; the app cannot fix that.
- CodeQL only runs on GitHub; its results have not been seen here.
- The desktop hls.js path could not be exercised in the sandbox.
- The largest remaining freeze at start (the background refresh hashing
  the provider's answer on the main thread) is still there by the owner's
  choice.
- `style.css` keeps growing by appended override blocks; folding them into
  the original rules would make it easier to read, with no speed to gain.
- `required_version` in `config.xml` is still 3.0 although the code needs
  Tizen 7.0 or later.
