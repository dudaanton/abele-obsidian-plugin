import { shallowRef } from 'vue'
import type { PathTarget } from '@/node/NodePathModel'
import type { DebuggerBinding } from './DebuggerBinding'
import type { DebuggerService } from './DebuggerService'
import { folderKey } from './owner'

export interface PendingPoint {
  id: string
  enabled: boolean
  condition?: string
  hitCondition?: string
  record?: { take: string[]; note?: string }
}

type PendingSessions = Pick<DebuggerService, 'admitFile' | 'debugFor' | 'fileBinding'>

/** Points put on a file before any session has it; each is set once a session takes the file. */
export class PendingPoints {
  readonly pendingRevision = shallowRef(0)
  private readonly pendingPoints = new Map<
    string,
    { target: PathTarget; path: string; lines: Map<number, PendingPoint> }
  >()
  constructor(private readonly service: PendingSessions) {}
  private pendingKey(target: PathTarget, path: string) {
    return JSON.stringify([folderKey(target), path])
  }
  pendingBreakpoints(target: PathTarget, path: string): number[] {
    void this.pendingRevision.value
    return [...(this.pendingPoints.get(this.pendingKey(target, path))?.lines.keys() ?? [])]
  }
  pendingPoint(target: PathTarget, path: string, line: number) {
    void this.pendingRevision.value
    return this.pendingPoints.get(this.pendingKey(target, path))?.lines.get(line)
  }
  editPendingPoint(target: PathTarget, path: string, line: number, edit: Partial<PendingPoint>) {
    if (!Number.isSafeInteger(line) || line < 1) return
    if (!this.pendingPoint(target, path, line)) this.togglePendingBreakpoint(target, path, line)
    const points = this.pendingPoints.get(this.pendingKey(target, path))
    points.lines.set(line, { ...points.lines.get(line), ...edit })
    ++this.pendingRevision.value
  }
  togglePendingBreakpoint(target: PathTarget, path: string, line: number) {
    if (!Number.isSafeInteger(line) || line < 1) return
    const key = this.pendingKey(target, path)
    const points = this.pendingPoints.get(key) ?? { target: { ...target }, path, lines: new Map() }
    if (points.lines.has(line)) points.lines.delete(line)
    else points.lines.set(line, { id: crypto.randomUUID(), enabled: true })
    if (points.lines.size) this.pendingPoints.set(key, points)
    else this.pendingPoints.delete(key)
    ++this.pendingRevision.value
    console.debug('[debugger] Pending file breakpoints', path, [...points.lines.keys()])
  }
  /** A session of this folder is there: offer it every file with a point waiting. */
  admitPendingFiles(target: PathTarget) {
    for (const points of this.pendingPoints.values())
      if (folderKey(points.target) === folderKey(target))
        void this.service
          .admitFile(target, points.path)
          .catch((error) => console.debug('[debugger] Pending source admission failed', error))
  }
  clear() {
    this.pendingPoints.clear()
    ++this.pendingRevision.value
  }
  /** Set the points waiting in a file the session has taken. */
  async applyPendingFile(
    target: PathTarget,
    path: string,
    binding: DebuggerBinding,
    sessionBound = false
  ) {
    const mapping = this.service.debugFor(target, path, sessionBound ? binding : undefined)
    const points = this.pendingPoints.get(this.pendingKey(target, path))
    if (!mapping || !points) return
    for (const [line, point] of points.lines) {
      const { id } = point
      if (
        (!sessionBound && this.service.fileBinding(target, path) !== binding) ||
        !binding.controller.current
      )
        return
      if (point.record && !binding.trace) continue
      // Stable identity makes a retried request idempotent; never toggle an existing point off.
      const existing = binding.controller
        .knownBreakpoints()
        .some((point) => point.sourceId === mapping.sourceId && point.line === line)
      const result = existing
        ? undefined
        : point.condition || point.hitCondition || !point.enabled
          ? await binding.controller.setBreakpoint(id, mapping.sourceId, line, point.condition, {
              enabled: point.enabled,
              hit_condition: point.hitCondition,
            })
          : await binding.controller.setBreakpoint(id, mapping.sourceId, line)
      if (point.record) {
        if (!binding.trace) continue
        const saved = await binding.trace.savePoint(
          mapping.sourceId,
          line,
          {
            ...point.record,
            when: point.condition,
            enabled: point.enabled,
            hitCondition: point.hitCondition,
          },
          id
        )
        if (saved.pending) continue
      }
      if (
        (existing || (result && result.outcome === 'completed')) &&
        points.lines.get(line) === point
      ) {
        points.lines.delete(line)
        ++this.pendingRevision.value
      }
    }
    if (!points.lines.size) this.pendingPoints.delete(this.pendingKey(target, path))
  }
}
