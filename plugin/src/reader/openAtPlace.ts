/**
 * An open book taken to the place it was left at. The place may not be in the book any more — a
 * part it counted is no page of it, or another edition came under the same identifier — and then
 * the book opens about as far in as it was left.
 */
import type { View as FoliateView } from '@/vendor/foliate-js/view.js'
import type { BookPlace } from './positions'

type LeftAt = Pick<BookPlace, 'cfi' | 'fraction'>

/** Where the book opened: at the place kept, as far in as it was, or at its start. */
export type OpenedAt = 'place' | 'near' | 'start'

/** Whether the book has the part the place is in: the engine shows nothing, silently, if not. */
const hasPartOf = (reader: FoliateView, cfi: string): boolean => {
  const index = reader.resolveNavigation(cfi)?.index
  return index !== undefined && !!reader.book.sections[index]
}

/** How far in to open. A page of a fixed size is kept by its end: the middle of it is meant. */
const aimOf = (reader: FoliateView, fraction: number): number =>
  reader.isFixedLayout ? Math.max(0, fraction - 0.5 / reader.book.sections.length) : fraction

/** `current` says whether the tab still shows this book: one closed meanwhile goes nowhere else. */
export async function openAtPlace(
  reader: FoliateView,
  place: LeftAt | null,
  current: () => boolean
): Promise<OpenedAt> {
  const start = () => reader.init({ lastLocation: null, showTextStart: true })
  if (!place?.cfi) {
    await start()
    return 'start'
  }
  try {
    if (hasPartOf(reader, place.cfi)) {
      await reader.init({ lastLocation: place.cfi, showTextStart: true })
      return 'place'
    }
    console.warn('[Abele] the book has no such part as its place is in, opened as far in')
  } catch (e) {
    // The part is there and the place in it is not: its words have moved.
    if (!current()) throw e
    console.warn('[Abele] the book’s place was not found in it, opened as far in', e)
  }
  try {
    if (!Number.isFinite(place.fraction)) throw new Error('How far in it was left is not known.')
    await reader.goToFraction(aimOf(reader, place.fraction))
    return 'near'
  } catch (e) {
    if (!current()) throw e
    console.warn('[Abele] the book did not open as far in as it was left, opened at the start', e)
    await start()
    return 'start'
  }
}

/**
 * The place of a book that could not be opened there and shows its start instead. The pages turned
 * from the start are not saved over it, so the next opening, here or on another device, still finds
 * it — until the reading gets as far, or the person goes somewhere in the book themselves.
 */
export class KeptPlace {
  private place: LeftAt | null = null

  keep(place: LeftAt): void {
    this.place = place
  }

  /** Says whether there was one to let go of. */
  letGo(): boolean {
    const held = !!this.place
    this.place = null
    return held
  }

  /** Whether a page this far in must not be saved as the book's place. */
  holds(fraction: number): boolean {
    if (this.place && fraction >= this.place.fraction) this.place = null
    return !!this.place
  }
}
