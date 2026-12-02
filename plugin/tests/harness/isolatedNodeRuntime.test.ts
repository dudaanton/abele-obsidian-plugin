// @vitest-environment node
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  rmSync,
  existsSync,
  symlinkSync,
  realpathSync,
} from 'node:fs'
import { resolve, dirname } from 'node:path'
import { execFileSync } from 'node:child_process'
import { expect, it, vi } from 'vitest'
import { isolatedNodeRuntime } from '../e2e/helpers/isolatedNodeRuntime'

it('launches a private runtime without the source installation record or inherited service environment', () => {
  mkdirSync('../.scratch', { recursive: true })
  const dir = mkdtempSync(resolve('../.scratch/runtime-isolation-'))
  vi.stubEnv('ABELE_SERVICE_TRANSITION', '/sample/installed-transition')
  vi.stubEnv('XDG_CONFIG_HOME', '/sample/installed-config')
  try {
    const installed = resolve(dir, 'installed'),
      runtime = resolve(installed, '1.2.3')
    const cli = resolve(runtime, 'packages/node-daemon/dist/cli.cjs')
    mkdirSync(dirname(cli), { recursive: true })
    mkdirSync(resolve(runtime, 'node_modules'), { recursive: true })
    writeFileSync(resolve(installed, '.installer-owned'), '')
    writeFileSync(resolve(installed, 'config.json'), '{"state":"/sample/private-state"}')
    writeFileSync(resolve(runtime, 'packages/node-daemon/package.json'), '{"version":"1.2.3"}')
    symlinkSync('../packages/node-daemon', resolve(runtime, 'node_modules/sample-daemon'))
    writeFileSync(
      cli,
      `const fs=require('node:fs'),path=require('node:path');
      const runtime=path.resolve(__dirname,'../../..');
      if(fs.existsSync(path.resolve(runtime,'../.installer-owned')))throw Error('Installer configuration differs');
      console.log(JSON.stringify({runtime,home:process.env.HOME,config:process.env.XDG_CONFIG_HOME,state:process.env.XDG_STATE_HOME,transition:process.env.ABELE_SERVICE_TRANSITION??null}));`
    )
    const home = resolve(dir, 'home')
    const prepared = isolatedNodeRuntime(cli, home)
    const result = JSON.parse(
      execFileSync(process.execPath, [prepared.cli], { env: prepared.env, encoding: 'utf8' })
    )
    expect(result).toEqual({
      runtime: resolve(home, 'runtime'),
      home,
      config: resolve(home, '.config'),
      state: resolve(home, '.local/state'),
      transition: null,
    })
    expect(realpathSync(resolve(home, 'runtime/node_modules/sample-daemon'))).toBe(
      resolve(home, 'runtime/packages/node-daemon')
    )
    expect(existsSync(resolve(installed, '.installer-owned'))).toBe(true)
    expect(existsSync(resolve(home, '.config'))).toBe(true)
  } finally {
    vi.unstubAllEnvs()
    rmSync(dir, { recursive: true, force: true })
  }
})
