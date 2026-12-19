import { expect, it } from 'vitest'
import { chatImageSources } from '@/ai/chatImageSources'
import type { ChatMessage } from '@/ai/types'

it('collects attachments, reply embeds and approved tool images in conversation order', () => {
  const messages = [
    { attachments: ['sample-first.png', 'sample-note.md'] },
    { content: '![[sample-second.png|200]] ![Sample](https://sample.invalid/third.png)' },
    {
      toolName: 'read_image',
      toolStatus: 'approved',
      toolParams: { path: 'sample-fourth.png' },
      toolResult: 'Sample image read',
    },
    { attachments: ['sample-first.png'] },
    { content: '`![[sample-code.png]]`\n\n```\n![Sample](sample-code.png)\n```' },
    {
      toolName: 'read_image',
      toolStatus: 'rejected',
      toolParams: { path: 'sample-refused.png' },
      toolResult: 'Refused',
    },
  ].map((message, i) => ({
    id: String(i),
    role: 'assistant',
    timestamp: i,
    content: '',
    ...message,
  })) as ChatMessage[]
  expect(chatImageSources(messages)).toEqual([
    'sample-first.png',
    'sample-second.png',
    'https://sample.invalid/third.png',
    'sample-fourth.png',
  ])
})

it('resolves reference images and ignores escaped embeds and draft content', () => {
  expect(
    chatImageSources([
      {
        id: 'reply',
        role: 'assistant',
        timestamp: 1,
        content:
          '![Sample][picture]\n\n[picture]: https://sample.invalid/image.png\n\n\\![[sample-escaped.png]]',
      },
      { id: 'draft', role: 'user', timestamp: 2, content: '![[sample-draft.png]]', draft: true },
    ])
  ).toEqual(['https://sample.invalid/image.png'])
})
