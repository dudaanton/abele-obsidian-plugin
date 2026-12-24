import { randomUUID } from 'node:crypto'
import { modalDismiss } from './helpers/modalDismiss'
import { createFixtureTab } from './helpers/phoneFixtureWorkspace'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { evalJson, evalLong, reloadApp } from './helpers/obsidianCli'
import { waitForEval } from './helpers/waitForEval'
import { onPhone, targets } from './helpers/target'
import { shotDir } from './helpers/shots'
import { designCaptureExpression } from '../helpers/designCapture'
import { lintDesign, type DesignSnapshot } from '../helpers/designLint'
import { modalMotion } from './helpers/modalMotion'

/** An attempt cut short leaves its fixture behind; the next one must not meet it. */
const RUN_ID = randomUUID().slice(0, 8)

targets('desktop', 'phone')
const directory = shotDir('agents-list')
const states = ['empty', 'waiting', 'many', 'working', 'error', 'mixed'] as const
const close = `await (async () => {
  const containers = [...(window.__e2eHost?.surfaces ?? document).querySelectorAll('.modal-container')]
  for (const container of containers.reverse())
    (${modalDismiss})(container)?.click()
  const deadline = Date.now() + 5000
  while (containers.some(container => container.isConnected)) {
    if (Date.now() > deadline) throw Error('Previous modal did not dismiss')
    await new Promise(resolve => requestAnimationFrame(resolve))
  }
})()`

beforeAll(async () => {
  expect(
    await evalLong(`(async () => {
    ${close}
    const config = window.__abeleTest.AbeleConfig.getInstance()
    window.__agentsListAiEnabled = config.ai.enabled
    config.ai.enabled = true
    app.plugins.plugins.abele.syncAiFeatures()
    if (!app.commands.commands['abele:agents']) throw new Error('Agents command was not registered')
    const root = 'AgentsListLayoutFixture-${RUN_ID}'
    if (app.vault.getAbstractFileByPath(root)) throw new Error('Layout fixture already exists')
    window.__agentsListLayout = app.workspace.getLayout()
    await app.vault.createFolder(root)
    await app.vault.create(root + '/target.md', 'A fabricated target.\\n')
    await app.vault.create(root + '/source.md', 'A fabricated link to [[' + root + '/target]].\\n')
    for (let i = 0; i < 50 && !app.metadataCache.resolvedLinks[root + '/source.md']?.[root + '/target.md']; i++) await new Promise(r => setTimeout(r, 100))
    await (${createFixtureTab})(app.workspace).openFile(app.vault.getAbstractFileByPath(root + '/target.md'))
    const leaf = (${createFixtureTab})(app.workspace)
    await leaf.setViewState({ type: 'backlink', state: { file: root + '/target.md' }, active: true })
    app.workspace.leftSplit.collapse()
    await new Promise(r => setTimeout(r, 500))
    return 'ready'
  })()`)
  ).toBe('ready')
})
afterAll(async () => {
  const reloadAi = JSON.parse(
    await evalLong(`(async () => {
    ${close}
    const reloadAi = window.__agentsListAiEnabled === false
    if (window.__agentsListAiEnabled !== undefined) {
      const config = window.__abeleTest.AbeleConfig.getInstance()
      config.ai.enabled = window.__agentsListAiEnabled
      app.plugins.plugins.abele.syncAiFeatures()
      if (reloadAi) await config.saveSettings()
      delete window.__agentsListAiEnabled
    }
    if (window.__agentsListLayout) {
      await app.workspace.changeLayout(window.__agentsListLayout)
      delete window.__agentsListLayout
      const root = app.vault.getAbstractFileByPath('AgentsListLayoutFixture-${RUN_ID}')
      if (root) await app.vault.delete(root, true)
    }
    return JSON.stringify(reloadAi)
  })()`)
  ) as boolean
  if (reloadAi) {
    await reloadApp()
    await waitForEval(
      "!app.plugins.plugins.abele.starting && !app.commands.commands['abele:agents']"
    )
  }
})

describe('real agents list on synthetic states', () => {
  for (const state of states) {
    it(`${state} keeps native rows, labelled states, one close and no overflow`, async () => {
      const path = join(directory, `${state}-${onPhone() ? 'phone' : 'desktop'}.png`)
      const raw = await evalLong(`(async () => {
        ${modalMotion}
        ${close}
        window.__abeleTest.openDialog('agents', { agentsState: ${JSON.stringify(state)} })
        await new Promise(r => setTimeout(r, 400))
        const root = (window.__e2eHost?.surfaces ?? document).querySelector('.abele-agents')
        if (!root) throw new Error('Agents list did not mount')
        const dialog = root.closest('.modal')
        const view = root.ownerDocument.defaultView
        await root.ownerDocument.fonts.ready
        await modalReady(dialog)
        const snapshot = ${designCaptureExpression('.modal.abele-modal', { nativeSelector: '.backlink-pane > .tree-item-self, .backlink-pane .search-result-file-title' }, 'dialog')}
        const overflowing = [...root.querySelectorAll('*')].filter(el => {
          const r = el.getBoundingClientRect()
          return r.width && (r.left < 0 || r.right > view.innerWidth + 1)
        }).map(el => el.className)
        const closes = [...(${modalDismiss})(root.closest('.modal'), true)]
          .filter(button => button.getClientRects().length && view.getComputedStyle(button).visibility !== 'hidden').length
        const searchFocused = root.querySelector('input') === root.ownerDocument.activeElement
        const rowEls = [...root.querySelectorAll('.abele-agents__row')]
        const rows = rowEls.length
        // Each row's state dot stands at the end of the title's first line, never on a line of its own.
        const dotsOnTitleLine = rowEls.every(row => {
          const name = row.querySelector('.abele-card__name')
          const dot = row.querySelector('.abele-card__title > .abele-status-dot')
          if (!name || !dot) return false
          const first = name.getClientRects()[0]
          const d = dot.getBoundingClientRect()
          return d.top >= first.top - 1 && d.bottom <= first.bottom + 1 && d.left >= first.left
        })
        const shot = async path => {
          if (window.__e2eHost) await window.__e2eHost.shot(path)
          else {
            const win = require('@electron/remote').getCurrentWindow()
            require('fs').writeFileSync(path, (await win.webContents.capturePage()).toPNG())
          }
        }
        await shot(${JSON.stringify(path)})
        let bottomSnapshot = null
        if (${JSON.stringify(state)} === 'mixed') {
          const body = root.closest('.abele-modal__body')
          body.scrollTop = body.scrollHeight
          await new Promise(r => setTimeout(r, 150))
          bottomSnapshot = ${designCaptureExpression('.modal.abele-modal', { nativeSelector: '.backlink-pane > .tree-item-self, .backlink-pane .search-result-file-title' }, 'dialog')}
          await shot(${JSON.stringify(path.replace('.png', '-bottom.png'))})
        }
        return JSON.stringify({ snapshot, bottomSnapshot, overflowing, closes, searchFocused, rows, dotsOnTitleLine })
      })()`)
      const result = JSON.parse(raw) as {
        snapshot: DesignSnapshot
        bottomSnapshot: DesignSnapshot | null
        overflowing: string[]
        closes: number
        searchFocused: boolean
        rows: number
        dotsOnTitleLine: boolean
      }
      expect(result.overflowing).toEqual([])
      expect(result.closes).toBe(1)
      expect(result.searchFocused).toBe(false)
      expect(result.rows).toBe(
        state === 'empty' ? 0 : state === 'many' ? 4 : state === 'mixed' ? 3 : 1
      )
      expect(result.dotsOnTitleLine).toBe(true)
      const violations = lintDesign(result.snapshot, { requireNative: true })
      writeFileSync(
        join(directory, `${state}-${onPhone() ? 'phone' : 'desktop'}-lint.json`),
        JSON.stringify({ snapshot: result.snapshot, violations }, null, 2)
      )
      expect(violations).toEqual([])
      if (result.bottomSnapshot) {
        const bottomViolations = lintDesign(result.bottomSnapshot, { requireNative: true })
        writeFileSync(
          join(directory, `${state}-${onPhone() ? 'phone' : 'desktop'}-bottom-lint.json`),
          JSON.stringify({ snapshot: result.bottomSnapshot, violations: bottomViolations }, null, 2)
        )
        expect(bottomViolations).toEqual([])
      }
    })
  }
  it('Reply opens the existing live question and focuses its composer without answering', async () => {
    const raw = await evalLong(`(async () => {
      ${close}
      const chats = window.__abeleTest.ChatService.getInstance()
      const previous = chats.activeTabId.value
      const id = await chats.newTab()
      const session = chats.getSession(id)
      try {
        session.chatTitle.value = 'Fabricated waiting question'
        const questions = [{ question: 'Which fabricated folder?', options: [] }]
        session.pendingQuestions.value = { questions, currentIndex: 0, answers: [], resolve: () => {} }
        session.attention.value = { question: { id: 'fabricated-question', at: Date.now(), status: 'waiting', currentIndex: 0, answers: [], questions } }
        await chats.revealSidebar({ focus: false })
        app.commands.executeCommandById('abele:agents')
        await new Promise(r => setTimeout(r, 300))
        // A waiting question's row is itself the way to its reply field.
        const row = [...(window.__e2eHost?.surfaces ?? document).querySelectorAll('.abele-agents__row')].find(el => el.querySelector('.abele-card__name')?.textContent === session.chatTitle.value)
        if (!row) throw new Error('Live question is not in the list')
        row.click()
        for (let i = 0; i < 40; i++) {
          if (!(window.__e2eHost?.surfaces ?? document).querySelector('.abele-agents') && (window.__e2eHost?.surfaces ?? document).querySelector('.abele-chat-input')?.matches(':focus-within')) break
          await new Promise(r => setTimeout(r, 100))
        }
        const question = (window.__e2eHost?.surfaces ?? document).querySelector('.abele-ai-chat__questions')
        const composer = (window.__e2eHost?.surfaces ?? document).querySelector('.abele-chat-input')
        return JSON.stringify({ modalClosed: !(window.__e2eHost?.surfaces ?? document).querySelector('.abele-agents'), exactQuestion: question?.dataset.attentionId === 'fabricated-question', composerFocused: composer?.contains(composer.ownerDocument.activeElement), waiting: session.attention.value.question?.status, pending: !!session.pendingQuestions.value, sameSession: chats.activeSession.value === session })
      } finally {
        ${close}
        session.pendingQuestions.value = null
        session.attention.value = {}
        chats.dropTab(id)
        session.destroy()
        if (previous) chats.switchTab(previous)
      }
    })()`)
    expect(JSON.parse(raw)).toEqual({
      modalClosed: true,
      exactQuestion: true,
      composerFocused: true,
      waiting: 'waiting',
      pending: true,
      sameSession: true,
    })
  })
  it.skipIf(onPhone())(
    'activates the native opening button once for Enter and once for Space',
    async () => {
      const result = await evalLong(`(async () => {
      ${close}
      window.__abeleTest.openDialog('agents', { agentsState: 'waiting' })
      await new Promise(r => setTimeout(r, 200))
      const button = (window.__e2eHost?.surfaces ?? document).querySelector('.abele-agents__row[role="button"][tabindex="0"]')
      if (!button) throw new Error('No keyboard-reachable row')
      const owner = window.__abeleTest.component(button.closest('.abele-agents'))
      if (!owner) throw new Error('Synthetic agents source is unavailable')
      // The row is a focusable role=button card, so its activations are counted where it opens.
      const source = owner.props.source
      const open = source.open
      let clicks = 0
      source.open = (...args) => { clicks++; return open(...args) }
      const contents = require('@electron/remote').getCurrentWindow().webContents
      for (const key of ['Enter', ' ']) {
        button.focus()
        await nativeInputCommand(contents.debugger, 'Input.dispatchKeyEvent', { type: 'keyDown', key, text: key === 'Enter' ? '\\r' : ' ', code: key === 'Enter' ? 'Enter' : 'Space', windowsVirtualKeyCode: key === 'Enter' ? 13 : 32 })
        await nativeInputCommand(contents.debugger, 'Input.dispatchKeyEvent', { type: 'keyUp', key, code: key === 'Enter' ? 'Enter' : 'Space', windowsVirtualKeyCode: key === 'Enter' ? 13 : 32 })
      }
      return JSON.stringify({ clicks, focused: button.ownerDocument.activeElement === button })
    })()`)
      expect(JSON.parse(result)).toEqual({ clicks: 2, focused: true })
      expect(
        evalJson("!!(window.__e2eHost?.surfaces ?? document).querySelector('.abele-agents')")
      ).toBe(true)
    }
  )
})
