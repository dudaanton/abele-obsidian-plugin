import { expect, it, vi } from 'vitest'
import { nodeChatImages } from '@/node/nodeChatImages'
import type { ChatMessage } from '@/ai/types'
import type { PathTarget } from '@/node/NodePathModel'
import { nodeImageJournal } from '../helpers/nodeImageJournal'
import { NodeEventSchema } from '@abele/node-protocol'
import { reduceTranscript } from '@/node/NodeTranscriptReducer'

it('keeps the live image fixture valid against the node event schema', () => {
  const events = nodeImageJournal(
    {
      kind: 'event',
      node_id: 'sample-node',
      stream_id: 'sample-session',
      seq: 1,
      type: 'session.created',
      data: {
        session_id: 'sample-session',
        provider: 'pi',
        title: 'Sample',
        created_at: new Date(0).toISOString(),
      },
      actor: { kind: 'node' },
      at: new Date(0).toISOString(),
    },
    ['first.png', 'second.png', 'third.png']
  )
  for (const event of events)
    expect(NodeEventSchema.safeParse(event).success, event.type).toBe(true)
  const transcript = reduceTranscript(events)
  const images = nodeChatImages(
    [{ target, messages: transcript.messages }],
    () => undefined,
    vi.fn()
  )
  expect(images.map((image) => image.path)).toEqual(['first.png', 'second.png', 'third.png'])
})

const target: PathTarget = {
  nodeId: 'sample-node',
  registrationId: 'sample-registration',
  projectId: 'sample-project',
  kind: 'worktree',
  id: 'sample-first',
}
const message = (content: string, extra: Partial<ChatMessage> = {}): ChatMessage => ({
  id: 'sample',
  role: 'assistant',
  timestamp: 1,
  content,
  ...extra,
})

it('keeps equal paths on different worktrees distinct and reads only on selection', async () => {
  const next = { ...target, id: 'sample-next' }
  const read = vi.fn(async () => new Blob(['sample']))
  const images = nodeChatImages(
    [
      {
        target,
        messages: [
          message('![First](media/sample.png) ![[media/second.png]]'),
          message('', {
            role: 'tool-call',
            toolName: 'Read',
            toolStatus: 'approved',
            toolParams: { file_path: 'media/third.png' },
          }),
        ],
      },
      { target: next, messages: [message('[Sample](media/sample.png)')] },
    ],
    () => '/sample/project',
    read
  )
  expect(images.map((image) => image.path)).toEqual([
    'media/sample.png',
    'media/second.png',
    'media/third.png',
    'media/sample.png',
  ])
  expect(images[0].key).not.toBe(images[3].key)
  expect(read).not.toHaveBeenCalled()
  await images[3].load!()
  expect(read).toHaveBeenCalledExactlyOnceWith(next, 'media/sample.png')
})

it('does not turn denied tools, code examples or outside paths into image reads', () => {
  const read = vi.fn()
  const images = nodeChatImages(
    [
      {
        target,
        messages: [
          message('`![Sample](sample-code.png)`\n\n```\n[Sample](sample-fenced.png)\n```'),
          message('![Sample](/outside/sample.png) ![Sample](../sample.png)'),
          message('', {
            role: 'tool-call',
            toolName: 'read',
            toolStatus: 'rejected',
            toolParams: { path: 'sample-refused.png' },
          }),
          message('![Remote](https://sample.invalid/image?id=1)'),
        ],
      },
    ],
    () => '/sample/project',
    read
  )
  expect(images.map((image) => image.path)).toEqual(['https://sample.invalid/image?id=1'])
  expect(read).not.toHaveBeenCalled()
})

it('includes nested tool results and inline image citations in their displayed order', () => {
  const parent = message('Sample work', { id: 'parent' })
  const child = message('', {
    id: 'child',
    role: 'tool-call',
    toolName: 'read',
    toolStatus: 'approved',
    toolParams: { path: 'child.png' },
  })
  const images = nodeChatImages(
    [{ target, messages: [parent, message('`second.png`')] }],
    () => undefined,
    vi.fn(),
    { parent: [child] }
  )
  expect(images.map((image) => image.path)).toEqual(['child.png', 'second.png'])
})

it('uses the browser address as the identity of a remote image', () => {
  const images = nodeChatImages(
    [
      {
        target,
        messages: [
          message(
            '![First](<https://sample.invalid/a b.png>) ![Again](https://sample.invalid/a%20b.png)'
          ),
        ],
      },
    ],
    () => undefined,
    vi.fn()
  )
  expect(images.map((image) => image.path)).toEqual(['https://sample.invalid/a%20b.png'])
})
