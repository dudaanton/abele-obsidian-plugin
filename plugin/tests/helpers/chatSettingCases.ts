import type { ChatMetadata } from '@/ai/types'
import type { SessionOverrides } from '@/ai/agents/types'

type Field = keyof ChatMetadata | keyof SessionOverrides
type Row = [Field, unknown, unknown, unknown, unknown?]
const node = (access: string) => [{ kind: 'node', node_id: 'sample-node', access }]
const entry = (agentId: string) => [{ id: 'sample-review', agentId }]
const scope = (path: string) => ({ type: 'pattern', path })
const rows: Row[] = [
  ['title', 'Sample base', 'Sample local', 'Sample peer'],
  ['manualTitle', undefined, true, false],
  ['treeFolderId', null, 'sample-local', 'sample-peer', null],
  [
    'openToolSections',
    ['notes'],
    ['notes', 'search'],
    ['notes', 'web'],
    ['notes', 'web', 'search'],
  ],
  ['kind', undefined, 'chat', 'comment'],
  [
    'anchor',
    { note: 'Sample base.md' },
    { note: 'Sample local.md' },
    { note: 'Sample peer.md' },
    undefined,
  ],
  [
    'touched',
    [],
    [{ path: 'Sample local.md' }],
    [{ path: 'Sample peer.md' }],
    [{ path: 'Sample peer.md' }, { path: 'Sample local.md' }],
  ],
  ['recap', 'Base recap', 'Local recap', 'Peer recap'],
  ['summary', 'Base summary', 'Local summary', 'Peer summary'],
  [
    'comments',
    [{ id: 'sample-comment', message: 'base' }],
    [{ id: 'sample-comment', message: 'local' }],
    [],
  ],
  ['customSystemPrompt', 'Base prompt', 'Local prompt', 'Peer prompt'],
  ['customSystemPromptNotePath', 'Sample base.md', 'Sample local.md', 'Sample peer.md'],
  ['interceptors', entry('sample-base'), entry('sample-local'), entry('sample-peer')],
  ['providerId', 'sample-base', 'sample-local', 'sample-peer'],
  ['modelId', 'sample-base', 'sample-local', 'sample-peer'],
  ['reasoningEffort', 'low', 'medium', 'high'],
  ['permissionMode', 'allow-edit', 'allow-all', 'confirm-all', 'confirm-all'],
  ['fullVaultAccess', undefined, true, false, false],
  ['toolModes', { fetch: 'ask' }, { fetch: 'auto' }, { fetch: 'off' }, { fetch: 'off' }],
  ['toolModes', { fetch: 'ask' }, { fetch: 'auto' }, {}, {}],
  ['nodeScope', node('edit'), node('run'), node('read'), node('read')],
  ['nodeScope', node('edit'), node('run'), [], []],
  ['nodeAccessVersion', undefined, 1, 1],
  ['nodeTarget', undefined, { node_id: 'sample-local' }, { node_id: 'sample-peer' }],
  ['scope', [scope('Sample/**')], [scope('Sample/**'), scope('Other/**')], [], [scope('Other/**')]],
  [
    'prompts',
    [],
    [{ type: 'text', value: 'Local' }],
    [{ type: 'text', value: 'Peer' }],
    [
      { type: 'text', value: 'Peer' },
      { type: 'text', value: 'Local' },
    ],
  ],
  [
    'prompts',
    [{ type: 'text', value: 'Sample' }],
    [
      { type: 'text', value: 'Sample' },
      { type: 'text', value: 'Sample' },
    ],
    [
      { type: 'text', value: 'Sample' },
      { type: 'text', value: 'Peer' },
    ],
    [
      { type: 'text', value: 'Sample' },
      { type: 'text', value: 'Peer' },
      { type: 'text', value: 'Sample' },
    ],
  ],
]

export const chatSettingCases = rows.flatMap(([field, base, local, peer, ...conflict]) => [
  { field, situation: 'neither', base, local: base, file: base, expected: base },
  { field, situation: 'peer only', base, local: base, file: peer, expected: peer },
  { field, situation: 'local only', base, local, file: base, expected: local },
  {
    field,
    situation: 'both',
    base,
    local,
    file: peer,
    expected: conflict.length ? conflict[0] : local,
  },
])
