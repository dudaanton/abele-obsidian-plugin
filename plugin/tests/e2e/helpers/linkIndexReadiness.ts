type Note = { path: string }
interface IndexHost {
  workspace: { layoutReady: boolean }
  vault: { getMarkdownFiles(): Note[] }
  metadataCache: {
    initialized: boolean
    resolvedLinks: Record<string, unknown>
    linkResolverQueue?: {
      items?: { length?: number; size?: number }
      runnable?: { running?: boolean }
    }
    inProgressTaskCount?: number
    getFileCache?(file: Note): unknown
    computeFileMetadataAsync?(file: Note): unknown
    queueFileForLinkResolution?(file: Note): void
  }
}

/** Serialized into the host. A drained queue can still leave a note without a link entry. */
export function linkIndexReadiness(app: IndexHost, repair: boolean) {
  const m = app.metadataCache
  const queue = m.linkResolverQueue
  const pending = queue?.items?.size ?? queue?.items?.length ?? 0
  const running = !!queue?.runnable?.running
  const initialized = !!app.workspace.layoutReady && !!m.initialized
  const files = app.vault.getMarkdownFiles()
  const missing = files.filter((file) => !Object.hasOwn(m.resolvedLinks, file.path))
  const idle = initialized && !pending && !running && !m.inProgressTaskCount
  if (repair && idle) {
    for (const file of missing) {
      if (m.getFileCache?.(file)) m.queueFileForLinkResolution?.(file)
      else m.computeFileMetadataAsync?.(file)
    }
  }
  return {
    ready: idle && !missing.length,
    initialized,
    pending,
    running,
    missing: missing.length,
    idle,
  }
}
