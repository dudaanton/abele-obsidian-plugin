import { describe, expect, it } from 'vitest'
import {
  intersectNodeScope,
  joinChatSettings,
  restrictChatAccess,
  type SettingEdit,
} from '@/ai/session/joinChatSettings'
import { ChatMetadataIntent } from '@/ai/session/ChatMetadataIntent'
import { chatSettingCases } from '../helpers/chatSettingCases'

describe('joining chat settings', () => {
  it('retains a whole-computer grant only when both settings grant it', () => {
    const host = { kind: 'host', node_id: 'sample-node', access: 'run' } as const
    const registered = { kind: 'node', node_id: 'sample-node', access: 'run' } as const
    expect(intersectNodeScope([host], [host])).toEqual([host])
    expect(intersectNodeScope([host], [registered])).toEqual([])
  })

  it('keeps an explicit full-access edit over an omitted disabled flag', () => {
    const file = { fullVaultAccess: undefined as boolean | undefined }
    const edits = new Map<'fullVaultAccess', SettingEdit>([
      ['fullVaultAccess', { before: false, after: true }],
    ])
    expect(joinChatSettings(file, edits, { fullVaultAccess: false }).fullVaultAccess).toBe(true)
  })

  const first = { type: 'file' as const, path: 'Sample first.md' }
  const second = { type: 'file' as const, path: 'Sample second.md' }
  it.each([
    [[first], true, [second], false, [second], false],
    [[second], false, [first], true, [second], false],
    [[second], true, [first], true, [second], true],
    [[first], false, [first], true, [first], true],
  ] as const)(
    'joins scope and full access together (%#)',
    (fileScope, fileFull, localScope, localFull, scope, fullVaultAccess) => {
      const file = { scope: [...fileScope], fullVaultAccess: fileFull }
      const edits = new Map<'scope' | 'fullVaultAccess', SettingEdit>([
        ['scope', { before: [first], after: localScope }],
        ['fullVaultAccess', { before: false, after: localFull }],
      ])
      expect(joinChatSettings(file, edits)).toEqual({ scope, fullVaultAccess })
    }
  )
  it('moves a pending removal and the saved scope into the same path names', () => {
    const intent = new ChatMetadataIntent()
    intent.noteScopeRename(first.path, second.path)
    intent.noteOverrides({ scope: [second] }, { scope: [] })
    expect(intent.applyOverrides({ scope: [first] }, () => true).scope).toEqual([])
  })

  it('keeps full access off when clearing the file override would enable the inherited grant', () => {
    const file = { scope: [first], fullVaultAccess: undefined as boolean | undefined }
    const edits = new Map<'scope' | 'fullVaultAccess', SettingEdit>([
      ['scope', { before: [first], after: [second] }],
      ['fullVaultAccess', { before: false, after: false }],
    ])
    expect(joinChatSettings(file, edits, { fullVaultAccess: true })).toEqual({
      scope: [second],
      fullVaultAccess: false,
    })
  })

  it('does not reinsert a peer removal when a previously edited scope is renamed', () => {
    const intent = new ChatMetadataIntent()
    const added = { type: 'file' as const, path: 'Sample added.md' }
    intent.noteOverrides({ scope: [first] }, { scope: [first, added] })
    intent.noteScopeRename(first.path, second.path)
    expect(intent.applyOverrides({ scope: [] }, () => false).scope).toEqual([added])
  })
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

it('keeps an explicit off when an absent edit_selection mode means ask', () => {
  const local = { toolModes: { edit_selection: 'off' as const } }
  const peer = { toolModes: {} }
  expect(restrictChatAccess(local, peer, {}).toolModes).toEqual(local.toolModes)
})

it('joins absent edit_selection as ask when the other edit selects auto', () => {
  const edits = new Map<'toolModes', SettingEdit>([
    ['toolModes', { before: { edit_selection: 'off' }, after: { edit_selection: 'auto' } }],
  ])
  expect(joinChatSettings({ toolModes: {} }, edits).toolModes).toEqual({})
})

it('keeps the explicit off in a save conflict with an absent edit_selection mode', () => {
  const edits = new Map<'toolModes', SettingEdit>([
    ['toolModes', { before: { edit_selection: 'auto' }, after: { edit_selection: 'off' } }],
  ])
  expect(joinChatSettings({ toolModes: {} }, edits).toolModes).toEqual({ edit_selection: 'off' })
})

it.each([
  {
    key: 'toolModes',
    initial: { fetch: 'auto', download: 'auto' },
    first: { fetch: 'off', download: 'auto' },
    peer: { fetch: 'auto', download: 'off' },
    shown: { fetch: 'off', download: 'off' },
    later: { fetch: 'off', download: 'ask' },
  },
  {
    key: 'scope',
    initial: [
      { type: 'file', path: 'Sample first.md' },
      { type: 'file', path: 'Sample second.md' },
    ],
    first: [{ type: 'file', path: 'Sample second.md' }],
    peer: [{ type: 'file', path: 'Sample first.md' }],
    shown: [],
    later: [{ type: 'file', path: 'Sample second.md' }],
  },
  {
    key: 'nodeScope',
    initial: [
      { kind: 'node', node_id: 'sample-first', access: 'run' },
      { kind: 'node', node_id: 'sample-second', access: 'run' },
    ],
    first: [{ kind: 'node', node_id: 'sample-second', access: 'run' }],
    peer: [
      { kind: 'node', node_id: 'sample-first', access: 'run' },
      { kind: 'node', node_id: 'sample-second', access: 'read' },
    ],
    shown: [{ kind: 'node', node_id: 'sample-second', access: 'read' }],
    later: [{ kind: 'node', node_id: 'sample-second', access: 'edit' }],
  },
] as const)(
  'keeps an unrelated pending $key restriction after observing a peer edit',
  ({ key, initial, first, peer, shown, later }) => {
    const values = (
      value: typeof initial | typeof first | typeof peer | typeof shown | typeof later
    ) => structuredClone({ [key]: value }) as import('@/ai/agents/types').SessionOverrides
    const intent = new ChatMetadataIntent()
    intent.noteOverrides(values(initial), values(first))
    expect(intent.applyOverrides(values(peer), () => false)[key]).toEqual(shown)
    intent.observeAccess(values(first), values(shown))
    intent.noteOverrides(values(shown), values(later))
    expect(intent.applyOverrides(values(peer), () => false)[key]).toEqual(later)
  }
)
