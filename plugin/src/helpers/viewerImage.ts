export interface ViewerImage {
  url: string
  alt: string
  type: 'local' | 'remote' | 'node'
  path: string
  description?: string
  /** Distinguishes equal paths belonging to different resource scopes. */
  key?: string
  /** Validated bytes from a resource adapter; read only while this picture is selected. */
  load?: () => Promise<Blob>
  /** Resolve a local streaming URL only while this item is selected. */
  resolveUrl?: () => Promise<string>
}

/** Use the same identity the browser puts in an image's src, including URL escaping. */
export function remoteViewerImage(address: string): ViewerImage | null {
  try {
    const url = new URL(address)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    return { url: url.href, path: url.href, alt: '', type: 'remote' }
  } catch {
    return null
  }
}
