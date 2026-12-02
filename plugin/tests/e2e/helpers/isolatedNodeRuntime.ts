import { createHash } from 'node:crypto'
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  renameSync,
  rmSync,
} from 'node:fs'
import { dirname, relative, resolve } from 'node:path'

/** Installer admission is keyed by the physical runtime's parent, not just HOME. */
export function isolatedNodeRuntime(cli: string, home: string) {
  const source = realpathSync(cli)
  const runtime = resolve(dirname(source), '../../..')
  const cache = process.env.ABELE_E2E_NODE_RUNTIME_CACHE
  if (!cache) throw Error('Disposable node runtime cache is missing; use the e2e global setup')
  const key = createHash('sha256').update(runtime).digest('hex')
  const parent = resolve(cache, key)
  const destination = resolve(parent, 'runtime')
  if (!existsSync(destination)) {
    mkdirSync(parent, { recursive: true })
    const staging = mkdtempSync(resolve(parent, 'copy-'))
    try {
      cpSync(runtime, staging, { recursive: true, verbatimSymlinks: true })
      renameSync(staging, destination)
    } finally {
      rmSync(staging, { recursive: true, force: true })
    }
  }
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    HOME: home,
    XDG_CONFIG_HOME: resolve(home, '.config'),
    XDG_STATE_HOME: resolve(home, '.local/state'),
    XDG_DATA_HOME: resolve(home, '.local/share'),
    XDG_CACHE_HOME: resolve(home, '.cache'),
    XDG_RUNTIME_DIR: resolve(home, '.run'),
  }
  delete env.ABELE_SERVICE_TRANSITION
  for (const directory of [
    env.XDG_CONFIG_HOME,
    env.XDG_STATE_HOME,
    env.XDG_DATA_HOME,
    env.XDG_CACHE_HOME,
    env.XDG_RUNTIME_DIR,
  ])
    mkdirSync(directory!, { recursive: true, mode: 0o700 })
  return { cli: resolve(destination, relative(runtime, source)), env }
}
