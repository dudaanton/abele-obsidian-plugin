import { largeChatFixture } from './helpers/largeChatFixture'
import { expect, it } from 'vitest'
import { evalLong, hasTestApi, isObsidianRunning } from './helpers/obsidianCli'
import { targets } from './helpers/target'

targets('desktop')

let report: { longestTask: number; longestFrame: number; keyToFrame: number; nativeKeys: number }

it('streams and saves a response in a visible 63.1 MB vault chat', async () => {
  expect(isObsidianRunning() && hasTestApi()).toBe(true)
  const result = JSON.parse(await evalLong(visibleStream(), 240000))
  console.info('CHAT_VISIBLE_STREAM_PROFILE', JSON.stringify(result))
  expect(result.messages).toBeGreaterThan(5_000)
  expect(result.transcriptBytes).toBe(63_100_000)
  expect(result.screenshots).toBe(120)
  expect(result.photoBytes).toBeGreaterThan(50_000_000)
  expect(result.finished).toBe(true)
  expect(result.chunks).toBe(240)
  expect(result.rounds).toHaveLength(6)
  expect(result.completedTools).toBe(5)
  expect(result.rounds[0].bodyCharacters).toBeGreaterThan(35_000_000)
  expect(result.rounds[3].bodyCharacters - result.rounds[2].bodyCharacters).toBeGreaterThan(200_000)
  expect(result.savedReply).toBe(true)
  expect(result.keys).toBeGreaterThan(0)
  report = result
  expect(result.saves.length).toBeGreaterThan(0)
  for (const save of result.saves) {
    expect(save.append).toBeGreaterThan(0)
    expect(save.written).toBe(save.append)
    expect(save.read).toBe(save.append + 2 * 8192)
    expect(save.journal).toBe(0)
  }
}, 260000)

it.fails('BUG: keeps visible large-chat work under 50 ms during send and streaming', () => {
  expect.soft(report.longestTask).toBeLessThan(50)
  expect.soft(report.longestFrame).toBeLessThan(50)
  expect.soft(report.keyToFrame).toBeLessThan(50)
})

it.fails('BUG: receives native keystrokes in the visible chat composer', () => {
  expect(report.nativeKeys).toBeGreaterThan(0)
})

function visibleStream() {
  return String.raw`(async () => {
    const chats = window.__abeleTest.ChatService.getInstance()
    const oldTab = chats.activeTabId.value
    const collapsed = app.workspace.rightSplit.collapsed
    const root = 'SampleVisibleChat-' + crypto.randomUUID()
    const contents = require('@electron/remote').getCurrentWebContents()
    const debug = contents.debugger
    const attached = debug.isAttached()
    const realFetch = window.fetch
    const restore = []
    const fake = 'https://sample-visible-provider.invalid/v1'
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
    const frame = () => new Promise((resolve) => requestAnimationFrame(resolve))
    const tasks = [],
      keyFrames = []
    const observer = new PerformanceObserver((list) =>
      tasks.push(...list.getEntries())
    )
    let owned,
      turn,
      session,
      input,
      running = false,
      chunks = 0,
      firstChunk,
      profiling = false
    let nativeKeys = 0
    const key = (event) => {
      if (event.key.toLowerCase() !== "a" || !event.target.closest(".abele-chat-input")) return
      if (event.isTrusted) nativeKeys++
      void frame().then(at => keyFrames.push(at - event.timeStamp))
    }

    try {
      await app.vault.createFolder(root)
      ${largeChatFixture}
      if (!chats.canCreateTab) throw Error('No fixture tab available')
      owned = chats.createTab()
      await chats.openChatInTab(owned, file)
      session = chats.getSessionByFile(path)
      await chats.revealSidebar({ focus: false })
      const mountedTail = () => [...document.querySelectorAll(".abele-ai-chat__messages [data-message-id]")]
        .some(el => el.getAttribute("data-message-id") === tail && el.getClientRects().length)
      for (let i = 0; i < 200; i++) {
        input = [...document.querySelectorAll(".abele-chat-input__field")].find(el => el.getClientRects().length)
        if (input && mountedTail()) break
        await wait(50)
      }
      if (!input || !mountedTail()) throw Error("Fixture chat tail and composer must be visible")
      session.resolveModel = () => ({
        id: 'sample',
        name: 'Sample',
        baseUrl: fake,
        apiKey: 'none',
        contextWindow: 10000000,
        maxTokens: 20000,
      })
      session.interceptor.override.value = []
      const toolNames = ["node_edit", "node_command_run", "mcp_sample_take_screenshot",
        "node_command_run", "node_edit"]
      const rounds = []
      let completedTools = 0
      const saves = []
      const wrap = (owner, key, wrapper) => {
        const original = owner[key], own = Object.hasOwn(owner, key)
        owner[key] = wrapper(original)
        restore.push(() => { if (own) owner[key] = original; else delete owner[key] })
      }
      let active
      wrap(console, 'debug', original => function(...args) {
        if (active && args[0] === '[Abele] Chat tail verified') {
          active.read += args[1].readBytes
          active.append += args[1].writtenBytes
          active.written += args[1].writtenBytes
        }
        return original.apply(this, args)
      })
      wrap(window.__abeleTest.ChatStorage.getInstance(), 'saveChat', original => async function(...args) {
        if (args[2]?.path !== path) return original.apply(this, args)
        const start = performance.now()
        active = { tools: completedTools, chunks, kind: args[1].kind, read: 0, written: 0, journal: 0, append: 0 }
        try { return await original.apply(this, args) }
        finally { saves.push({ ...active, ms: performance.now() - start }); active = null }
      })
      for (const method of ['read','process']) wrap(app.vault, method, original => async function(target, ...args) {
        const save = active && target.path === path && active
        if (save) save.read += target.stat.size
        const result = await original.call(this, target, ...args)
        if (save && method === 'process') save.written += target.stat.size
        return result
      })
      for (const method of ['write','append','appendBinary','readBinary','read']) wrap(app.vault.adapter, method, original => async function(target, ...args) {
        const save = active
        const result = await original.call(this, target, ...args)
        if (save && target === path && method === 'append') {
          const bytes = new TextEncoder().encode(args[0]).length
          save.append += bytes
          save.written += bytes
        }
        if (save && target.includes('/chat-backups/')) {
          const value = method.startsWith('read') ? result : args[0]
          const bytes = typeof value === 'string' ? new TextEncoder().encode(value).length : value.byteLength
          save.journal += bytes
        }
        return result
      })
      const compactionChecks = []
      const checkCompaction = session.summarizer.autoCompactIfNeeded.bind(session.summarizer)
      session.summarizer.autoCompactIfNeeded = async (...args) => {
        const start = performance.now()
        await checkCompaction(...args)
        compactionChecks.push(performance.now() - start)
      }
      let roundStarted
      session.needsApproval = () => false
      session.getTools = () => [...new Set(toolNames)].map(name => ({
        name, label: name, description: "Return a synthetic result.",
        parameters: { type: "object", properties: {} },
        ...(name.startsWith("mcp_") ? { permissionKey: name, destinationKey: "sample-local-mcp" } : {}),
        execute: async () => {
          completedTools++
          roundStarted = performance.now()
          return {
            content: [{ type: "text", text: output }],
            ...(name === "mcp_sample_take_screenshot" ? { injectMessages: [{
              role: "user", timestamp: Date.now(),
              content: [{ type: "image_url", image_url: { url: freshScreenshot } }]
            }] } : {}),
          }
        },
      }))
      session.messageReaders = () => []
      session.checkAnswer = async () => undefined
      for (const name of [
        'generateTitle',
        'generateSummary',
        'generateRecap',
      ])
        session.summarizer[name] = async () => undefined
      window.fetch = async (url, init) => {
        if (typeof url !== 'string' || !url.startsWith(fake)) return realFetch(url, init)
        const requestedAt = performance.now()
        const round = rounds.length
        rounds.push({ start: roundStarted, end: requestedAt, bodyCharacters: init.body.length })
        const encoder = new TextEncoder()
        return new Response(
          new ReadableStream({
            async start(controller) {
              const emit = (delta, finish = null) =>
                controller.enqueue(
                  encoder.encode(
                    'data: ' +
                      JSON.stringify({ choices: [{ delta, finish_reason: finish }] }) +
                      '\n\n'
                  )
                )
              if (round < toolNames.length) {
                emit({ tool_calls: [{ index: 0, id: "sample-round-" + round, type: "function",
                  function: { name: toolNames[round], arguments: "{}" } }] })
                emit({}, "tool_calls")
                controller.enqueue(encoder.encode("data: [DONE]\n\n"))
                controller.close()
                return
              }
              for (let i = 0; i < 240 && running; i++) {
                await wait(25)
                if (!running || init?.signal?.aborted) { controller.close(); return }
                firstChunk ??= performance.now()
                chunks++
                emit({ content: i === 239 ? "Sample report complete." : i % 8 ? 'Sample text. '.repeat(8) : markdown.slice(0, 400) })
              }
              if (!running) return
              emit({}, 'stop')
              controller.enqueue(encoder.encode('data: [DONE]\n\n'))
              controller.close()
            },
          }),
          { headers: { 'Content-Type': 'text/event-stream' } }
        )
      }
      if (!attached) debug.attach('1.3')
      await debug.sendCommand('Profiler.enable')
      await debug.sendCommand('Profiler.start')
      profiling = true
      running = true
      observer.observe({ type: 'longtask' })
      document.addEventListener('keydown', key, true)
      input.focus()
      const started = performance.now()
      roundStarted = started
      let previous = started, longestFrame = 0, done = false
      turn = session.sendMessage("Write a detailed sample report.").finally(() => { done = true })
      const typing = (async () => {
        while (!done && running) {
          const field = [...document.querySelectorAll(".abele-chat-input__field")].find(el => el.getClientRects().length)
          field?.focus()
          field?.dispatchEvent(new KeyboardEvent("keydown", { key: "a", bubbles: true }))
          contents.sendInputEvent({ type: "keyDown", keyCode: "A" })
          contents.sendInputEvent({ type: "char", keyCode: "a" })
          contents.sendInputEvent({ type: "keyUp", keyCode: "A" })
          await wait(100)
        }
      })()
      while (!done && performance.now() - started < 90000) {
        const at = await frame()
        longestFrame = Math.max(longestFrame, at - previous)
        previous = at
      }
      const finished = done
      if (!finished) {
        running = false
        session.abort()
      }
      await turn.catch(() => {})
      await typing
      await frame()
      await frame()
      tasks.push(...observer.takeRecords())
      observer.disconnect()
      const { profile } = await debug.sendCommand('Profiler.stop')
      profiling = false
      const savedReply = (await app.vault.read(file)).includes("Sample report complete.")
      const nodes = new Map(profile.nodes.map((node) => [node.id, node.callFrame]))
      const counts = new Map()
      for (const id of profile.samples) counts.set(id, (counts.get(id) || 0) + 1)
      const hot = [...counts]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 25)
        .map(([id, count]) => ({ frame: nodes.get(id), count }))
      return JSON.stringify({
        messages,
        saves,
        photoBytes: photo.size,
        screenshots,
        transcriptBytes,
        chunks,
        completedTools,
        compactionChecks,
        rounds: rounds.map(round => ({
          preparationMs: round.end - round.start,
          bodyCharacters: round.bodyCharacters,
          longestTaskMs: Math.max(0, ...tasks.filter(task =>
            task.startTime < round.end && task.startTime + task.duration > round.start
          ).map(task => task.duration)),
        })),
        finished,
        error: session.error.value,
        savedReply,
        hot,
        firstChunkMs: firstChunk - started,
        longestFrame,
        longestTask: Math.max(0, ...tasks.map(task => task.duration)),
        sendTask: Math.max(0, ...tasks.filter(task => task.startTime < firstChunk).map(task => task.duration)),
        streamTask: Math.max(0, ...tasks.filter(task => task.startTime >= firstChunk).map(task => task.duration)),
        keyToFrame: Math.max(0, ...keyFrames),
        keys: keyFrames.length,
        nativeKeys,
      })
    } finally {
      running = false
      observer.disconnect()
      document.removeEventListener('keydown', key, true)
      if (turn) {
        session.abort()
        await turn.catch(() => {})
      }
      for (const undo of restore.reverse()) undo()
      window.fetch = realFetch
      if (profiling) await debug.sendCommand('Profiler.stop').catch(() => {})
      if (!attached && debug.isAttached()) debug.detach()
      if (owned) await chats.closeTab(owned)
      if (oldTab) chats.switchTab(oldTab)
      if (collapsed) app.workspace.rightSplit.collapse()
      const folder = app.vault.getAbstractFileByPath(root)
      if (folder) await app.vault.delete(folder, true)
    }
  })()`
}
