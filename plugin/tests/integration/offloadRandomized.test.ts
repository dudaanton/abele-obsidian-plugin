import { it } from 'vitest'
import { offloadStory } from '../helpers/offloadStory'

it.each([1, 2, 3, 4, 5, 6, 7, 8])(
  'keeps offloaded files and their stubs together whatever happens elsewhere (seed %i)',
  offloadStory,
  20000
)
