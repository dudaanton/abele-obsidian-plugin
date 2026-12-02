import { cpSync, mkdirSync, realpathSync } from 'node:fs'
import { dirname, relative, resolve } from 'node:path'

/** Installer admission is keyed by the physical runtime's parent, not just HOME. */
export function isolatedNodeRuntime(cli: string, home: string) {
  const source = realpathSync(cli)
  const runtime = resolve(dirname(source), '../../..')
  const destination = resolve(home, 'runtime')
  cpSync(runtime, destination, { recursive: true, verbatimSymlinks: true })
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
