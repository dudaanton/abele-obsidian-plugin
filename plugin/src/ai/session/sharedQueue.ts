import { toRaw } from 'vue'
import type { TFile } from 'obsidian'
import type { ChatMetadata, QueuedMessage } from '../types'
import { queueDigest } from './queueProvenance'
import { mergeQueueWithdrawals } from '../queueWithdrawals'

/** One open tab of a chat, as the queue it shares with the other tabs of that chat sees it. */
export interface QueueHolder {
  /** The file of the chat; null until its first save. */
  readonly file: TFile | null
  readonly sessionId: string
  queued: QueuedMessage[]
  readonly withdrawals: { value: NonNullable<ChatMetadata['withdrawnQueue']> }
  /** Whether its conversation has a message by this id. */
  has(id: string): boolean
  /** What its file says of the queue is to be written again. */
  queueChanged(): void
}

/** A message whose bubble is in the conversation, and not yet known to be in a file. */
interface Unwritten {
  message: QueuedMessage
  /** The tab it was sent from, until that one is closed. */
  sender: QueueHolder | null
  file: TFile | null
  provenanceScope: () => string
}

/**
 * What the tabs of one chat tell each other about the messages waiting in it.
 *
 * A chat has one queue in its file, and each tab opened from that file used to send all of it.
 * Every tab goes on showing the queue, but a message is sent by the tab it was typed in, or, once
 * that one is closed, by the first that gets to it. A message sent or taken back anywhere goes
 * from all of them at once, before anything is awaited.
 *
 * Automatic wakes belong to one session by their own fence and are never shared.
 */
export class SharedQueue {
  private readonly tabs = new Set<QueueHolder>()
  private readonly owners = new Map<string, Set<QueueHolder>>()
  /** Sent or taken back since the app started: a file may still list them. */
  private readonly settled = new WeakMap<object, Set<string>>()
  private readonly recoveries = new WeakMap<TFile, Set<TFile>>()
  private readonly recoveryCopies = new WeakSet<TFile>()
  private readonly transfers = new Map<string, { original: string; file: TFile }>()
  private readonly unwritten = new Set<Unwritten>()

  private others(tab: QueueHolder): QueueHolder[] {
    const path = tab.file?.path
    if (!path) return []
    return [...this.tabs].filter((other) => other !== tab && other.file?.path === path)
  }

  hasOtherSession(tab: QueueHolder, id: string): boolean {
    return [...this.tabs].some(
      (other) => other !== tab && other.sessionId === id && this.sameQueue(other, tab)
    )
  }

  /** The tab has a file now: from here on its queue and the ones of the other tabs are one. */
  join(tab: QueueHolder): void {
    this.tabs.add(tab)
    const others = this.others(tab)
    // An older version of the file lists as waiting what an open tab has as sent.
    this.settle(
      tab,
      tab.queued.map(({ id }) => id).filter((id) => [tab, ...others].some((one) => one.has(id))),
      false,
      true
    )
    if (!others.length) return
    this.mergeWithdrawals(
      tab,
      others.flatMap((other) => other.withdrawals.value)
    )
    const all = [tab, ...others].flatMap((one) => one.queued.filter((q) => !q.delegationWake))
    for (const one of [tab, ...others]) this.show(one, all)
  }

  mergeWithdrawals(tab: QueueHolder, evidence: ChatMetadata['withdrawnQueue']): void {
    const tabs = [tab, ...this.others(tab)]
    const merged = mergeQueueWithdrawals(
      evidence,
      ...tabs.map((holder) => holder.withdrawals.value)
    )
    for (const holder of tabs) holder.withdrawals.value = merged
  }

  showFromDisk(tab: QueueHolder, messages: QueuedMessage[]): void {
    const listed = new Map(messages.map((message) => [message.id, message]))
    for (const holder of [tab, ...this.others(tab)]) {
      let changed = false
      const known = new Set<string>()
      const queue = holder.queued.map((current) => {
        known.add(current.id)
        const entry = listed.get(current.id)
        if (!entry || current.delegationWake || queueDigest(current) === queueDigest(entry))
          return current
        changed = true
        return entry
      })
      const added = [...listed.values()].filter(({ id }) => !known.has(id))
      if (changed || added.length) holder.queued = [...queue, ...added]
    }
  }

  private show(tab: QueueHolder, messages: QueuedMessage[]): void {
    const known = new Set(tab.queued.map((q) => q.id))
    const added = messages.filter((q) => !known.has(q.id) && known.add(q.id))
    if (added.length) tab.queued = [...tab.queued, ...added]
  }

  private fileKey(tab: QueueHolder): object {
    return toRaw(tab.file) ?? tab
  }

  settledFor(tab: QueueHolder): Set<string> {
    return new Set(this.settled.get(this.fileKey(tab)))
  }

  linkRecovery(file: TFile, recovery: TFile): void {
    const group = this.recoveries.get(toRaw(file)) ?? new Set([toRaw(file)])
    const recovered = toRaw(recovery)
    group.add(recovered)
    this.recoveryCopies.add(recovered)
    this.settled.set(recovered, new Set(this.settled.get(toRaw(file))))
    for (const member of group) this.recoveries.set(member, group)
  }

  /** What this file lists that is still to be sent. */
  waiting(tab: QueueHolder, listed: QueuedMessage[]): QueuedMessage[] {
    const settled = this.settled.get(this.fileKey(tab))
    return listed.filter((q) => !settled?.has(q.id))
  }

  add(tab: QueueHolder, message: QueuedMessage): void {
    tab.queued = [...tab.queued, message]
    if (message.delegationWake) return
    this.claim(tab, message)
    for (const other of this.others(tab)) this.show(other, [message])
  }

  holdTransfer(id: string, original: string, file: TFile): void {
    this.transfers.set(id, { original, file })
  }

  confirmTransfers(metadata: ChatMetadata, file: TFile): boolean {
    if (!this.transfers.size) return false
    const withdrawn = new Set(metadata.withdrawnQueue?.map(({ id }) => id))
    let released = false
    for (const { id } of metadata.queuedMessages ?? []) {
      const transfer = this.transfers.get(id)
      if (transfer?.file.path === file.path && withdrawn.has(transfer.original))
        released = this.transfers.delete(id) || released
    }
    return released
  }

  /** Whether this tab may send it: it was typed here, or in a tab that is closed. */
  sends(tab: QueueHolder, message: QueuedMessage): boolean {
    if (message.delegationWake) return true
    return !this.transfers.has(message.id) && this.heldBy(tab, message)
  }

  heldBy(tab: QueueHolder, message: QueuedMessage): boolean {
    if (message.delegationWake) return true
    const owners = this.owners.get(message.id)
    return !owners || owners.has(tab) || ![...owners].some((owner) => this.sameQueue(owner, tab))
  }

  private sameQueue(first: QueueHolder, second: QueueHolder): boolean {
    if (first === second) return true
    const source = toRaw(first.file)
    const target = toRaw(second.file)
    return (
      !!source &&
      !!target &&
      (source.path === target.path || !!this.recoveries.get(source)?.has(target))
    )
  }

  claim(tab: QueueHolder, message: QueuedMessage): void {
    if (message.delegationWake) return
    const owners = this.owners.get(message.id) ?? new Set<QueueHolder>()
    for (const owner of owners) if (this.sameQueue(owner, tab)) owners.delete(owner)
    owners.add(tab)
    this.owners.set(message.id, owners)
  }

  /** Taken back, or on its way into the conversation: no tab shows or sends it any more. */
  settle(tab: QueueHolder, ids: Iterable<string>, cancelled = false, provisional = false): void {
    const gone = new Set(ids)
    if (!gone.size) return
    const file = toRaw(tab.file)
    const group = file && !this.recoveryCopies.has(file) ? this.recoveries.get(file) : undefined
    const others = new Set(this.others(tab))
    const affected = new Set([tab, ...others])
    for (const one of this.tabs) if (one.file && group?.has(toRaw(one.file))) affected.add(one)
    const keys = new Set([...affected].map((holder) => this.fileKey(holder)))
    for (const member of group ?? []) keys.add(member)
    for (const key of keys) {
      const settled = this.settled.get(key) ?? new Set<string>()
      for (const id of gone) settled.add(id)
      this.settled.set(key, settled)
    }
    if (!provisional) {
      const known = new Set(
        tab.withdrawals.value
          .filter((entry) => entry.settled || entry.delivered)
          .map(({ id }) => id)
      )
      const at = Date.now()
      const fresh = [...gone]
        .filter((id) => !known.has(id))
        .map((id) => ({ id, at, settled: true as const }))
      if (fresh.length) this.mergeWithdrawals(tab, fresh)
    }
    for (const id of gone) {
      const owners = this.owners.get(id)
      if (owners) {
        for (const owner of owners) if (affected.has(owner)) owners.delete(owner)
        if (!owners.size) this.owners.delete(id)
      }
      const transfer = this.transfers.get(id)
      if (transfer && keys.has(toRaw(transfer.file))) this.transfers.delete(id)
    }
    for (const one of affected) {
      if (!one.queued.some((q) => gone.has(q.id))) continue
      one.queued = one.queued.filter((q) => !gone.has(q.id))
      if (one !== tab && (cancelled || !others.has(one))) one.queueChanged()
    }
  }

  /** Its bubble is about to be shown in this tab, and is only in memory until the next save. */
  sent(tab: QueueHolder, message: QueuedMessage, provenanceScope: () => string): void {
    this.settle(tab, [message.id], false, true)
    this.unwritten.add({ message, sender: tab, file: tab.file, provenanceScope })
  }

  /**
   * What a save of this tab lists as waiting: its queue, and what was sent and is in no file yet.
   * An app closed before the bubble is written still has the message then, and one closed after
   * it knows by the bubble's id that the message was sent.
   */
  toSave(tab: QueueHolder): QueuedMessage[] {
    if (!this.unwritten.size) return tab.queued
    const path = tab.file?.path
    const sent = [...this.unwritten.values()]
      .filter(({ sender, file }) => {
        const at = (sender?.file ?? file)?.path
        return sender === tab || (!!path && at === path)
      })
      .map(({ message }) => message)
    return sent.length ? [...sent, ...tab.queued] : tab.queued
  }

  /** Retire only deliveries made by a tab of the conversation that was written. */
  written(tab: QueueHolder, messages: { id: string }[], file: TFile | null): Unwritten[] {
    const written: Unwritten[] = []
    if (!this.unwritten.size) return written
    const ids = new Set(messages.map(({ id }) => id))
    for (const entry of this.unwritten) {
      const source = entry.sender?.file ?? entry.file
      if (
        ids.has(entry.message.id) &&
        (entry.sender === tab || (file && source?.path === file.path))
      ) {
        this.unwritten.delete(entry)
        written.push(entry)
      }
    }
    return written
  }

  /**
   * The conversation of this tab goes on in another file. What was typed here goes with it; what
   * is another tab's stays with the first file.
   */
  part(tab: QueueHolder): void {
    const others = this.others(tab)
    if (!others.length) return
    const mine = (q: QueuedMessage) => !!q.delegationWake || this.owners.get(q.id)?.has(tab)
    tab.queued = tab.queued.filter(mine)
    tab.queueChanged()
    const gone = new Set(tab.queued.map((q) => q.id))
    for (const other of others)
      if (other.queued.some((q) => gone.has(q.id))) {
        other.queued = other.queued.filter((q) => !gone.has(q.id))
        other.queueChanged()
      }
  }

  /** The tab is closed, or begins another conversation: what it had waiting is anybody's. */
  leave(tab: QueueHolder): void {
    this.tabs.delete(tab)
    for (const [id, owners] of this.owners) {
      owners.delete(tab)
      if (!owners.size) this.owners.delete(id)
    }
    for (const entry of this.unwritten.values())
      if (entry.sender === tab) {
        entry.file = tab.file ?? entry.file
        entry.sender = null
      }
  }
}

const queues = new WeakMap<object, SharedQueue>()
const withoutApp = {}

/** One for everything opened in this app. */
export function sharedQueueOf(app: object | undefined): SharedQueue {
  const key = app ?? withoutApp
  let queue = queues.get(key)
  if (!queue) queues.set(key, (queue = new SharedQueue()))
  return queue
}
