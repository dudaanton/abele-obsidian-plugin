import type { ChatMetadata, MessageComment } from '../types'
import type { OverrideKey, SessionOverrides } from '../agents/types'
import { renamedScope } from '../scopeEntries'

const INTENT_FIELDS = ['comments', 'overrides', 'scopeMarks', 'summary'] as const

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
  private scopeRenames: { from: string; to: string }[] = []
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
    for (const key of keys) {
      if (JSON.stringify(before[key]) !== JSON.stringify(after[key]))
        this.overrideKeys.set(key, Symbol())
    }
  }

  applyOverrides(saved: SessionOverrides, local: SessionOverrides): SessionOverrides {
    const overrides = { ...saved }
    if (overrides.scope && !this.overrideKeys.has('scope')) {
      for (const { from, to } of this.scopeRenames)
        overrides.scope = renamedScope(overrides.scope, from, to)
    }
    for (const key of this.overrideKeys.keys()) {
      if (local[key] === undefined) delete overrides[key]
      else Object.assign(overrides, { [key]: local[key] })
    }
    return overrides
  }

  noteScopeRename(from: string, to: string): void {
    this.scopeRenames.push({ from, to })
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
    const pending = new Map(this.comments)
    const overrides = new Map(this.overrideKeys)
    const renames = new Set(this.scopeRenames)
    const title = this.title
    const branch = this.branch
    const summary = this.summary
    return () => {
      if (this.title === title) this.title = undefined
      if (this.branch === branch) this.branch = undefined
      if (this.summary === summary) this.summary = undefined
      this.scopeRenames = this.scopeRenames.filter((rename) => !renames.has(rename))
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
    this.scopeRenames = []
    this.title = undefined
    this.branch = undefined
    this.summary = undefined
  }
}
