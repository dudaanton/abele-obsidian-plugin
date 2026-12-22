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

it('records the interrupted call synchronously before a renderer can stop responding', async () => {
  const calls: string[] = []
  const storage = {
    recentPages: () => {
      expect(calls.at(-1)).toBe('ChatStorage.recentPages')
      throw new Error('Sample failure')
    },
  }
  const original = storage.recentPages
  const program = coldCompactionOpen('Sample.abchat', 'progress')
  const run = new Function('window', 'app', 'require', 'return ' + program)
  const api = {
    ChatService: { getInstance: () => ({}) },
    ChatStorage: { getInstance: () => storage },
  }
  const fs = { appendFileSync: (_: string, line: string) => calls.push(JSON.parse(line).phase) }
  const vault = { getAbstractFileByPath: () => ({}) }
  await expect(run({ __abeleTest: api }, { vault }, () => fs)).rejects.toThrow('Sample failure')
  expect(calls).toContain('cold open')
  expect(storage.recentPages).toBe(original)
})
