# WIFI JEEVES NYC

An offline-first map of published public Wi-Fi locations in all five boroughs, using the same local canvas-map approach as Sit Fish. No live map tiles, API calls, account, analytics or server-side GPS processing. Install on your home screen and wait for **Offline ready** before disconnecting. The map and data are cached together; offline GPS availability varies by device.

## Data

- [NYC Wi-Fi in Public Space (Open Space)](https://data.cityofnewyork.us/d/npnk-wrj8)
- [NYC Wi-Fi Hotspot Locations](https://data.cityofnewyork.us/d/yjub-udmw)
- [LinkNYC Kiosk Locations](https://data.cityofnewyork.us/d/s4kf-3yrf)
- [NYC Parks Functional Parkland](https://data.cityofnewyork.us/d/xhvt-s4va)
- U.S. Census TIGER/Line 2024 road geometry and named streets for the five NYC counties; borough shorelines from [dwillis/nyc-maps](https://github.com/dwillis/nyc-maps).

The dedicated LinkNYC dataset supersedes older LinkNYC records; only designated live kiosks are included and public payphones are excluded. Older non-LinkNYC records are clearly labeled and can be stale. Duplicate legacy records are merged by approximate coordinate and normalized provider, retaining source provenance, published network name where available, and access terms. A point is not a coverage area or guarantee of a working signal.

## Refresh and deployment

GitHub Actions checks the three hotspot sources and the parks overlay quarterly, on January 1, April 1, July 1 and October 1. The build checks row counts, coordinate validity, existing snapshot shrinkage, and generated geometry. It commits the verified data snapshot to `data/` and deploys a static site to GitHub Pages. If a source fails validation, the previous deployed map stays in place. The street and shoreline baseline is pinned for reproducibility. Use **Actions → Build and publish offline map → Run workflow** for an on-demand refresh.

The repository's Pages publishing source must be set to **GitHub Actions** in Settings → Pages. This is a public static site; only public data and the project artwork are included.

## Local development

Requires Python 3.10+ and internet for the data build. No API key or third-party Python packages needed.

```sh
python3 -m unittest discover -s tests -v
python3 build.py
python3 -m http.server 8000 --directory dist
```

Open `http://localhost:8000`. All runtime files are served locally. No Sit Fish bench records are reused.

## On iPhone

Open the published URL while connected, use Safari's Share → Add to Home Screen, launch the installed map while still online, and wait for **Offline ready**. For verification, enable Airplane Mode, reopen the installed map, pan/zoom, and select a hotspot. Browser/OS storage eviction or clearing website data can remove the offline copy.
