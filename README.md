# BinSight — smart waste monitoring (software MVP)

A demo-ready web app for IoT fill-level sensor monitoring: dashboard, live map,
alerts, collection route, and per-bin history — all driven by a realistic
client-side data simulator (no backend needed).

There are two views on the same data:

- `/` — the operations dashboard (desktop/tablet)
- `/worklist` — a mobile one-handed worklist for custodial crews: bins over
  the attention threshold, worst first, with a one-tap "Mark emptied" button
  and a few seconds of undo. Reachable via "Crew worklist" in the sidebar;
  in-app navigation keeps both views on the same live simulator state.

## Run it

**Prerequisites:** [Node.js](https://nodejs.org) (18 or newer — the installer
also gives you `npm`). No database, no accounts, nothing else to set up for
the default demo mode.

Get the code — either clone it:

```bash
git clone https://github.com/cubbycat123/bin.git binsight
cd binsight
```

or use GitHub's "Code" → "Download ZIP" button and extract it, then open a
terminal in that folder (on Windows: open the folder in File Explorer, type
`powershell` in the address bar, press Enter; on Mac: open Terminal, type
`cd ` with a trailing space, then drag the folder in).

Then, from inside the project folder:

```bash
npm install      # one-time setup — installs dependencies
npm run dev      # starts the dev server
```

Open **http://localhost:5173** — that's the dashboard, running in demo mode
(fake sensor data, no backend required). `Ctrl+C` in the terminal stops it.

For a production build:

```bash
npm run build     # outputs to dist/
npm run preview   # serve that build locally to double-check it
```

These commands are identical on Windows, Mac, and Linux — the only
platform-specific part is opening a terminal *in* the project folder (see
above).

## Live data (real sensors)

The intended chain for real hardware:

```
trashcan chip --LoRaWAN radio--> gateway ("router") --Internet-->
  LoRaWAN network server (TTN / ChirpStack / etc.) --HTTP webhook-->
  POST /api/uplink (server/index.js) --WebSocket broadcast--> every open tab
```

`src/simulator.js` and `src/sensorApi.js` (`server/index.js` +
`server/store.js` on the backend) implement the exact same frontend interface
— `getBins`, `subscribe`, `addBin`, `removeBin`, `markCollected` — so the UI
components never know which one is active. `src/dataSource.js` is the single
switch between them, controlled by `VITE_DATA_SOURCE`.

Run live:

```bash
npm run dev:live          # starts the Express/WebSocket backend AND vite,
                           # with VITE_DATA_SOURCE=live set for you (cross-platform,
                           # via cross-env — works the same in bash, cmd, PowerShell)
```

Then register a device and feed it a reading — either by hand:

```bash
curl -X POST http://localhost:8787/api/bins \
  -H "Content-Type: application/json" \
  -d '{"name":"Prototype 1","deviceId":"SN-2601","lat":43.6525,"lng":-79.3835}'

curl -X POST http://localhost:8787/api/uplink \
  -H "Content-Type: application/json" \
  -d '{"deviceId":"SN-2601","fillPercentage":42,"batteryPercentage":91}'
```

or with the stand-in sensor script, which posts to the same endpoint on a
timer so you can watch the dashboard update live without any hardware:

```bash
node server/simulate-uplink.js SN-2601 --watch
```

**No LoRaWAN gateway yet?** `POST /api/uplink` is the same endpoint a real
network server's webhook will call later — nothing changes on this end when
the gateway shows up. In the meantime, if your prototype boards have WiFi
(most LoRa dev boards do), they can hit that same endpoint directly over the
local network for early bring-up testing.

Business rules (status thresholds 50% / 85%, low-battery cutoff, offline
timeout, brand name) live in `src/config.js`; status derivation itself lives
in `src/status.js` so the simulator and the live backend can't disagree.

## Stack

- React 18 + Vite (frontend)
- Express + `ws` (live backend — only needed for `npm run dev:live`)
- Recharts (fill-level history charts)
- Leaflet + CARTO basemap (map view — free tiles, no API key)
- Demo mode (`npm run dev`) needs no backend — state lives in the simulator module

## Notes

- The live simulation is time-compressed: each ~4 s tick represents a few
  hours of waste accumulation so bins visibly fill, get collected, and
  occasionally drop offline during a demo. The seeded 30-day history uses a
  realistic 4-uplinks-per-day cadence.
- "Pause sim" in the sidebar freezes the data for clean screenshots.
