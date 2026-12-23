import { it } from 'vitest'
import { exerciseListeners } from './helpers/listenerFixture'
import { targets } from './helpers/target'

targets('desktop')
it(
  'keeps two inboxes separate through slow turns, nine failures, stop and restart',
  () => exerciseListeners(false),
  600_000
)
