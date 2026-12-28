import { it } from 'vitest'
import { verifyShrinkPictures } from './helpers/shrinkPicturesScenario'
import { targets } from './helpers/target'

targets('desktop')

it(
  'shrinks chosen vault pictures and shows the files a media scan could not check',
  verifyShrinkPictures,
  240_000
)
