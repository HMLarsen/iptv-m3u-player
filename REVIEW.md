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
8. **Everything green:** `npm run check`, `npm run test:ui`, `npm run perf`.
9. **Write up.** Update `README.md`, `CLAUDE.md` and the section below.
   Bump `VERSION` (`app/js/app.js`) and `version` (`app/config.xml`).
   Tell the owner what changed, what was measured, what could not be
   verified, and what to check on the TV.

## Last review

**Version 3.0.0, December 2026.** Numbers from `npm run perf` (mock
catalogue of 20,000 films, 6,000 series and 1,800 channels; CPU slowed 6×;
a sandbox, not the TV):

| | Before | After |
|---|---|---|
| Start from cache: longest freeze | 816 ms | about 190 ms |
| Start from cache: total time frozen | 3.0 s | about 0.7 s |
| First visit to Films | 645 ms | about 85 ms |
| Opening the general search | 378 ms | about 135 ms |
| Hourly refresh with nothing new: total time frozen | 1.4 s | about 0.5 s |
| Memory after loading everything | 18 MB | 20 MB |

What changed:

- Catalogue pipeline rewritten: time-sliced processing, raw-answer
  signatures, text cache in parts, background index.
- No scripts from a CDN at start-up; pako removed (native gzip); hls.js
  on demand with integrity, desktop only.
- Inline event handlers removed; content security policy allows package
  scripts only.
- Markup sinks reduced to two functions; two unescaped values fixed;
  provider names capped at 200 characters.
- Code converted to ES2020 syntax; ESLint with security rules at zero
  findings; lockfile and `npm audit` at zero vulnerabilities; CI, CodeQL
  and Dependabot added.
- New tests: `cache`, `hostile`; new `npm run perf`.

Not verified, or left for next time:

- Nothing in this list was run on a real TV.
- CodeQL only runs on GitHub; its first results have not been seen.
- The desktop hls.js path could not be exercised in the sandbox.
- The hourly refresh still downloads the full answer to hash it; doing
  that in a worker would take the remaining cost off the main thread.
- `required_version` in `config.xml` is still 3.0 although the code needs
  Tizen 7.0 or later.
