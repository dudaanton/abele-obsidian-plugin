import { it } from 'vitest'
import { withEmulatedPhone } from './helpers/emulatedPhone'
import { exerciseListeners } from './helpers/listenerFixture'
import { targets } from './helpers/target'

targets('desktop')
it(
  'keeps two inboxes separate through slow turns, nine failures, stop and restart',
  () => exerciseListeners(false),
  600_000
)

it(
  'shows listener approval and incoming items at phone width',
  () => withEmulatedPhone(() => exerciseListeners(true, true)),
  150_000
)
