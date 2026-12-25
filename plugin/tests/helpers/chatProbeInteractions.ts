/** Browser-only interactions shared by portable probes and DOM regression tests. */
export async function scrollBackToChatMessage(
  container: () => HTMLElement,
  messageId: string,
  wait: (ms: number) => Promise<void>
): Promise<void> {
  const find = () =>
    [...container().querySelectorAll<HTMLElement>('[data-message-id]')].find(
      (row) => row.dataset.messageId === messageId
    )
  for (let page = 0; page < 60; page++) {
    const box = container()
    const win = box.ownerDocument.defaultView!
    const message = find()
    if (message) {
      box.dispatchEvent(new win.WheelEvent('wheel', { bubbles: true, deltaY: -120 }))
      box.scrollTop += message.getBoundingClientRect().top - box.getBoundingClientRect().top - 16
      box.dispatchEvent(new win.Event('scroll'))
      await wait(100)
      return
    }
    const first = box.querySelector<HTMLElement>('[data-message-id]')?.dataset.messageId
    box.dispatchEvent(new win.WheelEvent('wheel', { bubbles: true, deltaY: -120 }))
    box.scrollTop = 0
    box.dispatchEvent(new win.Event('scroll'))
    let changed = false
    for (let poll = 0; poll < 60; poll++) {
      await wait(50)
      if (
        find() ||
        container().querySelector<HTMLElement>('[data-message-id]')?.dataset.messageId !== first
      ) {
        changed = true
        break
      }
    }
    if (!changed) throw Error('Scrolling back revealed no page before ' + messageId)
  }
  throw Error('Message was not reached by scrolling back: ' + messageId)
}

export function revealNativeMenuItem(menu: HTMLElement, item: HTMLElement): boolean {
  const doc = item.ownerDocument
  const win = doc.defaultView!
  // Only scroll the menu's own scrollports. Moving the page or an overflow:hidden box
  // would make an inaccessible item appear usable without a gesture the owner can perform.
  for (
    let parent = item.parentElement;
    parent && menu.contains(parent);
    parent = parent.parentElement
  ) {
    if (!/^(auto|scroll)$/.test(win.getComputedStyle(parent).overflowY)) continue
    const row = item.getBoundingClientRect(),
      box = parent.getBoundingClientRect()
    if (row.bottom > box.bottom) parent.scrollTop += row.bottom - box.bottom
    else if (row.top < box.top) parent.scrollTop -= box.top - row.top
  }
  const box = item.getBoundingClientRect()
  const pixel = 1 / (win.devicePixelRatio || 1)
  const clipped = (start: number, end: number, low: number, high: number) =>
    low - start >= pixel || end - high >= pixel
  if (
    !box.width ||
    !box.height ||
    clipped(box.left, box.right, 0, win.innerWidth) ||
    clipped(box.top, box.bottom, 0, win.innerHeight)
  )
    return false
  for (
    let parent = item.parentElement;
    parent && menu.contains(parent);
    parent = parent.parentElement
  ) {
    const style = win.getComputedStyle(parent),
      clip = parent.getBoundingClientRect()
    if (
      /^(auto|scroll|hidden|clip)$/.test(style.overflowY) &&
      clipped(box.top, box.bottom, clip.top, clip.bottom)
    )
      return false
    if (
      /^(auto|scroll|hidden|clip)$/.test(style.overflowX) &&
      clipped(box.left, box.right, clip.left, clip.right)
    )
      return false
  }
  const hit = doc.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
  return !!hit && item.contains(hit)
}

export async function waitForUiMatch<T>(
  find: () => T,
  wait: (ms: number) => Promise<void>,
  ms: number
): Promise<T | false> {
  const deadline = Date.now() + ms
  while (Date.now() < deadline) {
    const match = find()
    if (match) return match
    await wait(100)
  }
  return false
}

export function expandFirstOutlineQuestion(root: ParentNode): void {
  const question = root.querySelector<HTMLElement>('[data-question]')
  if (question?.classList.contains('is-collapsed'))
    question.querySelector<HTMLElement>(':scope > .tree-item-self > .collapse-icon')?.click()
}

export async function openChatSetup(
  chat: HTMLElement,
  until: (find: () => unknown, ms: number) => Promise<unknown>
): Promise<boolean> {
  const more = chat.querySelector<HTMLButtonElement>('[aria-label="More chat actions"]')
  if (!more) throw new Error('No chat header overflow action')
  more.click()
  const find = () =>
    [...chat.ownerDocument.querySelectorAll<HTMLElement>('.menu-item')].find(
      (item) =>
        (item.querySelector('.menu-item-title')?.textContent ?? item.textContent)?.trim() ===
        'Access, tools and chat settings'
    )
  if (!(await until(find, 3000))) throw new Error('No chat setup menu action')
  const action = find()
  if (!action) throw new Error('Chat setup menu action disappeared')
  action.click()
  return true
}

export function dismissNativeDialog(root: HTMLElement): void {
  const doc = root.ownerDocument
  const win = doc.defaultView!
  const event = new win.KeyboardEvent('keydown', {
    key: 'Escape',
    code: 'Escape',
    bubbles: true,
    cancelable: true,
  })
  Object.defineProperty(event, 'keyCode', { value: 27 })
  doc.body.dispatchEvent(event)
}
