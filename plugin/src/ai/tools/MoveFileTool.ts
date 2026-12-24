import { assertExternalDestinationAvailable } from '@/sync/external/destination'
import type { AgentTool } from '../client'
import { guardChatWrite } from './chatWriteGuard'
import { appOf, scopeOf, type ToolContext } from '../toolContext'
import { toSafeVaultPath, describeRename } from '@/helpers/pathsHelpers'
import { TFile, type App } from 'obsidian'
import { noteFileToolScriptCopy } from '@/scripting/trust/fileToolScriptWrite'
import { vaultDisk } from '@/sync/vaultPathLinks'

/** Refuses a move that cannot land, before anything is written or created for it. */
export function assertMoveDestination(app: App, to: string): void {
  assertExternalDestinationAvailable(app, to)
  if (app.vault.getAbstractFileByPath(to)) throw new Error(`Destination exists: ${to}`)
  const folders = to.split('/').slice(0, -1)
  for (let depth = 1; depth <= folders.length; depth++) {
    const parent = folders.slice(0, depth).join('/')
    if (app.vault.getAbstractFileByPath(parent) instanceof TFile)
      throw new Error(`Cannot move to ${to}: ${parent} is a file, not a folder`)
  }
}

/**
 * The move itself, for every tool that makes one: missing folders first, and the file stays in
 * the chat's scope where it went. Added only when it would be out of it: an entry of its own turns
 * the agent's access into the chat's, which then no longer follows the agent. `beforeRename` runs
 * once the folders are there.
 */
export async function moveFile(
  app: App,
  file: TFile,
  to: string,
  opts: {
    signal?: AbortSignal
    ctx?: ToolContext
    skipScope?: boolean
    beforeRename?: () => Promise<void>
  }
): Promise<void> {
  let parent = ''
  for (const part of to.split('/').slice(0, -1)) {
    parent = parent ? `${parent}/${part}` : part
    opts.signal?.throwIfAborted()
    if (!app.vault.getAbstractFileByPath(parent)) await app.vault.createFolder(parent)
  }
  opts.signal?.throwIfAborted()
  await opts.beforeRename?.()
  await app.fileManager.renameFile(file, to)
  const scope = scopeOf(opts.ctx)
  scope.invalidate()
  if (!opts.skipScope && !scope.isInScope(to)) scope.addFile(to)
}

export function createMoveFileTool(opts?: {
  skipScope?: boolean
  scriptAuthor?: boolean
}): AgentTool {
  return {
    name: 'mv',
    label: 'Move/Rename File',
    description:
      'Move or rename a file. Source must be in workspace scope. Creates missing parent folders; do not create placeholder files.',
    parameters: {
      type: 'object',
      properties: {
        from: { type: 'string', description: 'Current file path' },
        to: { type: 'string', description: 'New file path' },
      },
      required: ['from', 'to'],
    },
    execute: async (_id, params, signal, ctx) => {
      signal?.throwIfAborted()
      const { from, to } = params as { from: string; to: string }
      if (!from) throw new Error('Missing required parameter: from')
      if (!to) throw new Error('Missing required parameter: to')
      // Prevent both importing arbitrary text and renaming a chat out of the namespace to edit it.
      guardChatWrite(from)
      guardChatWrite(to)
      const safeTo = toSafeVaultPath(to)
      guardChatWrite(safeTo)
      const renamed = describeRename(to, safeTo)
      if (!opts?.skipScope && !scopeOf(ctx).isInScope(from)) {
        throw new Error(`Access denied: ${from} is not in workspace scope`)
      }
      const app = appOf(ctx)
      const file = app.vault.getAbstractFileByPath(from)
      if (!(file instanceof TFile)) throw new Error(`File not found: ${from}`)
      guardChatWrite(file.path)
      assertMoveDestination(app, safeTo)
      await moveFile(app, file, safeTo, {
        signal,
        ctx,
        skipScope: opts?.skipScope,
        beforeRename: async () => {
          if (!opts?.scriptAuthor && safeTo.endsWith('.js'))
            await noteFileToolScriptCopy(
              app,
              file.path,
              safeTo,
              await vaultDisk(app.vault).read(file.path),
              ctx?.session?.scriptReviewChatId
            )
        },
      })
      return {
        content: [
          { type: 'text', text: `Moved: ${from} → ${safeTo}${renamed ? ` (${renamed})` : ''}` },
        ],
        details: { path: safeTo },
      }
    },
  }
}
