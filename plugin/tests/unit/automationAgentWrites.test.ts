/**
 * An automation whose script hands the work on: to an agent, a template, an archive.
 *
 * The notes written that way are the script's own doing as much as the ones it writes itself. An
 * agent told to tidy the note that set the rule off would otherwise set it off again, and every
 * round is a paid model call. The agent keeps its hands free, and other rules still see its work.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TFile } from 'obsidian'
import { strToU8, zipSync } from 'fflate'
import { AutomationService } from '@/automations/AutomationService'
import { forgetNotices } from '@/automations/runAutomation'
import { normalizeRule } from '@/automations/types'
import { AgentRegistry } from '@/ai/agents/AgentRegistry'
import { createAgent } from '@/ai/agents/types'
import { DEFAULT_AI_SETTINGS } from '@/ai/types'
import type { AgentTool, ModelConfig } from '@/ai/client'
import { ScriptService } from '@/scripting/ScriptService'
import { ScriptRuns } from '@/scripting/ScriptRuns'
import { buildScriptContext } from '@/scripting/ScriptContext'
import { TemplateService } from '@/templates/TemplateService'
import * as vaultUtils from '@/helpers/vaultUtils'
import { AbeleConfig } from '@/services/AbeleConfig'
import type { FakeApp } from '../helpers/fakeVault'
import { useVault } from '../helpers/testEnv'

const work = vi.hoisted(() => ({ calls: [] as [string, Record<string, unknown>][] }))
vi.mock('@/ai/client/AgentLoop', () => ({
  AgentLoop: class {
    subscribe() {
      return () => {}
    }
    async run(options: { tools: AgentTool[] }) {
      for (const [name, args] of work.calls)
        await options.tools.find((tool) => tool.name === name)!.execute('sample', args)
      return { messages: [{ role: 'assistant', content: [{ type: 'text', text: 'tidied' }] }] }
    }
  },
}))

const NOTE = 'Notes/Sample.md'
let app: FakeApp
let config: AbeleConfig

const file = (path: string) => app.vault.getAbstractFileByPath(path) as TFile
const runs = (name: string) =>
  ScriptRuns.getInstance().runs.value.filter((run) => run.name === name)

async function register(name: string, code: string) {
  const path = `Scripts/${name}.js`
  await app.vault.create(path, `// @name ${name}\n${code}`)
  const scripts = (ScriptService.getInstance() as unknown as { scripts: Map<string, unknown> })
    .scripts
  scripts.set(path, { path, code, commandId: '', meta: { name, description: '', params: [] } })
}

/** What Obsidian does after a save: the cache re-parsed, then `changed`. */
function reindex(path: string, frontmatter: Record<string, unknown>, body = '') {
  app.setFrontmatter(path, frontmatter)
  app.emit('metadataCache', 'changed', file(path), body)
}

const settle = () => vi.advanceTimersByTimeAsync(50)

const rule = (id: string, scriptName: string) =>
  normalizeRule({ id, name: id, event: 'note.changed', scriptName, throttleSeconds: 0 })

beforeEach(() => {
  vi.useFakeTimers()
  app = useVault([
    { path: NOTE, frontmatter: { stage: 0 }, content: 'sample' },
    { path: 'Notes/Other.md', frontmatter: { stage: 0 }, content: 'other' },
  ])
  config = AbeleConfig.getInstance()
  config.ai = { ...DEFAULT_AI_SETTINGS, enabled: true, scriptsEnabled: true }
  config.automations = []
  ScriptRuns.destroy()
  ScriptService.destroy()
  AutomationService.destroy()
  forgetNotices()
  work.calls = []
  const agent = createAgent({ name: 'Sample', permissionMode: 'allow-all', fullVaultAccess: true })
  const registry = AgentRegistry.getInstance()
  vi.spyOn(registry, 'defaultAgent').mockReturnValue(agent)
  vi.spyOn(registry, 'resolveModel').mockReturnValue({ id: 'sample' } as ModelConfig)
  vi.spyOn(registry, 'buildSystemPrompt').mockResolvedValue('')
})

afterEach(() => {
  AutomationService.destroy()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('an agent started by an automation', () => {
  beforeEach(async () => {
    await register('Tidy', "return agent('Tidy this note: ' + event.path)")
    await register('Watch', "return 'seen'")
    config.automations = [rule('tidy', 'Tidy'), rule('watch', 'Watch')]
    AutomationService.getInstance().start(app as never)
    work.calls = [
      ['read', { path: NOTE }],
      ['edit', { path: NOTE, old_string: 'sample', new_string: 'tidy sample' }],
    ]
  })

  it('edits the note without setting off the rule that started it, only the others', async () => {
    await app.vault.modify(file(NOTE), 'a sample')
    reindex(NOTE, { stage: 1 })
    await settle()

    expect(runs('Tidy')).toMatchObject([{ status: 'done', result: 'tidied' }])
    expect(await app.vault.read(file(NOTE))).toBe('a tidy sample')
    expect(runs('Watch')).toHaveLength(1)

    reindex(NOTE, { stage: 2 }, 'a tidy sample')
    await settle()

    expect(runs('Tidy')).toHaveLength(1)
    expect(runs('Watch')).toHaveLength(2)
  })

  it('leaves the rule listening to notes the agent did not touch', async () => {
    await app.vault.modify(file(NOTE), 'a sample')
    reindex(NOTE, { stage: 1 })
    await settle()
    await app.vault.modify(file('Notes/Other.md'), 'other, sample')
    work.calls = []
    reindex('Notes/Other.md', { stage: 1 })
    await settle()

    expect(runs('Tidy')).toHaveLength(2)
  })
})

describe('what a script writes without naming it', () => {
  const written: string[] = []
  const context = () =>
    buildScriptContext({
      params: {},
      logs: [],
      signal: new AbortController().signal,
      onWrite: (path: string) => written.push(path),
    } as never)

  beforeEach(() => {
    written.length = 0
  })

  it('is told for every file unpacked from an archive', async () => {
    const bytes = zipSync({ 'one.md': strToU8('1'), 'sub/two.md': strToU8('2') })
    await app.vault.createBinary('sample.zip', bytes.slice().buffer)

    await context().unzip('sample.zip', 'Output')

    expect(written).toEqual(['Output/one.md', 'Output/sub/two.md'])
  })

  it('is told for the note made from a template', async () => {
    const template = {
      file: { path: 'Templates/Sample.md' },
      targetProperties: [],
      getBody: async () => 'body',
    }
    vi.spyOn(vaultUtils, 'openFile').mockResolvedValue(undefined)
    const service = TemplateService.getInstance()
    vi.spyOn(service, 'discoverTemplates').mockReturnValue([template] as never)
    vi.spyOn(service, 'createNoteFromTemplate').mockImplementation(
      async (_template, _values, _signal, writeApp) =>
        (await writeApp!.vault.create('Notes/Made.md', 'body')) as TFile
    )

    await context().createFromTemplate('Templates/Sample.md')

    expect(written).toEqual(['Notes/Made.md'])
  })
})
