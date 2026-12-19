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
}
