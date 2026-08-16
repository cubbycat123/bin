// Status derivation shared by every data source (simulator today, the live
// sensorApi once hardware is on the network). Keeping this here — instead of
// duplicated inside each data source — means the simulator and the real
// backend can never disagree about what counts as "full" or "offline".

import {
  WARNING_THRESHOLD,
  FULL_THRESHOLD,
  OFFLINE_AFTER_MS,
  LOW_BATTERY_THRESHOLD,
} from './config.js'

export function deriveStatus(bin, now = Date.now()) {
  if (bin.isOffline || now - bin.lastUpdated > OFFLINE_AFTER_MS) return 'offline'
  if (bin.fillPercentage > FULL_THRESHOLD) return 'full'
  if (bin.fillPercentage >= WARNING_THRESHOLD) return 'warning'
  return 'ok'
}

/** True if a bin needs a human to do something: collect it, check the
 * sensor, or swap the battery. Single source of truth for "does this count
 * as an alert?" so the sidebar badge can never disagree with the Alerts page. */
export function needsAttention(bin) {
  return bin.status === 'full' || bin.status === 'offline' || bin.batteryPercentage < LOW_BATTERY_THRESHOLD
}
