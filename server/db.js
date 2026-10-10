// SQLite connection + schema for the live backend.
//
// Driver: node:sqlite, built into Node since 22.5. On an older runtime this
// falls back to better-sqlite3 if it's installed (`npm install better-sqlite3`).
// Both expose the same synchronous prepare/run/get/all API, so nothing else in
// the server has to care which one it got — and every store call stays
// synchronous, exactly as it was when the store was a Map.
//
// The database file lives in data/binsight.db by default; override with
// BINSIGHT_DB (":memory:" works, and is what the tests use).

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

export const DB_PATH = process.env.BINSIGHT_DB || path.join(__dirname, '..', 'data', 'binsight.db')

async function openDatabase(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true })

  try {
    const { DatabaseSync } = await import('node:sqlite')
    return new DatabaseSync(file)
  } catch (err) {
    // Only fall through on "this Node has no node:sqlite" — a real failure to
    // open the file (permissions, corrupt database) must not be swallowed.
    if (err.code !== 'ERR_UNKNOWN_BUILTIN_MODULE' && err.code !== 'ERR_MODULE_NOT_FOUND') throw err
  }

  try {
    const { default: BetterSqlite3 } = await import('better-sqlite3')
    return new BetterSqlite3(file)
  } catch {
    throw new Error(
      'No SQLite driver available. Run on Node 22.5+ (which ships node:sqlite), ' +
        'or install the fallback with: npm install better-sqlite3',
    )
  }
}

export const db = await openDatabase(DB_PATH)

// WAL: a dashboard reading history can't block the write of an incoming
// uplink, and an unclean shutdown replays the log instead of corrupting the
// file. synchronous=FULL costs an fsync per write, which is irrelevant at the
// ~30 uplinks/device/day a LoRaWAN fleet actually produces and is the
// difference between "a reading survives a power cut" and "usually does".
db.exec('PRAGMA journal_mode = WAL')
db.exec('PRAGMA synchronous = FULL')
db.exec('PRAGMA foreign_keys = ON')
// WAL still has a brief writer-vs-writer lock (checkpointing, or two
// transactions racing). Without this, node:sqlite/better-sqlite3 throw
// SQLITE_BUSY immediately instead of retrying — a real possibility once
// uplinks, dashboard writes and the offline sweep are all hitting the same
// file. 5s is generous relative to how fast a single INSERT/UPDATE commits.
db.exec('PRAGMA busy_timeout = 5000')

db.exec(`
  -- Bin/device registry: one row per provisioned sensor, holding its current
  -- state. Mutable — this is the "latest value" cache the dashboard renders.
  CREATE TABLE IF NOT EXISTS bins (
    id                 TEXT    PRIMARY KEY,
    name               TEXT    NOT NULL,
    address            TEXT    NOT NULL,
    lat                REAL    NOT NULL,
    lng                REAL    NOT NULL,
    type               TEXT    NOT NULL,
    capacity_liters    INTEGER NOT NULL,
    device_id          TEXT    NOT NULL UNIQUE,
    network            TEXT    NOT NULL,
    fill_percentage    REAL    NOT NULL DEFAULT 0,
    battery_percentage REAL    NOT NULL DEFAULT 100,
    last_updated       INTEGER NOT NULL,  -- server clock, receipt of last uplink
    last_device_time   INTEGER,           -- device clock, if the device sent one
    last_f_cnt         INTEGER,           -- highest LoRaWAN frame counter seen this join session
    join_session       INTEGER NOT NULL DEFAULT 0, -- bumped when the device rejoins and fCnt restarts
    is_offline        INTEGER NOT NULL DEFAULT 0,
    is_simulated       INTEGER NOT NULL DEFAULT 0,
    created_at         INTEGER NOT NULL
  );

  -- Append-only sensor log. Never updated, never deleted except by the
  -- cascade when its bin is de-provisioned. Everything the history charts
  -- show is derived from this table.
  CREATE TABLE IF NOT EXISTS readings (
    id                 INTEGER PRIMARY KEY AUTOINCREMENT,
    bin_id             TEXT    NOT NULL REFERENCES bins(id) ON DELETE CASCADE,
    device_id          TEXT    NOT NULL,
    f_cnt              INTEGER,           -- LoRaWAN frame counter, NULL if unknown
    join_session       INTEGER NOT NULL DEFAULT 0, -- which join session f_cnt belongs to
    fill_percentage    REAL,
    battery_percentage REAL,
    received_at        INTEGER NOT NULL,  -- server clock
    device_time        INTEGER,           -- device clock, NULL if not reported
    source             TEXT    NOT NULL DEFAULT 'uplink'  -- 'uplink' | 'collection'
  );

  CREATE INDEX IF NOT EXISTS idx_readings_bin_time
    ON readings(bin_id, COALESCE(device_time, received_at));

  -- (The idempotency index on readings is created below, after the
  -- migrations, because it needs the join_session column to exist first.)

  -- Small key/value side table. Holds the bin-id counter so ids are never
  -- reused after a delete + restart.
  CREATE TABLE IF NOT EXISTS meta (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
`)

// Existing installations need the flag too; only new databases get it from
// CREATE TABLE above. Default false keeps every existing sensor real.
if (!db.prepare('PRAGMA table_info(bins)').all().some((column) => column.name === 'is_simulated')) {
  db.exec('ALTER TABLE bins ADD COLUMN is_simulated INTEGER NOT NULL DEFAULT 0')
}

// join_session: databases created before the rejoin fix don't have it. Every
// existing row belongs to session 0, which is exactly what DEFAULT 0 gives them.
for (const table of ['bins', 'readings']) {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all()
  if (!columns.some((column) => column.name === 'join_session')) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN join_session INTEGER NOT NULL DEFAULT 0`)
  }
}

// Idempotency backstop. A LoRaWAN network server retries a webhook it didn't
// get a 2xx for, so the same (device, frame counter) pair can arrive several
// times; this index makes the second write a no-op even if two retries race.
// Readings without a frame counter (NULL) are exempt — a partial index doesn't
// constrain them, so manual test posts still work.
//
// join_session is part of the key because fCnt restarts at 0 whenever a device
// rejoins the network (a battery swap does this). Without it the rejoined
// device's frames would collide with its own old readings. store.js bumps the
// session when it sees the counter jump backwards — see looksLikeRejoin().
db.exec('DROP INDEX IF EXISTS idx_readings_dedup') // the pre-session version
db.exec(`
  CREATE UNIQUE INDEX IF NOT EXISTS idx_readings_dedup_session
    ON readings(device_id, join_session, f_cnt) WHERE f_cnt IS NOT NULL
`)

/**
 * Runs `fn` inside a single transaction and returns its result. IMMEDIATE
 * takes the write lock up front, so a check-then-insert (the dedup path)
 * can't interleave with a concurrent writer. Not reentrant — don't nest.
 */
export function transaction(fn) {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = fn()
    db.exec('COMMIT')
    return result
  } catch (err) {
    try {
      db.exec('ROLLBACK')
    } catch {
      // already rolled back by SQLite (e.g. on a constraint error)
    }
    throw err
  }
}

/** Monotonic counter for bin ids — survives restarts and never reuses an id. */
export function nextSequence(key) {
  const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(key)
  const next = (row ? Number(row.value) : 0) + 1
  db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = ?')
    .run(key, String(next), String(next))
  return next
}
