# Car Dashboard (OBD-II + media)

Customizable dashboard for a tablet in the car, with live engine data from any OBD-II car (1996+ US, 2001+ EU petrol, 2004+ EU diesel), runs in the browser and talks to a standard ELM327 adapter. No install, no app store.

## What you need

- An ELM327-compatible adapter. Best picks are Bluetooth LE ones (Vgate iCar Pro BLE, OBDLink CX, Veepeak BLE) or a USB cable adapter. Cheap "v2.1" clones often drop commands, a v1.5 or a brand adapter is more reliable.
- Chrome or Edge. Bluetooth LE works on Android, Windows, macOS and ChromeOS. iPhone Safari does not support Web Bluetooth, so on iPhone use a laptop or an Android tablet instead.

## Run it

The browser only allows Bluetooth and USB from a secure page, so serve the folder instead of double clicking it:

```
cd obd-dashboard
python3 -m http.server 8000
```

Open http://localhost:8000 . To use it from a phone in the car, host the folder on any HTTPS site (GitHub Pages works) and open that URL, then "Add to Home screen".

`index.html?demo` starts the simulated car straight away, handy for designing the layout.

## Features

- Round gauge, big number, bar and 60 s graph tiles, in small, wide or large size
- 18 values out of the box: RPM, speed, throttle, load, MAP, MAF, timing, coolant, intake, oil and ambient temps, fuel level and rate, fuel trims, baro, ECU voltage, run time, and battery voltage from the adapter
- Warning and critical thresholds per tile (above or below), with colored zones, a badge and an optional beep
- Drag to reorder (or the ◀ ▶ buttons on touch screens), layout saved in the browser, export and import as JSON
- Metric or imperial units
- Read and clear trouble codes (check engine light) with short descriptions for common codes
- Record a CSV log of every tile value
- Table view with live, min and max of every value
- Keeps the screen awake while connected, full screen mode

## Media and info tiles

Tiles live on pages (Drive, Media, Map, add your own), swipe left or right to change page on a tablet.

| Tile | What it does |
|---|---|
| Google Maps | Your location (follows the car), a place, or a route to a destination, map or satellite. The Navigate button opens the Google Maps app for spoken turn-by-turn directions. Works without a key, or add a free Maps Embed API key in Settings for the official embed. |
| Video or web page | YouTube videos, playlists and live streams, Spotify playlists and Twitch channels become a player automatically. Any other site works if it allows embedding. |
| App shortcuts | One-tap buttons, on Android they open the installed app (Netflix, Prime Video, Disney+, Spotify, Maps, Waze, anything with a link) |
| Weather | Current conditions and 3 days from Open-Meteo (free, no key), from the tablet location or a city you type |
| News | Headlines from any RSS or Atom feed, presets included |
| Clock | Time and date |

Netflix, Prime Video, Disney+, Max and most paid streaming services do not allow their player inside another page, that is their rule and there is no way around it in a web page, so those go in App shortcuts.

Video tiles stop while the car moves (above 8 km/h, back below 3 km/h) when OBD is connected. It can be switched off in Settings for a passenger screen.

News feeds that block direct reads go through the free rss2json.com service, you can set your own proxy in Settings.

## Files

- `obd.js` PID definitions, Bluetooth LE / Serial / Demo transports, ELM327 driver
- `app.js` pages, tiles, editor, polling, alerts, logging, trouble codes
- `media.js` video / web, app shortcuts, weather, news, clock tiles
- `manifest.json`, `icon.svg` lets Android install it full screen from "Add to Home screen"
- `styles.css`, `index.html` UI

To add a value, add an entry to `PIDS` in `obd.js` with its mode 01 PID, unit, range and formula.

Keep your eyes on the road, set up the layout while parked, and only watch video when stopped or as a passenger.
