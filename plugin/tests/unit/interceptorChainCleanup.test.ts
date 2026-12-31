import { readFileSync } from 'node:fs'
import { expect, it, vi } from 'vitest'

const source = readFileSync('tests/e2e/interceptorChain.e2e.test.ts', 'utf8')
const setupTail = source.slice(
  source.indexOf('  P.firstWas ='),
  source.indexOf('  return JSON.stringify({ indexed:')
)
const cleanup = source.match(/const cleanup = (`[\s\S]*?`)\n\nconst run/)![1]

it.each([false, true])(
  'restores settings publication after fixture cleanup fails=%s',
  async (fails) => {
    const save = vi.fn(async () => {})
    const config = Object.create({ saveSettings: save })
    const window = { __abeleChainProbe: {} }
    const lookup = vi.fn(() => {
      if (fails) throw Error('sample leaf cleanup failed')
      return null
    })
    const prelude = `
    const P = window.__abeleChainProbe
    const T = { AbeleConfig: { getInstance: () => fixtureConfig }, ScriptService: { getInstance: () => ({ discover: async () => {} }) } }
    const session = () => null
    const document = {}
    const app = { vault: { getAbstractFileByPath: lookup } }
    const restoreScriptFixture = () => fixtureConfig.saveSettings()
  `
    const prepare = new Function(
      'window',
      'fixtureConfig',
      'lookup',
      prelude +
        `
    const first = {}
    Object.assign(P, { fixture: {}, agents: [], scripts: [], createdDirs: [] })
    ` +
        setupTail
    )
    const run = new Function('prelude', 'modalDismiss', 'CHAT', `return ${cleanup}`)(
      prelude,
      '() => []',
      'Sample.md'
    )
    prepare(window, config, lookup)
    expect(config.saveSettings).not.toBe(save)
    expect(
      await new Function('window', 'fixtureConfig', 'lookup', 'globalThis', `return ${run}`)(
        window,
        config,
        lookup,
        {}
      )
    ).toBe(fails ? 'sample leaf cleanup failed' : 'ok')
    expect(config.saveSettings).toBe(save)
    expect(Object.hasOwn(config, 'saveSettings')).toBe(false)
    expect(save).toHaveBeenCalledOnce()
  }
)
