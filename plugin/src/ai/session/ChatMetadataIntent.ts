import type { ChatMetadata, MessageComment } from '../types'
import type { OverrideKey, SessionOverrides } from '../agents/types'
import { renamedPath } from '../scopeEntries'

const INTENT_FIELDS = ['comments', 'summary'] as const
const OVERRIDE_GROUPS: readonly (readonly OverrideKey[])[] = [
  ['scope', 'fullVaultAccess'],
  ['nodeScope', 'nodeAccessVersion', 'nodeTarget'],
  ['permissionMode', 'toolModes'],
]

export function canPublishIntentFields(
  baseline: ChatMetadata,
  candidate: ChatMetadata,
  disk: ChatMetadata,
  rewrite: boolean
): boolean {
  const title = (metadata: ChatMetadata) =>
    JSON.stringify([metadata.title, metadata.manualTitle === true])
  const canPublish = (
    before: string | undefined,
    proposed: string | undefined,
    saved: string | undefined
  ) => saved === before || saved === proposed || (!rewrite && before === proposed)
  if (!canPublish(title(baseline), title(candidate), title(disk))) return false
  const settings = (metadata: ChatMetadata) =>
    JSON.stringify([metadata.agentId, metadata.overrides, metadata.scopeMarks])
  // An append can preserve unrelated metadata on disk. Access must go through the join
  // so later saves also use the file's settings as their baseline.
  const savedSettings = settings(disk)
  if (savedSettings !== settings(baseline) && savedSettings !== settings(candidate)) return false

  const fields = rewrite
    ? ([...INTENT_FIELDS, 'activeLeafId', 'pendingBranchCut'] as const)
    : INTENT_FIELDS
  return fields.every((field) => {
    const before = JSON.stringify(baseline[field])
    const proposed = JSON.stringify(candidate[field])
    const saved = JSON.stringify(disk[field])
    return canPublish(before, proposed, saved)
  })
}

/** Unconfirmed edits, kept until the save that includes them succeeds. */
export class ChatMetadataIntent {
  private readonly comments = new Map<string, { comment?: MessageComment }>()
  private readonly overrideKeys = new Map<OverrideKey, symbol>()
  private agentSwitch?: symbol
  /** Delayed revisions can still name an old path after the rename has been saved. */
  private readonly scopeRenames: {
    from: string
    to: string
    explicit: Set<string>
    confirmed?: true
  }[] = []
  private title?: { manual: boolean; previous?: string }
  branch?: symbol
  summary?: symbol

  noteBranch(): void {
    this.branch = Symbol()
  }

  noteSummary(): void {
    this.summary = Symbol()
  }

  noteTitle(manual: boolean, previous?: string): void {
    this.title = { manual, previous }
  }

  get hasTitleEdit(): boolean {
    return this.title !== undefined
  }

  get hasAutomaticTitleEdit(): boolean {
    return this.title?.manual === false
  }

  keepsLocalTitle(saved: ChatMetadata): boolean {
    if (this.title?.manual) return true
    return (
      !saved.manualTitle && (!saved.title || (!!this.title && saved.title === this.title.previous))
    )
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
    for (const key of keys) {
      if (JSON.stringify(before[key]) === JSON.stringify(after[key])) continue
      for (const member of OVERRIDE_GROUPS.find((group) => group.includes(key)) ?? [key])
        this.overrideKeys.set(member, Symbol())
    }
  }

  noteAgentSwitch(): void {
    this.agentSwitch = Symbol()
    this.overrideKeys.clear()
    this.scopeRenames.length = 0
  }

  get replacesAgentOverrides(): boolean {
    return this.agentSwitch !== undefined
  }

  get replacesScope(): boolean {
    return this.replacesAgentOverrides || this.overrideKeys.has('scope')
  }

  applyOverrides(
    saved: SessionOverrides,
    local: SessionOverrides,
    pathExists: (path: string) => boolean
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
    for (const key of this.overrideKeys.keys()) {
      if (local[key] === undefined) delete overrides[key]
      else Object.assign(overrides, { [key]: local[key] })
    }
    return overrides
  }

  noteScopeRename(from: string, to: string): void {
    this.scopeRenames.push({ from, to, explicit: new Set() })
  }

  setComment(id: string, comment?: MessageComment): void {
    this.comments.set(id, { comment })
  }

  applyComments(saved: MessageComment[] = []): MessageComment[] {
    const comments = new Map(saved.map((comment) => [comment.id, comment]))
    for (const [id, edit] of this.comments) {
      if (edit.comment) comments.set(id, edit.comment)
      else comments.delete(id)
    }
    return [...comments.values()]
  }

  capture(): () => void {
    const renames = this.scopeRenames.slice()
    const pending = new Map(this.comments)
    const overrides = new Map(this.overrideKeys)
    const agentSwitch = this.agentSwitch
    const title = this.title
    const branch = this.branch
    const summary = this.summary
    return () => {
      for (const rename of renames) rename.confirmed = true
      if (this.title === title) this.title = undefined
      if (this.branch === branch) this.branch = undefined
      if (this.summary === summary) this.summary = undefined
      if (this.agentSwitch === agentSwitch) this.agentSwitch = undefined
      for (const [id, edit] of pending) {
        if (this.comments.get(id) === edit) this.comments.delete(id)
      }
      for (const [key, edit] of overrides) {
        if (this.overrideKeys.get(key) === edit) this.overrideKeys.delete(key)
      }
    }
  }

  clear(): void {
    this.comments.clear()
    this.overrideKeys.clear()
    this.agentSwitch = undefined
    this.scopeRenames.length = 0
    this.title = undefined
    this.branch = undefined
    this.summary = undefined
  }
}
