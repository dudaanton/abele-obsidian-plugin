import { expect, it, vi } from 'vitest'
import { openBrowserHttpStream } from '@/helpers/streamingHttp'

it('returns a readable response before EOF without following a redirect or sending cookies', async () => {
  const body = new ReadableStream<Uint8Array>()
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(body))
  const { signal } = new AbortController()
  const request = {
    url: 'https://example.invalid/',
    method: 'GET',
    headers: { Accept: 'text/plain' },
  }
  const response = await openBrowserHttpStream(fetcher, request, signal)
  expect(response.body).toBe(body)
  expect(fetcher).toHaveBeenCalledWith(
    request.url,
    expect.objectContaining({ redirect: 'error', credentials: 'omit', signal })
  )
})

it('reports transport refusal without including the URL or transport error', async () => {
  const fetcher = vi.fn<typeof fetch>().mockRejectedValue(new Error('private request details'))
  await expect(
    openBrowserHttpStream(
      fetcher,
      { url: 'https://example.invalid/' },
      new AbortController().signal
    )
  ).rejects.toThrow(/^HTTP streaming could not connect/)
})
