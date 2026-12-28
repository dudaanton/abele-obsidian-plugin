import { it } from 'vitest'
import { verifyShrinkPictures } from './helpers/shrinkPicturesScenario'
import { targets } from './helpers/target'

targets('phone')

it('shrinks chosen vault pictures and opens scan details on a phone', verifyShrinkPictures, 240_000)
