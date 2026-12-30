/** Host sheets also animate through inline transforms, outside the Web Animations API. */
export function modalIsMoving(modal: HTMLElement): boolean {
  const container = modal.closest<HTMLElement>('.modal-container')
  return [modal, container].some((element) => {
    if (!element) return false
    const transform = element.style.transform
    if (transform && transform !== 'none') return true
    return element
      .getAnimations()
      .some(
        (animation) =>
          animation.effect?.getTiming().iterations !== Infinity &&
          (animation.pending || animation.playState === 'running')
      )
  })
}

/** A suspended WebView can stop delivering frames before the geometry loop checks its clock. */
export function modalFrame(deadline: number, win: Window = window): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => {
        win.cancelAnimationFrame(frame)
        reject(new Error('Modal animation frame did not arrive before the geometry deadline'))
        // A second past the deadline: while frames still come, the caller names what did not settle.
      },
      Math.max(0, deadline - Date.now()) + 1000
    )
    const frame = win.requestAnimationFrame(() => {
      clearTimeout(timer)
      resolve()
    })
  })
}

export async function modalReady(modal: HTMLElement): Promise<void> {
  const deadline = Date.now() + 5000
  let previous = '',
    stable = 0
  do {
    await modalFrame(deadline, modal.ownerDocument.defaultView ?? window)
    const r = modal.getBoundingClientRect()
    const geometry = JSON.stringify([r.left, r.top, r.width, r.height])
    stable = !modalIsMoving(modal) && geometry === previous ? stable + 1 : 0
    if (stable >= 3 && modal.isConnected) return
    previous = geometry
  } while (Date.now() < deadline)
  throw Error('Modal geometry did not settle: ' + modal.outerHTML.slice(0, 500))
}

/** Find the modal opened by this action, ignoring sheets still closing from an earlier action. */
export function newModal(previous: Element[], root: ParentNode = document): HTMLElement | null {
  return (
    [...root.querySelectorAll<HTMLElement>('.modal')].find((modal) => !previous.includes(modal)) ??
    null
  )
}

/** Read layout and host transforms together when measuring a sheet's visible bounds. */
export async function modalBounds(modal: HTMLElement): Promise<DOMRect> {
  await modalReady(modal)
  return modal.getBoundingClientRect()
}

export async function modalDetached(container: HTMLElement | null): Promise<void> {
  const deadline = Date.now() + 5000
  while (container?.isConnected) {
    if (Date.now() > deadline) throw Error('Modal backdrop did not detach')
    await modalFrame(deadline, container.ownerDocument.defaultView ?? window)
  }
}

export async function menuAction(
  menu: HTMLElement | null,
  label: string,
  registered: HTMLElement[] = []
): Promise<void> {
  if (!menu) throw Error('Menu did not open')
  if (menu.isConnected || !registered.includes(menu)) await modalReady(menu)
  const item = [...menu.querySelectorAll<HTMLElement>('.menu-item')].find(
    (element) => element.textContent?.trim() === label
  )
  if (!item) throw Error('Missing menu action: ' + label)
  item.click()
}

/** Injected into the app's document; descendants' looping status animations do not block it. */
export const modalMotion = `
  const newModal = ${newModal.toString()}
  const modalIsMoving = ${modalIsMoving.toString()}
  const modalFrame = ${modalFrame.toString()}
  const modalReady = ${modalReady.toString()}
  const modalBounds = ${modalBounds.toString()}
  const modalDetached = ${modalDetached.toString()}
  const menuAction = ${menuAction.toString()}
`
