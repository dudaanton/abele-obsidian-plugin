import { nodeScopeResourceKey, type NodeScopeEntry } from '../nodeScope'
import type { ChatMetadata } from '../types'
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
const listKeys: Readonly<Record<string, (item: Item) => string>> = {
  scope: (item) => JSON.stringify([byType(item), byPath(item)]),
  nodeScope: (item) => nodeScopeResourceKey(item as NodeScopeEntry),
  interceptors: byId,
  comments: byId,
  touched: byPath,
  prompts: (item) => JSON.stringify([byType(item), (item as { value: string }).value]),
  openToolSections: (item) => item as string,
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
    return restrictive(file ?? inherited ?? 'confirm-all', local ?? inherited ?? 'confirm-all', [
      'confirm-all',
      'allow-edit',
      'allow-all',
    ])
  if (key === 'fullVaultAccess') {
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
    const entries = (value: unknown) =>
      new Map(Object.entries((value ?? inherited ?? {}) as Record<string, string>))
    return Object.fromEntries(
      joinEntries(entries(file), entries(base), entries(local), (a, b) =>
        restrictive(a, b, [undefined, 'off', 'ask', 'auto'])
      )
    )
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
        return restrictive((a as NodeScopeEntry).access, (b as NodeScopeEntry).access, [
          'read',
          'edit',
          'run',
        ]) === (b as NodeScopeEntry).access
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
