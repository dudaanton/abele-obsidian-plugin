import { shotDir } from './helpers/shots'
/**
 * A message typed while the agent is answering goes out when the answer ends, in the running app.
 *
 * The agent asks to run a tool, the person refuses it, and while the agent answers the refusal
 * the person types into the chat's own input and sends. The answer ends with nothing to call —
 * the agent has said its piece. The message has to go out then, on its own turn; it used to
 * sit above the input until something else was typed by hand.
 *
 * No real model is asked. The chat's model points at an address nothing answers, and
 * `window.fetch` answers that address alone with a scripted stream, in the shape an
 * OpenAI-compatible provider sends — so everything past the network, the request built from
 * the history included, is the bundle's own. Title, summary and compaction are switched off on
 * this one chat, since they would ask the real utility model. The chat is deleted afterwards.
 *
 * Requires Obsidian running with the development build — see docs/Testing.md.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import {
  isObsidianRunning,
  hasTestApi,
  evalRaw,
  setBackgroundThrottling,
} from './helpers/obsidianCli'

const CHAT = 'AI/Chats/Abele queued send probe.abchat'
const QUEUED = 'and one more thing, please'

interface Report {
  /** What each request to the model ended with: the role of its last message, and its text. */
  requests: { role: string; text: string }[]
  /** What the input's queue held while the agent was still answering. */
  queuedWhileAnswering: string[]
  /** What it held once the chat had gone quiet. */
  queuedAfter: string[]
  /** The person's messages in the conversation, in order. */
  bubbles: string[]
  streamingAfter: boolean
  attachmentsWhileAnswering: string[]
  deliveredParts: { type: string; text?: string; image_url?: { url: string } }[]
  remoteActions?: boolean
  error: string
}

const script = `(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms))
  const until = async (fn, ms) => {
    const deadline = Date.now() + ms
    while (Date.now() < deadline) {
      checkSession()
      if (fn()) return true
      await wait(50)
    }
    return false
  }
  const chats = window.__abeleTest.ChatService.getInstance()
  const CHAT = ${JSON.stringify(CHAT)}
  const FAKE = 'https://abele-e2e-fake-provider.invalid/v1'
  const report = { requests: [], queuedWhileAnswering: [], queuedAfter: [], bubbles: [], streamingAfter: true, attachmentsWhileAnswering: [], deliveredParts: [], error: '' }
  const mediaFolder = 'Queued media probe'
  const mediaPaths = [mediaFolder + '/sample-note.md', mediaFolder + '/sample-file.txt', mediaFolder + '/sample-image.png']
  let mediaCreated = false
  const createdDirs = []
  const realFetch = window.fetch

  const sse = (chunks, gap) => {
    const enc = new TextEncoder()
    return new ReadableStream({
      async start(controller) {
        for (const c of chunks) {
          await wait(gap)
          controller.enqueue(enc.encode('data: ' + JSON.stringify(c) + '\\n\\n'))
        }
        controller.enqueue(enc.encode('data: [DONE]\\n\\n'))
        controller.close()
      },
    })
  }
  const text = (s, finish) => ({ choices: [{ delta: { content: s }, finish_reason: finish || null }] })
  const answers = [
    // First: a call to a tool the chat is told to ask about.
    [
      { choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_probe', type: 'function', function: { name: 'ls', arguments: '{"path":"/"}' } }] } }] },
      { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
    ],
    // Second, after the refusal: an answer slow enough to type into, with nothing to call.
    [text('Understood, '), text('I will '), text('leave it '), text('there.'), text('', 'stop')],
  ]

  window.fetch = async (url, init) => {
    if (typeof url !== 'string' || !url.startsWith(FAKE)) return realFetch(url, init)
    const body = JSON.parse(init.body)
    const last = body.messages.findLast(message => message.role !== 'system')
    if (!last) throw Error('Provider request has no conversation message')
    const content = typeof last.content === 'string' ? last.content : (last.content || []).map((p) => p.text || '').join('')
    report.requests.push({ role: last.role, text: content })
    if (report.requests.length === 3) report.deliveredParts = last.content
    const chunks = answers[report.requests.length - 1] || [text('Got it.'), text('', 'stop')]
    return new Response(sse(chunks, report.requests.length === 2 ? 400 : 20), {
      status: 200,
      headers: { 'Content-Type': 'text/event-stream' },
    })
  }

  let session = null
  const checkSession = () => { if (session?.error.value) throw new Error(session.error.value) }
  try {
    if (app.vault.getAbstractFileByPath(mediaFolder)) throw new Error('probe folder already exists')
    await app.vault.createFolder(mediaFolder)
    mediaCreated = true
    await app.vault.create(mediaPaths[0], 'Sample note body')
    await app.vault.create(mediaPaths[1], 'Sample file body')
    const canvas = document.createElement('canvas')
    canvas.width = 8; canvas.height = 8
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'))
    await app.vault.createBinary(mediaPaths[2], await blob.arrayBuffer())
    for (const dir of ['AI', 'AI/Chats']) {
      if (!app.vault.getAbstractFileByPath(dir)) { await app.vault.createFolder(dir); createdDirs.unshift(dir) }
    }
    const stale = app.vault.getAbstractFileByPath(CHAT)
    if (stale) await app.vault.delete(stale)
    const meta = { v: 2, k: 'meta', type: 'abele-chat', title: 'Queued send probe', providerId: '', modelId: '', created: '2026-09-25' }
    const file = await app.vault.create(CHAT, JSON.stringify(meta) + '\\n')
    await chats.openChatFile(file)
    await chats.revealSidebar()
    session = chats.getSessionByFile(CHAT)
    if (!session) throw new Error('the probe chat did not open')

    session.resolveModel = () => ({
      id: 'fake', name: 'Fake', baseUrl: FAKE, apiKey: 'none',
      contextWindow: 100000, maxTokens: 1000, supportsReasoning: false,
    })
    const askAbout = session.needsApproval.bind(session)
    session.needsApproval = (name, args) => name === 'ls' || askAbout(name, args)
    for (const k of ['generateTitle', 'generateSummary', 'generateRecap', 'autoCompactIfNeeded']) {
      session.summarizer[k] = async () => undefined
    }

    await session.sendMessage('list the root')
    checkSession()
    if (!session.pendingToolCalls.value.length) throw new Error('the tool call was not held for approval')

    const refused = session.rejectToolCall()
    if (!(await until(() => report.requests.length === 2 && session.isStreaming.value, 5000)))
      throw new Error('the answer to the refusal never started')

    // Typed into the chat's own input and sent the way a keyboard does.
    const input = [...document.querySelectorAll('.abele-ai-chat')]
      .map((chat) => window.__abeleTest.composer(chat))
      .filter((c) => c && c.field.getClientRects().length)
      .at(-1)
    if (!input) throw new Error('no chat input on screen')
    chats.pendingInput.value = { text: '', tabId: session.id, attachments: mediaPaths }
    if (!(await until(() => document.querySelectorAll('.abele-chat-input__attachment').length === 3, 3000)))
      throw new Error('pending attachments did not reach the composer')
    input.focus()
    input.set(${JSON.stringify(QUEUED)})
    input.keyTarget.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, shiftKey: true, bubbles: true, cancelable: true }))
    await wait(50)
    report.queuedWhileAnswering = session.queuedMessages.value.map((q) => q.content)
    report.attachmentsWhileAnswering = session.queuedMessages.value[0]?.attachments || []

    await refused
    checkSession()
    await until(() => report.requests.length >= 3 && !session.isStreaming.value, 8000)
    await wait(300)
    report.queuedAfter = session.queuedMessages.value.map((q) => q.content)
    report.bubbles = session.allMessages.value.filter((m) => m.role === 'user').map((m) => m.content)
    report.streamingAfter = session.isStreaming.value

    // A synchronized revision introduces two messages while the chat is open.
    const queuedMessages = ["cancel", "move"].map((id) => ({
      id: "sample-" + id, ownerDeviceId: "sample-remote-device", content: "Sample " + id,
    }))
    const queueFile = session.currentChatFile.value
    if (!queueFile) throw new Error("The displayed chat has no file for the remote queue revision")
    await app.vault.append(queueFile, JSON.stringify({
      v: 2, k: "meta-delta", delta: { set: { queuedMessages }, remove: [] },
    }) + "\\n")
    const remoteRow = (text) => [...document.querySelectorAll(".abele-ai-chat__queued-item")]
      .find(row => row.getClientRects().length && row.querySelector(".abele-ai-chat__queued-text")?.textContent.trim() === text)
    if (!(await until(() => remoteRow("Sample cancel")?.querySelector(".abele-ai-chat__queued-remove") &&
        remoteRow("Sample move")?.querySelector(".abele-ai-chat__queued-send-here"), 5000)))
      throw new Error("The two remote queue rows did not appear")
    const win = require("@electron/remote").getCurrentWindow()
    const capture = async (name) => {
      require("fs").writeFileSync(${JSON.stringify(shotDir('chat-queued-send'))} + "/" + name + ".png",
        (await win.webContents.capturePage()).toPNG())
    }
    await capture("waiting-on-another-device")
    remoteRow("Sample cancel").querySelector(".abele-ai-chat__queued-remove").click()
    if (!(await until(() => session.queueWithdrawals.some(({ id }) => id === "sample-cancel"), 3000)))
      throw new Error("Cancel did not record a withdrawal")
    await capture("cancelling-on-another-device")
    const callsBefore = report.requests.length
    const send = remoteRow("Sample move")?.querySelector(".abele-ai-chat__queued-send-here")
    if (!send) throw new Error("The remote send action disappeared after cancellation")
    send.click()
    const delivered = await until(() => session.allMessages.value.some((m) =>
      m.role === "user" && m.content === "Sample move" && m.id !== "sample-move"), 5000)
    await until(() => !session.isStreaming.value, 5000)
    report.remoteActions = delivered && report.requests.length === callsBefore + 1 &&
      session.queueWithdrawals.some(({ id }) => id === "sample-move") &&
      !session.allMessages.value.some(({ id }) => id === "sample-cancel")
    report.requests.splice(callsBefore)
  } catch (e) {
    report.error = String((e && e.message) || e)
  } finally {
    window.fetch = realFetch
    try {
      if (session) {
        session.abort()
        await chats.deleteChat(session.id)
      }
      const f = app.vault.getAbstractFileByPath(CHAT)
      if (f) await app.vault.delete(f)
      if (mediaCreated) {
        const folder = app.vault.getAbstractFileByPath(mediaFolder)
        if (folder) await app.vault.delete(folder, true)
      }
      for (const dir of createdDirs) {
        const d = app.vault.getAbstractFileByPath(dir)
        if (d && d.children && !d.children.length) await app.vault.delete(d, true)
      }
    } catch (e) {
      report.error = report.error || 'cleanup: ' + String((e && e.message) || e)
    }
  }
  return JSON.stringify(report)
})()`

const available = isObsidianRunning() && hasTestApi()

describe.runIf(available)('a message typed while the agent answers', () => {
  let report: Report

  beforeAll(() => {
    setBackgroundThrottling(false)
    report = JSON.parse(evalRaw(script, 60_000)) as Report
  }, 90_000)

  afterAll(() => {
    if (available) setBackgroundThrottling(true)
  })

  it('cancels a remote entry and sends a fresh copy from this device', () => {
    expect(report.remoteActions, report.error).toBe(true)
  })

  it('got through without an error of its own', () => {
    expect(report.error).toBe('')
  })

  it('waited above the input while the agent was answering', () => {
    expect(report.queuedWhileAnswering).toEqual([QUEUED])
  })

  it('kept media in the queue and delivered note, file and image content to the model', () => {
    expect(report.attachmentsWhileAnswering).toEqual([
      'Queued media probe/sample-note.md',
      'Queued media probe/sample-file.txt',
      'Queued media probe/sample-image.png',
    ])
    expect(report.deliveredParts).toContainEqual({
      type: 'text',
      text: '--- sample-note.md ---\nSample note body',
    })
    expect(report.deliveredParts).toContainEqual({
      type: 'text',
      text: '--- sample-file.txt ---\nSample file body',
    })
    expect(
      report.deliveredParts.some(
        (part) =>
          part.type === 'image_url' && part.image_url?.url.startsWith('data:image/png;base64,')
      )
    ).toBe(true)
  })

  it('went out on a turn of its own once the answer ended', () => {
    expect(report.requests.map((r) => r.role)).toEqual(['user', 'tool', 'user'])
    expect(report.requests[2].text).toContain(QUEUED)
    expect(report.queuedAfter).toEqual([])
    expect(report.bubbles).toEqual(['list the root', QUEUED])
    expect(report.streamingAfter).toBe(false)
  })
})
