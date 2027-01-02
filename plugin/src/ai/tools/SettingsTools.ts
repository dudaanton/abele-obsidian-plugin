import { AbeleConfig } from '@/services/AbeleConfig'
import { editAsAgent, waitingServices, type WaitingService } from '@/secrets/destinations'
import type { AgentTool } from '../client'
import type { AgentDefinition } from '../agents/types'
import { interceptorPatch, isInterceptorKey } from '../interceptor/entries'
import {
  deviceNext,
  deviceTypes,
  deviceValue,
  deviceWarning,
  invalidPath,
  isDevicePath,
  isValidDevicePath,
  reachesPrototype,
  startFailure,
  writeDevice,
} from './settingsDevice'
import {
  addItem,
  isAgent,
  moveItem,
  refuseInterceptor,
  refuseCompactionThreshold,
  refuseInterceptorList,
  refusePattern,
  removeItem,
  updateItem,
  type ItemResult,
} from './settingsItems'
import {
  AmbiguousItem,
  isHidden,
  isRecord,
  itemLine,
  knownRoots,
  redact,
  resolve,
  restoreHidden,
  rootOf,
  typeOf,
} from './settingsPaths'

/**
 * Reading and changing the plugin's own settings, from a chat.
 *
 * Two tools rather than one, because they are two different permissions: reading what the
 * vault is configured to do is ordinary, and changing it is not. Each carries its own mode —
 * off, ask, or allowed — like every other tool, so «всё под двумя тоглами» is the tool
 * settings and not a switch of its own.
 *
 * A write is one key at a time on purpose. Handing over the whole settings object would make
 * every change a rewrite of everything, and a model that meant to move the tasks folder would
 * be one malformed object away from replacing the agents, the providers and the journals.
 *
 * The same goes for a list: `write_settings` takes an `op` that works on one item of it —
 * patch, add, remove, move — addressed by id or name, so changing one button out of forty is
 * not a rewrite of all forty. The ops live in the same tool so they live under the same mode:
 * whoever may change a setting may change one item of it, and nobody else.
 */
/**
 * Why a path names no field at all, or null when it may: a segment that reaches a prototype,
 * anywhere in it, or a device path deeper than the connection goes (`isValidDevicePath`).
 * Asked before a path is resolved, read or written.
 */
function pathProblem(path: string): string | null {
  if (reachesPrototype(path)) return invalidPath(path)
  if (isDevicePath(path) && !isValidDevicePath(path)) return invalidPath(path)
  return null
}

/** One line per setting: what it is, and either its value or how much of it there is. */
function summarise(path: string): string {
  const found = resolve(path)
  if (!found) return `${path}: (not set)`

  const value = found.value
  const type = typeOf(value)

  if (type === 'array') return `${path}: array of ${(value as unknown[]).length}`
  if (type === 'object') {
    return `${path}: object with ${Object.keys(value as object).length} keys`
  }
  if (type === 'empty') return `${path}: (not set)`
  return `${path}: ${JSON.stringify(value)}`
}

/** Past this a value is a document rather than a setting, and is asked for a piece at a time. */
const MAX_VALUE_CHARS = 8000

export function createReadSettingsTool(): AgentTool {
  return {
    name: 'read_settings',
    label: 'Read settings',
    description:
      "Read the Abele plugin's own settings. With no arguments it lists every setting with " +
      'its value, or its size for a list or an object. With `path` it returns that value as ' +
      'JSON: `tasksFolder`, `ai.chatFolder`, `ai.agents.0.name`. An item of a list is named ' +
      'by its place, its id or its name: `ai.agents.Writer`, `headerButtons.<id>.icon`. A list ' +
      'too long to return whole comes back as one line per item. API keys are never returned. ' +
      'Ask `query_docs` for the `settings` section to learn what a setting does.',
    parameters: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description:
            'Dotted path to one setting. Omit for the list of all of them. In a list, a ' +
            "segment is the item's place, id or name: `ai.agents.0.name`, `ai.agents.Writer`.",
        },
      },
    },
    execute: async (_id, params) => {
      const path = typeof params.path === 'string' ? params.path.trim() : ''
      return { content: [{ type: 'text', text: answering(() => read(path)) }] }
    },
  }
}

/** A name that fits several items is said as it is, rather than as a failed call. */
function answering(run: () => string): string {
  try {
    return run()
  } catch (error) {
    if (error instanceof AmbiguousItem) return error.message
    throw error
  }
}

function read(path: string): string {
  if (!path) {
    const lines = [...knownRoots()]
      .filter((root) => !isHidden(root))
      .sort()
      .map(summarise)
    return `Abele settings (${lines.length}). Ask for one by path to see it whole.\n\n${lines.join('\n')}`
  }

  if (isHidden(path)) return `"${path}" holds a secret or a cache and is not readable.`
  const problem = pathProblem(path)
  if (problem !== null) return problem

  if (!knownRoots().has(rootOf(path))) {
    return `No setting "${path}". Call this tool with no arguments for the ones there are.`
  }

  const found = resolve(path)
  if (!found || found.value === undefined) return `"${path}" is not set.`

  const text = JSON.stringify(redact(found.value, found.key), null, 2)
  if (text.length > MAX_VALUE_CHARS) {
    // A list says what is in it, so the one item wanted can be asked for by its id.
    if (Array.isArray(found.value)) {
      const lines = found.value.map(itemLine)
      return `"${path}" is a list of ${lines.length}, too long to return whole (${text.length} characters). Ask for one item as "${path}.<id>" or "${path}.<place>".\n\n${lines.join('\n')}`
    }
    return `"${path}" is ${typeOf(found.value)} and too long to return whole (${text.length} characters). Ask for a piece of it, such as "${path}.0".`
  }
  return `${path} (${typeOf(found.value)}):\n${text}`
}

const OPS = ['set', 'update', 'add', 'remove', 'move'] as const
type Op = (typeof OPS)[number]

export function createWriteSettingsTool(): AgentTool {
  return {
    name: 'write_settings',
    label: 'Write settings',
    description:
      "Change one of the Abele plugin's settings, or one item of a list setting. `path` names " +
      'it; an item of a list is named by its place, its id or its name: ' +
      '`headerButtons.<id>`, `ai.agents.Writer`. `op` says what to do: `set` (default) ' +
      'replaces the value with `value` — one setting per call, which must already exist and ' +
      'keep its type; `update` merges `value`, a JSON object of just the fields to change, ' +
      'into the object at `path` (nested objects merge, `null` removes a field); `add` puts ' +
      '`value` into the list at `path`, at the end or at `index`, filled in with defaults and ' +
      'given an id; `remove` takes out the item at `path`; `move` moves the item at `path` to ' +
      '`index`. For lists prefer these to rewriting the whole list. Each answers with the one ' +
      'item it touched. Read first, and tell the person what changed.',
    parameters: {
      type: 'object',
      properties: {
        op: {
          type: 'string',
          enum: [...OPS],
          description: '`set` (default), `update`, `add`, `remove` or `move`.',
        },
        path: {
          type: 'string',
          description:
            'Dotted path to one setting or one item, as `read_settings` lists it. For `add`, ' +
            'the list itself.',
        },
        value: {
          type: 'string',
          description:
            'For `set` and `add`, the new value or item as JSON. Plain words are taken as a ' +
            'string, so `Tasks` and `"Tasks"` both work; `true`, `12` and `["a","b"]` are read ' +
            'as JSON. For `update`, a JSON object of the fields to change.',
        },
        index: {
          type: 'number',
          description: 'For `add`, where to insert (default: the end). For `move`, where to.',
        },
      },
      required: ['path'],
    },
    execute: async (_id, params) => {
      const path = typeof params.path === 'string' ? params.path.trim() : ''
      const raw =
        params.value === undefined
          ? undefined
          : typeof params.value === 'string'
            ? params.value
            : JSON.stringify(params.value)
      const op = (typeof params.op === 'string' && params.op ? params.op : 'set') as Op
      const index =
        params.index === undefined || params.index === null || params.index === ''
          ? undefined
          : Number(params.index)

      let text: string
      try {
        text = await write(op, path, raw, Number.isFinite(index) ? index : undefined)
      } catch (error) {
        if (!(error instanceof AmbiguousItem)) throw error
        text = error.message
      }
      return { content: [{ type: 'text', text }] }
    },
  }
}

/** JSON when it is JSON, and the plain string when it is not — `Tasks` is a folder name. */
function parseValue(raw: string): unknown {
  try {
    return JSON.parse(raw)
  } catch {
    return raw
  }
}

async function write(
  op: Op,
  path: string,
  raw: string | undefined,
  index: number | undefined
): Promise<string> {
  if (!OPS.includes(op)) return `No op "${op}". Use one of: ${OPS.join(', ')}.`
  if (!path) return 'No setting named. Give `path`, as `read_settings` lists it.'
  if (isHidden(path)) return `"${path}" holds a secret or a cache and is not writable.`
  const problem = pathProblem(path)
  if (problem !== null) return problem

  const root = rootOf(path)
  if (!knownRoots().has(root)) {
    return `No setting "${path}". Call \`read_settings\` for the ones there are.`
  }

  if (touchesScriptReview(op, path, raw)) {
    return 'Only the person can switch the review of scripts, in the settings under Scripts. Nothing was changed.'
  }

  if (path === 'sync') {
    return 'Change `sync` one field at a time: `sync.serverUrl`, `sync.paused`, `sync.selective.images`, and so on.'
  }

  const found = resolve(path) ?? optionalAgentField(path)
  // A path that resolves to nothing is a typo, and a typo that wrote would leave a key the
  // plugin never reads sitting in the settings for good.
  const listToStart =
    (found?.key === 'interceptors' || found?.key === 'compactAtTokens') && isAgent(found.parent)
  if (!found || (found.value === undefined && !listToStart)) {
    return `"${path}" is not a setting that exists. Read it first; this tool changes settings rather than inventing them.`
  }

  if ((op === 'set' || op === 'update' || op === 'add') && raw === undefined) {
    return `\`${op}\` needs \`value\`.`
  }

  if (isDevicePath(path)) {
    if (op !== 'set') return 'Change device sync settings one field at a time with set.'
    const next = parseValue(raw)
    const { before } = describeSettingsWrite(path, raw)
    const takes =
      deviceTypes(path) ?? (typeOf(found.value) === 'empty' ? null : [typeOf(found.value)])
    if (takes && !takes.includes(typeOf(next)))
      return `"${path}" is ${takes.join(' or ')}; ${JSON.stringify(next)} is ${typeOf(next)}. The type has to match.`
    const refusal = await writeDevice(path, next)
    if (refusal) return refusal
    // What the connection holds now, not what was asked: the address is stored normalised.
    const stored = JSON.stringify(redact(deviceValue(path), found.key)) ?? '(not set)'
    const failure = startFailure(path)
    const line = `${path}: ${before} → ${stored}`
    return failure === null ? line : `${line} — sync could not start: ${failure}`
  }
  const config = AbeleConfig.getInstance()
  const waitedBefore = new Set(waitingServices(config).map(waitKey))
  // A service address put in here is not the person's choice: its key waits for them.
  const result = editAsAgent(config, (): ItemResult => {
    if (op === 'set') return setValue(path, found, parseValue(raw))
    if (op === 'update') return updateItem(path, found, parseValue(raw))
    if (op === 'add') return addItem(path, root, found, parseValue(raw), index)
    if (op === 'remove') return removeItem(path, found)
    return moveItem(path, found, index)
  })

  if (!result.changed) return result.text

  // Some top-level settings do work when assigned — `logsNotesTypes` rebuilds the regexps it
  // is matched with — and an item changed in place never passes through that. Assigning the
  // setting to itself does.
  if (!root.startsWith('ai.')) {
    const fields = config as unknown as Record<string, unknown>
    const value = fields[root]
    fields[root] = Array.isArray(value) ? [...value] : value
  }
  await config.saveSettings()
  const waiting = waitingServices(config).filter((one) => !waitedBefore.has(waitKey(one)))
  return [
    result.text,
    ...waiting.map(
      ({ destination }) =>
        `The key of ${destination.name} is not sent to ${destination.origin} until the person allows that address. Tell them: the button is beside the service in the settings.`
    ),
  ].join('\n')
}

/**
 * The review of scripts is what stands between an agent's code and the person, so no agent
 * switches it, on or off — neither by its own path nor inside the whole `ai` object.
 */
function touchesScriptReview(op: Op, path: string, raw: string | undefined): boolean {
  if (rootOf(path) === 'ai.reviewScripts') return true
  if (path !== 'ai' || raw === undefined) return false
  const next = parseValue(raw)
  if (!isRecord(next) || (op === 'update' && !('reviewScripts' in next))) return false
  return next.reviewScripts !== AbeleConfig.getInstance().ai.reviewScripts
}

const waitKey = ({ destination }: WaitingService): string =>
  JSON.stringify([destination.keyId, destination.origin])

/**
 * An agent saved before lists has no `interceptors` yet, so the path finds nothing; writing one is
 * how it gets a list, which is a setting that exists rather than a typo.
 */
function optionalAgentField(path: string): ReturnType<typeof resolve> {
  const key = path.split('.').at(-1)
  if (key !== 'interceptors' && key !== 'compactAtTokens') return null
  const parentPath = path.slice(0, -key.length - 1)
  const agent = resolve(parentPath)
  if (!agent || !isAgent(agent.value)) return null
  return {
    parent: agent.value as Record<string, unknown>,
    key,
    value: undefined,
    parentPath,
  }
}

function setValue(
  path: string,
  found: NonNullable<ReturnType<typeof resolve>>,
  parsed: unknown
): ItemResult {
  if (found.key === 'compactAtTokens' && isAgent(found.parent)) {
    const refused = refuseCompactionThreshold(parsed)
    if (refused) return { text: refused, changed: false }
    const agent = found.parent as unknown as AgentDefinition
    if (typeof parsed === 'number') agent.compactAtTokens = parsed
    else delete agent.compactAtTokens
    return {
      text: `${path}: ${agent.compactAtTokens ?? 'default'}`,
      changed: true,
    }
  }
  const was = typeOf(found.value)
  const now = typeOf(parsed)
  if (was !== 'empty' && was !== now) {
    return {
      text: `"${path}" is ${was}; ${JSON.stringify(parsed)} is ${now}. The type has to match.`,
      changed: false,
    }
  }

  if (found.key === 'interceptorAgentId' && isAgent(found.parent)) {
    const refused = refuseInterceptor(found.parent, parsed)
    if (refused) return { text: refused, changed: false }
  }
  if (found.key === 'interceptorPattern' && isAgent(found.parent)) {
    const refused = refusePattern(parsed)
    if (refused) return { text: refused, changed: false }
  }
  if (found.key === 'interceptors' && isAgent(found.parent)) {
    const refused = refuseInterceptorList(found.parent, parsed)
    if (refused) return { text: refused, changed: false }
  }

  // A value read, changed and written back whole still reads `<hidden>` where a keychain id
  // was; that id stays rather than being replaced by the placeholder.
  const next = restoreHidden(parsed, found.value, found.key)
  const before = JSON.stringify(redact(found.value, found.key))
  // An agent's list and the single fields that mirror its first entry are written together.
  if (isInterceptorKey(found.key) && isAgent(found.parent)) {
    const agent = found.parent as unknown as AgentDefinition
    Object.assign(agent, interceptorPatch(agent, { [found.key]: next }))
  } else (found.parent as Record<string, unknown>)[found.key] = next

  return { text: `${path}: ${before} → ${JSON.stringify(redact(next, found.key))}`, changed: true }
}

/** What a write would change, as the approval card shows it and the tool reports it. */
export interface SettingsWriteView {
  path: string
  /** The value now, as JSON with any secret replaced; `(not set)` when the path names nothing. */
  before: string
  /** The value asked for, the same way. */
  after: string
  /** For a field that moves this device's sync token: what it changes, and where it goes. */
  warning: string | null
  /** Whether the setting is this device's own, kept in no file another device reads. */
  deviceOnly: boolean
}

/**
 * The one reading of a `write_settings` call that both the approval card and the tool use, so
 * what was approved is what the result says happened: the setting, its value now and the value
 * asked for, redacted alike, and for this device's sync connection the line the card adds.
 */
export function describeSettingsWrite(path: string, raw: string): SettingsWriteView {
  const trimmed = path.trim()
  const next = parseValue(raw)
  if (isHidden(trimmed)) {
    const hidden = JSON.stringify('<hidden>')
    return { path: trimmed, before: hidden, after: hidden, warning: null, deviceOnly: false }
  }
  const found = trimmed && pathProblem(trimmed) === null ? resolve(trimmed) : null
  const key = found?.key ?? ''
  const before =
    found && found.value !== undefined ? JSON.stringify(redact(found.value, key)) : '(not set)'
  const device = isDevicePath(trimmed)
  return {
    path: trimmed,
    before,
    after: JSON.stringify(redact(device ? deviceNext(trimmed, next) : next, key)) ?? '(not set)',
    warning: device ? deviceWarning(trimmed, next) : null,
    deviceOnly: device,
  }
}
