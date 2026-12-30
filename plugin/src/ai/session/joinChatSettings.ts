import { nodeScopeResourceKey, type NodeScopeEntry } from '../nodeScope'
import { EDIT_SELECTION_TOOL, type ChatMetadata, type ToolMode } from '../types'
import type { SessionOverrides } from '../agents/types'

/** Per-chat choices made for the agent currently bound to the conversation. */
export const AGENT_CHAT_SETTINGS = [
  'openToolSections',
  'customSystemPrompt',
  'customSystemPromptNotePath',
  'interceptors',
] as const satisfies readonly (keyof ChatMetadata)[]

export const AGENT_CHAT_SETTING_MIRRORS = [
  'revealedToolGroups',
  'activeInterceptorId',
  'interceptorAgentId',
  'interceptorContextDepth',
  'interceptorReplyOnly',
  'interceptorChecks',
  'interceptorScript',
  'interceptorPattern',
] as const satisfies readonly (keyof ChatMetadata)[]

/** Binding data that stays with the saved agent, including pre-override inputs. */
export const AGENT_BINDING_SETTINGS = [
  'agentId',
  'providerId',
  'modelId',
  'overrides',
  'scopeMarks',
  'permissionMode',
  'toolModes',
  'scopeEntries',
  'fullVaultAccess',
  'allowWebSearch',
  'allowFetch',
  'allowDownload',
  'allowWiseModel',
  'allowImageGeneration',
  'allowEvalJs',
  'allowCreateFiles',
  'allowDelegate',
  'allowScripts',
  'allowedScripts',
  'allowCreateScript',
  'allowReadLogs',
  'allowReadBacklinks',
  'allowReadTransactions',
  'allowReadTasks',
  'allowOpenFile',
] as const satisfies readonly (keyof ChatMetadata)[]

/** Identity, queue, execution evidence and branch history have their own protocols. */
export const CHAT_SETTINGS = [
  'title',
  'manualTitle',
  'treeFolderId',
  'kind',
  'anchor',
  'touched',
  'recap',
  'summary',
  'comments',
  ...AGENT_CHAT_SETTINGS,
] as const satisfies readonly (keyof ChatMetadata)[]

export type ChatSetting = (typeof CHAT_SETTINGS)[number]
export type SettingEdit<Value = unknown> = { before: Value; after: Value }
export const sameSetting = (a: unknown, b: unknown): boolean =>
  JSON.stringify(a) === JSON.stringify(b)

type Item = Record<string, unknown> | string
const byId = (item: Item) => (item as { id: string }).id
const byPath = (item: Item) => (item as { path: string }).path
const byType = (item: Item) => (item as { type: string }).type
const scopeKey = ({ type, path }: { type: string; path: string }) => JSON.stringify([type, path])
const listKeys: Readonly<Record<string, (item: Item) => string>> = {
  scope: (item) => scopeKey({ type: byType(item), path: byPath(item) }),
  nodeScope: (item) => nodeScopeResourceKey(item as NodeScopeEntry),
  interceptors: byId,
  comments: byId,
  touched: byPath,
  prompts: (item) => JSON.stringify([byType(item), (item as { value: string }).value]),
  openToolSections: (item) => item as string,
}

export function accumulateAccessEdit(
  key: keyof SessionOverrides,
  pending: SettingEdit,
  next: SettingEdit,
  inherited: unknown
): SettingEdit | undefined {
  if (key !== 'toolModes' && key !== 'scope' && key !== 'nodeScope') return
  const entries = (value: unknown): Map<string, unknown> =>
    key === 'toolModes'
      ? new Map(Object.entries((value ?? inherited ?? {}) as Record<string, unknown>))
      : new Map(((value ?? inherited ?? []) as Item[]).map((item) => [listKeys[key](item), item]))
  const base = entries(pending.before)
  const pendingValues = entries(pending.after)
  const shown = entries(next.before)
  const selected = entries(next.after)
  const result = new Map<string, unknown>()
  for (const id of new Set([...selected.keys(), ...pendingValues.keys(), ...shown.keys()])) {
    const before = shown.get(id)
    const after = selected.get(id)
    const previous = pendingValues.get(id)
    if (sameSetting(before, after)) {
      if (previous !== undefined) result.set(id, previous)
      continue
    }
    // Rebase only the entry the person edited, and only if its displayed value changed.
    if (!sameSetting(before, previous)) {
      if (before === undefined) base.delete(id)
      else base.set(id, before)
    }
    if (after !== undefined) result.set(id, after)
  }
  const pack = (values: Map<string, unknown>, implicit: boolean) => {
    if (implicit && sameSetting([...values], [...entries(undefined)])) return undefined
    return key === 'toolModes' ? Object.fromEntries(values) : [...values.values()]
  }
  return {
    before: pack(base, pending.before === undefined),
    after: pack(result, next.after === undefined),
  }
}

function choose<Value>(
  file: Value,
  base: Value,
  local: Value,
  conflict: (file: Value, local: Value) => Value
): Value {
  if (sameSetting(base, local)) return file
  if (sameSetting(base, file)) return local
  return conflict(file, local)
}

function restrictive<Value>(file: Value, local: Value, order: readonly unknown[]): Value {
  return order.indexOf(file) <= order.indexOf(local) ? file : local
}

const permissionOrder = ['confirm-all', 'allow-edit', 'allow-all']
const toolOrder = ['off', 'ask', 'auto']
const nodeOrder = ['read', 'edit', 'run']

export function defaultChatToolMode(key: string, agentModes?: Record<string, ToolMode>): ToolMode {
  if (key === 'rename_chat') return agentModes?.rename_chat ?? 'ask'
  return key === EDIT_SELECTION_TOOL ? 'ask' : 'off'
}

export function intersectToolModes(
  local: Record<string, ToolMode>,
  saved: Record<string, ToolMode>,
  defaultMode: (key: string) => ToolMode = () => 'off'
): Record<string, ToolMode> {
  const result: Record<string, ToolMode> = {}
  for (const key of new Set([...Object.keys(local), ...Object.keys(saved)])) {
    const fallback = defaultMode(key)
    const mode = restrictive(local[key] ?? fallback, saved[key] ?? fallback, toolOrder)
    if (mode !== fallback || local[key] === mode) result[key] = mode
  }
  return result
}

export function intersectNodeScope(
  local: NodeScopeEntry[],
  saved: NodeScopeEntry[]
): NodeScopeEntry[] {
  const resources = new Map(saved.map((entry) => [nodeScopeResourceKey(entry), entry]))
  return local.flatMap<NodeScopeEntry>((entry) => {
    const peer = resources.get(nodeScopeResourceKey(entry))
    if (!peer) return []
    if (entry.kind === 'host') return [entry]
    return [{ ...entry, access: restrictive(entry.access, peer.access, nodeOrder) }]
  })
}

export function restrictChatAccess(
  local: SessionOverrides,
  saved: SessionOverrides,
  inherited: SessionOverrides
): SessionOverrides {
  const result = { ...local }
  const permission = local.permissionMode ?? inherited.permissionMode ?? 'confirm-all'
  const peerPermission = saved.permissionMode ?? inherited.permissionMode ?? 'confirm-all'
  if (restrictive(permission, peerPermission, permissionOrder) !== permission)
    result.permissionMode = peerPermission
  const modes = local.toolModes ?? inherited.toolModes ?? {}
  const peerModes = saved.toolModes ?? inherited.toolModes ?? {}
  const commonModes = intersectToolModes(modes, peerModes, (key) =>
    defaultChatToolMode(key, inherited.toolModes)
  )
  if (!sameSetting(commonModes, modes)) result.toolModes = commonModes
  const nodes = local.nodeScope ?? inherited.nodeScope ?? []
  const commonNodes = intersectNodeScope(nodes, saved.nodeScope ?? inherited.nodeScope ?? [])
  if (!sameSetting(commonNodes, nodes)) result.nodeScope = commonNodes
  const full = local.fullVaultAccess ?? inherited.fullVaultAccess ?? false
  const peerFull = saved.fullVaultAccess ?? inherited.fullVaultAccess ?? false
  const scope = local.scope ?? inherited.scope ?? []
  const peerScope = saved.scope ?? inherited.scope ?? []
  if (!peerFull) {
    if (full) result.fullVaultAccess = false
    const peerKeys = new Set(peerScope.map(scopeKey))
    const common = full ? peerScope : scope.filter((entry) => peerKeys.has(scopeKey(entry)))
    if (!sameSetting(common, scope)) result.scope = common
  }
  return result
}

function joinEntries<Value>(
  file: Map<string, Value>,
  base: Map<string, Value>,
  local: Map<string, Value>,
  conflict: (file: Value | undefined, local: Value | undefined) => Value | undefined
): Map<string, Value> {
  const order = (a: Map<string, Value>, b: Map<string, Value>) =>
    [...a.keys()].filter((key) => b.has(key))
  const reordered = !sameSetting(order(base, local), order(local, base))
  const keys = new Set(
    reordered ? [...local.keys(), ...file.keys()] : [...file.keys(), ...local.keys()]
  )
  const merged = new Map<string, Value>()
  for (const key of keys) {
    const value = choose(file.get(key), base.get(key), local.get(key), conflict)
    if (value !== undefined) merged.set(key, value)
  }
  return merged
}

function conflictValue(
  key: PropertyKey,
  file: unknown,
  base: unknown,
  local: unknown,
  inherited: unknown
): unknown {
  if (key === 'permissionMode')
    return restrictive(
      file ?? inherited ?? 'confirm-all',
      local ?? inherited ?? 'confirm-all',
      permissionOrder
    )
  if (key === 'fullVaultAccess') {
    // An omitted flag still follows the inherited setting. An explicit false is a restriction.
    if (file === undefined && base === false && !(inherited ?? false)) return local
    if (!(local ?? inherited)) return local
    return file
  }
  // The root adds no folder grants when both sides chose different folders.
  if (key === 'treeFolderId' && file !== local) return null
  // An anchor also brings its note into the chat's scope.
  if (
    key === 'anchor' &&
    (file as { note?: string } | undefined)?.note !== (local as { note?: string } | undefined)?.note
  )
    return undefined
  if (key === 'toolModes') {
    const defaults = inherited as Record<string, ToolMode> | undefined
    const modes = (value: unknown) => (value ?? defaults ?? {}) as Record<string, ToolMode>
    const peer = modes(file)
    const original = modes(base)
    const own = modes(local)
    const result: Record<string, ToolMode> = {}
    for (const tool of new Set([...Object.keys(peer), ...Object.keys(own)])) {
      const fallback = defaultChatToolMode(tool, defaults)
      const mode = choose(
        peer[tool] ?? fallback,
        original[tool] ?? fallback,
        own[tool] ?? fallback,
        (a, b) => restrictive(a, b, toolOrder)
      )
      if (mode !== fallback || peer[tool] === mode || own[tool] === mode) result[tool] = mode
    }
    return result
  }
  const id = typeof key === 'string' ? listKeys[key] : undefined
  if (!id) return local
  const entries = (value: unknown) => {
    const occurrences = new Map<string, number>()
    return new Map(
      ((value ?? inherited ?? []) as Item[]).map((item) => {
        const identity = id(item)
        if (key !== 'prompts') return [identity, item] as const
        const occurrence = occurrences.get(identity) ?? 0
        occurrences.set(identity, occurrence + 1)
        return [JSON.stringify([identity, occurrence]), item] as const
      })
    )
  }
  return [
    ...joinEntries(entries(file), entries(base), entries(local), (a, b) => {
      if (key === 'scope') return a === undefined || b === undefined ? undefined : b
      if (key === 'nodeScope') {
        if (a === undefined || b === undefined) return undefined
        return restrictive(
          (a as NodeScopeEntry).access,
          (b as NodeScopeEntry).access,
          nodeOrder
        ) === (b as NodeScopeEntry).access
          ? b
          : a
      }
      return b
    }).values(),
  ]
}

/** Only explicit edits can replace a file value. Concurrent access edits keep the
 * stricter choice. Absent overrides still follow the agent on the uncontested path. */
export function joinChatSettings<T extends object>(
  file: T,
  edits: ReadonlyMap<keyof T, SettingEdit>,
  inherited?: Partial<T>
): T {
  const merged = { ...file }
  for (const [key, { before, after }] of edits) {
    const value = choose(file[key], before, after, (saved, local) =>
      conflictValue(key, saved, before, local, inherited?.[key])
    )
    if (value === undefined) delete merged[key]
    else Object.assign(merged, { [key]: value })
  }
  // Full access would make a concurrent scope edit ineffective. Treat the two
  // fields as one access decision when either side is widening to full access.
  const vaultEdits = edits as ReadonlyMap<keyof SessionOverrides, SettingEdit>
  const scope = vaultEdits.get('scope')
  const full = vaultEdits.get('fullVaultAccess')
  const defaults = inherited as SessionOverrides | undefined
  const saved = file as SessionOverrides
  const result = merged as SessionOverrides
  if (
    (result.fullVaultAccess ?? defaults?.fullVaultAccess) &&
    scope &&
    full &&
    !(full.before ?? defaults?.fullVaultAccess)
  ) {
    const localFull = !!(full.after ?? defaults?.fullVaultAccess)
    const fileFull = !!(saved.fullVaultAccess ?? defaults?.fullVaultAccess)
    const localScopeChanged = !sameSetting(
      scope.before ?? defaults?.scope,
      scope.after ?? defaults?.scope
    )
    const fileScopeChanged = !sameSetting(
      scope.before ?? defaults?.scope,
      saved.scope ?? defaults?.scope
    )
    if (localFull !== fileFull && (localFull ? fileScopeChanged : localScopeChanged))
      result.fullVaultAccess = false
  }
  return merged
}
