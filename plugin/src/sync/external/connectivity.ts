import { followViewWindow } from '@/helpers/viewDocument'

/**
 * Hears the network come and go in the window `el` is in, and follows it to another. What stops
 * it lets go of the window listened to, which by then need not be the one `el` is in.
 */
export function onConnectivity(el: HTMLElement, changed: () => void): () => void {
  return followViewWindow(el, (win) => {
    for (const name of ['online', 'offline']) win.addEventListener(name, changed)
    return () => {
      for (const name of ['online', 'offline']) win.removeEventListener(name, changed)
    }
  })
}
