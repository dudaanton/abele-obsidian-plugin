/**
 * Waits until the phone's system keyboard really takes input into the focused field. DOM focus
 * and the keyboard-height notification both come before the native text responder is ready, so
 * text typed at once loses its first characters. Readiness is proven, not timed: a probe
 * character is typed until it shows up in the field, then erased, and the field reads as before.
 *
 * The driver can type two ways, and one of them (XCUITest typing into the element it believes
 * has the focus) sometimes answers success while nothing arrives. `paths` lists the ways to try,
 * in order; one whose probes keep going nowhere gives way to the next, and the way that worked
 * is the answer, for the text to be typed the same way.
 *
 * Runs inside the page: `installPhoneHost` injects its source, so it uses nothing from outside.
 * `type` is the phone's own typing (through the host).
 */
export async function keyboardReady<P>(
  type: (text: string, path: P) => Promise<unknown>,
  paths: P[],
  timeoutMs = 20_000,
  // The probe is erased from the page, as a backward delete: the keys path has no Backspace,
  // and on some fields a typed one is not delivered.
  erase?: (count: number) => void,
  page: Document = document
): Promise<P> {
  erase ??= (count: number) => {
    for (let i = 0; i < count; i++) page.execCommand('delete')
  }
  const win = page.defaultView ?? window
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
  const end = Date.now() + timeoutMs
  const editable = (): HTMLElement | null => {
    const el = page.activeElement as HTMLElement | null
    return el && (el.matches('input,textarea') || el.isContentEditable) ? el : null
  }
  const plain = (el: HTMLElement) => el.matches('input,textarea')
  const read = (el: HTMLElement): string => {
    if (plain(el)) return (el as HTMLInputElement).value
    // An editor's placeholder is drawn inside the field and goes once anything is typed.
    const copy = el.cloneNode(true) as HTMLElement
    copy.querySelectorAll('.cm-placeholder,.cm-widgetBuffer').forEach((n) => n.remove())
    return copy.textContent ?? ''
  }
  const keyboard = () =>
    Math.max(
      ...[page.documentElement, page.body].map(
        (el) => parseFloat(win.getComputedStyle(el).getPropertyValue('--keyboard-height')) || 0
      ),
      win.visualViewport ? win.innerHeight - win.visualViewport.height : 0
    )
  const evidence = () =>
    JSON.stringify({
      active: page.activeElement?.tagName + '.' + (page.activeElement?.className || ''),
      keyboard: keyboard(),
      value: editable() ? read(editable()!).slice(-40) : null,
    })

  const el = editable()
  if (!el) throw new Error('No focused field to type into: ' + evidence())

  // A selection is the caller's to replace and a probe would replace it first: there the settled
  // keyboard is all the evidence there is.
  const selected = plain(el)
    ? (el as HTMLInputElement).selectionStart !== null &&
      (el as HTMLInputElement).selectionStart !== (el as HTMLInputElement).selectionEnd
    : page.getSelection()?.isCollapsed === false
  if (selected) {
    let height = -1,
      still = 0
    for (const shown = Date.now() + timeoutMs / 2; Date.now() < shown; await wait(100)) {
      const now = page.activeElement === el ? keyboard() : 0
      still = now > 1 && now === height ? still + 1 : 0
      height = now
      if (still >= 3) break
    }
    if (page.activeElement !== el) throw new Error('The field lost focus: ' + evidence())
    return paths[0]
  }
  // A contenteditable can have the native keyboard while its page still reports zero height.
  // The driver checks the real keyboard; delivered probes prove readiness without consuming
  // half the input deadline on an unrelated geometry notification.
  const before = read(el)
  const until = async (done: () => boolean, stop: number) => {
    while (Date.now() < stop) {
      if (done()) return true
      await wait(50)
    }
    return done()
  }

  // One probe can get through while the next text still loses its start: two in a row must.
  let sent = 0,
    delivered = 0,
    lost = 0,
    at = 0
  while (delivered < 2) {
    if (page.activeElement !== el) throw new Error('The field lost focus: ' + evidence())
    if (Date.now() >= end)
      throw new Error(`The keyboard took no input in ${timeoutMs} ms: ` + evidence())
    // Three lost in a row on one way: the next way, while there is one.
    if (lost >= 3 && at < paths.length - 1) {
      at++
      lost = 0
    }
    const was = read(el)
    const started = Date.now()
    await type('x', paths[at])
    sent++
    const arrived = await until(() => read(el) !== was, Math.min(end, Date.now() + 1500))
    console.debug('[phone-keyboard-probe]', {
      path: paths[at],
      probe: sent,
      arrived,
      elapsed: Date.now() - started,
      remaining: end - Date.now(),
      evidence: evidence(),
    })
    delivered = arrived ? delivered + 1 : 0
    lost = arrived ? 0 : lost + 1
  }
  // A probe sent earlier may still be on its way: read until two readings agree.
  let last = read(el)
  await until(
    () => {
      const now = read(el)
      const same = now === last
      last = now
      return same
    },
    Math.min(end, Date.now() + 1000)
  )
  const extra = read(el).length - before.length
  if (extra < 1 || extra > sent)
    throw new Error(`The probe changed the field unexpectedly (sent ${sent}): ` + evidence())
  erase(extra)
  // Restoration has its own existing five-second window, even if delivery used its full budget.
  // DOM deletion is visible before the native responder has applied the edit. Require a
  // quiet restored field, otherwise queued probe edits can consume the start of real text.
  let restoredAt = Date.now()
  if (
    !(await until(() => {
      if (page.activeElement !== el || read(el) !== before) {
        restoredAt = Date.now()
        return false
      }
      return Date.now() - restoredAt >= 300
    }, Date.now() + 5000))
  )
    throw new Error('The probe could not be erased: ' + evidence())
  return paths[at]
}

/** Send one character and require its echo before handing the rest to native typing. */
export async function typeWithEcho(
  text: string,
  type: (part: string) => Promise<unknown>,
  timeoutMs = 2000,
  page: Document = document
): Promise<unknown> {
  if (!text || text === '\b' || text === '\n') return type(text)
  const el = page.activeElement as HTMLElement | null
  if (!el || !(el.matches('input,textarea') || el.isContentEditable))
    throw new Error('No focused field for first-character echo')
  const read = () =>
    el.matches('input,textarea') ? (el as HTMLInputElement).value : (el.textContent ?? '')
  const before = read()
  const [first] = text
  const rest = text.slice(first.length)
  const selection = el.matches('input,textarea')
    ? [(el as HTMLInputElement).selectionStart, (el as HTMLInputElement).selectionEnd]
    : null
  let echoed = false
  const onInput = (event: Event) => {
    const input = event as InputEvent
    if (input.data === first || (input.data == null && input.inputType?.startsWith('insert')))
      echoed = true
  }
  el.addEventListener('input', onInput, true)
  try {
    await type(first)
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      if (page.activeElement !== el) throw new Error('Field lost focus before first-character echo')
      const replacedSelection =
        selection &&
        selection[0] !== selection[1] &&
        (el as HTMLInputElement).selectionStart === (el as HTMLInputElement).selectionEnd
      if (read() !== before || echoed || replacedSelection) return rest ? type(rest) : undefined
      await new Promise((resolve) => setTimeout(resolve, 25))
    }
  } finally {
    el.removeEventListener('input', onInput, true)
  }
  throw new Error(
    `The first character did not echo: ${JSON.stringify({ character: first, before: before.slice(-40), after: read().slice(-40) })}`
  )
}
