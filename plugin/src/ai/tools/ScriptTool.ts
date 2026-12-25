import type { AgentTool } from '../client'
import { scriptSlug } from '@/scripting/scriptSlug'
import { ScriptService, type ScriptOutcome } from '@/scripting/ScriptService'
import type { FormField, ScriptParam } from '@/scripting/types'
import { GlobalStore } from '@/stores/GlobalStore'
import { checkPickerAnswers } from '@/scripting/formPickers'
import { formatPick, notesMatching } from '@/helpers/noteFilter'
import { appOf } from '../toolContext'
import { agentScriptWaiting } from '@/scripting/trust/agentScriptWrites'
import { noteLocalScriptWrite, sha256 } from '@/scripting/ScriptTrust'
import { vaultDisk } from '@/sync/vaultPathLinks'
import {
  attachBackgroundScript,
  vaultBackgroundCommands,
} from '@/automations/VaultBackgroundCommands'
import { backgroundPolicy } from './backgroundPolicy'
import { formOwner, waitingForms } from '@/scripting/WaitingForms'
import { ANSWER_FORM_TOOL } from '../scriptAnswers'

const PURPOSE_FIELD = '_purpose'

export function createScriptTools(): AgentTool[] {
  const service = ScriptService.getInstance()
  const scripts = service.getEnabledToolScripts()

  return scripts.map((script) => ({
    name: `script_${scriptSlug(script.meta.name)}`,
    label: script.meta.name,
    description: script.meta.description || `Run the "${script.meta.name}" script.`,
    parameters: buildJsonSchema(script.meta.params),
    execute: async (id, params, signal, ctx) => {
      // Approval of a file write is not execution authority. Only this script's own
      // approved call or explicit Auto mode may activate an agent-authored version.
      const app = appOf(ctx)
      const bytes = await vaultDisk(app.vault).readBinary(script.path)
      const source = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
      const revision = await sha256(source)
      const inputs = { ...params }
      if (!script.meta.params.some((p) => p.name === PURPOSE_FIELD)) delete inputs[PURPOSE_FIELD]
      const requestedBackground =
        params._background !== undefined &&
        !script.meta.params.some((p) => p.name === '_background')
      if (requestedBackground && revision !== script.hash)
        throw new Error('The script changed before its background run could start')
      if (agentScriptWaiting(app, script.path, revision)) {
        const name = `script_${scriptSlug(script.meta.name)}`
        if (!(ctx?.approved === true || ctx?.session?.getToolMode(name) === 'auto'))
          throw new Error('This exact script version needs device-local approval')
        signal?.throwIfAborted()
        await noteLocalScriptWrite(script.path, source)
      }
      if (requestedBackground) {
        const session = ctx?.session
        if (!ctx || !session || session.isAutomaticTurn)
          throw new Error('Background scripts require a human-started saved chat turn')
        const { _background, ...scriptInputs } = inputs
        const policy = backgroundPolicy.parse(_background)
        const anchor = session.branchLeafId ?? undefined
        const chat = await session.ensureDelegationParentId()
        await session.saveForRelease()
        signal?.throwIfAborted()
        const path = session.currentChatFile.value?.path
        if (!path || !session.ownsBackgroundBranch(anchor))
          throw new Error('The saved chat branch changed before the script could start')
        const task = `script-${chat}-${anchor ?? 'root'}-${id}`
        const registry = vaultBackgroundCommands()
        const started = await registry.registerHttp(task, chat, policy, {
          node: '',
          nodeIdentity: '',
          stream: '',
          path,
          branchAnchor: anchor,
          title: script.meta.name,
          scriptTool: `script_${scriptSlug(script.meta.name)}`,
        })
        if (started) {
          if (signal?.aborted || !session.ownsBackgroundBranch(anchor)) {
            await registry.stopCommand(chat, task)
            throw new Error('Background script admission was cancelled')
          }
          const toolContext = { scope: ctx.scope, app, agentId: ctx.agentId, interactive: false }
          attachBackgroundScript(chat, task, (ownedSignal, log, stop) =>
            service.execute(script.path, scriptInputs, {
              signal: ownedSignal,
              toolContext,
              background: { id: task, revision, log, stop },
            })
          )
        }
        return {
          content: [
            { type: 'text', text: JSON.stringify({ run_id: task, task_id: task, next_after: 0 }) },
          ],
        }
      }
      const outcome = await service.executeForAgent(script.path, inputs, signal, ctx)
      return { content: [{ type: 'text', text: describe(outcome) }] }
    },
  }))
}

/**
 * Either what the script said, or what it is waiting to be told.
 *
 * A script that asks for parameters is not a failure any more: the question comes back as a
 * form to fill in and the run stays alive holding it open.
 */
function describe(outcome: ScriptOutcome): string {
  if (outcome.kind === 'done') return outcome.output || '(no output)'

  const fields = outcome.fields.map(describeField)
  return [
    `This script needs input before it can go on. It is still running, waiting for it.`,
    `Answer with the \`answer_form\` tool: run_id "${outcome.runId}", and \`values\` as JSON`,
    `keyed by field name. Ask the person if any of it is theirs to decide.`,
    '',
    JSON.stringify(fields, null, 2),
  ].join('\n')
}

/** A field as the model needs it: what to call it, what it takes, what it already suggests. */
function describeField(field: FormField): Record<string, unknown> {
  // A markdown field asks for nothing — it is a paragraph the form shows a person — so it
  // travels as the note it is rather than as something to fill in.
  if (field.type === 'markdown') return { note: field.text ?? field.label }

  return {
    name: field.name,
    label: field.label,
    type: field.type ?? 'text',
    ...(field.type === 'note-picker' ? describePicker(field) : {}),
    ...(field.options ? { options: field.options } : {}),
    ...(field.default !== undefined ? { default: field.default } : {}),
    ...(field.required ? { required: true } : {}),
  }
}

/** How many of a picker's notes are listed for the agent to choose from. */
const CHOICES_SHOWN = 50

/**
 * A note picker as the agent needs it: which notes it may name, and in what shape. The notes are
 * listed as the field would hand them back, so the agent can copy one; past fifty it is told how
 * many more there are and that the filter is there to `find` them by.
 */
function describePicker(field: FormField): Record<string, unknown> {
  const { app } = GlobalStore.getInstance()
  const notes = notesMatching(app, field.filter)
  const choices = notes.slice(0, CHOICES_SHOWN).map((f) => formatPick(app, f, field.returns))
  return {
    multiple: !!field.multiple,
    ...(field.filter ? { filter: field.filter } : {}),
    answer: field.multiple
      ? 'a JSON array of notes from `choices` (paths or wikilinks)'
      : 'one note from `choices` (a path or a wikilink)',
    ...(field.create ? { create: 'a name no note has makes a new note of it' } : {}),
    choices,
    ...(notes.length > choices.length
      ? { more: `${notes.length - choices.length} more match the filter — use find with it` }
      : {}),
  }
}

/**
 * Sends the answers into a script that stopped to ask for them.
 *
 * Separate from the script's own tool because it is a different act on a different subject: the
 * script tool starts a run, this one answers one that is already going.
 */
export function createAnswerFormTool(): AgentTool {
  const service = ScriptService.getInstance()

  return {
    name: ANSWER_FORM_TOOL,
    label: 'Answer form',
    description:
      'Send parameters into a script that stopped to ask for them. `run_id` is the one the ' +
      'script tool answered with, and `values` is a JSON object keyed by field name. The ' +
      'script goes on from where it stopped, and may finish or ask again. Set `cancel` to ' +
      'true to tell it nobody is answering, which is what dismissing its dialog would do.',
    parameters: {
      type: 'object',
      properties: {
        run_id: { type: 'string', description: 'The run that is waiting.' },
        values: {
          type: 'string',
          description: 'JSON object of field name to value, e.g. `{"word":"apple"}`.',
        },
        cancel: {
          type: 'boolean',
          description: 'Answer nothing, as dismissing the dialog would.',
        },
      },
      required: ['run_id'],
    },
    execute: async (_id, params, signal, ctx) => {
      const owner = formOwner(ctx)
      const runId = typeof params.run_id === 'string' ? params.run_id : ''
      const cancel = params.cancel === true
      const values = cancel ? null : readValues(params.values)

      if (!cancel && !values) {
        return {
          content: [
            {
              type: 'text',
              text: '`values` has to be a JSON object keyed by field name, or `cancel` true.',
            },
          ],
        }
      }

      // A picker's answer is checked here, where the agent can still put it right.
      const fields = values ? service.pendingForm(runId, owner) : null
      const refused =
        fields && values && checkPickerAnswers(GlobalStore.getInstance().app, fields, values)
      if (refused) {
        return {
          content: [
            { type: 'text', text: `${refused} The script is still waiting; answer again.` },
          ],
        }
      }

      const outcome = await service.answerForm(runId, values, owner, signal)
      if (!outcome) {
        return { content: [{ type: 'text', text: waitingForms.explain(runId, owner) }] }
      }

      return { content: [{ type: 'text', text: describe(outcome) }] }
    },
  }
}

/** The values as an object, or nothing when they are not one. */
function readValues(raw: unknown): Record<string, string> | null {
  const parsed = typeof raw === 'string' ? tryParse(raw) : raw
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null

  const values: Record<string, string> = {}
  for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
    values[key] = typeof value === 'string' ? value : JSON.stringify(value)
  }
  return values
}

function tryParse(raw: string): unknown {
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}

function buildJsonSchema(params: ScriptParam[]): Record<string, unknown> {
  const properties: Record<string, unknown> = {
    _background: {
      type: 'object',
      description: 'Run in the background. Use manage_background_tasks to read output or stop.',
      properties: {
        wake: { type: 'string', enum: ['completion', 'output'] },
        contains: { type: 'string', maxLength: 256 },
      },
    },
  }
  if (!params.some((p) => p.name === PURPOSE_FIELD)) {
    properties[PURPOSE_FIELD] = {
      type: 'string',
      description: 'Explain in one short sentence why you are running this script.',
    }
  }
  const required: string[] = []

  for (const p of params) {
    properties[p.name] = {
      type: p.type === 'text' ? 'string' : p.type,
      description: p.description,
    }
    if (p.required) required.push(p.name)
  }

  return {
    type: 'object',
    properties,
    ...(required.length ? { required } : {}),
  }
}
