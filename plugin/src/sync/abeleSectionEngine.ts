import { SECTIONS, isDeviceOnly } from '@/transfer/entries'
import { canonicalJson } from '@/helpers/canonicalJson'
import type { AbeleSettings } from '@/services/settingsShape'
import { withUnsaid } from '@/services/settingsCarry'
import type { SectionId } from '@/transfer/types'
import type { KeptSection } from './abeleSections'
import { githubSettingsFrom } from '@/github/settings'
import { projectLegacy } from '@/github/connections'

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T
const sections = SECTIONS.filter((section) => section.id !== 'sync' && !isDeviceOnly(section.id))
type Values = Partial<Record<SectionId, unknown>>
interface LocalSections {
  v: 1
  chosen: SectionId[]
  local: Values
  remote: Values
  /** Last incoming snapshot; never gates retention of a displaced local value. */
  base: Values
  kept: (KeptSection & { value: unknown })[]
  sender?: string
  pending?: Values
}
export interface SectionStorage {
  read(): unknown
  write(value: unknown): void
}

/** Section ownership comes from Transfer; local choices and recovery values never enter data.json. */
export class SectionSettings {
  readonly ids = sections.map((section) => section.id)
  private state: LocalSections
  private restoring = new Map<SectionId, object>()
  constructor(
    private readonly storage: SectionStorage,
    private readonly deviceName = 'Another device'
  ) {
    const saved = storage.read() as LocalSections | null
    if (
      saved?.v === 1 &&
      Array.isArray(saved.chosen) &&
      saved.local &&
      saved.remote &&
      saved.base &&
      Array.isArray(saved.kept)
    ) {
      this.state = clone(saved)
      this.state.chosen = this.state.chosen.filter((id) => this.ids.includes(id))
    } else {
      if (saved !== null && saved !== undefined)
        throw new Error('Device settings section policy is unreadable; shared settings were kept')
      this.state = { v: 1, chosen: [...this.ids], local: {}, remote: {}, base: {}, kept: [] }
    }
  }
  get chosen(): ReadonlySet<SectionId> {
    return new Set(this.state.chosen)
  }
  get kept(): KeptSection[] {
    return [
      ...new Map(
        this.state.kept.map(({ id, from, at, choice }) => [id, { id, from, at, choice }])
      ).values(),
    ]
  }
  private values(settings: AbeleSettings): Values {
    return Object.fromEntries(
      sections.map((section) => [section.id, clone(section.read(settings))])
    )
  }
  private put(settings: AbeleSettings, values: Values, ids: readonly SectionId[]): AbeleSettings {
    const next = clone(settings)
    for (const section of sections) {
      if (!ids.includes(section.id) || !Object.hasOwn(values, section.id)) continue
      // Each section's writer owns exactly the same keys as Transfer, including empty lists.
      const value = clone(values[section.id])
      if (section.kind === 'list') section.write(next, value as ReturnType<typeof section.read>)
      else {
        section.clear?.(next)
        section.write(next, value as Record<string, unknown>)
      }
    }
    if (ids.includes('github-connections') && next.github)
      next.github = projectLegacy(githubSettingsFrom(next.github))
    return next
  }
  private save(): void {
    this.storage.write(clone(this.state))
  }
  private keep(id: SectionId, value: unknown, from: string, choice = false): void {
    this.state.kept.push({ id, value: clone(value), from, at: Date.now(), choice })
  }
  /**
   * A file that arrived, with the settings its sender did not know as this device has them — the
   * settings in memory, or at startup what it had when it last ran. A section this device keeps
   * to itself is completed from the shared version, so its own values never reach the file.
   */
  complete(incoming: AbeleSettings, mine?: AbeleSettings): AbeleSettings {
    const own = this.put(mine ?? ({} as AbeleSettings), mine ? {} : this.state.local, this.ids)
    const off = this.ids.filter((id) => !this.chosen.has(id))
    const known = this.put(own, this.state.remote, off)
    return withUnsaid(
      incoming as unknown as Record<string, unknown>,
      known as unknown as Record<string, unknown>
    ) as unknown as AbeleSettings
  }
  receive(incoming: AbeleSettings, mine?: AbeleSettings, from = 'Another device'): AbeleSettings {
    const remote = this.values(incoming)
    const local = mine ? this.values(mine) : this.state.local
    // An unchanged shared section cannot supersede a durable local edit, including after
    // restart. The last incoming baseline may predate our own completed settings writes.
    const ownIds = this.ids.filter(
      (id) =>
        !this.chosen.has(id) ||
        (Object.hasOwn(this.state.remote, id) &&
          canonicalJson(remote[id]) === canonicalJson(this.state.remote[id]))
    )
    for (const id of this.ids) {
      if (
        !ownIds.includes(id) &&
        Object.hasOwn(local, id) &&
        canonicalJson(remote[id]) !== canonicalJson(local[id])
      )
        this.keep(id, local[id], from)
    }
    const sender = (incoming as unknown as { _abeleSectionDevice?: unknown })._abeleSectionDevice
    this.state.sender = typeof sender === 'string' ? sender.slice(0, 200) : undefined
    this.state.remote = remote
    for (const id of Object.keys(this.state.pending ?? {}) as SectionId[])
      if (!ownIds.includes(id)) delete this.state.pending[id]
    this.state.base = clone(remote)
    const applied = this.put(incoming, local, ownIds)
    this.state.local = this.values(applied)
    this.save() // Recovery is durable before the incoming version can replace memory.
    return applied
  }
  project(mine: AbeleSettings): AbeleSettings {
    this.state.local = this.values(mine)
    for (const id of Object.keys(this.state.pending ?? {}) as SectionId[])
      this.state.pending[id] = clone(this.state.local[id])
    const off = this.ids.filter((id) => !this.chosen.has(id))
    this.save() // A crash after the wire write still has the device's unticked settings.
    const projected = this.put(mine, this.state.remote, off)
    const changed = this.ids.some(
      (id) =>
        this.chosen.has(id) &&
        canonicalJson(this.state.local[id]) !== canonicalJson(this.state.remote[id])
    )
    const sender = changed ? this.deviceName : this.state.sender
    if (sender) (projected as unknown as Record<string, unknown>)._abeleSectionDevice = sender
    return projected
  }
  /** Only a completed write (or an equal file) advances the shared projection. */
  written(wire: AbeleSettings): void {
    this.state.remote = this.values(wire)
    this.state.sender = (wire as unknown as { _abeleSectionDevice?: string })._abeleSectionDevice
    for (const id of Object.keys(this.state.pending ?? {}) as SectionId[])
      if (canonicalJson(this.state.pending[id]) === canonicalJson(this.state.remote[id]))
        delete this.state.pending[id]
    this.save()
  }
  differs(id: SectionId, mine: AbeleSettings): boolean {
    return (
      Object.hasOwn(this.state.remote, id) &&
      canonicalJson(this.values(mine)[id]) !== canonicalJson(this.state.remote[id])
    )
  }
  choose(
    id: SectionId,
    on: boolean,
    mine: AbeleSettings,
    take?: 'vault' | 'device'
  ): AbeleSettings {
    if (!this.ids.includes(id)) throw new Error('This section cannot be synced')
    const different = on && !this.chosen.has(id) && this.differs(id, mine)
    if (different && !take) throw new Error('Choose which section version to keep')
    let next = mine
    if (different) {
      const own = this.values(mine)[id]
      this.keep(
        id,
        take === 'vault' ? own : this.state.remote[id],
        take === 'device' ? this.deviceName : (this.state.sender ?? 'Another device'),
        true
      )
      if (take === 'vault') next = this.put(mine, this.state.remote, [id])
    }
    this.state.local = this.values(next)
    if (different) (this.state.pending ??= {})[id] = clone(this.state.local[id])
    if (!on && this.state.pending) delete this.state.pending[id]
    const chosen = new Set(this.state.chosen)
    if (on) chosen.add(id)
    else chosen.delete(id)
    this.state.chosen = [...chosen]
    this.save()
    return next
  }
  restore(id: SectionId, mine: AbeleSettings): AbeleSettings {
    const kept = this.state.kept.findLast((item) => item.id === id)
    if (!kept) throw new Error('No retained version of this section')
    const next = this.put(mine, { [id]: kept.value }, [id])
    this.state.local = this.values(next)
    ;(this.state.pending ??= {})[id] = clone(this.state.local[id])
    this.restoring.set(id, kept)
    if (!this.state.chosen.includes(id)) this.state.chosen.push(id)
    // Kept until a successful settings save; repeating Restore is safe after an interrupted save.
    this.save()
    return next
  }
  restored(id: SectionId): void {
    const restored = this.restoring.get(id)
    if (!restored) return
    this.state.kept = this.state.kept.filter((item) => item !== restored)
    this.restoring.delete(id)
    this.save()
  }
}
