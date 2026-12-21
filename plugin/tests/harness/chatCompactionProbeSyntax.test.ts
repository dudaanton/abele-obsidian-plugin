import { expect, it } from 'vitest'
import { chatCompactionProbe } from '../e2e/helpers/chatCompactionProbe'
import { coldCompactionFixture, coldCompactionOpen } from '../e2e/helpers/chatCompactionColdProbe'

it('emits a self-contained compaction browser probe', () => {
  expect(() => new Function(`return ${chatCompactionProbe()}`)).not.toThrow()
})

it('emits self-contained cold fixture and open programs', () => {
  expect(() => new Function(`return ${coldCompactionFixture('SampleChat.abchat')}`)).not.toThrow()
  expect(
    () => new Function(`return ${coldCompactionFixture('SampleChat.abchat', 200, true)}`)
  ).not.toThrow()
  expect(() => new Function(`return ${coldCompactionOpen('SampleChat.abchat')}`)).not.toThrow()
})
