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

```bash
npm install
npm run dev      # dev server
npm run build    # production build in dist/
```

## Where the fake data lives (hardware handoff)

**`src/simulator.js`** is the only file that fakes sensor telemetry. Its header
comment documents the exact public interface (`getBins`, `subscribe`, `addBin`,
`removeBin`, `markCollected`) that a real sensor API module must implement.
Swap the single import at the top of `src/App.jsx` and the entire UI runs on
real hardware data unchanged.

Business rules (status thresholds 50% / 85%, low-battery cutoff, offline
timeout, brand name) live in `src/config.js`.

## Stack

- React 18 + Vite
- Recharts (fill-level history charts)
- Leaflet + CARTO basemap (map view — free tiles, no API key)
- No backend, no database — state lives in the simulator module

## Notes

- The live simulation is time-compressed: each ~4 s tick represents a few
  hours of waste accumulation so bins visibly fill, get collected, and
  occasionally drop offline during a demo. The seeded 30-day history uses a
  realistic 4-uplinks-per-day cadence.
- "Pause sim" in the sidebar freezes the data for clean screenshots.
