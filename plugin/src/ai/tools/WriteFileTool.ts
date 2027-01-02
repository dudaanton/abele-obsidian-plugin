import { assertExternalDestinationAvailable } from '@/sync/external/destination'
import type { AgentTool } from '../client'
import { guardChatWrite } from './chatWriteGuard'
import { NUMBERS_NOT_TEXT, READ_FIRST_WRITE } from './fileToolDescriptions'
import { appOf, scopeOf } from '../toolContext'
import { TFile } from 'obsidian'
import { contentHash, READ_FIRST } from '../readGuard'
import { noteFileToolScriptWrite } from '@/scripting/trust/fileToolScriptWrite'

export function createWriteFileTool(opts?: {
  skipScope?: boolean
  scriptAuthor?: boolean
  expectedContent?: string
  onWrite?: (path: string) => void
}): AgentTool {
  return {
    name: 'write',
    label: 'Write File',
    description:
      'Overwrite a file with new content entirely. Use this when you need to rewrite the whole file instead of making a targeted edit. File must be in workspace scope.' +
      NUMBERS_NOT_TEXT +
      READ_FIRST_WRITE,
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'File path' },
        content: { type: 'string', description: 'New file content' },
      },
      required: ['path', 'content'],
    },
    execute: async (_id, params, signal, ctx) => {
      signal?.throwIfAborted()
      const path = params.path as string
      const content = params.content as string
      if (!path) throw new Error('Missing required parameter: path')
      guardChatWrite(path)
      if (content == null) throw new Error('Missing required parameter: content')
      if (!opts?.skipScope && !scopeOf(ctx).isInScope(path)) {
        throw new Error(`Access denied: ${path} is not in workspace scope`)
      }
      const app = appOf(ctx)
      assertExternalDestinationAvailable(app, path)
      const file = app.vault.getAbstractFileByPath(path)
      if (!(file instanceof TFile)) throw new Error(`File not found: ${path}`)
      guardChatWrite(file.path)
      let old = await app.vault.read(file)
      signal?.throwIfAborted()
      await noteFileToolScriptWrite(
        app,
        file.path,
        content,
        opts?.scriptAuthor,
        ctx?.session?.scriptReviewChatId
      )
      signal?.throwIfAborted()
      const seenHash = ctx?.seenHash
      opts?.onWrite?.(file.path)
      await app.vault.process(file, (current) => {
        signal?.throwIfAborted()
        if (opts?.expectedContent !== undefined && current !== opts.expectedContent)
          throw new Error('File has changed while preparing the edit; read it again')
        // The whole text goes, so it has to be the text the agent saw. A script has no such
        // version, and means to overwrite whatever is there.
        if (seenHash !== undefined && contentHash(current) !== seenHash)
          throw new Error(
            `${READ_FIRST}: ${path} was saved to while this call was running, and was left alone. Read it again, then make the change.`
          )
        old = current
        return content
      })
      return {
        content: [{ type: 'text', text: `Written: ${path}` }],
        details: { diff: { old, new: content }, path },
        seen: { path: file.path, hash: contentHash(content) },
      }
    },
  }
}
