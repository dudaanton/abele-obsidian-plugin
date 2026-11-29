import { afterAll, beforeAll, expect, it } from 'vitest'
import { vaultCli } from './helpers/obsidianCli'
import { showAs, windowSize } from './helpers/phoneWindow'
import type { TestVault } from './helpers/syncVault'
import { probePrelude } from './helpers/layoutProbe'
import { shotDir } from './helpers/shots'

const shots = shotDir('approval-stop')
let vault: TestVault
let size: [number, number]
beforeAll(() => {
  const name = process.env.OBSIDIAN_TEST_VAULT
  if (!name) throw new Error('Lease a pool vault for the approval UI check')
  vault = { ...vaultCli(name), path: '', dispose: async () => {} }
  size = windowSize(vault)
  expect(vault.evalAwait('!!window.__abeleTest')).toBe(true)
})
afterAll(async () => {
  if (!vault) return
  await showAs(vault, size[0], size[1], false)
})

type Device = 'desktop' | 'phone'
/** The window as this device: reloaded only when it changes from the desktop to the phone. */
const as = (device: Device) =>
  showAs(vault, device === 'phone' ? 390 : 1200, 844, device === 'phone')

const approvalRows = async (device: Device) => {
  for (const state of ['normal', 'long-command', 'several-pending']) {
    const result = vault.evalAwait<{
      buttons: string[]
      overflow: string[]
      pending: number
      rejected: number
      turns: number
      focusable: boolean
      actionRows: number
    }>(`(async () => {
      ${probePrelude(shots)}
      const chats = window.__abeleTest.ChatService.getInstance()
      const previous = chats.activeTabId.value
      if (!chats.canCreateTab) throw Error('No room for a sample chat tab')
      const tab = chats.createTab(), session = chats.getSession(tab)
      session.save = async () => {}
      session.flush = async () => {}
      let turns = 0
      session.runAgentLoop = async () => { turns++; throw Error('Stop must not start a model turn') }
      const count = ${state === 'several-pending' ? 3 : 1}
      const command = ${JSON.stringify(state === 'long-command' ? 'printf sample && inspect --directory Samples/very-long-folder-name/another-long-folder-name --pattern sample --include-subdirectories --format detailed' : 'printf sample')}
      const calls = Array.from({length: count}, (_, i) => ({type: 'toolCall', id: 'sample-call-' + i, name: 'sample_command', arguments: {command}}))
      try {
        session.pendingToolCalls.value = calls
        for (const call of calls) session.ensurePendingToolCallMessage(call)
        await chats.revealSidebar()
        if (!(await until(() => document.querySelector('.abele-tool-approval__actions'), 5000))) throw Error('Approval row did not render')
        await wait(300)
        const root = document.querySelector('.abele-tool-approval')
        root.scrollIntoView({block: 'center'})
        await wait(200)
        const buttons = [...root.querySelectorAll('.abele-tool-approval__actions button')]
        const stop = buttons.find(b => b.textContent.trim() === 'Stop')
        if (!stop) throw Error('No Stop action')
        const actionRows = new Set(buttons.map(b => Math.round(b.getBoundingClientRect().top))).size
        const overflow = [...root.querySelectorAll('*')].filter(el => {
          const r = el.getBoundingClientRect()
          return r.width > 0 && (r.left < -1 || r.right > innerWidth + 1)
        }).map(el => el.className)
        stop.focus()
        const focusable = document.activeElement === stop && !stop.disabled && stop.tabIndex >= 0
        stop.blur()
        await shoot(${JSON.stringify(device + '-' + state)})
        // The former row, alongside the new row, with the same theme, content and viewport.
        stop.style.display = 'none'
        await shoot(${JSON.stringify(device + '-' + state + '-previous-row')})
        stop.style.display = ''
        stop.click()
        await wait(100)
        await session.approveToolCall()
        return {buttons: buttons.map(b => b.textContent.trim()), overflow, focusable, actionRows,
          pending: session.pendingToolCalls.value.length,
          rejected: session.allMessages.value.filter(m => m.toolStatus === 'rejected').length, turns}
      } finally {
        session.pendingToolCalls.value = []
        chats.dropTab(tab)
        session.destroy()
        if (previous) chats.switchTab(previous)
      }
    })()`)
    expect(result.buttons).toContain('Stop')
    expect(result.overflow).toEqual([])
    expect(result.focusable).toBe(true)
    expect(result.actionRows).toBe(1)
    expect(result.pending).toBe(0)
    expect(result.rejected).toBe(state === 'several-pending' ? 3 : 1)
    expect(result.turns).toBe(0)
  }
}

const nodeRows = async (device: Device) => {
  for (const state of ['normal', 'long-command', 'several-pending']) {
    const result = vault.evalAwait<{
      rows: number
      overflow: string[]
      stopped: string
      prompt: string
    }>(`(async () => {
      ${probePrelude(shots)}
      const chats = window.__abeleTest.ChatService.getInstance(), previous = chats.activeTabId.value
      const id = 'sample-stop-node-tab'
      if (chats.nodeSessions.has(id)) throw Error('Sample node tab already exists')
      const prompts = Array.from({length: ${state === 'several-pending' ? 3 : 1}}, (_, i) => ({
        kind: 'permission', prompt_id: 'sample-prompt-' + i, run_id: 'sample-run', session_id: 'sample-session',
        state: 'pending', tool_name: 'Bash', input: {command: ${JSON.stringify(state === 'long-command' ? 'printf sample && inspect --directory Samples/very-long-folder-name/another-long-folder-name --include-subdirectories --format detailed' : 'printf sample')}}, expires_at: Date.now() + 300000,
      }))
      let stopped = ''
      const presenter = {
        id, reference: {kind: 'node-session', nodeId: 'sample-node', registrationId: 'sample-registration', sessionId: 'sample-session', title: 'Sample node run'},
        label: {value: 'Sample node run'}, provider: {value: 'claude'}, state: {value: 'needs-attention'}, isStreaming: {value: false},
        connection: {state: {value: 'connected'}, error: {value: ''}}, error: {value: ''},
        messages: {value: []}, queued: {value: []}, rejected: {value: []}, answers: {value: {}},
        draft: {value: {text: '', attachments: []}},
        projection: {value: {prompts, activeRuns: ['sample-run'], queuedInputs: [], artifacts: [], unknown: [], children: {}}},
        answer: async () => {throw Error('Stop must not answer and continue')}, send: async () => {throw Error('No model turns in this fixture')},
        stopFromApproval: async p => {stopped = p.prompt_id}, interrupt: async () => {}, openResource: () => {}, destroy: () => {},
      }
      try {
        chats.nodeSessions.set(id, presenter)
        chats.tabOrder.value = [...chats.tabOrder.value, id]
        chats.activeTabId.value = id
        await chats.revealSidebar({focus: false})
        if (!(await until(() => document.querySelector('.abele-node-permission'), 5000))) throw Error('Node request did not render')
        await wait(400)
        const root = document.querySelector('.abele-node-chat')
        const scroller = root.querySelector('.abele-ai-chat__messages')
        scroller.scrollTop = 0
        const card = root.querySelector('.abele-node-permission')
        const buttons = [...card.querySelectorAll('.abele-tool-approval__actions button')]
        const stop = buttons.find(b => b.textContent.trim() === 'Stop')
        const rows = new Set(buttons.map(b => Math.round(b.getBoundingClientRect().top))).size
        const overflow = [...root.querySelectorAll('.abele-node-permission button')].filter(b => {
          const r = b.getBoundingClientRect(); return r.width <= 0 || r.left < -1 || r.right > innerWidth + 1
        }).map(b => b.textContent)
        await shoot(${JSON.stringify(device + '-node-' + state)})
        const stops = [...root.querySelectorAll('button')].filter(b => b.textContent.trim() === 'Stop')
        stops.forEach(b => b.style.display = 'none')
        await shoot(${JSON.stringify(device + '-node-' + state + '-previous-row')})
        stops.forEach(b => b.style.display = '')
        stop.click()
        await wait(100)
        return {rows, overflow, stopped, prompt: prompts[0].prompt_id}
      } finally {
        chats.nodeSessions.delete(id)
        chats.tabOrder.value = chats.tabOrder.value.filter(tab => tab !== id)
        if (previous) chats.switchTab(previous)
      }
    })()`)
    expect(result.rows).toBe(1)
    expect(result.overflow).toEqual([])
    expect(result.stopped).toBe(result.prompt)
  }
}

// Grouped by device, so the window becomes a phone once rather than at every other test.
for (const device of ['desktop', 'phone'] as const) {
  it(`${device} approval rows stay reachable and Stop settles the whole queue`, async () => {
    await as(device)
    await approvalRows(device)
  })
  it(`${device} node approval rows fit with Stop beside Deny`, async () => {
    await as(device)
    await nodeRows(device)
  })
  it(`${device} keeps the next approval actions above the composer after each answer`, async () => {
    await as(device)
    const result = vault.evalAwait<{
      gaps: number[]
      visible: boolean[]
      readingTop: number
      dragGap: number
      tapGap: number
      stages: Array<{
        stage: string
        gap: number
        card: string | null
        actionsBottom: number | null
        scrollTop: number | null
        scrollHeight: number | null
        clientHeight: number | null
      }>
    }>(`(async () => {
      ${probePrelude(shots)}
      const chats = window.__abeleTest.ChatService.getInstance(), previous = chats.activeTabId.value
      const tab = chats.createTab(), session = chats.getSession(tab)
      const calls = Array.from({length: 5}, (_, i) => ({type: 'toolCall', id: 'sample-scroll-' + i,
        name: 'sample_command', arguments: {command: 'printf sample-' + i}}))
      const gaps = [], visible = [], stages = []
      const phone = ${device === 'phone'}
      const box = () => document.querySelector('.abele-ai-chat__messages')
      const card = () => document.querySelector('.abele-tool-approval')
      const trace = stage => {
        const scroller = box(), next = card()
        const actions = next?.querySelector('.abele-tool-approval__actions')
        stages.push({stage,
          gap: scroller ? scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight : -1,
          card: next ? session.pendingToolCalls.value[0]?.id || 'settling' : null,
          actionsBottom: actions && scroller
            ? Math.round(actions.getBoundingClientRect().bottom - scroller.getBoundingClientRect().bottom) : null,
          scrollTop: scroller?.scrollTop ?? null,
          scrollHeight: scroller?.scrollHeight ?? null,
          clientHeight: scroller?.clientHeight ?? null})
      }
      const touch = (type, y) => {
        const event = new Event(type, {bubbles: true})
        Object.defineProperty(event, 'touches', {value: type === 'touchend' ? [] : [{clientY: y}]})
        return event
      }
      const press = button => {
        if (phone) {
          button.dispatchEvent(touch('touchstart', 400))
          button.dispatchEvent(touch('touchend', 400))
        } else button.dispatchEvent(new MouseEvent('mousedown', {bubbles: true}))
        button.click()
      }
      const settle = async () => {
        const current = session.pendingToolCalls.value[0]
        const remaining = session.pendingToolCalls.value.slice(1)
        trace('before answer ' + current.id)
        session.updateChatMessage(m => m.toolCallId === current.id, m => ({...m, toolStatus: 'approved'}))
        session.pendingToolCalls.value = []
        await wait(80)
        trace('after collapse ' + current.id)
        session.pendingToolCalls.value = remaining
        if (remaining[0]) session.ensurePendingToolCallMessage(remaining[0])
        await wait(80)
        trace('after next mount ' + current.id)
      }
      try {
        session.save = async () => {}; session.flush = async () => {}
        session.approveToolCall = async () => settle()
        session.rejectToolCall = async () => settle()
        session.stopFromApproval = () => settle()
        session.pendingToolCalls.value = calls
        for (let i = 0; i < 18; i++) session.appendChatMessage({id: 'sample-history-' + i,
          role: 'assistant', content: ('Sample chat history ' + i + '. ').repeat(30), timestamp: i})
        session.ensurePendingToolCallMessage(calls[0])
        await chats.revealSidebar({focus: false})
        if (!(await until(() => card(), 5000))) throw Error('Approval did not render')
        const scroller = box()
        const measure = async () => {
          await wait(150)
          const next = card(), actions = [...next.querySelectorAll('.abele-tool-approval__actions button')]
          gaps.push(scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight)
          visible.push(actions.length === 3 && actions.every(button => {
            const r = button.getBoundingClientRect(), viewport = scroller.getBoundingClientRect()
            return r.top >= viewport.top - 1 && r.bottom <= viewport.bottom + 1
          }))
          trace('measured next approval ' + gaps.length)
          await shoot(${JSON.stringify(device)} + '-scroll-' + gaps.length)
        }
        scroller.scrollTop = scroller.scrollHeight
        await wait(150)
        trace('initial bottom')
        let dragGap = 0, tapGap = 0
        if (phone) {
          const button = [...card().querySelectorAll('.abele-tool-approval__actions button')]
            .find(b => b.textContent.trim() === 'Allow')
          if (!button) throw Error('Missing touch drag start')
          button.dispatchEvent(touch('touchstart', 400))
          button.dispatchEvent(touch('touchmove', 520))
          scroller.scrollTop -= 220
          scroller.dispatchEvent(new Event('scroll'))
          button.dispatchEvent(touch('touchend', 520))
          dragGap = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight
          trace('phone drag upward')
        }
        for (const label of ['Allow', 'Deny', 'Stop']) {
          const button = [...card().querySelectorAll('.abele-tool-approval__actions button')]
            .find(b => b.textContent.trim() === label)
          if (!button) throw Error('Missing ' + label)
          press(button)
          if (!(await until(() => session.pendingToolCalls.value[0]?.id === 'sample-scroll-' + (gaps.length + 1)
            && card()?.querySelector('.abele-tool-approval__actions button'), 5000)))
            throw Error('Next approval did not appear after ' + label)
          if (phone && label === 'Allow') {
            await wait(150)
            tapGap = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight
            trace('phone tap while reading up')
            scroller.scrollTop = scroller.scrollHeight
            scroller.dispatchEvent(new Event('scroll'))
          }
          await measure()
        }
        const more = card().querySelector('.abele-tool-approval__more')
        press(more)
        const edit = () => [...document.querySelectorAll('.menu .menu-item')]
          .find(item => item.textContent.includes('Edit before allowing'))
        if (!(await until(edit, 5000))) throw Error('Edit action did not open')
        edit().click()
        await wait(100)
        const allow = [...card().querySelectorAll('.abele-tool-approval__actions button')]
          .find(b => b.textContent.trim().startsWith('Allow'))
        if (!allow) throw Error('Menu answer left no Allow action')
        press(allow)
        if (!(await until(() => session.pendingToolCalls.value[0]?.id === 'sample-scroll-4'
          && card()?.querySelector('.abele-tool-approval__actions button'), 5000)))
          throw Error('Next approval did not appear after menu answer')
        await measure()
        if (phone) scroller.dispatchEvent(touch('touchstart', 400))
        else scroller.dispatchEvent(new WheelEvent('wheel', {bubbles: true, deltaY: -200}))
        scroller.scrollTop = Math.max(0, scroller.scrollHeight - scroller.clientHeight - 200)
        if (phone) {
          scroller.dispatchEvent(touch('touchmove', 520))
          scroller.dispatchEvent(touch('touchend', 520))
        }
        scroller.dispatchEvent(new Event('scroll'))
        const readingTop = scroller.scrollTop
        trace('reader scrolled upward')
        const lastMore = card().querySelector('.abele-tool-approval__more')
        if (phone) {
          lastMore.dispatchEvent(touch('touchstart', 400))
          lastMore.dispatchEvent(touch('touchend', 400))
        } else lastMore.dispatchEvent(new MouseEvent('mousedown', {bubbles: true}))
        session.ensurePendingToolCallMessage({type: 'toolCall', id: 'sample-extra', name: 'sample_command', arguments: {command: 'printf extra'}})
        await wait(150)
        trace('new message while reading up')
        return {gaps, visible, readingTop: scroller.scrollTop - readingTop, dragGap, tapGap, stages}
      } finally {
        session.pendingToolCalls.value = []
        chats.dropTab(tab); session.destroy()
        if (previous) chats.switchTab(previous)
      }
    })()`)
    expect(result.gaps).toHaveLength(4)
    const stages = JSON.stringify(result.stages)
    expect(
      result.gaps.every((gap) => gap < 3),
      stages
    ).toBe(true)
    expect(result.visible, stages).toEqual([true, true, true, true])
    expect(result.readingTop, stages).toBe(0)
    if (device === 'phone') {
      expect(result.dragGap).toBeGreaterThan(150)
      expect(result.tapGap).toBeGreaterThan(150)
    }
  })
}
