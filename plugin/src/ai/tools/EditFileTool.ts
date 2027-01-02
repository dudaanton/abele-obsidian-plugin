import type { AgentTool } from '../client'
import { guardChatWrite } from './chatWriteGuard'
import { EDIT_DESCRIPTION } from './fileToolDescriptions'
import { appOf, scopeOf } from '../toolContext'
import { TFile, type App } from 'obsidian'
import { contentHash } from '../readGuard'
import { noteFileToolScriptWrite } from '@/scripting/trust/fileToolScriptWrite'

/** How often a change is worked out again when the note is saved to at the same moment. */
const MAX_ATTEMPTS = 5

interface Rewritten {
  before: string
  after: string
}

/**
 * Changes a note's text as it is at the write. The person may be typing into it, or another
 * branch editing it: a save that lands after the text was read has the change worked out again
 * on the new text, so neither is lost. `change` returns null when there is nothing to write.
 *
 * `beforeWrite` is awaited with the exact text about to be written, on every attempt; that is
 * why the change is not simply computed inside `vault.process`, which cannot wait.
 */
export async function rewriteNote(
  app: App,
  file: TFile,
  change: (current: string) => string | null,
  opts: { signal?: AbortSignal; beforeWrite: (text: string) => Promise<void>; onWrite?: () => void }
): Promise<Rewritten | null> {
  for (let attempt = 1; ; attempt++) {
    const before = await app.vault.read(file)
    const after = change(before)
    if (after === null) return null
    if (attempt > MAX_ATTEMPTS)
      throw new Error(`${file.path} keeps changing, so its text was not replaced. Read it again.`)
    opts.signal?.throwIfAborted()
    await opts.beforeWrite(after)
    opts.signal?.throwIfAborted()
    let written = false
    opts.onWrite?.()
    await app.vault.process(file, (current) => {
      opts.signal?.throwIfAborted()
      if (current !== before) return current
      written = true
      return after
    })
    if (written) return { before, after }
  }
}

/** How many places `part` is at, overlapping ones counted apart. */
function matches(text: string, part: string): number {
  let count = 0
  for (let at = text.indexOf(part); at !== -1; at = text.indexOf(part, at + 1)) count++
  return count
}

export function createEditFileTool(opts?: {
  skipScope?: boolean
  scriptAuthor?: boolean
  onWrite?: (path: string) => void
}): AgentTool {
  return {
    name: 'edit',
    label: 'Edit File',
    description: EDIT_DESCRIPTION,
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'File path' },
        old_string: { type: 'string', description: 'Exact string to find' },
        new_string: { type: 'string', description: 'Replacement string' },
      },
      required: ['path', 'old_string', 'new_string'],
    },
    execute: async (_id, params, signal, ctx) => {
      signal?.throwIfAborted()
      const { path, old_string, new_string } = params as {
        path: string
        old_string: string
        new_string: string
      }
      if (!path) throw new Error('Missing required parameter: path')
      guardChatWrite(path)
      if (old_string == null) throw new Error('Missing required parameter: old_string')
      if (new_string == null) throw new Error('Missing required parameter: new_string')
      if (!old_string && !opts?.scriptAuthor)
        throw new Error(
          'old_string is empty, so it names no place in the file. Nothing was changed. Copy the text to change into it; to add text, include a line next to it.'
        )
      if (!opts?.skipScope && !scopeOf(ctx).isInScope(path)) {
        throw new Error(`Access denied: ${path} is not in workspace scope`)
      }
      const app = appOf(ctx)
      const file = app.vault.getAbstractFileByPath(path)
      if (!(file instanceof TFile)) throw new Error(`File not found: ${path}`)
      guardChatWrite(file.path)
      const seenHash =
        ctx?.seenHash === undefined ? contentHash(await app.vault.read(file)) : ctx.seenHash
      const { before, after } = await rewriteNote(
        app,
        file,
        (content) => {
          if (!content.includes(old_string)) {
            throw new Error(`String not found in file: "${old_string.slice(0, 100)}"`)
          }
          // An agent means one place and would report it as done; a script keeps the first match.
          if (!opts?.scriptAuthor) {
            const count = matches(content, old_string)
            if (count > 1)
              throw new Error(
                `String found ${count} times in ${path}: "${old_string.slice(0, 100)}". Nothing was changed. Add enough surrounding text to old_string to match only the place you mean, or use replace to change every one.`
              )
          }
          // A function, not the string: in a replacement string `$&` and `$'` are patterns, not text.
          return content.replace(old_string, () => new_string)
        },
        {
          signal,
          onWrite: () => opts?.onWrite?.(file.path),
          beforeWrite: (text) =>
            noteFileToolScriptWrite(
              app,
              file.path,
              text,
              opts?.scriptAuthor,
              ctx?.session?.scriptReviewChatId
            ),
        }
      )
      return {
        content: [{ type: 'text', text: `Edited: ${path}` }],
        details: { diff: { old: old_string, new: new_string }, path },
        // Not when somebody saved to the file meanwhile: the agent has not seen their words, and
        // must read before it writes again.
        seen:
          contentHash(before) === seenHash
            ? { path: file.path, hash: contentHash(after) }
            : undefined,
      }
    },
  }
}
