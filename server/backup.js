// Point-in-time copy of the database:  npm run backup
//
// Everything BinSight knows (the bins and their whole reading history) lives
// in one SQLite file, so losing that file or the disk under it loses it all.
// This writes a consistent copy with VACUUM INTO, which is safe while the
// server is running (it reads a snapshot, it doesn't stop writes), into
// data/backups/ (or BINSIGHT_BACKUP_DIR) and keeps the newest KEEP copies.
//
// Schedule it (Task Scheduler, cron, the host's job runner) and, for real
// protection, copy data/backups somewhere that isn't this machine.

import './env.js'
import fs from 'node:fs'
import path from 'node:path'
import { db, DB_PATH } from './db.js'

const KEEP = Number(process.env.BINSIGHT_BACKUP_KEEP) > 0 ? Number(process.env.BINSIGHT_BACKUP_KEEP) : 14

if (DB_PATH === ':memory:') {
  console.error('[backup] BINSIGHT_DB is :memory: — nothing on disk to back up.')
  process.exit(1)
}

const dir = process.env.BINSIGHT_BACKUP_DIR || path.join(path.dirname(DB_PATH), 'backups')
fs.mkdirSync(dir, { recursive: true })

const stamp = new Date().toISOString().replace(/[:T]/g, '-').replace(/\..+$/, '')
const target = path.join(dir, `binsight-${stamp}.db`)

// VACUUM INTO takes a string literal, not a bound parameter; escape quotes.
db.exec(`VACUUM INTO '${target.replace(/'/g, "''")}'`)
db.close()

const sizeKb = Math.round(fs.statSync(target).size / 1024)
console.log(`[backup] wrote ${target} (${sizeKb} KB)`)

const old = fs
  .readdirSync(dir)
  .filter((f) => /^binsight-.*\.db$/.test(f))
  .sort()
  .reverse()
  .slice(KEEP)
for (const f of old) {
  fs.rmSync(path.join(dir, f))
  console.log(`[backup] removed old copy ${f}`)
}
