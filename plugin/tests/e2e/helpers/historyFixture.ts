/** Serialized into the page; publish each native write before starting the next one. */
export async function createHistoryFixture(
  app: {
    vault: {
      getAbstractFileByPath(path: string): { path: string } | null
      create(path: string, content: string): Promise<{ path: string }>
    }
    metadataCache: { getFileCache(file: { path: string }): { frontmatter?: unknown } | null }
  },
  files: Record<string, string>
): Promise<void> {
  // Keep the former aggregate metadata allowance across all publication waits.
  let publicationWaitMs = 0
  for (const [path, content] of Object.entries(files)) {
    if (!app.vault.getAbstractFileByPath(path)) await app.vault.create(path, content)
    const started = Date.now()
    let observed: unknown
    for (;;) {
      const file = app.vault.getAbstractFileByPath(path)
      const cache = file && app.metadataCache.getFileCache(file)
      observed = { path, exists: !!file, cache: !!cache, frontmatter: !!cache?.frontmatter }
      if (file && (!path.endsWith('.md') || cache?.frontmatter)) break
      if (publicationWaitMs + Date.now() - started >= 30_000)
        throw new Error('History fixture publication did not complete: ' + JSON.stringify(observed))
      await new Promise<void>((resolve) => setTimeout(resolve, 50))
    }
    publicationWaitMs += Date.now() - started
  }
}
