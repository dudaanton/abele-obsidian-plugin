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
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 4608
      const ctx = canvas.getContext('2d')
      const row = ctx.createImageData(canvas.width, 1)
      const noise = new Uint8Array(row.data.length)
      for (let y = 0; y < canvas.height; y++) {
        crypto.getRandomValues(noise)
        row.data.set(noise)
        for (let x = 3; x < row.data.length; x += 4) row.data[x] = 255
        ctx.putImageData(row, 0, y)
      }
      const photo = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'))
      const photoPath = root + '/photo.png'
      await app.vault.createBinary(photoPath, await photo.arrayBuffer())
      const previewPath = root + '/preview.png'
      canvas.width = canvas.height = 256
      ctx.fillRect(0, 0, 256, 256)
      const preview = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'))
      await app.vault.createBinary(previewPath, await preview.arrayBuffer())
      canvas.width = canvas.height = 0
      canvas.width = 320
      canvas.height = 256
      const pixels = ctx.createImageData(320, 256)
      const png = []
      for (let shot = 0; shot < 120; shot++) {
        for (let start = 0; start < pixels.data.length; start += 32768)
          crypto.getRandomValues(pixels.data.subarray(start, start + 32768))
        for (let x = 3; x < pixels.data.length; x += 4) pixels.data[x] = 255
        ctx.putImageData(pixels, 0, 0)
        png.push(canvas.toDataURL("image/png"))
        if (shot % 10 === 0) await wait(0)
      }
      canvas.width = canvas.height = 0
      const records = []
      let tail
      const append = (role, content, extra = {}) => {
        const id = 'sample-' + records.length
        records.push({
          k: 'msg',
          id,
          parentId: tail,
          role,
          content,
          timestamp: Date.now(),
          ...extra,
        })
        tail = id
        return id
      }
      const noUsage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0 }
      const appendConversation = (role, text, extra) => {
        const id = append(role, text, extra)
        records.push({ k: "int", role, content: [{ type: "text", text }],
          ...(role === "assistant" ? { model: "sample", stopReason: "stop", usage: noUsage } : {}),
          timestamp: Date.now(), chatMessageId: id })
      }
      const fence = String.fromCharCode(96).repeat(3)
      const markdown = (
        '### Sample section\n\n' +
        fence +
        'ts\nconst sample = 42;\n' +
        fence +
        '\n\n'
      ).repeat(24)
      const output = "Sample build passed: package sample at 100 percent. ".repeat(120)
      const diff = { old: "export const example = 41;\n".repeat(80), new: "export const example = 42;\n".repeat(80) }
      const expandable = []
      const freshScreenshot = png.at(-1)
      let messages = 0
      for (let compact = 0; compact < 12; compact++) {
        const summary = "Sample history boundary."
        const id = append("system", summary)
        records.push({ k: "int", role: "system", content: summary, timestamp: Date.now(), chatMessageId: id })
        for (let question = 0; question < 40; question++) {
          appendConversation("user", "Inspect the sample project.")
          for (let tool = 0; tool < 12; tool++) {
            const screenshot = tool === 0 && question % 4 === 0
            const toolName = screenshot ? "mcp_sample_take_screenshot" : tool % 2 ? "node_command_run" : "node_edit"
            const callId = "call-" + records.length
            const toolParams = toolName === "node_command_run" ? { argv: ["sample-test"] } : { path: "Sample/file.ts" }
            const result = screenshot ? "[picture, image/png, 241 KB — attached below]" :
              toolName === "node_command_run" && tool === 1 ? output : "Updated the sample."
            const id = append("tool-call", "", { toolCallId: callId, toolName, toolStatus: "approved",
              toolParams, toolResult: result, ...(tool === 2 ? { toolDiff: diff } : {}),
              ...(toolName === "node_command_run" ? { nodeCommandRun: { session_id: "sample-session", run_id: callId } } : {}) })
            const display = records.at(-1)
            const common = { k: "int", timestamp: Date.now(), chatMessageId: id }
            records.push({ ...common, role: "assistant", model: "sample", stopReason: "toolUse", usage: noUsage, content: [
              { type: "toolCall", id: callId, name: toolName, arguments: toolParams }
            ] })
            const content = [{ type: "text", text: result }]
            records.push({ ...common, role: "toolResult", toolCallId: callId, toolName, content })
            if (tool === 1) expandable.push({ display, text: content[0] })
            if (screenshot) records.push({ ...common, role: "user", content: [
              { type: "text", text: "Picture from the MCP server sample:" },
              { type: "image_url", image_url: { url: png[compact * 10 + question / 4] } }
            ] })
          }
          appendConversation("assistant", markdown)
          messages += 14
        }
        await wait(0)
      }
      append('user', 'Review the attached sample image.', { attachments: [photoPath, previewPath] })
      appendConversation('assistant', markdown)
      const path = root + '/Sample.abchat'
      const metadata = {
        v: 2,
        k: 'meta',
        type: 'abele-chat',
        title: 'Sample visible chat',
        activeLeafId: tail,
        summary: 'Sample compaction context.',
      }
      const serialize = () => [metadata, ...records].map(row => JSON.stringify(row)).join("\n") + "\n"
      const byteLength = text => new TextEncoder().encode(text).byteLength
      const remaining = 63100000 - byteLength(serialize())
      if (remaining < 0) throw Error("Fixture records exceed transcript budget: " + remaining)
      const perResult = Math.floor(remaining / (2 * expandable.length))
      for (const { display, text } of expandable) {
        const extra = " Sample command log.".repeat(Math.ceil(perResult / 20)).padEnd(perResult).slice(0, perResult)
        display.toolResult += extra
        text.text += extra
      }
      expandable.at(-1).text.text += " ".repeat(remaining - perResult * 2 * expandable.length)
      const file = await app.vault.create(path, serialize())
      const transcriptBytes = file.stat.size
      const screenshots = png.length
      png.length = 0
      expandable.length = 0
      records.length = 0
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
