/**
 * The two stand-ins a randomized run of chat saving needs in place of real modules: a model that
 * answers what the run tells it to, and phone limits low enough to page a small chat. They live
 * apart from the harness because the modules under test import what these replace.
 */
import type { AgentEvent, Message, ToolCallContent } from '@/ai/client'

type StreamEvent = Extract<AgentEvent, { type: 'stream_event' }>['event']

export interface ModelAnswer {
  /** Text streamed piece by piece; the run may stop or kill the chat between two of them. */
  text?: string[]
  calls?: ToolCallContent[]
  error?: string
  /** Waits after this many pieces, until it is let go or stopped. */
  holdAfter?: number
}

export const model = {
  /** What the next request is answered with; asked with the tag of the chat it came from. */
  answer: (_tag: string): ModelAnswer => ({ text: ['ok'] }),
  summary: (_tag: string): string => 'summary',
  /** Every request for an answer, with the system prompt that names the tab it came from. */
  asked: (_system: string, _messages: Message[]): void => {},
  held: new Set<() => void>(),
  letGo(): void {
    for (const release of [...this.held]) release()
    this.held.clear()
  },
}

/** Sizes from which a phone defers and pages a chat; the real ones unless a run lowers them. */
export const phoneLimits = { phone: false, defer: 4 * 1024 * 1024, page: 16 * 1024 * 1024 }

const textOf = (message: Message): string =>
  typeof message.content === 'string'
    ? message.content
    : message.content.map((part) => ('text' in part ? part.text : '')).join('')

/** Every message of a run starts with the letter of its chat, so a stray one is recognised. */
export function tagOf(messages: Message[]): string {
  for (const message of [...messages].reverse()) {
    const tag = /(?:^|\n)([A-Z])\|/.exec(textOf(message))?.[1]
    if (tag) return tag
  }
  return '?'
}

export class ScriptedClient {
  async *stream(
    _model: unknown,
    system: string,
    messages: Message[],
    _tools: unknown,
    options: { signal?: AbortSignal } = {}
  ): AsyncGenerator<StreamEvent> {
    const tag = tagOf(messages)
    const finish = (content: unknown[], stopReason: string) =>
      ({
        type: 'done',
        message: {
          role: 'assistant',
          content,
          model: 'm1',
          usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2 },
          stopReason,
          timestamp: Date.now(),
        },
      }) as unknown as StreamEvent
    if (textOf(messages.at(-1)!).includes('ONLY the continuation summary')) {
      const text = model.summary(tag)
      yield { type: 'text_delta', delta: text } as StreamEvent
      yield finish([{ type: 'text', text }], 'stop')
      return
    }
    model.asked(system, messages)
    const answer = model.answer(tag)
    if (answer.error) {
      yield { type: 'error', error: answer.error } as StreamEvent
      return
    }
    const pieces = answer.text ?? []
    for (let at = 0; at <= pieces.length; at++) {
      if (at === answer.holdAfter) {
        await new Promise<void>((resolve, reject) => {
          const release = () => resolve()
          model.held.add(release)
          options.signal?.addEventListener('abort', () => {
            model.held.delete(release)
            reject(new DOMException('Aborted', 'AbortError'))
          })
        })
      }
      if (at < pieces.length) yield { type: 'text_delta', delta: pieces[at] } as StreamEvent
    }
    const text = pieces.join('')
    yield finish(
      [...(text ? [{ type: 'text', text }] : []), ...(answer.calls ?? [])],
      answer.calls?.length ? 'toolUse' : 'stop'
    )
  }
}
