/**
 * "Review scripts before they run", switched off and on again through Settings, on a desktop and
 * in the phone layout (390×844, `emulateMobile`).
 *
 * - a script an agent wrote waits: its library card says so, and so does the chat's Review line;
 * - the switch goes off in Settings › Scripts › General: the line is gone, the card holds neither
 *   the badge nor the review action, and its run button runs that same script at once;
 * - the switch goes on: the version that ran unreviewed waits again, and so does the next one the
 *   agent writes, whose run button opens the review instead of running it;
 * - the Scripts group in the agent editor and in a chat's tools lists the script, and no row for
 *   answering its form;
 * - an import that carries the switch off says that the review stays on here.
 *
 * Every screen is pictured into the `abele-script-review-switch` shot folder. The settings, this
 * device's script records, the chat and the folder are put back afterwards.
 */
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { toText } from '@/transfer/frames'
import { encodePayload } from '@/transfer/payload'
import { openChatSetup } from '../helpers/chatProbeInteractions'
import { settledGeometry } from '../helpers/settledGeometry'
import { horizontalOverflow } from './helpers/horizontalOverflow'
import { probePrelude } from './helpers/layoutProbe'
import { modalDismiss } from './helpers/modalDismiss'
import { vaultCli } from './helpers/obsidianCli'
import { showAs, windowSize } from './helpers/phoneWindow'
import { SCRIPT_FIXTURE, type ScriptFixtureSnapshot } from './helpers/scriptFixture'
import { shotDir } from './helpers/shots'

const shots = shotDir('abele-script-review-switch')
/** An attempt cut short leaves its folder behind; the next one must not meet it. */
const FOLDER = `ScriptReviewSwitchProbe-${randomUUID().slice(0, 8)}`
const SCRIPTS = `${FOLDER}/Scripts`
const PATH = `${SCRIPTS}/sample-report.js`
const CHAT = `${FOLDER}/sample.abchat`
const NAME = 'Sample weekly report'
const source = (says: string) =>
  `// @name ${NAME}\n// @description Counts the sample notes of a week\n// @icon rocket\nreturn ${JSON.stringify(says)}`
const FIRST = source('first')
const SECOND = source('second')

/** One picture, and what reaches past the right edge of the screen it shows. */
interface Look {
  shot: string
  over: string[]
}

const PRELUDE = `
  ${probePrelude(shots)}
  const T = window.__abeleTest
  const config = T.AbeleConfig.getInstance()
  const chats = T.ChatService.getInstance()
  const scripts = () => T.ScriptService.getInstance()
  const must = async (what, fn, ms = 8000) => {
    if (!(await until(fn, ms))) throw new Error('Timed out waiting for ' + what)
    return fn()
  }
  const labelled = (root, selector, text) =>
    [...root.querySelectorAll(selector)].find((el) => el.textContent.trim() === text)

  /** The plugin's settings, which a desktop may draw in a window of their own. */
  const settings = () =>
    app.setting.activeTab?.id === 'abele'
      ? app.setting.activeTab.containerEl.querySelector('.abele-settings')
      : null
  const page = () => settings().querySelector('.abele-settings__content')
  const settingsPage = async (name) => {
    app.setting.open()
    app.setting.openTabById('abele')
    await must('the settings', settings)
    await wait(300)
    const nav = () => {
      const tab = settings()?.querySelector('.abele-settings__nav .abele-tabs__tab')
      return !!tab && tab.getBoundingClientRect().width > 0
    }
    // A phone keeps the page the settings were left on: back to the list of pages first.
    if (!nav()) {
      const doc = settings().ownerDocument
      ;(doc.querySelector('.abele-settings__back') ?? doc.querySelector('.modal-setting-back-button'))?.click()
    }
    await must('the list of settings pages', nav)
    labelled(settings(), '.abele-settings__nav .abele-tabs__tab', name).click()
  }
  const scriptsPage = async (name) => {
    await settingsPage('Scripts')
    const tab = () => labelled(settings(), '.abele-settings__scripts-tabs .abele-tabs__tab', name)
    ;(await must('Scripts › ' + name, tab)).click()
    await must('Scripts › ' + name + ' to be chosen', () => tab().classList.contains('abele-tabs__tab_active'))
  }
  const closeSettings = async () => {
    app.setting.close()
    await wait(300)
  }

  const reviewSwitch = () => page()?.querySelector('.abele-review-scripts [role="checkbox"]')
  const card = () =>
    [...page().querySelectorAll('.abele-card')].find((el) => el.textContent.includes(${JSON.stringify(PATH)}))
  const cardState = () => ({
    waiting: !!card().querySelector('.abele-script-waiting'),
    review: !!card().querySelector('.abele-script-review-action'),
  })
  const pressRun = () => card().querySelector('[aria-label="Run this script now"]').click()
  const runs = () => T.ScriptRuns.getInstance().runs.value.filter((run) => run.path === ${JSON.stringify(PATH)})
  /** The review dialog, in whichever window it opened. */
  const reviewDialog = () => {
    for (const doc of new Set([document, settings()?.ownerDocument ?? document])) {
      const dialog = doc.querySelector('.abele-script-review')
      if (dialog) return dialog
    }
    return null
  }

  const chatRoot = () =>
    [...document.querySelectorAll('.abele-ai-chat')].find((el) => el.getBoundingClientRect().height > 0)
  const reviewLine = () => chatRoot()?.querySelector('.abele-chat-script-review')
  /** The chat brought back on screen, the settings gone from over it. */
  const showChat = async () => {
    await closeSettings()
    await chats.revealSidebar({ focus: false })
    await must('the chat', chatRoot)
  }

  /** Whatever slides in is let come to rest first, so it is measured where it stays. */
  const look = async (label, root) => {
    await (${settledGeometry.toString()})(() => root.getBoundingClientRect().toJSON(), () => wait(50), () => Date.now())
    return { shot: await shoot(label, root.ownerDocument), over: (${horizontalOverflow.toString()})(root) }
  }
`

let vault: ReturnType<typeof vaultCli>
let size: [number, number]
beforeAll(() => {
  const name = process.env.OBSIDIAN_TEST_VAULT
  if (!name) throw new Error('Needs an exclusively leased pool vault')
  vault = vaultCli(name)
  size = windowSize(vault)
})
afterAll(async () => {
  if (vault && size) await showAs(vault, size[0], size[1], false)
})

const expectClean = (looks: Look[]) => {
  console.info(JSON.stringify(looks))
  for (const one of looks) {
    expect(one.shot).toMatch(/\.png$/)
    expect(one.over, one.shot).toEqual([])
  }
}

describe.each([false, true])('the review of scripts, switched off and on (phone: %s)', (mobile) => {
  const device = mobile ? 'phone' : 'desktop'
  let fixture: ScriptFixtureSnapshot | undefined
  /** This device's records the script fixture does not keep itself. */
  let records: { writes: unknown; dismissed: unknown; activeTab: string } | undefined

  beforeAll(async () => {
    await showAs(vault, mobile ? 390 : 1280, mobile ? 844 : 900, mobile)
    records = vault.evalAwait(`(async () => ({
      writes: app.loadLocalStorage('abele-agent-script-writes') ?? null,
      dismissed: app.loadLocalStorage('abele-script-notice-dismissed') ?? null,
      activeTab: window.__abeleTest.ChatService.getInstance().activeTabId.value ?? '',
    }))()`)
    fixture = vault.evalAwait<ScriptFixtureSnapshot>(
      `(async () => { ${SCRIPT_FIXTURE}; return await saveScriptFixture() })()`
    )
    vault.evalAwait(`(async () => {
      ${SCRIPT_FIXTURE}
      ${PRELUDE}
      for (const folder of [${JSON.stringify(FOLDER)}, ${JSON.stringify(SCRIPTS)}]) await app.vault.createFolder(folder)
      await enableScriptFixture(${JSON.stringify(SCRIPTS)})
      config.ai = { ...config.ai, reviewScripts: true }
      await config.saveSettings()
      const meta = { v: 2, k: 'meta', type: 'abele-chat', created: '2026-01-02', title: 'Sample script switch' }
      const file = await app.vault.create(${JSON.stringify(CHAT)}, JSON.stringify(meta) + '\\n')
      await chats.openChatFile(file)
      await showChat()
      return true
    })()`)
  })

  afterAll(() => {
    const undone: unknown[] = []
    const step = (work: () => unknown) => {
      try {
        work()
      } catch (error) {
        undone.push(error)
      }
    }
    // Each on its own: a screen that will not close must not leave the review switched off.
    step(() =>
      vault.evalAwait(`(async () => {
        ${PRELUDE}
        reviewDialog()?.querySelector('.abele-modal__footer button:not(.mod-cta)')?.click()
        ;(${modalDismiss.toString()})(settings()?.ownerDocument.querySelector('.abele-transfer-scan')?.closest('.modal'))?.click()
        await closeSettings()
        await closeDialog()
        const session = chats.getSessionByFile(${JSON.stringify(CHAT)})
        if (session) await chats.deleteChat(session.id)
        const before = ${JSON.stringify(records?.activeTab ?? '')}
        if (before && chats.tabOrder.value.includes(before)) chats.switchTab(before)
        const folder = app.vault.getAbstractFileByPath(${JSON.stringify(FOLDER)})
        if (folder) await app.vault.delete(folder, true)
        return true
      })()`)
    )
    if (fixture)
      step(() =>
        vault.evalAwait(
          `(async () => { ${SCRIPT_FIXTURE}; await restoreScriptFixture(${JSON.stringify(fixture)}); return true })()`
        )
      )
    if (records) {
      const kept = records
      step(() => {
        const back = vault.evalAwait(`(() => {
          app.saveLocalStorage('abele-agent-script-writes', ${JSON.stringify(kept.writes)})
          app.saveLocalStorage('abele-script-notice-dismissed', ${JSON.stringify(kept.dismissed)})
          return {
            writes: app.loadLocalStorage('abele-agent-script-writes') ?? null,
            dismissed: app.loadLocalStorage('abele-script-notice-dismissed') ?? null,
            review: window.__abeleTest.AbeleConfig.getInstance().ai.reviewScripts ?? null,
            folder: !!app.vault.getAbstractFileByPath(${JSON.stringify(FOLDER)}),
          }
        })()`)
        expect(back).toEqual({
          writes: kept.writes,
          dismissed: kept.dismissed,
          review: fixture?.ai.reviewScripts ?? null,
          folder: false,
        })
      })
    }
    if (undone.length)
      throw new AggregateError(undone, 'script review cleanup: ' + undone.map(String).join('; '))
  })

  it('holds a script an agent wrote', () => {
    const held = vault.evalAwait(`(async () => {
      ${PRELUDE}
      const session = chats.getSessionByFile(${JSON.stringify(CHAT)})
      if (!session) throw new Error('The chat did not open')
      const context = { session, scope: session.scopeResolver, app }
      const create = T.createAgentTools({ session }).find((tool) => tool.name === 'create')
      await create.execute('sample-create', { path: ${JSON.stringify(PATH)}, content: ${JSON.stringify(FIRST)} }, undefined, context)
      const line = (await must('the Review line', reviewLine, 15000)).textContent
      await scriptsPage('Library')
      await must('the script card', card)
      return { line: line.includes(${JSON.stringify(NAME)}), card: cardState(), runs: runs().length }
    })()`)
    expect(held).toEqual({ line: true, card: { waiting: true, review: true }, runs: 0 })
  })

  it('runs that script from its button once the review is switched off', () => {
    const off = vault.evalAwait<{ looks: Look[]; state: unknown }>(`(async () => {
      ${PRELUDE}
      await scriptsPage('General')
      await must('the review switch, on', () => reviewSwitch()?.getAttribute('aria-checked') === 'true')
      const looks = []
      const waited = !!page().querySelector('.abele-scripts-waiting')
      reviewSwitch().scrollIntoView({ block: 'center' })
      looks.push(await look(${JSON.stringify(`${device}-general-on`)}, page()))
      reviewSwitch().click()
      await must('the review switch, off', () =>
        reviewSwitch().getAttribute('aria-checked') === 'false' && config.ai.reviewScripts === false)
      reviewSwitch().scrollIntoView({ block: 'center' })
      looks.push(await look(${JSON.stringify(`${device}-general-off`)}, page()))
      const general = {
        waited,
        waits: !!page().querySelector('.abele-scripts-waiting'),
        otherDevices: !!page().querySelector('.abele-confirm-foreign-scripts'),
      }
      await scriptsPage('Library')
      await must('the script card', card)
      card().scrollIntoView({ block: 'center' })
      looks.push(await look(${JSON.stringify(`${device}-library-card-off`)}, page()))
      const shown = cardState()
      pressRun()
      const run = await must('the script to run', () => runs().find((one) => one.status !== 'running'))
      const asked = !!reviewDialog()
      await showChat()
      await must('the Review line to go', () => chatRoot() && !reviewLine())
      return { looks, state: { general, card: shown, run: [run.status, run.result], asked, runs: runs().length } }
    })()`)
    expect(off.state).toEqual({
      general: { waited: true, waits: false, otherDevices: false },
      card: { waiting: false, review: false },
      run: ['done', 'first'],
      asked: false,
      runs: 1,
    })
    expectClean(off.looks)
  })

  it('holds the script and its next version once the review is on again', () => {
    const on = vault.evalAwait(`(async () => {
      ${PRELUDE}
      await scriptsPage('General')
      await must('the review switch, off', () => reviewSwitch()?.getAttribute('aria-checked') === 'false')
      reviewSwitch().click()
      await must('the review switch, on', () =>
        reviewSwitch().getAttribute('aria-checked') === 'true' && config.ai.reviewScripts === true)
      // Having run while nothing was reviewed is not an approval.
      const first = scripts().verdict(scripts().get(${JSON.stringify(PATH)}))

      const session = chats.getSessionByFile(${JSON.stringify(CHAT)})
      const context = { session, scope: session.scopeResolver, app }
      const tool = (name) => T.createAgentTools({ session }).find((one) => one.name === name)
      await tool('read').execute('sample-read', { path: ${JSON.stringify(PATH)} }, undefined, context)
      await tool('write').execute('sample-write', { path: ${JSON.stringify(PATH)}, content: ${JSON.stringify(SECOND)} }, undefined, context)
      await must('the new version', () => scripts().get(${JSON.stringify(PATH)})?.source.includes('second'), 15000)
      await showChat()
      const line = (await must('the Review line', reviewLine)).textContent

      await scriptsPage('Library')
      await must('the script card, waiting', () => card() && cardState().waiting)
      pressRun()
      const code = () => reviewDialog()?.querySelector('.cm-content')?.textContent ?? ''
      await must('the review of the new version', () => code().includes('second'))
      reviewDialog().querySelector('.abele-modal__footer button:not(.mod-cta)').click()
      await must('the review to close', () => !reviewDialog())
      await wait(500)
      await closeSettings()
      return {
        first, line: line.includes(${JSON.stringify(NAME)}), runs: runs().length,
        second: scripts().verdict(scripts().get(${JSON.stringify(PATH)})),
      }
    })()`)
    expect(on).toEqual({ first: 'waiting', line: true, runs: 1, second: 'waiting' })
  })

  it('lists the script among the tools, and no row for answering its form', () => {
    const tools = vault.evalAwait<{
      looks: Look[]
      agent: string[]
      chat: string[]
    }>(`(async () => {
      ${PRELUDE}
      const looks = []
      const names = (root, selector) => [...root.querySelectorAll(selector)].map((el) => el.textContent.trim())

      await closeSettings()
      T.openDialog('agent-editor')
      const editor = await must('the agent editor', () => document.querySelector('.modal .abele-agent-editor'))
      labelled(editor, '.abele-tabs__tab', 'Access').click()
      const group = await must('the Scripts group of the agent', () =>
        [...editor.querySelectorAll('.abele-tool-modes__group')].find((el) => labelled(el, '.abele-fold-heading__text', 'Scripts')))
      const heading = group.querySelector('.abele-fold-heading')
      if (heading.getAttribute('aria-expanded') === 'false') heading.click()
      await must('the tools of the agent', () => names(group, '.setting-item-name').includes('Create script'))
      group.scrollIntoView({ block: 'start' })
      looks.push(await look(${JSON.stringify(`${device}-agent-scripts`)}, editor.closest('.modal')))
      const agent = names(group, '.setting-item-name')
      if (!(await closeDialog())) throw new Error('The agent editor did not close')

      await showChat()
      await (${openChatSetup.toString()})(chatRoot(), until)
      const setup = await must('the chat setup', () => document.querySelector('.modal .abele-chat-setup'))
      labelled(setup, '.abele-tabs__tab', 'Tools').click()
      const branch = await must('the Scripts group of the chat', () => setup.querySelector('[data-tool-group="Scripts"]'))
      if (branch.classList.contains('is-collapsed')) branch.querySelector('.tree-item-self').click()
      await must('the tools of the chat', () => names(branch, '.abele-tree-item__text').includes('Create script'))
      branch.scrollIntoView({ block: 'start' })
      looks.push(await look(${JSON.stringify(`${device}-chat-scripts`)}, setup.closest('.modal')))
      const chat = names(branch, '.abele-tree-item__text')
      if (!(await closeDialog())) throw new Error('The chat setup did not close')
      return { looks, agent, chat }
    })()`)
    for (const list of [tools.agent, tools.chat]) {
      expect(list).toContain('Create script')
      expect(list).toContain(NAME)
      expect(list.filter((name) => /answer form/i.test(name))).toEqual([])
    }
    expectClean(tools.looks)
  })

  it('says that an import leaves the review on', async () => {
    const text = toText(
      await encodePayload({
        v: 1,
        at: '',
        entries: [
          {
            section: 'scripts',
            id: 'scripts',
            label: 'Script settings',
            data: { reviewScripts: false },
          },
        ],
        secrets: {},
      }),
      'TEST'
    )
    const imported = vault.evalAwait<{ looks: Look[]; said: boolean; on: boolean }>(`(async () => {
      ${PRELUDE}
      await settingsPage('Transfer')
      ;(await must('Scan', () => labelled(page(), 'button', 'Scan'))).click()
      const doc = settings().ownerDocument
      const scan = await must('the import', () => doc.querySelector('.abele-transfer-scan'))
      const modal = scan.closest('.modal')
      labelled(modal, 'button', 'Paste the text').click()
      const field = await must('the paste field', () => scan.querySelector('textarea'))
      field.value = ${JSON.stringify(text)}
      field.dispatchEvent(new doc.defaultView.Event('input', { bubbles: true }))
      await must('what arrived', () => labelled(modal, 'button', 'Apply'))
      const hint = () =>
        [...scan.querySelectorAll('.abele-transfer-scan__hint')].find((el) => el.textContent.includes('It stays on here'))
      await must('the line about the review', hint)
      hint().scrollIntoView({ block: 'center' })
      const looks = [await look(${JSON.stringify(`${device}-import`)}, modal)]
      const said = !!hint()
      // Only looked at: nothing is applied.
      ;(${modalDismiss.toString()})(modal)?.click()
      await must('the import to close', () => !doc.querySelector('.abele-transfer-scan'))
      await closeSettings()
      return { looks, said, on: config.ai.reviewScripts !== false }
    })()`)
    expect(imported.said).toBe(true)
    expect(imported.on).toBe(true)
    expectClean(imported.looks)
  })
})
