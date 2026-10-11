// Loads .env into process.env before anything reads it.
//
// Import this FIRST in any entry point (server/index.js, the test sensor) —
// ESM evaluates imports in source order, so putting it at the top guarantees
// modules that read process.env at load time see the file's values.
//
// No dotenv dependency: Node ships process.loadEnvFile() (20.12+ / 21.7+).
// Anything older can still pass the vars in the environment directly, or use
// `node --env-file=.env server/index.js`.

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ENV_PATH = path.join(__dirname, '..', '.env')

if (fs.existsSync(ENV_PATH)) {
  if (typeof process.loadEnvFile === 'function') {
    process.loadEnvFile(ENV_PATH)
  } else {
    console.warn(
      `[env] Found ${ENV_PATH} but this Node build has no process.loadEnvFile().\n` +
        '      Re-run with `node --env-file=.env ...`, or set the variables yourself.',
    )
  }
}

// Set NODE_ENV=production on the machine that serves real users (in .env or the
// host's settings). Where it matters, production is the strict mode: weak
// secrets stop the server from starting instead of printing a warning.
// Evaluated after the .env load above, so a value in .env counts.
export const IS_PRODUCTION = process.env.NODE_ENV === 'production'
