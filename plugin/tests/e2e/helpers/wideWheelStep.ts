import type { settleScrollPosition } from './scrollCompletion'

/** A single native wheel step, shared with the serialized renderer probe. */
export async function wideWheelStep(
  el: HTMLElement,
  dispatch: () => Promise<unknown>,
  received: () => number,
  settle: typeof settleScrollPosition,
  moved: () => number,
  distance: number,
  wait: (ms: number) => Promise<unknown> = (ms) =>
    new Promise((resolve) => setTimeout(resolve, ms)),
  now: () => number = () => performance.now(),
  atBoundary: () => boolean = () => false
) {
  const receipt = received()
  const read = () => ({ top: el.scrollTop, moved: moved(), boundary: atBoundary() })
  let at: number | undefined
  let position = read()
  const onWheel = () => {
    at = now()
    position = read()
  }
  el.addEventListener('wheel', onWheel, { passive: true })
  try {
    await dispatch()
    for (let attempt = 0; received() <= receipt && attempt < 60; attempt++) await wait(16)
    if (received() <= receipt || at === undefined) throw Error('Wide wheel input was not received')
    const result = await settle(
      at,
      position,
      read,
      (sample) => sample.boundary || sample.moved >= distance - 1,
      now,
      wait
    )
    if (result.reason !== 'distance')
      throw Error('Wide wheel input did not complete: ' + JSON.stringify(result))
    return result.sample
  } finally {
    el.removeEventListener('wheel', onWheel)
  }
}
