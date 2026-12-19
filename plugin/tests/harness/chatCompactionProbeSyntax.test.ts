import { expect, it } from 'vitest'
import { chatCompactionProbe } from '../e2e/helpers/chatCompactionProbe'

it('emits a self-contained compaction browser probe', () => {
  expect(() => new Function(`return ${chatCompactionProbe()}`)).not.toThrow()
})
