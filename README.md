# Mugar IPTV

An IPTV player for Samsung Smart TVs (Tizen), written in plain HTML, CSS and
JavaScript with no build step and no dependencies. It loads the user's own
list (Xtream Codes or M3U by URL) and plays it with **AVPlay**, Samsung's
native video API.

> The app ships with no list. Your list URL lives only on your computer
> (`app/js/config.js`, git-ignored) and on the TV.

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
  appears on any screen and stays until answered: OK to watch, Back to
  dismiss. Several due at once are listed together; Up/Down picks one.
- Resilience: a channel that does not start within 10 s moves to the next
  quality with the same audio. A channel that was playing and dropped is
  reopened automatically (every 10 s, then 30 s) for up to 5 minutes.
- MPEG-TS by default, with HLS as a per-channel fallback.
- Reopens on the last channel and category.

**Movies and series**
- Home with rails (continue watching, recently added, releases, categories)
  and a grid per category.
- **Grid filters:** sort (default, newest, rating, year), year, rating and,
  for series, genre.
- Versions of the same title (dubbed, subtitled, 4K, extended) are grouped
  and chosen on the title page.
- **Title page** with year, runtime, rating, age rating, genres, synopsis,
  cast, director, country, file details and a row of **similar titles**.
  Each field appears only when the provider sends it.
- **Watched episodes** are ticked; the main button opens the episode in
  progress or the next unseen one. Long-press OK toggles the mark.
- Auto-play of the next episode, **skip intro** (offered in the first 1 min 30 s, jumps to that point), trailer in
  the TV's YouTube app when the provider supplies one.
- Seek bar with accelerating steps: OK applies, Back cancels.

**Everywhere**
- Lists never cut an item: the channel list and the poster grid show whole
  rows and scroll row by row. Down on the last channel returns to the first.
- Switching tabs returns to the channel or title that was selected.
- **Back** in a list jumps to its search box, then to the categories.
- **Search:** a fullscreen layer with its own on-screen keyboard. The
  **Buscar** button in the top bar searches everything, one row each for
  channels, movies and series; the search field inside a section searches
  only that section and shows a grid. Channels are also found by the
  programme on air (for favourites and channels already visited).
- Favourites per TV: long-press OK on any channel, movie or series.
- Adult content is kept out of everything and only shown in a category
  protected by an access code, which can be changed in settings.
- Virtual lists: only the items near the screen are kept in the page, so a
  category with 30,000 titles costs the same as one with 200.
- Disk cache: opens instantly with the saved catalogue and refreshes it in
  the background.
- Splash screen (up to 3 s), UI size (default, reduced, enlarged), screen
  saver after 10 idle minutes on a menu.
- Error history and provider diagnostics in settings.

## Caching

| Data | Where | Lifetime | Refresh |
|---|---|---|---|
| Channel, movie and series catalogue | IndexedDB | no expiry | Shown from cache on launch and re-fetched in the background; repeated every hour while the app stays open and on resume. A changed list is swapped in when nothing is playing. "Reload list" clears it. |
| Account info (expiry date) | with the channel catalogue | no expiry | Every launch. |
| Programme guide (now / next) | memory | 5 minutes per channel | Re-fetched when the channel is focused after that, or as soon as the current programme ends. Never written to disk. |
| Synopsis, cast, seasons, episodes | memory | until the app closes | Fetched the first time a title is opened. |
| Artwork | the TV browser's HTTP cache | set by the image server | Automatic. |
| Favourites, resume points, watched episodes, reminders, settings, last channel, chosen quality/version, error history | localStorage | permanent (size-capped) | User actions and normal use. |

The cache holds no username or password; lists are told apart by a hash.
Stream URLs are built at play time and never stored.

## Project layout

```
app/
  config.xml               Tizen manifest (id, version, privileges)
  tizen_web_project.yaml   Tizen extension project (lists the packaged files)
  index.html               screens
  css/style.css            styles for a 1080p TV
  js/parser.js             M3U, EPG and name parsers (testable in Node)
  js/app.js                UI, remote control, catalogue and playback
  js/config.example.js     template for config.js
  js/config.js             YOUR list URL (you create it; git-ignored)
tests/
  parser.test.js           parser tests
  ui/                      UI tests (mock provider + fake AVPlay)
```

`tizen_web_project.yaml` lists every packaged file explicitly. A new file
under `app/` must be added there.

## Configure your list

```powershell
copy app\js\config.example.js app\js\config.js
```

Open `app/js/config.js` and paste the URL into `playlistUrl`. Accepted:

- `http://host/get.php?username=USER&password=PASS&type=m3u_plus&output=m3u8`
- `xc://USER:PASS@host`
- any `.m3u` / `.m3u8` URL

With an Xtream URL the app uses the provider API (`player_api.php`) and gets
movies, series, guide and artwork. With a plain M3U it uses whatever the
list carries. With no `config.js`, the app asks for the URL on the TV.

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

## Development

```bash
npm test                         # parser tests
npm run test:ui                  # UI tests (see tests/ui/README.md)
cd app && python3 -m http.server 8000
# http://localhost:8000/?demo=1  (UI in a desktop browser, <video> + hls.js)
```

In a desktop browser real lists usually fail on CORS; on the TV they do not,
because the app has its own network access and AVPlay does the playback.

When bumping the version, update `VERSION` in `app/js/app.js` and `version`
in `app/config.xml`.

## Known limitations

- Tested on a single TV (2024 Neo QLED, Tizen 9). `required_version` is 3.0
  but older models are unverified.
- One stream at a time. If the provider account allows a single connection
  and someone else is watching with it, the provider drops one of the two;
  the app cannot fix that.
- Search by programme only covers channels whose guide is already in memory.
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
