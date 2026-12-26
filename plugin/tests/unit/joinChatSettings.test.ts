import { describe, expect, it } from 'vitest'
import { joinChatSettings } from '@/ai/session/joinChatSettings'
import { chatSettingCases } from '../helpers/chatSettingCases'

describe('joining chat settings', () => {
  it('does not reinsert an untouched inherited interceptor into the peer list', () => {
    const inherited = { interceptors: [{ id: 'sample-inherited' }, { id: 'sample-kept' }] }
    const file = { interceptors: [{ id: 'sample-kept' }] }
    const local = [...inherited.interceptors, { id: 'sample-local' }]
    const edits = new Map([['interceptors' as const, { before: undefined, after: local }]])
    expect(joinChatSettings(file, edits, inherited).interceptors).toEqual([
      { id: 'sample-kept' },
      { id: 'sample-local' },
    ])
  })
  it.each(chatSettingCases)(
    '$field with $situation edits',
    ({ field, base, local, file, expected }) => {
      const saved = { [field]: file }
      expect(
        joinChatSettings(saved, new Map([[field, { before: base, after: local }]]))[field]
      ).toEqual(expected)
      expect(saved).toEqual({ [field]: file })
    }
  )

  it.each([
    ['permissionMode', ['confirm-all', 'allow-edit', 'allow-all'], (value: string) => value],
    [
      'nodeScope',
      ['read', 'edit', 'run'],
      (access: string) => [{ kind: 'node', node_id: 'sample-node', access }],
    ],
    ['toolModes', ['off', 'ask', 'auto'], (mode: string) => ({ fetch: mode })],
  ] as const)('uses the stricter concurrent %s in either direction', (key, levels, wrap) => {
    for (const [left, local] of levels.entries()) {
      for (const [right, peer] of levels.entries()) {
        const base = levels.find((level) => level !== local && level !== peer)!
        const actual = joinChatSettings(
          { [key]: wrap(peer) },
          new Map([[key, { before: wrap(base), after: wrap(local) }]])
        )
        expect(actual[key]).toEqual(wrap(levels[Math.min(left, right)]))
      }
    }
  })
})
