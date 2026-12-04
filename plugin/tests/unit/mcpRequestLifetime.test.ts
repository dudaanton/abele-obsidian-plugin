import { afterEach, describe, expect, it, vi } from 'vitest'
import { McpClient, obsidianRequest } from '@/ai/mcp/McpClient'
import { setRequestTransport } from '@/helpers/http'

afterEach(() => {
  setRequestTransport(undefined)
  vi.useRealTimers()
})

describe('MCP request lifetime', () => {
  it('accepts a streamed tool answer after the ordinary HTTP deadline', async () => {
    vi.useFakeTimers()
    setRequestTransport(async (request) => {
      const message = JSON.parse(String(request.body)) as { id: number; method: string }
      if (message.method === 'tools/call') {
        await new Promise((resolve) => setTimeout(resolve, 31_000))
      }
      const result =
        message.method === 'server/discover'
          ? { capabilities: { tools: {} } }
          : { content: [{ type: 'text', text: 'finished' }] }
      return {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
        text: `event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: message.id, result })}\n\n`,
        json: {},
        arrayBuffer: new ArrayBuffer(0),
      }
    })
    const client = new McpClient({ url: 'https://sample.example/mcp', headers: {} })
    const call = client.callTool('slow', {})
    const answer = expect(call).resolves.toMatchObject({ content: [{ text: 'finished' }] })
    await vi.advanceTimersByTimeAsync(31_001)
    await answer
  })

  it('stops a pending tool request when the chat turn is aborted', async () => {
    let entered!: () => void
    const started = new Promise<void>((resolve) => (entered = resolve))
    let requestSignal: AbortSignal | undefined
    const client = new McpClient({
      url: 'https://sample.example/mcp',
      headers: {},
      request: async (request) => {
        const message = JSON.parse(request.body) as { id: number; method: string }
        if (message.method === 'tools/call') {
          requestSignal = request.signal
          entered()
          return new Promise(() => {})
        }
        return {
          status: 200,
          headers: { 'content-type': 'application/json' },
          text: JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { content: [] } }),
        }
      },
    })
    const controller = new AbortController()
    const call = client.callTool('slow', {}, controller.signal)
    const stopped = expect(call).rejects.toThrow(/stopped/i)
    await started
    controller.abort()
    await stopped
    expect(requestSignal?.aborted).toBe(true)
  })

  it('passes cancellation through the Obsidian request adapter', async () => {
    setRequestTransport(() => new Promise(() => {}))
    const controller = new AbortController()
    const request = obsidianRequest({
      url: 'https://sample.example/mcp',
      method: 'POST',
      headers: {},
      body: '{}',
      timeoutMs: 0,
      signal: controller.signal,
    })
    const stopped = expect(request).rejects.toThrow(/aborted/i)
    controller.abort()
    await stopped
  })
})
