import type { ChatMetadata } from '../types'
import type { OverrideKey, SessionOverrides } from '../agents/types'
import { renamedPath } from '../scopeEntries'
import {
  CHAT_SETTINGS,
  joinChatSettings,
  sameSetting,
  type ChatSetting,
  type SettingEdit,
} from './joinChatSettings'

class PendingChanges<Key, Value> {
  private changes = new Map<Key, SettingEdit<Value>>()

  constructor(private readonly same: (before: Value, after: Value) => boolean = sameSetting) {}

  note(key: Key, before: Value, after: Value): void {
    if (this.same(before, after)) return
    const pending = this.changes.get(key)
    this.changes.set(key, { before: pending ? pending.before : before, after })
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

  capture(): () => void {
    const changes = this.changes
    const captured = new Map(changes)
    return () => {
      for (const [key, sent] of captured) {
        const current = changes.get(key)
        if (!current) continue
        if (this.same(current.after, sent.after)) changes.delete(key)
        else changes.set(key, { before: sent.after, after: current.after })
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

  applySettings(saved: ChatMetadata, inherited?: Pick<ChatMetadata, 'interceptors'>): ChatMetadata {
    const edits = this.settings.edits()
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

  noteOverrides(before: SessionOverrides, after: SessionOverrides): void {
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
    for (const key of keys) this.overrideKeys.note(key, before[key], after[key])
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
    inherited: SessionOverrides = {}
  ): SessionOverrides {
    const overrides = { ...saved }
    if (overrides.scope && !this.overrideKeys.has('scope')) {
      const renames = this.scopeRenames.filter(
        ({ from, confirmed }) => !confirmed || !pathExists(from)
      )
      const scope: NonNullable<SessionOverrides['scope']> = []
      for (const entry of overrides.scope) {
        let path = entry.path
        if (entry.type !== 'pattern') {
          for (const { from, to, explicit } of renames)
            if (!explicit.has(entry.path)) path = renamedPath(path, from, to)
        }
        if (!scope.some((existing) => existing.type === entry.type && existing.path === path))
          scope.push(path === entry.path ? entry : { ...entry, path })
      }
      overrides.scope = scope
    }
    return joinChatSettings(overrides, this.overrideKeys.edits(), inherited)
  }

  noteScopeRename(from: string, to: string): void {
    this.scopeRenames.push({ from, to, explicit: new Set() })
  }

  capture(): () => void {
    const renames = this.scopeRenames.slice()
    const settleSettings = this.settings.capture()
    const settleOverrides = this.overrideKeys.capture()
    const agentSwitch = this.agentSwitch
    const automaticTitle = this.automaticTitle
    const branch = this.branch
    return () => {
      for (const rename of renames) rename.confirmed = true
      if (this.automaticTitle === automaticTitle) this.automaticTitle = undefined
      if (this.branch === branch) this.branch = undefined
      if (this.agentSwitch === agentSwitch) this.agentSwitch = undefined
      settleSettings()
      settleOverrides()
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
