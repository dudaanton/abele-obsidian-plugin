import { it } from 'vitest'
import { offloadStory } from '../helpers/offloadStory'

it.each([1, 2, 3, 4, 5, 6, 7, 8])(
  'keeps offloaded files and their stubs together whatever happens elsewhere (seed %i)',
  offloadStory,
  20000
)

it.each([false, true])(
  'keeps offloaded identities through overlapping swaps, replacements and restores (desktop: %s)',
  (desktop) => offloadStory(544, { overlapEdits: true, desktop }),
  20000
)

it.each([false, true])(
  'settles overlapping offloads after every step restarts the host (desktop: %s)',
  (desktop) => offloadStory(544, { overlapEdits: true, desktop, restartEachStep: true }),
  30000
)
