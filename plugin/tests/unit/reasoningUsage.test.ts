/** What a chat-completions answer cost, for a model that reasons before it answers. */
import { afterEach, expect, it, vi } from 'vitest'
import { OpenAIClient } from '@/ai/client/OpenAIClient'
import type { ModelConfig, StreamEvent } from '@/ai/client/types'

afterEach(() => vi.restoreAllMocks())

const model = {
  id: 'sample',
  baseUrl: 'https://sample.invalid/v1',
  apiKey: '',
  maxTokens: 1000,
  supportsReasoning: true,
} as ModelConfig

it.each([
  ['inside the completion count', undefined, 10, 30],
  ['inside a reported total', 30, 10, 30],
  ['apart from the completion count', 34, 14, 34],
])('counts reasoning once when it is reported %s', async (_name, total_tokens, output, all) => {
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(
    new Response(
      `data: ${JSON.stringify({
        choices: [{ delta: { content: 'Sample' }, finish_reason: 'stop' }],
        usage: {
          prompt_tokens: 20,
          completion_tokens: 10,
          total_tokens,
          completion_tokens_details: { reasoning_tokens: 4 },
        },
      })}\n\ndata: [DONE]\n\n`
    )
  )
  const events: StreamEvent[] = []
  for await (const event of new OpenAIClient().stream(
    model,
    '',
    [{ role: 'user', content: 'Hello', timestamp: 1 }],
    [],
    {}
  ))
    events.push(event)
  expect(events.at(-1)).toMatchObject({
    type: 'done',
    message: { usage: { input: 20, output, totalTokens: all } },
  })
})
