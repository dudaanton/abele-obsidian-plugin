import { assertExternalDestinationAvailable } from '@/sync/external/destination'
import type { AgentTool } from '../client'
import { guardChatWrite } from './chatWriteGuard'
import { appOf } from '../toolContext'
import { scopeOf } from '../toolContext'
import { ReplacementAction } from '@/entities/ReplacementAction'
import { getNoteBody, replaceNoteBody } from '@/helpers/notesUtils'
import { TFile } from 'obsidian'
import { contentHash } from '../readGuard'
import { READ_FIRST_EDIT } from './fileToolDescriptions'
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
      let oldContent: string | null = null
      let newContent: string | null = null

      // Read current frontmatter
      if (!opts?.scriptAuthor && actions.some((action) => action.type !== 'move'))
        await noteAgentScriptWrite(app, file.path)
      let frontmatter: Record<string, any> = {}
      await app.fileManager.processFrontMatter(file, (fm) => {
        signal?.throwIfAborted()
        frontmatter = { ...fm }
      })
      let newFrontmatter = { ...frontmatter }

      for (const action of actions) {
        newFrontmatter = action.applyPropertyReplacement(newFrontmatter)
        newFrontmatter = action.applyPropertyContentReplacement(newFrontmatter)
        newPath = action.applyPathReplacement(newPath)

        if (action.type === 'replace-in-content') {
          if (newContent === null) {
            const raw = await app.vault.read(file)
            newContent = oldContent = getNoteBody(raw)
          }
          newContent = action.applyContentReplacement(newContent)
        }
      }

      // A call that matched nothing writes nothing, and says so.
      const contentChanged = newContent !== oldContent

      if (newPath !== path) assertExternalDestinationAvailable(app, newPath)

      // Apply frontmatter changes
      const fmChanged = JSON.stringify(frontmatter) !== JSON.stringify(newFrontmatter)
      if (fmChanged) {
        signal?.throwIfAborted()
        await app.fileManager.processFrontMatter(file, (fm) => {
          signal?.throwIfAborted()
          for (const [key, value] of Object.entries(newFrontmatter)) {
            fm[key] = value
          }
          for (const key of Object.keys(fm || {})) {
            if (!(key in newFrontmatter)) {
              delete fm[key]
            }
          }
        })
      }

      // Apply content changes
      if (contentChanged && newContent !== null) {
        const raw = await app.vault.read(file)
        const updated = replaceNoteBody(raw, newContent)
        signal?.throwIfAborted()
        await noteFileToolScriptWrite(
          app,
          file.path,
          updated,
          opts?.scriptAuthor,
          ctx?.session?.scriptReviewChatId
        )
        signal?.throwIfAborted()
        await app.vault.modify(file, updated)
      }

      // An open editor is left to Obsidian, which merges the write into what is being typed:
      // putting the text read from disk into it would erase whatever is not saved yet.

      // Move/rename
      if (newPath !== path) {
        signal?.throwIfAborted()
        if (!opts?.scriptAuthor)
          await noteAgentScriptWrite(
            app,
            newPath,
            await app.vault.read(file),
            ctx?.session?.scriptReviewChatId
          )
        assertExternalDestinationAvailable(app, newPath)
        await app.fileManager.renameFile(file, newPath)
      }

      // The text as this call left it, for the read guard. Only when it wrote: a call that
      // just moved the note has shown the agent nothing it did not know.
      const seen =
        fmChanged || contentChanged
          ? { path: file.path, hash: contentHash(await app.vault.read(file)) }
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
