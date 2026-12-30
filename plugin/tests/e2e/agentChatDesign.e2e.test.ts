import { isClippedFoldedExtra } from './helpers/foldedExtraVisibility'

import { describe, expect, it } from 'vitest'
import {
  evalLong,
  hasTestApi,
  isObsidianRunning,
  reloadApp,
  restoreDesktopWindow,
  phoneEntry,
} from './helpers/obsidianCli'
import { shotDir } from './helpers/shots'
import { targets } from './helpers/target'
import { measureGlyphBoxes } from './helpers/glyphBoxes'

targets('desktop')
const shots = shotDir('abele-agent-chat-design')
const sampleReply = [
  '## Sample checklist',
  '',
  '| Task | When |',
  '| --- | --- |',
  '| Check watering | Morning |',
  '| Review shade | Afternoon |',
  '',
  '> [!note] Sample source',
  '> Keep the checklist next to the garden plan.',
  '',
  '```text',
  'water → shade → review',
  '```',
].join('\n')

// Synthetic session state drives the real sidebar. No provider is started and no tool runs.
const probe = (screen: string) => `(async () => {
  const isClippedFoldedExtra = ${isClippedFoldedExtra.toString()}
  var __name = (fn) => fn
  const measureGlyphBoxes = ${measureGlyphBoxes.toString()}
  const api = window.__abeleTest
  const chats = api.ChatService.getInstance()
  const config = api.AbeleConfig.getInstance()
  const registry = api.AgentRegistry.getInstance()
  const previous = JSON.parse(JSON.stringify(config.exportSettings()))
  const oldTab = chats.activeTabId.value
  const collapsed = app.workspace.rightSplit.collapsed
  const owned = []
  const report = { states: [], shots: [], overflow: [], touch: [], glyphs: [], error: '' }
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
  const until = async fn => {
    const end = Date.now() + 8000
    while (!fn()) { if (Date.now() > end) throw Error('Synthetic chat did not render'); await wait(30) }
  }
  const root = () => [...document.querySelectorAll('.abele-ai-chat')].find(el => el.getBoundingClientRect().width && el.getBoundingClientRect().height)
  const time = Date.UTC(2034, 3, 6, 12, 30)
  const q = { id: 'sample-question', role: 'user', content: 'Find the sample garden plan and suggest a short checklist.', timestamp: time }
  const call = (id, name, extra = {}) => ({ id, role: 'tool-call', parentId: 'sample-question', content: '', timestamp: time + 1000, toolName: name, toolStatus: 'approved', toolResult: 'Sample complete', ...extra })
  let session, working, waiting
  const set = messages => {
    session.isStreaming.value = false
    session.isExecutingTool.value = false
    session.streamingContent.value = ''
    session.streamingThinking.value = ''
    session.pendingToolCalls.value = []
    session.pendingQuestions.value = null
    session.error.value = null
    session.retrying.value = null
    session.queuedMessages.value = []
    session.allChatMessages = messages
    session.activeLeafId = messages.at(-1)?.id ?? null
    session.updateVisibleMessages()
  }
  const shot = async (name, selector) => {
    await until(() => root()?.querySelector(selector) || (selector === '.abele-chat-tree' && document.querySelector(selector)))
    await wait(300)
    document.activeElement?.blur?.()
    const pane = root()
    report.glyphs.push(...measureGlyphBoxes(pane))
    const box = pane.getBoundingClientRect()
    const walk = el => {
      const style = getComputedStyle(el), r = el.getBoundingClientRect()
      if (!r.width || style.visibility === 'hidden' || style.display === 'none' || isClippedFoldedExtra(el)) return
      if (r.right > box.right + 1 || r.left < box.left - 1) report.overflow.push(name + ":" + el.tagName + "." + (el.getAttribute("class") || "") +
        " [" + r.left + ", " + r.right + "] outside [" + box.left + ", " + box.right + "]")
      if (style.overflowX === 'auto' || style.overflowX === 'scroll') return
      for (const child of el.children) walk(child)
    }
    walk(pane)
    if (${JSON.stringify(screen)} === 'phone') {
      for (const button of pane.querySelectorAll('.abele-chat-question button, .abele-chat-msg__bar button, .abele-ai-chat__header-actions button, .abele-chat-input__scope')) {
        const r = button.getBoundingClientRect()
        if (r.width) report.touch.push({ name: button.getAttribute('aria-label') || button.textContent.trim(), width: r.width, height: r.height })
      }
    }
    const path = ${JSON.stringify(shots)} + '/' + ${JSON.stringify(screen)} + '-' + name + '.png'
    const image = await require('@electron/remote').getCurrentWindow().webContents.capturePage()
    require('fs').writeFileSync(path, image.toPNG())
    report.shots.push(path); report.states.push(name)
  }
  try {
    const agent = registry.create({ id: 'sample-design-agent', name: 'Sample assistant', description: 'Finds pages, reads sources and helps turn a plan into a checklist.', fullVaultAccess: true })
    config.ai.defaultAgentId = agent.id
    registry.notifyConfigReloaded()
    for (const title of ['Sample conversation', 'Sample working', 'Sample waiting']) {
      const id = chats.createTab()
      if (owned.includes(id) || id === oldTab) throw Error('No free synthetic tab')
      owned.push(id)
      const item = chats.getSession(id)
      item.save = async () => {}
      item.chatTitle.value = title
      item.agentId.value = agent.id
      item.scopeResolver.setFullVaultAccess(true)
    }
    session = chats.getSession(owned[0]); working = chats.getSession(owned[1]); waiting = chats.getSession(owned[2])
    chats.switchTab(session.id)
    await chats.revealSidebar({ focus: false })
    await until(() => !!root())

    set([])
    await shot('empty', '.abele-ai-chat__empty')

    set([q])
    session.isStreaming.value = true
    session.streamingThinking.value = 'Checking which sample sources cover watering, shade and seasonal work.'
    await shot('thinking', '.abele-chat-thinking_live')

    // A node agent streams its thought into the list: open while it is written, folded once
    // the answer follows it, and folded again when the finished turn is all that is left.
    const thought = 'Checking which sample sources cover watering, shade and seasonal work.'
    const thinkingRow = () => root()?.querySelector('[data-message-id="sample-answer"] .abele-chat-thinking')
    const expanded = () => thinkingRow()?.querySelector('.tree-item-self')?.getAttribute('aria-expanded')
    set([q, { id: 'sample-answer', role: 'assistant', parentId: q.id, timestamp: time + 2000, content: '', thinking: thought }])
    session.isStreaming.value = true
    await until(() => expanded() === 'true')
    session.allChatMessages = [q, { id: 'sample-answer', role: 'assistant', parentId: q.id, timestamp: time + 2000, content: 'The sample plan', thinking: thought }]
    session.updateVisibleMessages()
    await until(() => expanded() === 'false')
    set([q, { id: 'sample-answer', role: 'assistant', parentId: q.id, timestamp: time + 2000, content: ${JSON.stringify(sampleReply)}, thinking: thought, usage: { input: 120, output: 80, total: 200 } }])
    await until(() => expanded() === 'false')
    if (thinkingRow().querySelector('.tree-item-inner')?.textContent.trim() !== 'Thought') throw Error('A written thought is not labelled as one')
    await shot('thought', '[data-message-id="sample-answer"] .abele-chat-thinking.is-collapsed')

    const previousCalls = Array.from({ length: 4 }, (_, index) =>
      call('previous-' + index, 'write', {
        parentId: index ? 'previous-' + (index - 1) : q.id,
        toolParams: { path: 'Sample/garden-plan.md' },
        toolDiff: { old: 'Sample plan', new: 'Revised plan' },
      })
    )
    const runningCall = call('sample-read', 'read', {
      parentId: 'previous-3', toolResult: undefined, toolParams: { path: 'Sample/garden-plan.md' },
    })
    set([q, ...previousCalls, runningCall])
    session.isExecutingTool.value = true
    session.queuedMessages.value = [{ id: 'sample-queued', content: 'Also include a short version.', timestamp: time + 3000 }]
    await shot('folded-running', '.abele-chat-run_running .abele-tool-preview')
    const rowHeight = () => [...root().querySelectorAll('.abele-chat-run-row')].reduce(
      (height, row) => height + row.getBoundingClientRect().height, 0
    )
    const before = rowHeight()
    const followup = call('sample-followup', 'web_search', {
      parentId: runningCall.id, toolParams: { query: 'Sample replacement query' },
    })
    set([q, ...previousCalls, runningCall, followup])
    await until(() => root()?.textContent.includes('Sample replacement query'))
    if (Math.abs(before - rowHeight()) > 1) throw Error('Folded run changed height when a call arrived')
    if (!root().querySelector('.abele-chat-run_running .abele-tool-preview')) throw Error('Active tool row disappeared')
    set([q, ...previousCalls, { ...runningCall, toolResult: 'Sample complete' }, followup,
      { id: 'sample-reply', role: 'assistant', parentId: followup.id, content: 'Sample reply', timestamp: time + 4000 }])
    await until(() => root()?.textContent.includes('Sample reply'))
    if (Math.abs(before - rowHeight()) > 1) throw Error('Folded run changed height when the turn ended')
    root().querySelector('.abele-chat-run > .tree-item-self').click()
    await shot('tool-runs', '.abele-chat-run__calls')

    const folded = [
      ['web_search', { query: 'A long sample query about shade and watering '.repeat(8) }],
      ['read', { path: 'Sample/' + 'nested-folder/'.repeat(10) + 'guide.md', start_line: 12, end_line: 24 }],
      ['write', { path: 'Sample/outline.md' }, { toolDiff: { old: '', new: 'Sample outline' } }],
      ['mv', { from: 'Sample/old.md', to: 'Sample/new.md' }],
      ['rm', { path: 'Sample/outdated.md' }, { toolStatus: 'rejected', toolResult: 'Sample file is outside the editable folder.' }],
      ['node_command_run', { argv: ['npm', 'test'], justification: 'Check the sample parser' }],
      ['script_sample_report', { _purpose: 'Summarize sample measurements' }],
      ['fetch', { url: 'https://example.com/garden/guide' }, { toolWebPage: { url: 'https://example.com/garden/guide', title: 'Sample guide' } }],
      ['custom_lookup', { name: 'Sample catalogue' }],
    ]
    set([q, ...folded.flatMap(([tool, params, extra], index) => {
      const id = 'folded-call-' + index
      return [
        call(id, tool, { parentId: index ? 'folded-call-' + (index - 1) + '-answer' : q.id, toolParams: params, ...extra }),
        { id: id + '-answer', parentId: id, role: 'assistant', timestamp: time + 3000, content: 'Sample result' },
      ]
    })])
    await until(() => root()?.querySelectorAll('.abele-tool-preview').length === folded.length)
    const showFolded = async (index, label) => {
      const selector = '[data-message-id="folded-call-' + index + '"]'
      root().querySelector(selector).scrollIntoView({ block: 'center' })
      await shot(label, selector + ' .abele-tool-preview')
    }
    await showFolded(0, 'folded-long-query-and-path')
    await showFolded(4, 'folded-failure')
    await showFolded(7, 'folded-content')

    const narrowPane = app.workspace.rightSplit
    const beforeNarrow = narrowPane.containerEl.getBoundingClientRect().width
    try {
      if (!app.isMobile) {
        narrowPane.setSize(300)
        await until(() => root()?.getBoundingClientRect().width <= 310)
      }
      for (const row of root().querySelectorAll('.abele-chat-run_preview')) {
        const verb = row.querySelector('.abele-tree-item__text')
        const preview = row.querySelector('.abele-tool-preview')
        const text = preview.getBoundingClientRect()
        const dot = row.querySelector('.abele-chat-run__dot').getBoundingClientRect()
        if (verb.scrollWidth > verb.clientWidth + 1 ||
          verb.getBoundingClientRect().right > text.left + 1)
          throw Error('Folded verb was clipped: ' + verb.textContent)
        if (text.right > dot.left + 1) throw Error('Folded preview overlaps the status dot')
        const files = [...preview.querySelectorAll('.abele-chat-msg__tool-link')]
        for (const extra of preview.querySelectorAll('.abele-tool-preview__detail, .abele-tool-preview__folder')) {
          const box = extra.getBoundingClientRect()
          if (box.top >= text.bottom) continue
          if (box.right > text.right + 1 || box.bottom > text.bottom + 1 ||
            extra.scrollWidth > extra.clientWidth + 1)
            throw Error('Folded metadata was partially clipped')
          for (const file of files) {
            if (file.scrollWidth > file.clientWidth + 1 && file.clientWidth + 1 < box.width)
              throw Error('Folded metadata displaced the file name')
          }
        }
      }
    } finally {
      if (!app.isMobile) narrowPane.setSize(beforeNarrow)
    }

    set([q, call('sample-command', 'run_command', { toolStatus: 'pending', toolResult: undefined, toolCallId: 'sample-command-call', toolParams: { command: 'printf "sample check"' } })])
    session.pendingToolCalls.value = [{ id: 'sample-command-call', type: 'toolCall', name: 'run_command', arguments: { command: 'printf "sample check"' } }]
    await shot('approval', '.abele-tool-approval')

    set([q])
    session.pendingQuestions.value = { questions: [{ question: 'Which version of the sample checklist should I prepare?', options: ['A short version for a quick visit', 'A detailed version with seasonal notes and a longer explanation'] }, { question: 'Include the source links?', options: ['Yes', 'No'] }], currentIndex: 0, answers: [], resolve: () => {} }
    await until(() => root()?.querySelector('.abele-chat-question__progress'))
    const progress = root().querySelector('.abele-chat-question__progress')
    const progressRange = document.createRange()
    progressRange.selectNodeContents(progress)
    if (progressRange.getClientRects().length !== 1) throw Error('Question progress wrapped instead of staying one code')
    await shot('question', '.abele-chat-question')

    set([q])
    session.error.value = 'The sample service could not complete the response. Your question is still here; try again when the connection returns.'
    session.retrying.value = { secondsLeft: 5, attempt: 1, of: 3 }
    session.resolveModel = () => ({ name: 'Sample fallback', contextWindow: 100000 })
    await until(() => root()?.querySelector('.abele-ai-chat__error-retry'))
    const retryRange = document.createRange()
    retryRange.selectNodeContents(root().querySelector('.abele-ai-chat__error-retry'))
    if (retryRange.getClientRects().length !== 1) throw Error('Retry countdown wrapped instead of staying one code')
    await shot('error', '.abele-ai-chat__error')

    set([q, { id: 'sample-answer', role: 'assistant', parentId: q.id, timestamp: time + 2000, content: ${JSON.stringify(sampleReply)}, usage: { input: 120, output: 80, total: 200 } }])
    working.isStreaming.value = true
    waiting.pendingQuestions.value = { questions: [{ question: 'Sample choice?', options: ['Continue', 'Wait'] }], currentIndex: 0, answers: [], resolve: () => {} }
    waiting.attention.value = { question: { id: 'sample-attention', status: 'waiting', at: time, questions: waiting.pendingQuestions.value.questions, currentIndex: 0 } }
    root().querySelector('.abele-chat-switch__current').click()
    await until(() => document.querySelector('.abele-chat-tree'))
    await shot('tree', '.abele-chat-tree')
    if (${JSON.stringify(screen)} === 'desktop') {
      const dots = [...document.querySelectorAll('.abele-chat-tree__dot[role="img"]')]
      if (dots.length !== 2 || !dots.some(dot => dot.getAttribute('aria-label') === 'Waiting for you') || !dots.some(dot => dot.getAttribute('aria-label') === 'Working')) throw Error('Missing labelled tree states')
    }
    document.querySelector('.abele-chat-tree').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    working.isStreaming.value = false; waiting.pendingQuestions.value = null; waiting.attention.value = {}

    // A chat answering with a model of its own names it beside the agent, as a button for its menu.
    session.resolveModel = () => ({ id: 'sample-fast-model', name: 'Sample fast model', contextWindow: 100000 })
    session.activeModelId.value = 'sample-fast-model'
    chats.switchTab(owned[1]); chats.switchTab(session.id)
    await shot('model', '.abele-agent-selector__model')
    const chip = root().querySelector('.abele-agent-selector__model')
    if (chip.getAttribute('aria-haspopup') !== 'menu' || !chip.querySelector('svg')?.getBoundingClientRect().width) throw Error('Model chip lost its menu or its glyph')
    // Its menu offers the way back to the agent's model, and taking it drops the chip. Desktop
    // only: a phone draws the menu as a sheet over the drawer the chat is in.
    if (${JSON.stringify(screen)} === 'desktop') {
      chip.click()
      const follow = () => [...document.querySelectorAll('.menu .menu-item')].find(item => item.querySelector('.menu-item-title')?.textContent.startsWith('Follow Sample assistant'))
      await until(() => follow())
      follow().click()
      await until(() => !document.querySelector('.menu'))
    } else session.clearOverride('modelId')
    await until(() => !root()?.querySelector('.abele-agent-selector__model'))

    set([])
    session.scopeResolver.setFullVaultAccess(false)
    session.scopeResolver.addFile('Sample/reference.md')
    session.scopeResolver.addFolder('Sample/Pages')
    session.scopeResolver.addPattern('Sample/**/*.md')
    await shot('access', '.abele-chat-input__scope')
    const access = root().querySelector('.abele-chat-input__scope')
    if (!access.getAttribute('aria-label').includes('Sample/reference.md')) throw Error('Access tooltip lost the selected path')
  } catch (error) { report.error = String(error.message ?? error) }
  finally {
    if (session) set([])
    if (working) working.isStreaming.value = false
    if (waiting) { waiting.pendingQuestions.value = null; waiting.attention.value = {} }
    for (const id of owned.reverse()) await chats.deleteChat(id)
    if (oldTab) chats.switchTab(oldTab)
    config.applySettings(previous); registry.notifyConfigReloaded(); await config.saveSettings()
    if (collapsed) app.workspace.rightSplit.collapse()
  }
  return report
})()`

interface Report {
  states: string[]
  shots: string[]
  overflow: string[]
  touch: { name: string; width: number; height: number }[]
  glyphs: ReturnType<typeof measureGlyphBoxes>
  error: string
}

describe('the real agent chat design', () => {
  it.each(['desktop', 'phone'])(
    '%s keeps synthetic working and attention states usable',
    async (screen) => {
      expect(isObsidianRunning() && hasTestApi()).toBe(true)
      try {
        if (screen === 'phone') {
          await reloadApp(phoneEntry(390, 844))
        }
        const raw = await evalLong(probe(screen), 180_000)
        if (raw.startsWith('Error:')) throw Error(raw)
        const report = JSON.parse(raw) as Report
        console.info(JSON.stringify(report))
        expect(report.error).toBe('')
        expect(report.states).toEqual([
          'empty',
          'thinking',
          'thought',
          'folded-running',
          'tool-runs',
          'folded-long-query-and-path',
          'folded-failure',
          'folded-content',
          'approval',
          'question',
          'error',
          'tree',
          'model',
          'access',
        ])
        expect(report.shots).toHaveLength(14)
        expect(report.overflow, report.overflow.join('\n')).toEqual([])
        expect(report.glyphs.length).toBeGreaterThan(0)
        expect(report.glyphs.filter((glyph) => glyph.squashed)).toEqual([])
        for (const target of report.touch) {
          expect(target.width, target.name).toBeGreaterThanOrEqual(44)
          expect(target.height, target.name).toBeGreaterThanOrEqual(44)
        }
      } finally {
        if (screen === 'phone') await restoreDesktopWindow()
      }
    },
    240_000
  )
})
