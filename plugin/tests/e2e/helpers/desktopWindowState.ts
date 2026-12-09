type WindowState = { zoom: number; size: number[] }
type Holder = { __abeleWideWindowState?: WindowState }
type Remote = {
  getCurrentWebContents(): { getZoomFactor(): number; setZoomFactor(zoom: number): void }
  getCurrentWindow(): {
    getContentSize(): number[]
    setContentSize(width: number, height: number): void
  }
}

/** Renderer-owned recovery survives a killed test worker and runs at the next file boundary. */
export function desktopWindowState(remote: Remote, holder: Holder, action: 'save' | 'restore') {
  const saved = holder.__abeleWideWindowState
  if (action === 'restore' && !saved) {
    remote.getCurrentWebContents().setZoomFactor(1)
    return
  }
  if (action === 'save' && saved) return
  const contents = remote.getCurrentWebContents(),
    win = remote.getCurrentWindow()
  if (action === 'save') {
    holder.__abeleWideWindowState = { zoom: contents.getZoomFactor(), size: win.getContentSize() }
    return
  }
  if (!saved) return
  contents.setZoomFactor(saved.zoom)
  win.setContentSize(saved.size[0], saved.size[1])
  // Keep the recovery record if either operation failed, so the boundary can retry.
  delete holder.__abeleWideWindowState
}

export const desktopWindowStateScript = (action: 'save' | 'restore') =>
  `(${desktopWindowState.toString()})(require('@electron/remote'), window, '${action}')`
