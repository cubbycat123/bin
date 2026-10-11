// Central place for branding + business rules. Swap these freely.

export const BRAND = {
  name: 'BinSight',
  tagline: 'Smart waste operations',
}

// Fill-level thresholds (%) — industry-standard defaults used by most
// fill-level sensor vendors. status: ok < WARNING <= warning <= FULL < full
export const WARNING_THRESHOLD = 50
export const FULL_THRESHOLD = 85

// Fill level (%) at which a bin goes on the crew's route and worklist. Both
// views read this one value (see needsCollection in status.js). It starts at the
// warning level; raise it toward FULL_THRESHOLD to send crews out only for bins
// that are nearly full, at the cost of less lead time before they overflow.
export const COLLECTION_THRESHOLD = WARNING_THRESHOLD

// Battery % below which we flag the sensor for maintenance.
export const LOW_BATTERY_THRESHOLD = 20

// If a sensor hasn't reported for this long, we consider it offline.
export const OFFLINE_AFTER_MS = 6 * 60 * 60 * 1000 // 6 hours

// Where the collection route starts (used for the proximity-ordered route).
export const DEPOT = {
  name: 'City Works Yard',
  lat: 43.6398,
  lng: -79.4201,
}
