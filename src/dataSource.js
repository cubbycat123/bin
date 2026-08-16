// Single switch between the two data layers. Both simulator.js and
// sensorApi.js implement the same interface (getBins, subscribe, addBin,
// removeBin, markCollected, setPaused), so nothing downstream needs to know
// which one is active.
//
// sensorApi.js defers its WebSocket connection until first use (see its
// `ensureConnected()`), so importing it here doesn't open a doomed socket
// when the simulator is the active source.
//
// Run live by starting the backend (`npm run server`) and the frontend with
// VITE_DATA_SOURCE=live, e.g.:
//   VITE_DATA_SOURCE=live npm run dev
import { simulator } from './simulator'
import { sensorApi } from './sensorApi'

export const isLive = import.meta.env.VITE_DATA_SOURCE === 'live'
export const dataSource = isLive ? sensorApi : simulator
