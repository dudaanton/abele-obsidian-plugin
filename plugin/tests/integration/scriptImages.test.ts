import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildScriptContext } from '@/scripting/ScriptContext'
import { AgentRegistry } from '@/ai/agents/AgentRegistry'
import { createAgent } from '@/ai/agents/types'
import { OpenAIClient, EMPTY_USAGE, type Message } from '@/ai/client'
import { AbeleConfig } from '@/services/AbeleConfig'
import { DEFAULT_AI_SETTINGS } from '@/ai/types'
import { useVault } from '../helpers/testEnv'

const target = createAgent({ name: 'Sample viewer' })
const frame = { dataUrl: 'data:image/jpeg;base64,AQID', timestamp: 1, width: 8, height: 8 }
const context = () =>
  buildScriptContext({ params: {}, logs: [], signal: new AbortController().signal })

beforeEach(() => {
  useVault([])
  AbeleConfig.getInstance().ai = { ...DEFAULT_AI_SETTINGS }
  const registry = AgentRegistry.getInstance()
  vi.spyOn(registry, 'defaultAgent').mockReturnValue(target)
  vi.spyOn(registry, 'buildSystemPrompt').mockResolvedValue('Sample system')
  vi.spyOn(registry, 'filterTools').mockReturnValue([])
  vi.spyOn(registry, 'resolveModel').mockReturnValue({
    id: 'sample-vision',
    name: 'Sample vision',
    baseUrl: 'https://model.example',
    apiKey: '',
    contextWindow: 8192,
    maxTokens: 32,
    supportsReasoning: false,
  })
})
afterEach(() => vi.restoreAllMocks())

describe('script image inputs', () => {
  it('passes in-memory frames to the provider in every fan-out branch', async () => {
    const seen: Message[][] = []
    vi.spyOn(OpenAIClient.prototype, 'stream').mockImplementation(
      async function* (_model, _system, messages) {
        seen.push(structuredClone(messages))
        yield {
          type: 'done',
          message: {
            role: 'assistant',
            content: [{ type: 'text', text: 'Seen' }],
            model: 'sample-vision',
            usage: EMPTY_USAGE,
            stopReason: 'stop',
            timestamp: 1,
          },
        }
      }
    )
    expect(await context().agent('Describe', { images: [frame], items: ['one', 'two'] })).toEqual([
      'Seen',
      'Seen',
    ])
    expect(seen).toHaveLength(2)
    for (const [i, messages] of seen.entries())
      expect(messages[0]).toMatchObject({
        role: 'user',
        content: [
          { type: 'text', text: `Describe\n\n${['one', 'two'][i]}` },
          { type: 'image_url', image_url: { url: frame.dataUrl } },
        ],
      })
  })
  it('reports a provider refusing image input instead of returning empty text', async () => {
    vi.spyOn(OpenAIClient.prototype, 'stream').mockImplementation(async function* () {
      yield { type: 'error', error: 'This model does not support image input' }
    })
    await expect(context().agent('Describe', { images: [frame] })).rejects.toThrow(
      /model.*supports images/i
    )
  })
  it('refuses remote URLs and too many images before contacting a provider', async () => {
    const stream = vi.spyOn(OpenAIClient.prototype, 'stream')
    await expect(
      context().agent('Describe', {
        images: [{ ...frame, dataUrl: 'https://example.com/image.png' }],
      })
    ).rejects.toThrow(/data URLs/)
    await expect(context().agent('Describe', { images: Array(33).fill(frame) })).rejects.toThrow(
      /32/
    )
    expect(stream).not.toHaveBeenCalled()
  })
  it('exposes extraction and refuses a missing vault file', async () => {
    await expect(context().extractVideoFrames('Clips/sample.mp4')).rejects.toThrow(/not found/)
  })
})
