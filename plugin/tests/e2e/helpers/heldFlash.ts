/**
 * What a note shows of a line it was opened at, once it has had time to move away from it: the
 * line can be on screen first and lose its place afterwards, while the note is still laid out or
 * put back where it was last read. So the first good look is not the answer; the one `hold` after
 * the flash began is, still inside the flash, which lasts two seconds and a half. A line that
 * never shows gives the last look. Safe to serialize into a page.
 */
export async function heldFlash<T>(
  look: () => T,
  flashed: (seen: T) => unknown,
  shown: (seen: T) => unknown,
  hold = 1500,
  ms = 10_000
): Promise<T> {
  const pause = (time: number) => new Promise((resolve) => setTimeout(resolve, time))
  const deadline = Date.now() + ms
  let began = 0
  for (;;) {
    try {
      const seen = look()
      if (!began && flashed(seen)) began = Date.now()
      if (shown(seen)) break
      if (Date.now() >= deadline) return seen
    } catch (error) {
      // A note just opened may not be drawn yet.
      if (Date.now() >= deadline) throw error
    }
    await pause(50)
  }
  await pause(Math.max(0, began + hold - Date.now()))
  return look()
}

export const HELD_FLASH = `const heldFlash = ${heldFlash.toString()};`
