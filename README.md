# Linkář

Offline public transport timetables in your phone, built from open data.

The app shows lines and their timetables, departures from stops, and searches for journeys. It is a small web app that can be added to the home screen and works without the internet. This repository builds two apps from the same code:

| App | Address | Data |
|---|---|---|
| Linkář PID | `/pid/` | Prague Integrated Transport, GTFS |
| Linkář Kladno | `/kladno/` | Kladno city buses, national timetable system (CIS JŘ), NeTEx |

Another city can be added with one small file.

The user interface is in Czech. All texts are in one file, so it can be translated.

Linkář is an unofficial app, not connected with ROPID, DPP, ARRIVA or the Ministry of Transport.

## Set up your own copy

1. Create a **public** repository on GitHub with `master` as its default branch and upload the contents of this folder to it. The `.github` folder is hidden on some systems. If it does not upload, use **Add file > Create new file**, name the file `.github/workflows/deploy.yml` and paste the contents.
2. In **Settings > Pages**, set **Source** to **GitHub Actions**.
3. In the **Actions** tab, open **Deploy** and choose **Run workflow**. When it finishes, links to all apps are at `https://YOUR-NAME.github.io/REPOSITORY/`.

GitHub then downloads fresh data and rebuilds the apps every day. If one source is down, its app stays as it was. The app announces new timetables, and downloads them only after a tap.

## Versions

All apps share one version, shown under Settings. It comes from git tags:

- Create a tag or a release, for example `v1.2`. The apps are rebuilt and show version 1.2.
- Commits made after the tag show as `1.2-3-gabc1234`, which means three commits after 1.2.

There is no version number to edit in the code. Phones offer the update whenever any file of the app changes.

Tags must be on the `master` branch, because the app is always built from it.

## Add or remove an app

Each file in `feeds/` is one app. The name of the file is its address, so `feeds/brno.json` becomes `/brno/`. The apps link to each other in Settings. To remove an app, delete its file.

| Key | Meaning |
|---|---|
| `id` | Short name, `a-z`, `0-9` and `-`. Data in the phone is stored under it, so each app needs its own. Do not change it later. |
| `name`, `description` | Name and description of the app |
| `language` | File in `web/lang` with the texts |
| `feed` | Address of the zip file with data |
| `source` | Source and licence of the data, shown in the app |
| `days` | How many days to include, 14 by default, 30 at most |
| `walking` | `false` hides the note about walking times, for feeds without positions of stops |
| `golemio` | `true` turns on delays and disruptions. They work only with PID data. |
| `onDemand` | Instructions for trips that must be booked. `{0}` and `{1}` are replaced by `links`. Optional. |

### GTFS

```json
{
  "id": "my-city",
  "name": "My City Timetables",
  "language": "cs",
  "feed": "https://example.com/gtfs.zip",
  "source": "My City Transport, CC BY 4.0"
}
```

Check that the licence of the feed allows publishing it.

### Czech bus lines without GTFS

The national system has all Czech bus lines. See `feeds/kladno.json` for an example. It needs these extra keys:

| Key | Meaning |
|---|---|
| `format` | `"netex"` |
| `lines` | Regular expression for the six-digit line numbers, for example `2256(0[1-9]\|1[0-4])` |
| `town` | Name of the town left out of names of stops |

The data has no positions of stops. Journeys therefore change only between stops of the same name, without walking to other stops.

Large feeds make a large download and a slow search. The PID feed takes about 1 MB, a feed of the whole Czech Republic about 3.5 MB.

These features need data that most feeds do not have, and are hidden without it:

- where to board the metro: `pathways.txt` and the PID files `vehicle_boardings.txt` and `route_stops.txt`
- guaranteed transfers: trip-to-trip rows in `transfers.txt` with the PID column `max_waiting_time`
- groups of night, regional and replacement lines: PID columns in `routes.txt`

## Texts and translation

All texts are in `web/lang/cs.js`, sorted by screen. To add a language, copy the file, translate it and set `language` in the files in `feeds/`.

## Delays and vehicle details (PID only)

They need the internet and a personal API key from https://api.golemio.cz/api-keys/. The key is entered in the app under Settings, stays in the browser and is sent only to api.golemio.cz. **Never put it in the repository.**

## Run it on your computer

Python 3.9 or newer is enough, no packages are needed.

```sh
python3 build.py                          # downloads all data and builds all apps
python3 build.py pid --feed gtfs.zip      # builds one app from a downloaded file
python3 -m http.server --directory dist   # open http://localhost:8000
```

## Files

| File | Purpose |
|---|---|
| `feeds/` | Settings of each app |
| `build.py` | Turns the data into a compact form and writes the finished site to `dist/` |
| `netex.py` | Reads the national timetable system |
| `home/` | Page with links to the apps |
| `web/engine.js` | Timetables, departures and journey search |
| `web/app.js` | Screens of the app |
| `web/lang/` | Texts |
| `web/sw.js` | Keeps the app available offline |
| `.github/workflows/deploy.yml` | Daily build and deployment to GitHub Pages |

## Limitations

- Disruptions are shown at the affected lines, but the timetables and the journey search do not take them into account.
- Walking times are estimated from the straight-line distance.
- Times are shown as in the feed and compared with the clock of the phone, so the phone should be in the same time zone.

## Data

- PID: © Pražská integrovaná doprava (ROPID), https://pid.cz/o-systemu/opendata/, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), converted to another format.
- Kladno: national timetable information system (CIS JŘ) of the Czech Ministry of Transport, https://portal.cisjr.cz, converted to another format.
