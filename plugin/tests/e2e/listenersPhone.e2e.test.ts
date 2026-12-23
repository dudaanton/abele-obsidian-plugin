import { it } from 'vitest'
import { exerciseListeners } from './helpers/listenerFixture'
import { targets } from './helpers/target'

targets('phone')
it('suspends a listener and reconnects on foreground', () => exerciseListeners(true), 240_000)
