/**
 * GitHub tabs and an existing agent's tools against an older Enterprise Server, in the app.
 *
 * Such a server knows only the long-standing media types: asked for `raw+json` it answers with
 * the contents API's JSON object, the file in base64 — and past a megabyte with no content at
 * all. The tab and the tool must show the file, never that object. Two servers: `legacy` still
 * honours the plain raw type the plugin asks for; `no-raw` ignores that too, so the plugin's own
 * decoding, and the git blobs API for a large file, are what show it. See
 * `helpers/fakeGithubServer.ts`.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { evalLong, hasTestApi, isObsidianRunning } from './helpers/obsidianCli'
import { onPhone, targets } from './helpers/target'
import { waitForPhoneRoute } from './helpers/phone'
import {
  PRELUDE,
  enableGithub,
  evalAsync,
  restoreGithub,
  startFakeGithub,
  type FakeGithub,
} from './helpers/githubLive'

targets('desktop', 'phone')
const available = isObsidianRunning() && hasTestApi()

/** The server's log is read only while the worker is free, which it is not during an eval. */
const settle = () => new Promise((r) => setTimeout(r, 500))

for (const mode of ['legacy', 'no-raw'] as const) {
  describe.skipIf(!available)(`a GitHub file from an older Enterprise Server (${mode})`, () => {
    let gh: FakeGithub

    beforeAll(async () => {
      gh = await startFakeGithub({ mode })
      if (onPhone())
        await waitForPhoneRoute(async () => {
          const result = await evalLong(`(async () => {
            const response = await requestUrl({url:${JSON.stringify(`${gh.origin}/api/v3/repos/acme/widgets/contents/src/app.ts`)}, headers:{'User-Agent':'sample-fixture','Authorization':'Bearer e2e-token'}})
            if(response.status!==200 || response.json.path!=='src/app.ts')throw Error('Legacy fixture route returned unexpected content')
            return 'ready'
          })()`)
          if (result !== 'ready') throw Error('Legacy fixture route not ready')
        })
      enableGithub(gh.origin)
      evalAsync(`(() => {
        const api = window.__abeleTest
        const config = api.AbeleConfig.getInstance()
        window.__legacyGithubAi = JSON.stringify(config.ai)
        const agent = api.AgentRegistry.getInstance().create({ name: 'Sample existing helper' })
        delete agent.githubConnections
        window.__legacyGithubAgent = agent.id
        const github = { ...config.github }
        delete github.connections
        // Load a saved single-server credential and agent, not a test-only anonymous facade.
        config.applySettings({ ...config.exportSettings(), github })
        api.AgentRegistry.getInstance().notifyConfigReloaded()
        config.version.value++
        return true
      })()`)
    }, 60_000)

    afterAll(async () => {
      if (!available) return
      try {
        evalAsync(`(() => {
          const config = window.__abeleTest.AbeleConfig.getInstance()
          config.ai = JSON.parse(window.__legacyGithubAi)
          window.__abeleTest.AgentRegistry.getInstance().notifyConfigReloaded()
          delete window.__legacyGithubAi
          delete window.__legacyGithubAgent
          return true
        })()`)
        restoreGithub()
      } finally {
        await gh?.stop()
      }
    }, 60_000)

    it('opens as its code, a large one at a line, and a markdown file rendered', async () => {
      const r = evalAsync<{ error?: string; code?: string; long?: string; heading?: string }>(
        `(async () => {
          ${PRELUDE}
          const open = async (url, title) => {
            const leaf = await openTab(url)
            const ok = await until(() => loaded(leaf, title), 20000)
            return ok ? leaf : null
          }
          const report = {}
          const app1 = await open(${JSON.stringify(`${gh.web}/blob/main/src/app.ts`)}, 'app.ts')
          if (!app1) return { error: 'app.ts never loaded' }
          const code = await waitFor(() => {
            const root = app1.view.containerEl
            const error = root.querySelector('.abele-github__error, [role="alert"]')
            if (error) throw Error('GitHub file load failed: '+error.textContent)
            const content = root.querySelector('.abele-github-blob .cm-content')
            return content?.textContent.includes('const widgets = loadWidgets(count)') && content
          }, content => !!content, 'legacy file contents', 10000)
          report.code = code ? code.textContent : app1.view.containerEl.textContent.slice(0, 400)
          const long = await open(${JSON.stringify(`${gh.web}/blob/main/src/long.ts#L200`)}, 'long.ts')
          if (!long) return { error: 'long.ts never loaded' }
          const marked = await until(() => long.view.containerEl.querySelector('.abele-github-code__line_target'), 15000)
          report.long = marked ? marked.textContent : long.view.containerEl.textContent.slice(0, 400)
          const md = await open(${JSON.stringify(`${gh.web}/blob/main/README.md`)}, 'README.md')
          if (!md) return { error: 'README.md never loaded' }
          const h2 = await until(() => md.view.containerEl.querySelector('.abele-github-md h2'), 15000)
          report.heading = h2 ? h2.textContent : md.view.containerEl.textContent.slice(0, 400)
          // Closed together: a tab opened in the place of the last one closed is never laid out.
          for (const l of [app1, long, md]) l.detach()
          return report
        })()`
      )
      expect(r.error).toBeUndefined()
      expect(r.code).toContain('const widgets = loadWidgets(count)')
      expect(r.code).not.toContain('"encoding"')
      expect(r.long).toBe('export const setting200 = 200 // line 200 of a long file, reworked')
      expect(r.heading).toBe('Install')
      await settle()
      const blobs = gh.requests().some((l) => l.includes('/git/blobs/'))
      // Only a server that ignores the raw type makes the tab go to the blob.
      expect(blobs).toBe(mode === 'no-raw')
    })

    it.each(['github_read', 'github_pr_files'])(
      'the existing agent routes an Enterprise pull URL through %s',
      async (name) => {
        const r = evalAsync<{ text: string }>(`(async () => {
        const tool = window.__abeleTest.createAgentTools({ agentId: window.__legacyGithubAgent }).find(t => t.name === ${JSON.stringify(name)})
        return { text: JSON.stringify(await tool.execute('sample-pull', { item: ${JSON.stringify(gh.web + '/pull/42')}, page: 1 })) }
      })()`)
        expect(r.text).toContain(name === 'github_read' ? 'Rework the widget loader' : 'src/app.ts')
      }
    )

    it('an explicit denial still refuses the same Enterprise URL before a request', async () => {
      await gh.drainRequests()
      const before = gh.requests().length
      const r = evalAsync<{ error: string }>(`(async () => {
        const registry = window.__abeleTest.AgentRegistry.getInstance()
        const agent = registry.get(window.__legacyGithubAgent)
        const previous = agent.githubConnections
        try {
          agent.githubConnections = { 'github-legacy': 'off' }
          const tool = window.__abeleTest.createAgentTools({ agentId: agent.id }).find(t => t.name === 'github_read')
          await tool.execute('sample-denied', { item: ${JSON.stringify(gh.web + '/pull/42')}, page: 1 })
          return { error: '' }
        } catch (e) { return { error: e.message } }
        finally { agent.githubConnections = previous }
      })()`)
      expect(r.error).toMatch(/permitted|disabled/i)
      expect(await gh.drainRequests()).toHaveLength(before)
    })

    it("the agent's github_file reads the file as text, a large one from its blob", async () => {
      const r = evalAsync<{ small?: string; long?: string; error?: string }>(`(async () => {
        const tool = window.__abeleTest.createAgentTools({ agentId: window.__legacyGithubAgent }).find((t) => t.name === 'github_file')
        // Keep the real legacy-agent migration fixture, then explicitly select its
        // isolated fake-server connection rather than an unrelated saved credential.
        const connection = window.__abeleTest.AbeleConfig.getInstance().github.connections.find(c => c.server === ${JSON.stringify(gh.origin)})?.id
        if (!connection) return { error: 'no migrated fixture connection' }
        if (!tool) return { error: 'no github_file tool' }
        const text = async (repo) => (await tool.execute('e2e', { repo, connection })).content[0].text
        return {
          small: await text(${JSON.stringify(`${gh.web}/blob/main/src/app.ts`)}),
          long: await text(${JSON.stringify(`${gh.web}/blob/main/src/long.ts#L200-L200`)}),
        }
      })()`)
      expect(r.error).toBeUndefined()
      expect(r.small).toContain('const widgets = loadWidgets(count)')
      expect(r.small).not.toContain('"encoding"')
      expect(r.long).toContain('export const setting200 = 200')
      await settle()
      expect(gh.requests().some((l) => l.includes('/git/blobs/'))).toBe(true)
    })
  })
}
