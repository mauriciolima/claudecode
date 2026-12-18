# OBD-II Dashboard

Customizable live dashboard for any OBD-II car (1996+ US, 2001+ EU petrol, 2004+ EU diesel), runs in the browser and talks to a standard ELM327 adapter. No install, no app store.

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

## Files

- `obd.js` PID definitions, Bluetooth LE / Serial / Demo transports, ELM327 driver
- `app.js` dashboard, tiles, editor, polling, alerts, logging, trouble codes
- `styles.css`, `index.html` UI

To add a value, add an entry to `PIDS` in `obd.js` with its mode 01 PID, unit, range and formula.

Keep your eyes on the road, set up the layout while parked.
