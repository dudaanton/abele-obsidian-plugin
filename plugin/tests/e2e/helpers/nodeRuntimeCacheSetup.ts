import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { resolve } from 'node:path'

let directory: string | undefined
let previous: string | undefined
/** One cache shared by the sequential file workers, removed after all fixtures stop. */
export function setup() {
  mkdirSync('../.scratch', { recursive: true })
  directory = realpathSync(mkdtempSync(resolve('../.scratch/node-runtime-cache-')))
  previous = process.env.ABELE_E2E_NODE_RUNTIME_CACHE
  process.env.ABELE_E2E_NODE_RUNTIME_CACHE = directory
}
export function teardown() {
  if (!directory) return
  try {
    rmSync(directory, { recursive: true, force: true })
  } finally {
    if (previous === undefined) delete process.env.ABELE_E2E_NODE_RUNTIME_CACHE
    else process.env.ABELE_E2E_NODE_RUNTIME_CACHE = previous
    directory = undefined
  }
}
