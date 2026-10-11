// Status derivation, shared by the frontend and the backend: server/store.js
// imports this module too. Keeping the rules in one place — instead of
// duplicating them on each side of the WebSocket — means the dashboard and
// the server can never disagree about what counts as "full" or "offline".

import {
  WARNING_THRESHOLD,
  COLLECTION_THRESHOLD,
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

/** True if a bin belongs on the crew's route and worklist. One rule for both
 * views so they can't disagree. An offline bin is excluded on purpose: its last
 * reading may be days old, so sending a crew on that number is a guess — it
 * shows up under Alerts as a sensor to check instead. */
export function needsCollection(bin) {
  return bin.status !== 'offline' && bin.fillPercentage >= COLLECTION_THRESHOLD
}

/** True if a bin needs a human to do something: collect it, check the
 * sensor, or swap the battery. Single source of truth for "does this count
 * as an alert?" so the sidebar badge can never disagree with the Alerts page.
 * "Collect it" is needsCollection — the same rule as the crew's list, the
 * route and the "Need pickup" count, so no two screens disagree on how many
 * bins need emptying. */
export function needsAttention(bin) {
  return needsCollection(bin) || bin.status === 'offline' || bin.batteryPercentage < LOW_BATTERY_THRESHOLD
}
