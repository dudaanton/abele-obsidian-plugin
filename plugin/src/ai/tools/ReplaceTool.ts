import type { AgentTool } from '../client'
import { guardChatWrite } from './chatWriteGuard'
import { appOf } from '../toolContext'
import { scopeOf } from '../toolContext'
import { ReplacementAction } from '@/entities/ReplacementAction'
import { getNoteBody, replaceNoteBody } from '@/helpers/notesUtils'
import { TFile } from 'obsidian'
import { contentHash } from '../readGuard'
import { READ_FIRST_EDIT } from './fileToolDescriptions'
import { rewriteNote } from './EditFileTool'
import { assertMoveDestination, moveFile } from './MoveFileTool'
import { noteFileToolScriptWrite } from '@/scripting/trust/fileToolScriptWrite'
import { noteAgentScriptWrite } from '@/scripting/trust/agentScriptWrites'

interface ActionParam {
  type:
    | 'set-property'
    | 'remove-property'
    | 'add-to-list'
    | 'remove-from-list'
    | 'replace-in-list'
    | 'replace-in-content'
    | 'replace-in-property'
    | 'move'
  property?: string
  value?: string
  old_value?: string
  directory?: string
}

export function createReplaceTool(opts?: {
  skipScope?: boolean
  scriptAuthor?: boolean
  onWrite?: (path: string) => void
}): AgentTool {
  return {
    name: 'replace',
    label: 'Replace',
    description:
      'Apply replacement actions to a file. Supports: set-property, remove-property, ' +
      'add-to-list, remove-from-list, replace-in-list, replace-in-content, replace-in-property, move. ' +
      'Multiple actions are applied sequentially. ' +
      'For replace operations, old_value supports regex in /pattern/flags format.' +
      READ_FIRST_EDIT +
      ' A replace that only moves the file needs no read.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Vault path of the file' },
        actions: {
          type: 'array',
          description: 'Replacement actions to apply sequentially',
          items: {
            type: 'object',
            properties: {
              type: {
                type: 'string',
                enum: [
                  'set-property',
                  'remove-property',
                  'add-to-list',
                  'remove-from-list',
                  'replace-in-list',
                  'replace-in-content',
                  'replace-in-property',
                  'move',
                ],
              },
              property: { type: 'string', description: 'Frontmatter property name' },
              value: { type: 'string', description: 'New value' },
              old_value: {
                type: 'string',
                description: 'Old value for replace operations (supports /regex/flags)',
              },
              directory: { type: 'string', description: 'Target directory for move' },
            },
            required: ['type'],
          },
        },
      },
      required: ['path', 'actions'],
    },
    execute: async (_id, params, signal, ctx) => {
      signal?.throwIfAborted()
      const path = params.path as string
      const rawActions = params.actions as ActionParam[]
      if (!path) throw new Error('Missing required parameter: path')
      guardChatWrite(path)
      if (!rawActions?.length) throw new Error('Missing required parameter: actions')

      if (!opts?.skipScope && !scopeOf(ctx).isInScope(path)) {
        throw new Error(`Access denied: ${path} is not in workspace scope`)
      }

      const app = appOf(ctx)
      const file = app.vault.getAbstractFileByPath(path)
      if (!(file instanceof TFile)) throw new Error(`File not found: ${path}`)
      guardChatWrite(file.path)

      // Build ReplacementAction instances
      const actions = rawActions.map((a) => {
        const ra = new ReplacementAction()
        ra.type = a.type
        ra.property = a.property || ''
        ra.value = a.value || ''
        ra.oldValue = a.old_value || ''
        ra.directory = a.directory || ''
        return ra
      })

      const invalid = actions.find((a) => !a.isValid())
      if (invalid) {
        throw new Error(`Invalid action: ${invalid.type} (missing required fields)`)
      }

      for (const action of actions) {
        const problem = action.patternError()
        if (problem) throw new Error(`Not a regular expression: ${action.oldValue} (${problem})`)
      }

      // Apply actions
      let newPath = path
      for (const action of actions) newPath = action.applyPathReplacement(newPath)
      // Before the first write: a move that cannot land must not leave the rest half done.
      if (newPath !== path) assertMoveDestination(app, newPath)

      const applyToProperties = (properties: Record<string, any>): Record<string, any> => {
        let next = { ...properties }
        for (const action of actions) {
          next = action.applyPropertyReplacement(next)
          next = action.applyPropertyContentReplacement(next)
        }
        return next
      }
      const bodyActions = actions.filter((action) => action.type === 'replace-in-content')
      const applyToBody = (body: string): string =>
        bodyActions.reduce((text, action) => action.applyContentReplacement(text), body)

      // The body as this call alone would leave it. The person may be typing meanwhile: every
      // step works on the text it finds at that moment, and this tells whether it found theirs.
      const first = await app.vault.read(file)
      let expectedBody = getNoteBody(first)
      // Saved to since the read guard accepted this call: the agent has not seen those words.
      let othersWrote = ctx?.seenHash !== undefined && contentHash(first) !== ctx.seenHash

      // Read current frontmatter
      if (!opts?.scriptAuthor && actions.some((action) => action.type !== 'move'))
        await noteAgentScriptWrite(app, file.path)
      let frontmatter: Record<string, any> = {}
      await app.fileManager.processFrontMatter(file, (fm) => {
        signal?.throwIfAborted()
        frontmatter = { ...fm }
      })
      const newFrontmatter = applyToProperties(frontmatter)

      // Apply frontmatter changes
      const fmChanged = JSON.stringify(frontmatter) !== JSON.stringify(newFrontmatter)
      if (fmChanged) {
        signal?.throwIfAborted()
        opts?.onWrite?.(file.path)
        await app.fileManager.processFrontMatter(file, (fm) => {
          signal?.throwIfAborted()
          if (JSON.stringify({ ...fm }) !== JSON.stringify(frontmatter)) othersWrote = true
          const next = applyToProperties(fm)
          for (const [key, value] of Object.entries(next)) {
            fm[key] = value
          }
          for (const key of Object.keys(fm || {})) {
            if (!(key in next)) {
              delete fm[key]
            }
          }
        })
      }

      // Apply content changes. A call that matched nothing writes nothing, and says so.
      const written = bodyActions.length
        ? await rewriteNote(
            app,
            file,
            (raw) => {
              const body = getNoteBody(raw)
              const newBody = applyToBody(body)
              return newBody === body ? null : replaceNoteBody(raw, newBody)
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
        : null
      const contentChanged = written !== null
      if (written) {
        if (fmChanged ? getNoteBody(written.before) !== expectedBody : written.before !== first)
          othersWrote = true
        expectedBody = getNoteBody(written.after)
      }

      // An open editor is left to Obsidian, which merges the write into what is being typed:
      // putting the text read from disk into it would erase whatever is not saved yet.

      // Move/rename
      if (newPath !== path) {
        try {
          await moveFile(app, file, newPath, {
            signal,
            ctx,
            skipScope: opts?.skipScope,
            beforeRename: async () => {
              if (!opts?.scriptAuthor)
                await noteAgentScriptWrite(
                  app,
                  newPath,
                  await app.vault.read(file),
                  ctx?.session?.scriptReviewChatId
                )
              assertMoveDestination(app, newPath)
            },
          })
        } catch (err) {
          if (signal?.aborted || (!fmChanged && !contentChanged)) throw err
          throw new Error(
            `The changes to ${path} were saved, but it was not moved to ${newPath}: ${err instanceof Error ? err.message : String(err)}`
          )
        }
      }

      // The text as this call left it, for the read guard. Only when it wrote: a call that
      // just moved the note has shown the agent nothing it did not know. Nor when somebody else
      // wrote meanwhile: the agent has not seen their words, and must read before it writes again.
      const left = fmChanged || contentChanged ? await app.vault.read(file) : null
      const seen =
        left !== null && !othersWrote && getNoteBody(left) === expectedBody
          ? { path: file.path, hash: contentHash(left) }
          : undefined

      const parts: string[] = []
      if (fmChanged) parts.push('frontmatter updated')
      if (contentChanged) parts.push('content updated')
      if (newPath !== path) parts.push(`moved to ${newPath}`)
      return {
        content: [{ type: 'text', text: parts.length ? parts.join(', ') : 'no changes' }],
        // The path after a `move` action, not the one asked about: the file that was written
        // is the one at the end. Absent when nothing was written, so a call that matched
        // nothing links the chat to nothing.
        details: parts.length ? { path: newPath } : undefined,
        seen,
      }
    },
  }
}
