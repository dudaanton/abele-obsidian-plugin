import { nanoid } from 'nanoid'
import type { FormChannel, PendingForm } from './FormChannel'
import type { ToolContext } from '@/ai/toolContext'

/**
 * How long a question is held open with nobody answering it. Long enough for an agent to have
 * asked the person and for them to come back to it; not for ever.
 */
export const FORM_WAIT_MS = 30 * 60 * 1000

/** How many ended runs are remembered, to tell a late answer what became of its run. */
const ENDED_KEPT = 200

/**
 * How many more questions a run left alone may ask, each answered as a dismissed dialog. One
 * that asks until it is answered would otherwise go round for ever.
 */
const UNHEARD_QUESTIONS = 10

/** Why nobody is going to answer any more. */
export type FormAbandoned = 'chat-stopped' | 'chat-closed' | 'no-answer'
type FormEnd = FormAbandoned | 'stopped' | 'finished'

/** An agent's script run that may stop to ask, for as long as it is going. */
export interface AskingRun {
  /** Which conversation may answer it; see `formOwner`. */
  owner: string | undefined
  run: Promise<string>
  channel: FormChannel
  /** Stops the script. A call that waits for the run ties its own signal to this. */
  controller: AbortController
  /** Set once the run was told nobody is answering. */
  abandoned?: FormAbandoned
  /** Questions asked since then. */
  unheard: number
}

interface Held {
  asking: AskingRun
  /** The question open now; `null` while the script works on the answers it was given. */
  current: PendingForm | null
  askedAt: number
  timer: number | undefined
}

export const chatFormOwner = (sessionId: string) => `chat:${sessionId}`
export const nodeFormOwner = (sessionId: string) => `node:${sessionId}`
/** An agent a script runs has no conversation that outlives it, so each run is its own. */
export const newFormOwner = () => `agent:${nanoid()}`

/** The conversation a tool call belongs to: a chat, a delegated run, a node session. */
export function formOwner(ctx?: ToolContext): string | undefined {
  return ctx?.formOwner ?? (ctx?.session ? chatFormOwner(ctx.session.id) : undefined)
}

/**
 * The runs that stopped to ask an agent something and hold the question open.
 *
 * Only the conversation that started a run may answer it. A question ends when it is answered,
 * when its run ends, or when nobody is left to answer: the script is then told so exactly as by
 * a dismissed dialog, and goes on to whatever it does about that.
 */
export class WaitingForms {
  private readonly held = new Map<string, Held>()
  private readonly ended = new Map<string, { owner: string | undefined; how: FormEnd }>()

  hold(asking: AskingRun, form: PendingForm): void {
    window.clearTimeout(this.held.get(form.runId)?.timer)
    this.held.set(form.runId, {
      asking,
      current: form,
      askedAt: Date.now(),
      timer: window.setTimeout(() => this.leave(form.runId, 'no-answer'), FORM_WAIT_MS),
    })
  }

  /** The question a run holds open, for the conversation that may answer it. */
  question(runId: string, owner?: string): PendingForm | null {
    const held = this.held.get(runId)
    return held && held.asking.owner === owner ? held.current : null
  }

  /** Takes the question to answer it. The run stays known here until it asks again or ends. */
  take(runId: string, owner?: string): { asking: AskingRun; form: PendingForm } | null {
    const form = this.question(runId, owner)
    const held = this.held.get(runId)
    if (!form || !held) return null
    window.clearTimeout(held.timer)
    held.current = null
    return { asking: held.asking, form }
  }

  /** The run is over, however it ended. */
  over(asking: AskingRun, how: 'stopped' | 'finished'): void {
    for (const [runId, held] of this.held) if (held.asking === asking) this.end(runId, held, how)
  }

  /**
   * Tells every script this conversation left waiting that nobody is answering. `before` leaves
   * out questions asked since: a report of a stop may arrive long after it.
   */
  abandon(owner: string, how: FormAbandoned, before = Infinity): void {
    for (const [runId, held] of [...this.held])
      if (held.asking.owner === owner && held.askedAt <= before) this.leave(runId, how)
  }

  /** The answer to a question asked after the run was left alone. */
  async unheard(asking: AskingRun): Promise<null> {
    if (++asking.unheard > UNHEARD_QUESTIONS) asking.controller.abort()
    // Not in the same breath: a script asking in a loop must not hold the app meanwhile.
    await new Promise((resolve) => window.setTimeout(resolve, 0))
    return null
  }

  /** Why there is nothing to answer, in words for the agent that tried. */
  explain(runId: string, owner?: string): string {
    const held = this.held.get(runId)
    if (held && held.asking.owner === owner)
      return `Run "${runId}" was already answered and is still working on it. It is not waiting for input.`
    const ended = this.ended.get(runId)
    // A chat opened again is not the conversation that was closed, and may still ask.
    if (ended?.how === 'chat-closed' || (ended && ended.owner === owner))
      return `Run "${runId}" is no longer waiting for input: ${SAID[ended.how]}`
    return (
      `No run "${runId}" is waiting for an answer from this chat. It has finished or been ` +
      `stopped, nobody answered it in time, or another chat started it.`
    )
  }

  private leave(runId: string, how: FormAbandoned): void {
    const held = this.held.get(runId)
    // Between questions the call that answered the last one is what stops the script.
    if (!held?.current) return
    const { answer } = held.current
    held.asking.abandoned = how
    this.end(runId, held, how)
    console.debug('[ScriptService] nobody is answering the form of run', runId, how)
    answer(null)
  }

  private end(runId: string, held: Held, how: FormEnd): void {
    window.clearTimeout(held.timer)
    this.held.delete(runId)
    this.ended.set(runId, { owner: held.asking.owner, how })
    for (const oldest of this.ended.keys()) {
      if (this.ended.size <= ENDED_KEPT) break
      this.ended.delete(oldest)
    }
  }
}

const TOLD =
  'so the script was told that nobody is answering. Run the script again if it is needed.'
const SAID: Record<FormEnd, string> = {
  'chat-stopped': `the chat was stopped, ${TOLD}`,
  'chat-closed': `the chat was closed, ${TOLD}`,
  'no-answer': `no answer came for ${FORM_WAIT_MS / 60_000} minutes, ${TOLD}`,
  stopped: 'the run was stopped or failed.',
  finished: 'the run has finished.',
}

/** One for the app: chats end their questions here without reaching for the script service. */
export const waitingForms = new WaitingForms()
