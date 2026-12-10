/** Resolve live editor DOM on every frame: cursor updates can replace an embed. */
export async function tapDrawingPhoneTarget(
  resolve: () => Element | null | undefined,
  send: (x: number, y: number) => Promise<unknown>,
  pause: (ms: number) => Promise<void>
): Promise<void> {
  let previous: Element | null | undefined
  let geometry = ''
  let stable = 0
  for (let frame = 0; frame < 100; frame++) {
    const target = resolve()
    const rect = target?.getBoundingClientRect()
    const next = rect ? JSON.stringify([rect.left, rect.top, rect.width, rect.height]) : ''
    stable = target && target === previous && next === geometry ? stable + 1 : 0
    previous = target
    geometry = next
    if (rect && rect.width > 0 && rect.height > 0 && stable >= 3) {
      await send(rect.left + rect.width / 2, rect.top + rect.height / 2)
      return
    }
    await pause(100)
  }
  throw new Error('Drawing phone target did not settle')
}
