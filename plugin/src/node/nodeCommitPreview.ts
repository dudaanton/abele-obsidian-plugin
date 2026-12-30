import { z } from 'zod'
import type { ChatSession } from '@/ai/ChatSession'
import type { AgentTool } from '@/ai/client'
import { withDeadline } from '@/helpers/http'

// Bound the scoped read as a whole, including target lookup and all of its wire calls.
const READ_ATTEMPT_MS = 30_000

const Comparison = z.object({
  head: z.object({ kind: z.literal('working'), head: z.string().nullable() }),
  entries: z.array(z.object({ path: z.string() })),
  incomplete: z.boolean().optional(),
  patch: z.string().optional(),
})

export interface NodeCommitFile {
  path: string
  patch: string
  error?: string
  pending?: boolean
}

/** Owner-side inspection uses the same read scope and authority fences as ordinary Git reads. */
export async function nodeCommitPreview(
  session: ChatSession,
  params: Record<string, unknown>,
  tools?: AgentTool[],
  signal?: AbortSignal,
  listed?: (preview: { files: NodeCommitFile[] }) => void
): Promise<{ files: NodeCommitFile[] }> {
  const available = tools ?? (await import('@/ai/tools/node')).createNodeTools()
  const tool = available.find((entry) => entry.name === 'node_git_diff')!
  const target = Object.fromEntries(
    ['node', 'project', 'workspace', 'target_kind']
      .filter((key) => params[key] !== undefined)
      .map((key) => [key, params[key]])
  )
  const readOnce = async (attempt: AbortSignal, path?: string) => {
    let next: Record<string, unknown> = { ...target, mode: 'staged', ...(path ? { path } : {}) }
    let text = ''
    for (let page = 0; page < 100; page++) {
      attempt.throwIfAborted()
      const result = await tool.execute('owner-commit-preview', next, attempt, {
        session,
        scope: session.scopeResolver,
        interactive: true,
        approved: false,
      })
      attempt.throwIfAborted()
      text += result.content
        .map((part) => part.text)
        .join('')
        .split('\n\nResult continues. Call ')[0]
      if (text.length > 2 * 1024 * 1024) throw new Error('record_too_large')
      const cursor = (result.details as { cursor?: string } | undefined)?.cursor
      if (!cursor) {
        const comparison = Comparison.parse(JSON.parse(text))
        if (comparison.head.head !== params.expected_head) throw new Error('stale_resource')
        if (comparison.incomplete) throw new Error('record_too_large')
        return comparison
      }
      next = { cursor }
    }
    throw new Error('record_too_large')
  }
  const read = async (path?: string) => {
    for (let retry = 0; ; retry++) {
      signal?.throwIfAborted()
      const timeout = new AbortController()
      const attempt = signal ? AbortSignal.any([signal, timeout.signal]) : timeout.signal
      try {
        return await withDeadline(readOnce(attempt, path), READ_ATTEMPT_MS, () => timeout.abort())
      } catch (error) {
        signal?.throwIfAborted()
        const timedOut =
          timeout.signal.aborted ||
          (error instanceof Error &&
            /^(?:outcome_unknown|timed_out|connection_timeout)(?::|$)/.test(error.message))
        if (!timedOut) throw error
        if (retry) throw new Error('timed_out')
        console.debug('[Abele node] repeating commit preview read', { patch: path !== undefined })
      }
    }
  }
  const comparison = await read()
  const files: NodeCommitFile[] = comparison.entries.map(({ path }) => ({
    path,
    patch: '',
    pending: true,
  }))
  const publish = () => listed?.({ files: files.map((file) => ({ ...file })) })
  publish()
  for (const [index, entry] of comparison.entries.entries()) {
    try {
      const detail = await read(entry.path)
      files[index] = { path: entry.path, patch: detail.patch ?? '' }
    } catch (error) {
      signal?.throwIfAborted()
      if (error instanceof Error && error.message === 'stale_resource') throw error
      files[index] = {
        path: entry.path,
        patch: '',
        error: error instanceof Error ? error.message : String(error),
      }
    }
    publish()
  }
  return { files }
}
