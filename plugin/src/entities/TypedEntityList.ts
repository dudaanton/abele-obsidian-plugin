import { reactive } from 'vue'
import { GlobalStore } from '@/stores/GlobalStore'
import { acquireVaultNoteIndex } from './vaultNoteIndex'

/** An entity that says when its note gave it new figures; the list that holds it listens. */
export interface ReloadingEntity {
  onReload?: () => void
}

/** Thin entity consumer of the shared index; entities retain their own content lifecycle. */
export class TypedEntityList<T extends { load(): unknown; cleanup(): void }> {
  protected readonly items = reactive(new Map()) as Map<string, T>
  private readonly listeners = new Set<() => void>()
  private stop: (() => void) | null = null
  private release: (() => void) | null = null
  constructor(type: string, create: (path: string) => T) {
    const lease = acquireVaultNoteIndex(GlobalStore.getInstance().app, true)
    this.release = lease.release
    this.stop = lease.index.subscribeType(
      type,
      (path) => {
        if (this.items.has(path)) return
        const entity = create(path)
        ;(entity as ReloadingEntity).onReload = () => this.changed()
        entity.load()
        this.items.set(path, entity)
        this.changed()
      },
      (path) => {
        this.items.get(path)?.cleanup()
        this.items.delete(path)
        this.changed()
      }
    )
  }

  /** Told after an entry was added, removed, or has read new figures from its note. */
  onChange(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private changed(): void {
    for (const listener of [...this.listeners]) listener()
  }

  cleanup(): void {
    if (!this.release) return
    this.listeners.clear()
    this.stop?.()
    for (const entity of this.items.values()) entity.cleanup()
    this.items.clear()
    this.release()
    this.stop = null
    this.release = null
  }
}
