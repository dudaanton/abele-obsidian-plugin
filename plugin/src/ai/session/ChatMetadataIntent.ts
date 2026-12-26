import type { ChatMetadata, MessageComment, ToolMode } from '../types'
import type { OverrideKey, SessionOverrides } from '../agents/types'
import { nodeScopeResourceKey, type NodeScopeEntry } from '../nodeScope'
import { renamedPath } from '../scopeEntries'

const INTENT_FIELDS = ['comments', 'summary'] as const
const equal = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right)
type Change<Value> = { before: Value; after: Value }

class PendingChanges<Key, Value> {
  private readonly changes = new Map<Key, Change<Value>>()

  constructor(private readonly same: (before: Value, after: Value) => boolean = equal) {}

  note(key: Key, before: Value, after: Value): void {
    if (this.same(before, after)) return
    const pending = this.changes.get(key)
    this.changes.set(key, { before: pending ? pending.before : before, after })
  }

  has(key: Key): boolean {
    const change = this.changes.get(key)
    return !!change && !this.same(change.before, change.after)
  }

  beganAt(key: Key, value: Value): boolean {
    const change = this.changes.get(key)
    return !!change && this.same(change.before, value)
  }

  edits(): Map<Key, Change<Value>> {
    const edits = new Map<Key, Change<Value>>()
    for (const [key, change] of this.changes)
      if (!this.same(change.before, change.after)) edits.set(key, change)
    return edits
  }

  capture(): () => void {
    const captured = new Map(this.changes)
    return () => {
      for (const [key, sent] of captured) {
        const current = this.changes.get(key)
        if (!current) continue
        if (this.same(current.after, sent.after)) this.changes.delete(key)
        else this.changes.set(key, { before: sent.after, after: current.after })
      }
    }
  }

  clear(): void {
    this.changes.clear()
  }
}

function noteEntries<Value>(
  changes: PendingChanges<string, Value | undefined>,
  before: Map<string, Value>,
  after: Map<string, Value>
): void {
  for (const key of new Set([...before.keys(), ...after.keys()]))
    changes.note(key, before.get(key), after.get(key))
}

function mergeEntries<Value>(
  saved: Map<string, Value>,
  edits: Map<string, Change<Value | undefined>>
) {
  for (const [key, { before, after }] of edits) {
    if (after === undefined) saved.delete(key)
    // A level change cannot restore an entry that the file removed.
    else if (before === undefined || saved.has(key)) saved.set(key, after)
  }
  return saved
}

const nodeEntries = (scope?: NodeScopeEntry[]) =>
  new Map(scope?.map((entry) => [nodeScopeResourceKey(entry), entry]))
const toolEntries = (modes?: Record<string, ToolMode>) => new Map(Object.entries(modes ?? {}))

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
  private readonly overrideKeys = new PendingChanges<OverrideKey, unknown>()
  private readonly nodeEntries = new PendingChanges<string, NodeScopeEntry | undefined>(
    (before, after) => before?.access === after?.access
  )
  private readonly toolEntries = new PendingChanges<string, ToolMode | undefined>()
  private overrideGeneration = 0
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
    this.overrideKeys.note(
      'scope',
      [before.scope, before.fullVaultAccess],
      [after.scope, after.fullVaultAccess]
    )
    for (const key of ['scope', 'fullVaultAccess', 'nodeScope', 'toolModes'] as const)
      keys.delete(key)
    for (const key of keys) this.overrideKeys.note(key, before[key], after[key])
    this.overrideKeys.note(
      'nodeScope',
      before.nodeScope !== undefined,
      after.nodeScope !== undefined
    )
    this.overrideKeys.note(
      'toolModes',
      before.toolModes !== undefined,
      after.toolModes !== undefined
    )
    if (before.nodeScope !== after.nodeScope)
      noteEntries(
        this.nodeEntries,
        nodeEntries(before.nodeScope ?? inherited.nodeScope),
        nodeEntries(
          after.nodeScope ??
            (this.overrideKeys.beganAt('nodeScope', false) ? inherited.nodeScope : undefined)
        )
      )
    if (before.toolModes !== after.toolModes)
      noteEntries(
        this.toolEntries,
        toolEntries(before.toolModes ?? inherited.toolModes),
        toolEntries(
          after.toolModes ??
            (this.overrideKeys.beganAt('toolModes', false) ? inherited.toolModes : undefined)
        )
      )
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
    return this.replacesAgentOverrides || this.overrideKeys.has('scope')
  }

  get hasEdits(): boolean {
    return !!(
      this.agentSwitch ||
      this.title ||
      this.branch ||
      this.summary ||
      this.comments.size ||
      this.overrideKeys.edits().size ||
      this.nodeEntries.edits().size ||
      this.toolEntries.edits().size ||
      this.scopeRenames.some((rename) => !rename.confirmed)
    )
  }

  applyOverrides(
    saved: SessionOverrides,
    local: SessionOverrides,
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
    const fields = new Set(this.overrideKeys.edits().keys())
    if (fields.has('scope')) fields.add('fullVaultAccess')
    for (const key of fields) {
      if (key === 'nodeScope' || key === 'nodeAccessVersion' || key === 'toolModes') continue
      if (local[key] === undefined) delete overrides[key]
      else Object.assign(overrides, { [key]: local[key] })
    }
    const nodes = this.nodeEntries.edits()
    if (nodes.size || fields.has('nodeScope') || fields.has('nodeAccessVersion')) {
      const merged = mergeEntries(
        nodeEntries(saved.nodeScope ?? (local.nodeScope && inherited.nodeScope)),
        nodes
      )
      overrides.nodeScope =
        merged.size || local.nodeScope !== undefined ? [...merged.values()] : undefined
      overrides.nodeAccessVersion =
        overrides.nodeScope === undefined
          ? local.nodeAccessVersion
          : (local.nodeAccessVersion ?? saved.nodeAccessVersion)
    }
    const tools = this.toolEntries.edits()
    if (tools.size || fields.has('toolModes')) {
      const merged = mergeEntries(
        toolEntries(saved.toolModes ?? (local.toolModes && inherited.toolModes)),
        tools
      )
      overrides.toolModes =
        merged.size || local.toolModes !== undefined ? Object.fromEntries(merged) : undefined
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
    const settleOverrides = this.overrideKeys.capture()
    const settleNodes = this.nodeEntries.capture()
    const settleTools = this.toolEntries.capture()
    const generation = this.overrideGeneration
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
      if (generation === this.overrideGeneration) {
        settleOverrides()
        settleNodes()
        settleTools()
      }
    }
  }

  private clearOverrideChanges(): void {
    this.overrideGeneration++
    this.overrideKeys.clear()
    this.nodeEntries.clear()
    this.toolEntries.clear()
  }

  clear(): void {
    this.comments.clear()
    this.clearOverrideChanges()
    this.agentSwitch = undefined
    this.scopeRenames.length = 0
    this.title = undefined
    this.branch = undefined
    this.summary = undefined
  }
}
