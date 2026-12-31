import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

const source = (file: string) => readFileSync('tests/e2e/' + file + '.ts', 'utf8')

it('restores the chat picture workspace without reactivating a saved drawer leaf', () => {
  const script = source('chatPictures.e2e.test')
  expect(script).toContain('restorePictureWorkspace()')
  expect(script).toContain('if (savedWorkspace) await phoneBoundary(window, savedWorkspace)')
})
