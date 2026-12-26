import type { ChatMetadata } from '../types'
import type { OverrideKey, ScopeEntry, SessionOverrides } from '../agents/types'
import { renamedPath } from '../scopeEntries'
import {
  AGENT_CHAT_SETTINGS,
  CHAT_SETTINGS,
  accumulateAccessEdit,
  joinChatSettings,
  sameSetting,
  type ChatSetting,
  type SettingEdit,
} from './joinChatSettings'

class PendingChanges<Key, Value> {
  private changes = new Map<Key, SettingEdit<Value> & { observed?: true }>()

  constructor(private readonly same: (before: Value, after: Value) => boolean = sameSetting) {}

  note(
    key: Key,
    before: Value,
    after: Value,
    combine?: (
      pending: SettingEdit<Value>,
      next: SettingEdit<Value>
    ) => SettingEdit<Value> | undefined
  ): void {
    if (this.same(before, after)) return
    const pending = this.changes.get(key)
    const changed = pending && !this.same(pending.before, pending.after)
    const next = { before, after }
    this.changes.set(
      key,
      (changed && combine?.(pending, next)) || {
        before: changed && !pending.observed ? pending.before : before,
        after,
      }
    )
  }

  observe(key: Key): void {
    // Keep the outstanding write intent, but start the next edit from what is now shown.
    const pending = this.changes.get(key)
    if (pending) this.changes.set(key, { ...pending, observed: true })
  }

  remember(key: Key, value: Value): void {
    if (!this.changes.has(key)) this.changes.set(key, { before: value, after: value })
  }

  get(key: Key): SettingEdit<Value> | undefined {
    return this.changes.get(key)
  }

  has(key: Key): boolean {
    const change = this.changes.get(key)
    return !!change && !this.same(change.before, change.after)
  }

  edits(): Map<Key, SettingEdit<Value>> {
    const edits = new Map<Key, SettingEdit<Value>>()
    for (const [key, change] of this.changes)
      if (!this.same(change.before, change.after)) edits.set(key, change)
    return edits
  }

  capture(include: (key: Key) => boolean = () => true): () => void {
    const changes = this.changes
    const captured = new Map(changes)
    return () => {
      for (const [key, sent] of captured) {
        if (!include(key)) continue
        const current = changes.get(key)
        if (!current) continue
        if (this.same(current.after, sent.after)) changes.delete(key)
        else if (this.same(current.before, sent.before))
          changes.set(key, { ...current, before: sent.after })
      }
    }
  }

  clear(): void {
    this.changes = new Map()
  }
}

export function canPublishIntentFields(
  baseline: ChatMetadata,
  candidate: ChatMetadata,
  disk: ChatMetadata,
  rewrite: boolean
): boolean {
  const canPublish = (
    before: string | undefined,
    proposed: string | undefined,
    saved: string | undefined
  ) => saved === before || saved === proposed || (!rewrite && before === proposed)
  const settings = (metadata: ChatMetadata) =>
    JSON.stringify([metadata.agentId, metadata.overrides, metadata.scopeMarks])
  // An append can preserve unrelated metadata on disk. Access must go through the join
  // so later saves also use the file's settings as their baseline.
  const savedSettings = settings(disk)
  if (savedSettings !== settings(baseline) && savedSettings !== settings(candidate)) return false

  if (
    CHAT_SETTINGS.some(
      (key) => !sameSetting(disk[key], baseline[key]) && !sameSetting(disk[key], candidate[key])
    )
  )
    return false
  return (
    !rewrite ||
    (['activeLeafId', 'pendingBranchCut'] as const).every((key) =>
      canPublish(
        JSON.stringify(baseline[key]),
        JSON.stringify(candidate[key]),
        JSON.stringify(disk[key])
      )
    )
  )
}

/** Unconfirmed edits, kept until the save that includes them succeeds. */
export class ChatMetadataIntent {
  private readonly settings = new PendingChanges<ChatSetting, unknown>()
  private readonly overrideKeys = new PendingChanges<OverrideKey, unknown>()
  private agentSwitch?: symbol
  /** Delayed revisions can still name an old path after the rename has been saved. */
  private readonly scopeRenames: {
    from: string
    to: string
    explicit: Set<string>
    confirmed?: true
  }[] = []
  private automaticTitle?: symbol
  branch?: symbol

  noteBranch(): void {
    this.branch = Symbol()
  }

  noteSetting<Key extends ChatSetting>(
    key: Key,
    before: ChatMetadata[Key],
    after: ChatMetadata[Key]
  ): void {
    this.settings.note(key, before, after)
  }

  noteTitle(
    before: string | undefined,
    after: string,
    manual: boolean,
    wasManual: boolean,
    automatic: boolean
  ): void {
    this.noteSetting('title', before, after || undefined)
    this.noteSetting('manualTitle', wasManual || undefined, manual || wasManual || undefined)
    this.automaticTitle = automatic ? Symbol() : undefined
  }

  get hasAutomaticTitleEdit(): boolean {
    return !!this.automaticTitle && this.settings.has('title')
  }

  applySettings(
    saved: ChatMetadata,
    inherited?: Pick<ChatMetadata, 'interceptors'>,
    sameAgent = true
  ): ChatMetadata {
    const edits = this.settings.edits()
    if (!sameAgent) for (const key of AGENT_CHAT_SETTINGS) edits.delete(key)
    // A background suggestion is conditional on the title it was generated for.
    const title = edits.get('title')
    if (
      this.automaticTitle &&
      title &&
      (saved.manualTitle || (saved.title && saved.title !== title.before))
    )
      edits.delete('title')
    return joinChatSettings(saved, edits, inherited)
  }

  noteOverrides(
    before: SessionOverrides,
    after: SessionOverrides,
    inherited: SessionOverrides = {}
  ): void {
    const keys = new Set([...Object.keys(before), ...Object.keys(after)] as OverrideKey[])
    if (after.scope !== before.scope && this.scopeRenames.length) {
      for (const entry of after.scope ?? []) {
        if (
          entry.type === 'pattern' ||
          before.scope?.some(
            (previous) => previous.type === entry.type && previous.path === entry.path
          )
        )
          continue
        for (const rename of this.scopeRenames) rename.explicit.add(entry.path)
      }
    }
    if (
      !sameSetting(before.scope, after.scope) ||
      before.fullVaultAccess !== after.fullVaultAccess
    ) {
      this.overrideKeys.remember('scope', before.scope)
      this.overrideKeys.remember('fullVaultAccess', before.fullVaultAccess)
    }
    for (const key of keys)
      this.overrideKeys.note(key, before[key], after[key], (pending, next) =>
        accumulateAccessEdit(key, pending, next, inherited[key])
      )
  }

  observeAccess(before: SessionOverrides, after: SessionOverrides): void {
    for (const key of ['permissionMode', 'fullVaultAccess'] as const)
      if (!sameSetting(before[key], after[key])) this.overrideKeys.observe(key)
  }

  noteScopeReset(inheritedFullVaultAccess: boolean): void {
    // Reset explicitly selects the agent's effective default even when the flag was absent.
    this.overrideKeys.note('fullVaultAccess', inheritedFullVaultAccess, undefined)
  }

  noteAgentSwitch(): void {
    this.agentSwitch = Symbol()
    this.clearOverrideChanges()
    this.scopeRenames.length = 0
  }

  get replacesAgentOverrides(): boolean {
    return this.agentSwitch !== undefined
  }

  get replacesScope(): boolean {
    return (
      this.replacesAgentOverrides ||
      this.overrideKeys.has('scope') ||
      this.overrideKeys.has('fullVaultAccess')
    )
  }

  get hasEdits(): boolean {
    return !!(
      this.agentSwitch ||
      this.branch ||
      this.settings.edits().size ||
      this.overrideKeys.edits().size ||
      this.scopeRenames.some((rename) => !rename.confirmed)
    )
  }

  applyOverrides(
    saved: SessionOverrides,
    pathExists: (path: string) => boolean,
    inherited: SessionOverrides = {},
    local: SessionOverrides = {}
  ): SessionOverrides {
    const edits = this.overrideKeys.edits()
    const renames = this.scopeRenames.filter(
      ({ from, confirmed }) => edits.has('scope') || !confirmed || !pathExists(from)
    )
    const normalize = (entries: ScopeEntry[] | undefined): ScopeEntry[] | undefined => {
      if (!entries || !renames.length) return entries
      const scope: ScopeEntry[] = []
      for (const entry of entries) {
        let path = entry.path
        if (entry.type !== 'pattern') {
          for (const { from, to, explicit } of renames)
            if (!explicit.has(entry.path)) path = renamedPath(path, from, to)
        }
        if (!scope.some((existing) => existing.type === entry.type && existing.path === path))
          scope.push(path === entry.path ? entry : { ...entry, path })
      }
      return scope
    }
    if (edits.has('scope') || edits.has('fullVaultAccess')) {
      const scope = this.overrideKeys.get('scope') ?? { before: local.scope, after: local.scope }
      edits.set('scope', {
        before: normalize(scope.before as ScopeEntry[] | undefined),
        after: normalize(scope.after as ScopeEntry[] | undefined),
      })
      const full = local.fullVaultAccess
      edits.set(
        'fullVaultAccess',
        this.overrideKeys.get('fullVaultAccess') ?? { before: full, after: full }
      )
    }
    const overrides = { ...saved }
    if (overrides.scope) overrides.scope = normalize(overrides.scope)
    return joinChatSettings(overrides, edits, { ...inherited, scope: normalize(inherited.scope) })
  }

  noteScopeRename(from: string, to: string): void {
    this.scopeRenames.push({ from, to, explicit: new Set() })
  }

  scopeEditFollowsRename(from: string, to: string): boolean {
    const change = this.overrideKeys.get('scope')
    if (!change || !this.overrideKeys.has('scope')) return false
    const before = change.before as ScopeEntry[] | undefined
    return (
      before?.some(({ type, path }) => {
        if (type === 'pattern') return false
        const current = this.scopeRenames.reduce(
          (name, rename) =>
            rename.explicit.has(name) ? name : renamedPath(name, rename.from, rename.to),
          path
        )
        return renamedPath(current, from, to) !== current
      }) ?? false
    )
  }

  capture(writesAgentSettings = true): () => void {
    const renames = this.scopeRenames.slice()
    const settleSettings = this.settings.capture(
      (key) => writesAgentSettings || !AGENT_CHAT_SETTINGS.some((setting) => setting === key)
    )
    const settleOverrides = this.overrideKeys.capture()
    const agentSwitch = this.agentSwitch
    const automaticTitle = this.automaticTitle
    const branch = this.branch
    return () => {
      if (writesAgentSettings) for (const rename of renames) rename.confirmed = true
      if (this.automaticTitle === automaticTitle) this.automaticTitle = undefined
      if (this.branch === branch) this.branch = undefined
      if (this.agentSwitch === agentSwitch) this.agentSwitch = undefined
      settleSettings()
      if (writesAgentSettings) settleOverrides()
    }
  }

  private clearOverrideChanges(): void {
    this.overrideKeys.clear()
  }

  clear(): void {
    this.settings.clear()
    this.clearOverrideChanges()
    this.agentSwitch = undefined
    this.scopeRenames.length = 0
    this.automaticTitle = undefined
    this.branch = undefined
  }
}
