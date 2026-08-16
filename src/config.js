// Central place for branding + business rules. Swap these freely.

export const BRAND = {
  name: 'BinSight',
  tagline: 'Smart waste operations',
}

// Fill-level thresholds (%) — industry-standard defaults used by most
// fill-level sensor vendors. status: ok < WARNING <= warning <= FULL < full
export const WARNING_THRESHOLD = 50
export const FULL_THRESHOLD = 85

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
