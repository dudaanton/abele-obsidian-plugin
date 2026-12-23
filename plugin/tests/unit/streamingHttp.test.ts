import { afterEach, expect, it, vi } from 'vitest'
import { openBrowserHttpStream, openHttpStream } from '@/helpers/streamingHttp'
import * as netTransport from '@/helpers/netTransport'

afterEach(() => vi.restoreAllMocks())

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

it('aborts a desktop redirect without issuing a second hop', async () => {
  const listeners = new Map<string, (...args: never[]) => void>()
  const abort = vi.fn()
  const request = vi.fn(() => ({
    on: (event: string, handler: (...args: never[]) => void) => listeners.set(event, handler),
    end: vi.fn(),
    write: vi.fn(),
    abort,
  }))
  vi.spyOn(netTransport, 'getDesktopNet').mockReturnValue({ request } as never)
  const response = openHttpStream(
    { url: 'https://example.invalid/', headers: { Authorization: 'Bearer sample-secret' } },
    new AbortController().signal
  )
  const redirect = listeners.get('redirect') as (
    status: number,
    method: string,
    url: string
  ) => void
  redirect(302, 'GET', 'https://other.invalid/private')
  await expect(response).rejects.toThrow(/^Background HTTP redirects are refused\.$/)
  expect(abort).toHaveBeenCalledOnce()
  expect(request).toHaveBeenCalledOnce()
})
