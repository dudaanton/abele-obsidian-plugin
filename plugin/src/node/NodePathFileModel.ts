import { uiField, uiErrorMessage, uiMessage } from '@/i18n/streamBErrors'
import { markRaw, ref, shallowRef, watch } from 'vue'
import type { NodePathModel } from './NodePathModel'
import {
  pathTargetKey,
  type PathDocument,
  type PathFileStage,
  type PathTarget,
} from './NodePathPort'

/** One replaceable file leaf owns its target, stage and request lifetime. */
export class NodePathFileModel {
  readonly markdownMode = ref<'preview' | 'code'>()
  readonly document = shallowRef<PathDocument>()
  readonly mode = ref<'diff' | 'file'>('diff')
  readonly busy = ref(false)
  readonly error = ref('')
  private generation = 0
  private stage?: PathFileStage
  private requested?: { path: string; stage?: PathFileStage }
  private busyRetry?: number
  get requestedPath(): string | undefined {
    return this.requested?.path
  }
  private stopRefresh: () => void
  private stopTarget?: () => void
  private disposed = false
  private watchVersion = -1
  constructor(
    readonly pathModel: NodePathModel,
    readonly target: PathTarget
  ) {
    this.target = Object.freeze({ ...target })
    markRaw(this)
    this.watchTarget()
    this.stopRefresh = watch(
      () => pathModel.fileRefresh?.value,
      (next, previous) => {
        const doc = this.document.value
        if (!doc) return
        const version = (values: Readonly<Record<string, number>> | undefined) =>
          pathModel.fileVersion?.(this.target, doc.path, values ?? {}) ??
          values?.[pathTargetKey(this.target)] ??
          0
        if (version(next) === version(previous)) return
        this.watchTarget()
        if (doc.revision?.kind === 'commit' || typeof this.stage === 'object') return
        void this.open(doc.path, this.stage, false, true).catch(() => {})
      }
    )
  }
  private watchTarget(): void {
    if (!this.pathModel.watchFileTarget) return
    const version = this.pathModel.fileWatchVersion(this.target)
    if (version === this.watchVersion) return
    this.watchVersion = version
    this.stopTarget?.()
    void this.pathModel
      .watchFileTarget(this.target)
      .then((stop) => {
        if (this.disposed || this.watchVersion !== version) stop()
        else this.stopTarget = stop
      })
      .catch((error: unknown) => {
        if (this.disposed || this.watchVersion !== version) return
        this.watchVersion = -1
        uiField(this.error, 'value', uiErrorMessage(error))
      })
  }
  async refresh(): Promise<void> {
    const request = this.requested
    if (request) await this.open(request.path, request.stage, true, true)
  }
  async open(
    path: string,
    stage?: PathFileStage,
    fresh = false,
    preserveMode = false
  ): Promise<void> {
    const generation = ++this.generation
    window.clearTimeout(this.busyRetry)
    this.requested = { path, stage }
    this.busy.value = true
    try {
      const file = await this.pathModel.openFile(
        this.target,
        path,
        stage,
        undefined,
        () => generation === this.generation,
        fresh
      )
      if (generation !== this.generation) return
      this.document.value = file
      this.stage = stage
      this.mode.value =
        preserveMode && this.mode.value === 'file' ? 'file' : file.change ? 'diff' : 'file'
      uiField(this.error, 'value', uiErrorMessage(''))
    } catch (error) {
      if (generation === this.generation) {
        uiField(
          this.error,
          'value',
          error instanceof Error ? uiErrorMessage(error) : uiMessage('streamBError.2bf254e296')
        )
        if (
          error instanceof Error &&
          (('code' in error && error.code === 'resource_busy') ||
            /\bresource_busy\b/.test(error.message))
        )
          this.busyRetry = window.setTimeout(() => {
            if (
              !this.disposed &&
              generation === this.generation &&
              this.pathModel.online?.value !== false
            )
              void this.refresh().catch((error) =>
                console.debug('[node] Busy file retry pending', error)
              )
          }, 2000)
      }
      throw error
    } finally {
      if (generation === this.generation) this.busy.value = false
    }
  }
  async step(by: 1 | -1): Promise<void> {
    const list = this.pathModel.inspections.value[pathTargetKey(this.target)]?.changes ?? []
    const at = list.findIndex((c) => c.path === this.document.value?.path)
    const next = list[(at + by + list.length) % list.length]
    if (next) await this.open(next.path, this.stage)
  }
  destroy(): void {
    this.disposed = true
    window.clearTimeout(this.busyRetry)
    this.stopTarget?.()
    this.stopRefresh()
    ++this.generation
  }
}
