import { Platform } from 'obsidian'
import { t } from '@/i18n'
import type { PathTarget } from '@/node/NodePathModel'
import { GlobalStore } from '@/stores/GlobalStore'
import type { DebuggerBinding } from './DebuggerBinding'
import type { DebuggerService } from './DebuggerService'

type SourceMapping = {
  path: string
  aliases?: Set<string>
  debugSessionId: string
  incarnation: string
  folder?: PathTarget
}

export interface DebugSourceReveal {
  registrationId: string
  conversationId: string
  sourceId: string
  path: string
  line: number
}
/** A session's place among the bindings and the source maps. */
export const sourceKey = (registrationId: string, conversationId: string) =>
  JSON.stringify([registrationId, conversationId])

type SourceSessions = Pick<
  DebuggerService,
  'sourceRevision' | 'fileBinding' | 'folderBinding' | 'forSource' | 'folder'
>

/** Which file each source id of a session is, and the way from a stop to its line in a tab. */
export class DebugSources {
  readonly sources = new Map<string, Map<string, SourceMapping>>()
  private readonly revealers = new Set<(request: DebugSourceReveal) => boolean>()
  constructor(private readonly service: SourceSessions) {}
  /** What this conversation's sessions named, past ones too: match the session and incarnation. */
  of(binding: DebuggerBinding) {
    return this.sources.get(sourceKey(binding.registrationId, binding.conversationId))
  }
  clear() {
    this.sources.clear()
    this.revealers.clear()
  }
  takenFiles(binding: DebuggerBinding): string[] {
    return [...(this.of(binding)?.values() ?? [])]
      .filter(
        (m) =>
          m.debugSessionId === binding.sessionId &&
          m.incarnation === binding.controller.snapshot?.incarnation
      )
      .map((m) => m.path)
  }
  registerRevealer(reveal: (request: DebugSourceReveal) => boolean) {
    this.revealers.add(reveal)
    return () => this.revealers.delete(reveal)
  }
  registerSource(
    registrationId: string,
    conversationId: string,
    sourceId: string,
    path: string,
    debugSessionId: string,
    incarnation: string,
    /** The folder the file is in, for a file the program took when it started. */
    folder?: PathTarget,
    alias = path
  ) {
    const key = sourceKey(registrationId, conversationId)
    const sources = this.sources.get(key) ?? new Map<string, SourceMapping>()
    const known = sources.get(sourceId)
    // A tab showing a file the program took leaves its mapping when it closes or moves on.
    if (known && known.debugSessionId === debugSessionId && known.incarnation === incarnation) {
      if (folder) known.folder = folder
      known.aliases ??= new Set()
      known.aliases.add(path)
      known.aliases.add(alias)
      return () => {}
    }
    const mapping: SourceMapping = {
      path,
      aliases: new Set([alias]),
      debugSessionId,
      incarnation,
      ...(folder ? { folder } : {}),
    }
    sources.set(sourceId, mapping)
    this.sources.set(key, sources)
    ++this.service.sourceRevision.value
    const binding = this.service.forSource(registrationId, conversationId)
    if (binding) this.syncSources(binding)
    return () => {
      if (sources.get(sourceId) === mapping) sources.delete(sourceId)
    }
  }
  /** The session mapping for a file a node file tab shows, when a live program took that file of
   * that folder: the tab shows its margin however it came to show the file. */
  debugFor(target: PathTarget | null | undefined, path: string, sessionBinding?: DebuggerBinding) {
    if (!target) return undefined
    let owner = sessionBinding
    if (!owner) {
      try {
        owner = this.service.fileBinding(target, path)
      } catch {
        owner = this.service.folderBinding(target)
      }
    }
    for (const [key, sources] of this.sources) {
      const [registrationId, conversationId] = JSON.parse(key) as [string, string]
      if (registrationId !== target.registrationId) continue
      const binding = this.service.forSource(registrationId, conversationId)
      // A file draws its owning process's margin; a shared source uses the explicit UI selection.
      if (binding && this.service.folder(binding) && binding !== owner) continue
      for (const [sourceId, m] of sources)
        if (
          (m.path === path || m.aliases?.has(path)) &&
          m.folder &&
          m.folder.kind === target.kind &&
          m.folder.id === target.id &&
          m.debugSessionId === binding?.sessionId &&
          m.incarnation === binding.controller.snapshot?.incarnation
        )
          return {
            conversationId,
            sourceId,
            debugSessionId: m.debugSessionId,
            incarnation: m.incarnation,
          }
    }
    return undefined
  }
  syncSources(binding: DebuggerBinding) {
    for (const [id, mapping] of this.of(binding) ?? []) {
      if (
        mapping.debugSessionId === binding.sessionId &&
        mapping.incarnation === binding.controller.snapshot?.incarnation
      )
        binding.controller.registerSource(id, mapping.path)
    }
  }
  /** The source a file of this session is known by, from the node file tab that opened it. */
  sourceFor(binding: DebuggerBinding, file: string) {
    const sources = this.of(binding)
    return [...(sources ?? [])].find(
      ([id, mapping]) =>
        mapping.debugSessionId === binding.sessionId &&
        mapping.incarnation === binding.controller.snapshot?.incarnation &&
        (id === file || mapping.path === file || mapping.aliases?.has(file))
    )?.[0]
  }
  reveal(binding: DebuggerBinding, file: string, line: number, keepControls = false) {
    console.debug('[debugger] Reveal source', file, line)
    let sources = this.of(binding)
    let source = [...(sources ?? [])].find(
      ([id, mapping]) =>
        mapping.debugSessionId === binding.sessionId &&
        mapping.incarnation === binding.controller.snapshot?.incarnation &&
        (id === file || mapping.path === file)
    )
    if (!source) {
      const mapped = binding.controller.mappedSource(file)
      const folder = this.service.folder(binding)
      const sessionId = binding.sessionId
      const snapshot = binding.controller.snapshot
      const prefix = folder?.location ? `${folder.location.path.replace(/\/+$/, '')}/` : undefined
      const path =
        mapped &&
        (prefix && mapped[1].startsWith(prefix) ? mapped[1].slice(prefix.length) : mapped[1])
      if (
        mapped &&
        folder &&
        sessionId &&
        snapshot &&
        path &&
        !/^(?:\/|[a-z]+:)|(?:^|\/)\.\.(?:\/|$)/i.test(path)
      ) {
        this.registerSource(
          binding.registrationId,
          binding.conversationId,
          mapped[0],
          path,
          sessionId,
          snapshot.incarnation,
          folder
        )
        sources = this.of(binding)
        const mapping = sources?.get(mapped[0])
        if (mapping) source = [mapped[0], mapping]
      }
    }
    if (!source) {
      binding.controller.error = t('debug.frameSourceUnavailable')
      ++binding.revision.value
      return
    }
    if (binding.controller.error === t('debug.frameSourceUnavailable')) {
      binding.controller.error = ''
      ++binding.revision.value
    }
    for (const reveal of this.revealers)
      if (
        reveal({
          registrationId: binding.registrationId,
          conversationId: binding.conversationId,
          sourceId: source[0],
          path: source[1].path,
          line,
        })
      )
        return
    // A file the program took and no tab shows: open it at the line, as the stop's place.
    if (source[1].folder) {
      const folder = source[1].folder
      void import('@/node/nodePathNavigation')
        .then(async ({ openNodePathTab, closeNodePathDrawers }) => {
          await openNodePathTab(
            GlobalStore.getInstance().app.workspace,
            {
              kind: 'file',
              target: folder,
              path: source[1].path,
              debug: {
                conversationId: binding.conversationId,
                sourceId: source[0],
                debugSessionId: source[1].debugSessionId,
                incarnation: source[1].incarnation,
                line,
              },
            },
            Platform.isMobile
          )
          if (keepControls) {
            const { revealSidebarView } = await import('@/views/revealSidebarView')
            await revealSidebarView(GlobalStore.getInstance().app, 'abele-debug-view')
          } else closeNodePathDrawers(GlobalStore.getInstance().app.workspace, Platform.isMobile)
        })
        .catch((e) => console.debug('[debugger] Source not opened', e))
      return
    }
    binding.controller.error = 'Open the node file tab to reveal this source'
    ++binding.revision.value
  }
}
