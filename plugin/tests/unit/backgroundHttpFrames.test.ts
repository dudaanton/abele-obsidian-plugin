import { expect, it } from 'vitest'
import { HttpFrames } from '@/automations/HttpFrames'

it.each([
  ['lines', 'hello 🐋\r\nworld\n', [{ text: 'hello 🐋' }, { text: 'world' }]],
  ['ndjson', '{"message":"🐋"}\r\n', [{ text: '{"message":"🐋"}' }]],
  [
    'sse',
    ': comment\r\nid: a\r\ndata: hello 🐋\r\ndata: world\r\n\r\n',
    [{ id: 'a', text: 'hello 🐋\nworld' }],
  ],
] as const)('frames %s across every byte split', (format, source, expected) => {
  const bytes = new TextEncoder().encode(source)
  for (let split = 0; split <= bytes.length; split++) {
    const parser = new HttpFrames(format)
    expect([
      ...parser.push(bytes.slice(0, split)),
      ...parser.push(bytes.slice(split)),
      ...parser.finish(),
    ]).toEqual(expected)
  }
})

it('rejects malformed NDJSON and oversized frames', () => {
  expect(() => [...new HttpFrames('ndjson').push(new TextEncoder().encode('bad\n'))]).toThrow()
  expect(() => [
    ...new HttpFrames('lines').push(new TextEncoder().encode('x'.repeat(65537))),
  ]).toThrow()
})
