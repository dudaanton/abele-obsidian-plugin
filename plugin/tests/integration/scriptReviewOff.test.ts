/**
 * `ai.reviewScripts` off: no script and no template waits for a review, whoever wrote it and
 * wherever it came from. Nothing that ran that way is recorded as approved, so switching the
 * review back on holds it again.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import { Notice, type App, type TFile } from 'obsidian'
import { useVault } from '../helpers/testEnv'
import { setScriptConnection } from '../helpers/scriptConnection'
import { templateHarness } from '../helpers/templateHarness'
import { AbeleConfig } from '@/services/AbeleConfig'
import { DEFAULT_AI_SETTINGS } from '@/ai/types'
import { ScopeResolver } from '@/ai/ScopeResolver'
import type { ToolContext } from '@/ai/toolContext'
import { createCreateFileTool } from '@/ai/tools/CreateFileTool'
import { createCopyFileTool } from '@/ai/tools/CopyFileTool'
import { createScriptTools } from '@/ai/tools/ScriptTool'
import { ScriptService } from '@/scripting/ScriptService'
import {
  noteLocalScriptWrite,
  ScriptTrust,
  TEMPLATE_TRUST_KEY,
  TRUST_KEY,
} from '@/scripting/ScriptTrust'
import { ScriptRuns } from '@/scripting/ScriptRuns'
import { runStartupScripts } from '@/scripting/startupRunner'
import { AGENT_SCRIPT_WRITES_KEY } from '@/scripting/trust/agentScriptWrites'
import { LOCAL_SCRIPT_UPGRADE_KEY } from '@/scripting/trust/localScriptUpgrade'
import { activateScriptProvenance } from '@/scripting/trust/scriptTrustStorage'
import {
  approvedScript,
  assertScriptContext,
  scriptForExecution,
} from '@/scripting/trust/scriptExecutionGate'
import { TemplateService } from '@/templates/TemplateService'

const review = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => false))
vi.mock('@/scripting/reviewScript', () => ({ reviewScript: review }))

const path = 'Scripts/sample.js'
const source = '// @name Sample\nreturn "sample result"\n'
const command = 'review-waiting-scripts'
let app: App
let service: ScriptService
let commands: Map<string, { checkCallback?: (checking: boolean) => boolean }>

function configure() {
  const config = AbeleConfig.getInstance()
  config.ai = { ...DEFAULT_AI_SETTINGS, scriptsEnabled: true, scriptsFolder: 'Scripts' }
  commands = new Map()
  ;(config as unknown as { plugin: unknown }).plugin = {
    addCommand: (one: { id: string }) => void commands.set(one.id, one),
    removeCommand: (id: string) => void commands.delete(id),
    addStatusBarItem: () => createDiv(),
    register: vi.fn(),
  }
}

/** The setting as a save here, or a settings file arriving from another device, leaves it. */
function setReview(on: boolean) {
  const config = AbeleConfig.getInstance()
  config.ai = { ...config.ai, reviewScripts: on }
  config.version.value++
  ;(config as unknown as { tellSaved(): void }).tellSaved()
}

beforeEach(async () => {
  app = useVault([{ path: 'Notes/sample.md', content: 'Sample note' }]) as unknown as App
  ScriptService.destroy()
  ScriptTrust.reset()
  ScriptRuns.destroy()
  Notice.shown.length = 0
  review.mockReset().mockResolvedValue(false)
  configure()
  ScopeResolver.getInstance().setFullVaultAccess(true)
  service = ScriptService.getInstance()
  await service.discover()
})

afterEach(() => {
  ScriptService.destroy()
  ScriptRuns.destroy()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  document.querySelectorAll('.notice').forEach((el) => el.remove())
})

async function agentWrites(at = path, text = source) {
  await createCreateFileTool().execute('create', { path: at, content: text })
  await service.discover()
}
const records = () =>
  [AGENT_SCRIPT_WRITES_KEY, TRUST_KEY, TEMPLATE_TRUST_KEY, LOCAL_SCRIPT_UPGRADE_KEY].map((key) =>
    JSON.stringify(app.loadLocalStorage(key))
  )

describe('with the review of scripts off', () => {
  it.each(['command', 'note', 'link', 'automation', 'startup', 'agent', 'script', 'view'] as const)(
    'runs an agent-written script from %s, with no dialog and no approval recorded',
    async (from) => {
      setReview(false)
      await agentWrites()
      const before = records()
      expect(await service.execute(path, {}, { source: from })).toBe('sample result')
      expect(review).not.toHaveBeenCalled()
      expect(service.waitingScripts()).toEqual([])
      expect(records()).toEqual(before)
    }
  )

  it('runs a lint rule, a startup script, a listener and an interceptor', async () => {
    setReview(false)
    await agentWrites('Scripts/rule.js', '// @name Rule\n// @lint\nfunction check() { return 7 }')
    await agentWrites(
      'Scripts/interceptor.js',
      '// @name Interceptor\n// @interceptor\nreturn { seen: true }'
    )
    await agentWrites()
    const rule = (await service.definition('Scripts/rule.js')) as { check(): number }
    expect(rule.check()).toBe(7)
    expect(
      await service.intercept(
        'Scripts/interceptor.js',
        { message: {}, chat: {} },
        new AbortController().signal
      )
    ).toEqual({ seen: true })
    const report = await runStartupScripts({
      queue: [service.get(path)!],
      paused: false,
      execute: (at, params, options) => service.execute(at, params, options),
      storage: { load: () => null, save: () => {} },
      notify: () => {},
    })
    expect(report).toEqual([{ name: 'Sample', outcome: 'done' }])
    const revision = service.get(path)!.hash
    expect(
      await service.execute(
        path,
        {},
        { background: { id: 'sample-task', revision, log: vi.fn(), stop: vi.fn() } }
      )
    ).toBe('sample result')
  })

  it('leaves the tool mode to decide, and records nothing when an agent runs its own script', async () => {
    setReview(false)
    await agentWrites()
    const before = records()
    const tool = createScriptTools().find((one) => one.name === 'script_sample')!
    const context = {
      scope: ScopeResolver.getInstance(),
      app,
      interactive: true,
      session: { getToolMode: () => 'auto' },
    } as unknown as ToolContext
    const result = await tool.execute('run', {}, undefined, context)
    expect(result.content[0]).toMatchObject({ text: 'sample result' })
    expect(records()).toEqual(before)
  })

  it('runs a version another device brought, without arming or forgetting the other switch', async () => {
    await app.vault.create(path, source)
    await service.discover()
    service.setConfirmForeign(true)
    await app.vault.modify(app.vault.getFileByPath(path) as TFile, source.replace('result', 'two'))
    await service.discover()
    expect(service.waitingScripts()).toHaveLength(1)
    setReview(false)
    expect(await service.execute(path, {}, { source: 'automation' })).toBe('sample two')
    await service.discover()
    setReview(true)
    await expect(service.execute(path, {}, { source: 'automation' })).rejects.toThrow(/confirmed/)
  })

  it('takes the scripts as they are when the review is switched on, not when the other setting arrived', async () => {
    setReview(false)
    const config = AbeleConfig.getInstance()
    config.ai = { ...config.ai, confirmForeignScripts: true }
    await app.vault.create(path, source)
    await service.discover()
    expect(ScriptTrust.getInstance().active()).toBe(false)
    service.setConfirmForeign(true)
    expect(ScriptTrust.getInstance().active()).toBe(false)
    setReview(true)
    expect(await service.execute(path, {}, { source: 'automation' })).toBe('sample result')
    await app.vault.modify(app.vault.getFileByPath(path) as TFile, source.replace('result', 'two'))
    await service.discover()
    await expect(service.execute(path, {}, { source: 'automation' })).rejects.toThrow(/confirmed/)
  })
})

describe('switching the review off and on again', () => {
  it('lets a waiting script run at once, closes its notice and hides the review command', async () => {
    service.init()
    await service.ready
    await agentWrites()
    await expect(service.execute(path, {}, { source: 'automation' })).rejects.toThrow(/approval/)
    expect(document.querySelectorAll('.notice')).toHaveLength(1)
    expect(commands.get(command)!.checkCallback!(true)).toBe(true)

    setReview(false)
    expect(document.querySelectorAll('.notice')).toHaveLength(0)
    expect(commands.get(command)!.checkCallback!(true)).toBe(false)
    expect(await service.execute(path, {}, { source: 'automation' })).toBe('sample result')

    setReview(true)
    await expect(service.execute(path, {}, { source: 'automation' })).rejects.toThrow(/approval/)
    expect(commands.get(command)!.checkCallback!(true)).toBe(true)
    expect(document.querySelectorAll('.notice')).toHaveLength(1)
  })

  it('refuses a script checked while the review was off once it is on', async () => {
    setReview(false)
    await agentWrites()
    const script = await scriptForExecution(app, path)
    expect(() => assertScriptContext(app, script)).not.toThrow()
    setReview(true)
    expect(() => assertScriptContext(app, script)).toThrow(/approval/)
  })

  it('gives a copy of an unreviewed script, and what such a script writes, no approval', async () => {
    setReview(false)
    await agentWrites()
    await createCopyFileTool().execute('copy', { from: path, to: 'Scripts/copy.js' })
    // What a script writes is a script author's write.
    await createCreateFileTool({ scriptAuthor: true }).execute('create', {
      path: 'Scripts/made.js',
      content: '// @name Made\nreturn "made"',
    })
    await service.discover()
    setReview(true)
    for (const one of [path, 'Scripts/copy.js', 'Scripts/made.js'])
      await expect(service.execute(one, {}, { source: 'automation' })).rejects.toThrow(/approval/)
  })

  it('keeps an approved script and its copy approved', async () => {
    await noteLocalScriptWrite(path, source)
    await app.vault.create(path, source)
    await service.discover()
    setReview(false)
    expect((await approvedScript(app, path)).path).toBe(path)
    await createCopyFileTool().execute('copy', { from: path, to: 'Scripts/copy.js' })
    await service.discover()
    setReview(true)
    for (const one of [path, 'Scripts/copy.js'])
      expect(await service.execute(one, {}, { source: 'automation' })).toBe('sample result')
  })
})

describe('scripts of a sync connection', () => {
  const connect = async (facet: 'personal' | 'scoped') => {
    const factory = new IDBFactory()
    vi.stubGlobal('indexedDB', factory)
    const binding = {
      endpoint: 'https://sync.example.test',
      vaultId: 'sample-vault',
      principal: 'sample-device',
      facet,
      grantId: facet === 'scoped' ? 'sample-grant' : null,
    }
    setScriptConnection(app as never, binding)
    return activateScriptProvenance(app, binding, factory)
  }

  it('runs a received version nobody approved, and holds it again afterwards', async () => {
    const trust = await connect('personal')
    await app.vault.create(path, source)
    await trust.provenance.record(path, 'sample-file')
    await service.discover()
    await expect(scriptForExecution(app, path)).rejects.toThrow(/approval/)
    setReview(false)
    expect(await service.execute(path, {}, { source: 'automation' })).toBe('sample result')
    setReview(true)
    await expect(scriptForExecution(app, path)).rejects.toThrow(/approval/)
    trust.store.close()
  })

  it('still refuses scripts on a shared connection', async () => {
    const trust = await connect('scoped')
    await app.vault.create(path, source)
    await service.discover()
    setReview(false)
    await expect(scriptForExecution(app, path)).rejects.toThrow(/refuse/)
    trust.store.close()
  })
})

describe('templates', () => {
  it('runs a template nobody confirmed, records nothing, and holds it once the review is on', async () => {
    const env = templateHarness()
    app = env.app
    configure()
    const template = await env.template('Plain body', { callbacks: 'command:sample:run' })
    const make = () => TemplateService.getInstance().createNoteFromTemplate(template, new Map())
    await make()
    expect(env.commands.executeCommandById).not.toHaveBeenCalled()
    expect(document.querySelectorAll('.notice')).toHaveLength(1)

    setReview(false)
    expect(document.querySelectorAll('.notice')).toHaveLength(0)
    await make()
    expect(env.commands.executeCommandById).toHaveBeenCalledOnce()
    expect(app.loadLocalStorage(TEMPLATE_TRUST_KEY) ?? null).toBeNull()
    expect(document.querySelectorAll('.notice')).toHaveLength(0)

    setReview(true)
    await make()
    expect(env.commands.executeCommandById).toHaveBeenCalledOnce()
    expect(document.querySelectorAll('.notice')).toHaveLength(1)
  })
})
