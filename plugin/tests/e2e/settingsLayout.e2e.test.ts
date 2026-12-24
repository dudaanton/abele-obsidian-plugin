import { modalDismiss } from './helpers/modalDismiss'
/**
 * Nothing in the settings pane scrolls sideways, and nothing in it stands in empty space.
 *
 * happy-dom computes no layout, so this is the only tier that can answer the question. It is
 * asked geometrically: take the container's rectangle, walk its descendants, and fail on any
 * whose right edge is past it. `scrollWidth > clientWidth` is not usable — on a wrapped flex
 * row it reports overflow that is not there.
 *
 * Obsidian's off-screen measuring clones, hidden elements and absolute positioning are skipped.
 * Descendants of horizontal clipping containers are measured only as far as they are visible:
 * tabs can legitimately stand beyond a scrolling strip, but the strip itself must fit the pane.
 *
 * The second question is vertical and is asked of a phone. Obsidian stacks a settings row on
 * a phone — `.is-phone .modal .setting-item` is a column — which turns any horizontal flex
 * basis the plugin sets into a height. A 14em basis meant for side-by-side halves became a
 * 224px-tall label and a 224px-tall control, so every row was 496px of mostly nothing. The
 * check is therefore not "is the row short enough" but "does either half of it hold more
 * space than its own contents occupy", which is the shape of that bug and of its relatives.
 *
 * The phone is reached by putting Obsidian's own `is-phone` class on the settings document
 * rather than by emulating a device: those rules are keyed on exactly that class, and adding
 * it neither reloads the app nor leaves anything behind.
 *
 * The Sync tab is measured here as the vault the tier drives has it — not connected. Its connected
 * states (held deletions, waiting settings, the device list, a join waiting, a revoke waiting) need
 * a vault paired with a server, and `syncDialogs.e2e.test.ts` asks the same two questions of them:
 * nothing past the edge at 390 and 320 under the phone's emulation, no half-empty row there and at
 * a desktop width.
 *
 * Requires Obsidian running with the plugin installed — see docs/Testing.md.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import {
  isObsidianRunning,
  evalJson,
  evalLong,
  evalRaw,
  activeVaultName,
} from './helpers/obsidianCli'
import { shotDir } from './helpers/shots'
import { horizontalOverflow } from './helpers/horizontalOverflow'
import { WAIT_PRELUDE } from './helpers/wait'

interface Overflow {
  /** Class names of elements sticking out, with how far past the container they reach. */
  over: string[]
  /** How far the container itself can be scrolled sideways. Must be zero. */
  scroll: number
  /** Halves of a settings row that are taller than what they hold, with the surplus. */
  voids: string[]
}

type Report = Record<string, Overflow>

/**
 * A desktop settings window, one narrow enough that the content pane is phone-column wide, and
 * that same narrow window running Obsidian's phone rules.
 *
 * 620 rather than 360: Obsidian's own settings chrome does not adapt below roughly 600px in a
 * desktop window — its sidebar keeps its width and leaves the plugin under 100px, which no
 * layout survives and which no user ever sees. What matters here is the width of the pane the
 * plugin is given, and at 620 that is about 356px — a phone's column.
 */
const PASSES = [
  { label: '900px', width: 900, phone: false },
  { label: '620px', width: 620, phone: false },
  { label: '620px as a phone', width: 620, phone: true },
]

/**
 * The long-job transport starts after its launch reply and reports asynchronous failures.
 * A hand-started detached promise can otherwise leave the setup polling an unset result.
 */
const probeFor = (phone: boolean, width: number) =>
  `(async () => {
  ${WAIT_PRELUDE}
  app.setting.open()
  app.setting.openTabById('abele')
  const opened = await until(() =>
    app.setting.activeTab?.id === 'abele' &&
    app.setting.activeTab.containerEl.querySelector('.abele-settings__nav .abele-tabs__tab'))
  if (!opened) throw new Error('The Abele settings tab never drew')

  const d = app.setting.activeTab.containerEl.ownerDocument
  const view = d.defaultView
  const qa = (s) => [...d.querySelectorAll(s)]
  // Two frames of the settings window, or a moment where it draws none (covered, minimised).
  const frame = () => new Promise((r) => {
    const t = setTimeout(r, 250)
    view.requestAnimationFrame(() => view.requestAnimationFrame(() => { clearTimeout(t); r() }))
  })
  // What a click set off, drawn: \`ready\` holds, and the window's elements and the size and place
  // of \`rootSel\` are the same two frames running. Expiry fails before any measurement.
  const settle = (ready = () => true, rootSel = '.abele-settings__content') => {
    let last = null
    return waitFor(async () => {
      await frame()
      const root = ready() && d.querySelector(rootSel)
      if (!root) return (last = null)
      const r = root.getBoundingClientRect()
      const now = [d.body.getElementsByTagName('*').length, root.scrollWidth, root.scrollHeight, r.left, r.top, r.width, r.height].join(' ')
      const same = now === last
      last = now
      return same
    }, Boolean, 'settings layout and selected tab: ' + rootSel, 5000, 0)
  }
  const active = (tab) => () =>
    tab.classList.contains('abele-tabs__tab_active') || tab.classList.contains('abele-tabs__tab_disabled')
  const choose = async (tab, rootSel) => {
    if (!tab) throw new Error('Settings tab is missing before selection')
    tab.click()
    try { await settle(active(tab), rootSel) }
    catch (error) { throw new Error('Selecting settings tab ' + tab.textContent.trim() + ': ' + error.message) }
  }

  // The window was resized before this probe: its new width reached, then its layout drawn.
  await waitFor(() => view.outerWidth, value => value === ${width}, 'settings window width', 5000)
  await settle()

  const phoneClasses = ['is-mobile', 'is-phone']
  if (${phone}) {
    d.body.classList.add(...phoneClasses)
    await settle()
  }

  const measure = (rootSel) => {
    const root = d.querySelector(rootSel)
    if (!root) return { over: ['missing ' + rootSel], scroll: -1 }
    const over = (${horizontalOverflow.toString()})(root)

    // A settings row is two halves, each sized around the children it holds. A half taller
    // than the children it holds is holding empty space, which is what a broken row looks
    // like from the outside. Rows measured whole would not show it: theirs added up.
    const voids = []
    for (const row of [...root.querySelectorAll('.abele-obsidian-setting')]) {
      for (const half of ['.setting-item-info', '.setting-item-control']) {
        const el = row.querySelector(half)
        if (!el || !el.children.length) continue
        const rects = [...el.children]
          .map((c) => c.getBoundingClientRect())
          .filter((r) => r.height > 0)
        const height = el.getBoundingClientRect().height
        if (!height || !rects.length) continue
        const held = Math.max(...rects.map((r) => r.bottom)) - Math.min(...rects.map((r) => r.top))
        if (height - held > 4) {
          const name = (row.querySelector('.setting-item-name') || {}).textContent || '?'
          voids.push(name.trim().slice(0, 28) + ' ' + half + ' +' + Math.round(height - held))
        }
      }
    }

    return { over, scroll: root.scrollWidth - root.clientWidth, voids }
  }

  const report = {}
  // Everything the look below adds to the settings and saves, for a run that stops half way.
  const settings = window.__abeleTest?.AbeleConfig.getInstance()
  const settingsBefore = settings && JSON.parse(JSON.stringify(settings.exportSettings()))
  let finished = false
  try {
    const topTabs = () => qa('.abele-settings__nav .abele-tabs__tab')
    for (const tab of topTabs()) {
      const label = tab.textContent.trim()
      await choose(tab)
      report[label] = measure('.abele-settings__content')
    }

    // The startup tab is measured with a script on its list, for the same reason; a name no
    // script has still draws the whole row.
    const cfg = window.__abeleTest?.AbeleConfig.getInstance()
    const startupBefore = cfg?.ai.startupScripts
    if (cfg) {
      cfg.ai = { ...cfg.ai, startupScripts: [{ script: 'Layout probe', devices: 'both' }] }
      await cfg.saveSettings()
    }
    // The scripts page is five pages under one tab. The header buttons and automations ones are
    // measured with an item in them — an empty list says nothing about the rows a real one
    // holds — and the item is deleted again through the page's own confirmation afterwards.
    await choose(topTabs().find((t) => t.textContent.trim() === 'Scripts'))
    const scriptTabs = () => qa('.abele-settings__scripts-tabs .abele-tabs__tab')
    for (const tab of scriptTabs()) {
      const label = tab.textContent.trim()
      await choose(tab)
      const adds = { 'Header buttons': 'Add button', Automations: 'Add automation' }
      const add = adds[label]
        ? qa('.abele-settings__scripts button').find((b) => b.textContent.trim() === adds[label])
        : null
      if (add) {
        add.click()
        await settle()
      }
      report['Scripts → ' + label] = measure('.abele-settings__content')
      if (add) {
        const cards = qa('.abele-settings__scripts .abele-card')
        const trash = cards[cards.length - 1]?.querySelector('.abele-card__actions > :last-child')
        trash?.click()
        await settle()
        qa('.modal button').find((b) => b.textContent.trim() === 'Delete')?.click()
        await settle()
      }
    }

    if (cfg) {
      cfg.ai = { ...cfg.ai, startupScripts: startupBefore ?? [] }
      await cfg.saveSettings()
    }

    await choose(topTabs().find((t) => t.textContent.includes('AI Agent')))
    await choose(
      qa('.abele-ai-settings__tabs .abele-tabs__tab').find((t) => t.textContent.trim() === 'Agents')
    )
    report['AI → Agents'] = measure('.abele-settings__content')

    // The MCP tab, measured with a server in it — an empty list says nothing about a card — and
    // its dialog with a fetched list of tools. The server is put into memory for the look only
    // and taken out again; nothing is saved. A picture of each goes to /tmp/abele-phone/.
    const config = window.__abeleTest?.AbeleConfig.getInstance()
    const mcpBefore = config?.ai.mcpServers
    const shoot = async (name) => {
      const { remote } = require('electron')
      const w = remote.BrowserWindow.getAllWindows().find((x) => x.getTitle().startsWith('Settings - ' + app.vault.getName() + ' - '))
      if (!w) return
      require('fs').mkdirSync(${JSON.stringify(shotDir('abele-phone'))}, { recursive: true })
      const image = await w.webContents.capturePage()
      const tag = ${phone} ? 'phone' : String(view.innerWidth)
      require('fs').writeFileSync(${JSON.stringify(shotDir('abele-phone') + '/settings-')} + name + '-' + tag + '.png', image.toPNG())
    }
    try {
      if (config) {
        const lorem = 'Reads a page of the documentation for a library and returns it as markdown, with the examples kept whole.'
        config.ai = { ...config.ai, mcpServers: [{
          id: 'layout-probe', name: 'context7', url: 'https://mcp.context7.com/mcp', enabled: true,
          keyId: '', headers: { 'X-Team': 'docs' }, fetchedAt: new Date().toISOString(),
          tools: ['resolve-library-id', 'get-library-docs', 'search'].map((name) => ({
            name, description: lorem, inputSchema: { type: 'object', properties: {} },
          })),
        }] }
      }
      await choose(
        qa('.abele-ai-settings__tabs .abele-tabs__tab').find((t) => t.textContent.trim() === 'MCP')
      )
      report['AI → MCP'] = measure('.abele-settings__content')
      await shoot('mcp')
      d.querySelector('.abele-settings__content .abele-card').click()
      await settle(() => true, '.abele-mcp-server')
      report['MCP server dialog'] = measure('.abele-mcp-server')
      await shoot('mcp-server')
      // The settings shell also owns a close button; dismiss only the editor we opened.
      ;(${modalDismiss})(d.querySelector('.abele-mcp-server').closest('.modal')).click()
      await settle(() => !d.querySelector('.abele-mcp-server'))
    } finally {
      if (config) config.ai = { ...config.ai, mcpServers: mcpBefore }
    }
    await choose(
      qa('.abele-ai-settings__tabs .abele-tabs__tab').find((t) => t.textContent.trim() === 'Agents')
    )

    d.querySelector('.abele-card').click()
    await settle(() => true, '.abele-agent-editor')
    for (const section of qa('.abele-agent-editor .abele-tabs__tab')) {
      const label = section.textContent.trim()
      await choose(section, '.abele-agent-editor')
      report['agent editor → ' + label] = measure('.abele-agent-editor')
    }
    finished = true
  } finally {
    // Whatever happened above, the settings document is handed back as it was found.
    d.body.classList.remove(...phoneClasses)
    app.setting.close()
    if (!finished && settings) {
      settings.applySettings(settingsBefore)
      await settings.saveSettings()
    }
  }

  return report
})()`

const resize = (width: number) =>
  `(() => {
    const { remote } = require('electron')
    app.setting.open()
    // This vault's own settings window, by its title "Settings - <vault> - Obsidian 1.x": other
    // vaults open in the same app have theirs, and the first one found was often not ours.
    const w = remote.BrowserWindow.getAllWindows()
      .find((x) => x.getTitle().startsWith('Settings - ' + app.vault.getName() + ' - '))
    if (w) w.setSize(${width}, 800)
    return w ? w.getSize()[0] : 0
  })()`

async function runProbe(phone: boolean, width: number): Promise<Report> {
  return JSON.parse(await evalLong(probeFor(phone, width), 120_000)) as Report
}

const available = isObsidianRunning()

describe.skipIf(!available)('the settings pane', () => {
  const reports = new Map<string, Report>()
  let setupError: Error | undefined

  const reportFor = (label: string): Report => {
    const report = reports.get(label)
    if (!report && setupError) throw setupError
    if (!report) throw new Error(`No report was gathered at ${label}`)
    return report
  }

  beforeAll(async () => {
    for (const pass of PASSES) {
      try {
        // The settings window has its title, by which it is found, only once it has loaded.
        for (const deadline = Date.now() + 15_000; ; ) {
          const width = evalJson<number>(resize(pass.width), 60_000)
          if (width === pass.width) break
          if (Date.now() > deadline)
            throw new Error(
              `the settings window is ${width || 'not there'}, not ${pass.width}px wide`
            )
          await new Promise((resolve) => setTimeout(resolve, 200))
        }
        reports.set(pass.label, await runProbe(pass.phone, pass.width))
      } catch (cause) {
        const error = new Error('Settings layout setup at ' + pass.label + ': ' + String(cause), {
          cause,
        })
        console.error(error)
        // Keep the original error in test results, where the batch reporter reads failures.
        // Stop here: an unsuccessful setup must never replay its actions or probe later passes.
        setupError = error
        break
      }
    }
    console.info(`\n  vault ...................... ${activeVaultName()}\n`)
  }, 400_000)

  afterAll(() => {
    if (!available) return
    try {
      evalJson<number>(resize(900), 60_000)
    } finally {
      // Resizing opens them: left open, they would stand over whatever runs next.
      evalRaw(`(() => { app.setting.close(); return 'closed' })()`)
    }
  })

  for (const pass of PASSES) {
    describe(`at ${pass.label}`, () => {
      it('puts nothing past the right edge of the pane it was given', () => {
        const report = reportFor(pass.label)
        const offenders = Object.entries(report).filter(([, r]) => r.over.length)

        expect(Object.fromEntries(offenders)).toEqual({})
      })

      it('leaves nothing to scroll sideways', () => {
        const report = reportFor(pass.label)
        const scrollers = Object.entries(report).filter(([, r]) => r.scroll !== 0)

        expect(Object.fromEntries(scrollers)).toEqual({})
      })

      it('gives no half of a settings row more room than it fills', () => {
        const report = reportFor(pass.label)
        const offenders = Object.entries(report).filter(([, r]) => r.voids.length)

        expect(Object.fromEntries(offenders)).toEqual({})
      })

      it('actually reached every screen', () => {
        // Without this a probe that silently failed to open the editor would report nothing
        // wrong, which reads exactly like a pass.
        const report = reportFor(pass.label)

        expect(Object.keys(report)).toContain('AI → Agents')
        expect(Object.keys(report)).toEqual(
          expect.arrayContaining(['AI → MCP', 'MCP server dialog'])
        )
        expect(Object.keys(report)).toEqual(
          expect.arrayContaining([
            'Scripts → Library',
            'Scripts → Header buttons',
            'Scripts → Automations',
            'Scripts → Startup',
            'Scripts → General',
          ])
        )
        expect(Object.keys(report).filter((k) => k.startsWith('agent editor'))).toHaveLength(6)
      })
    })
  }
})
