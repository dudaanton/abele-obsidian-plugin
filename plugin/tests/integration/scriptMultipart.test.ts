import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createServer, type IncomingMessage } from 'node:http'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { Worker } from 'node:worker_threads'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { desktopUpload } from '@/scripting/uploadTransport'
import { Platform, type Vault } from 'obsidian'
import { buildScriptContext } from '@/scripting/ScriptContext'
import { AbeleConfig } from '@/services/AbeleConfig'
import { DEFAULT_AI_SETTINGS } from '@/ai/types'
import { allowSecretOrigin } from '@/ai/tools/secretUtils'
import { initializeDestinations } from '@/secrets/destinations'
import * as guard from '@/sync/vaultPathLinks'
import { useVault } from '../helpers/testEnv'

const approve = vi.hoisted(() => vi.fn())
vi.mock('@/secrets/requestApproval', () => ({ approveScriptKeyRequest: approve }))
const marker = '${abele_key:sample}'
const original = Uint8Array.from([0, 255, 13, 10, ...new TextEncoder().encode(marker)])
const first = 'sample/обложка.jpg'
const second = 'other/обложка.jpg'
const files = [
  { field: 'files', path: first },
  { field: 'files', path: second },
]
const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const headers = { Authorization: 'Bearer ' + marker }
const controller = () => new AbortController()
const script = (signal = controller().signal) =>
  buildScriptContext({ params: {}, logs: [], signal })
const sample = { method: 'POST', multipart: { files } }
const close = vi.fn(async () => {})
let vault: Vault
let url: string
let status: number
let location: string
let requests: IncomingMessage[]
let received: Buffer
let stop: (() => void) | undefined
const server = createServer(async (req, res) => {
  requests.push(req)
  if (status === 101) {
    res.writeHead(101, { Connection: 'Upgrade', Upgrade: 'sample' }).end()
    return
  }
  if (status === -3) return res.writeHead(200).end('partial')
  if (status === -4) {
    res.writeHead(200).flushHeaders()
    const chunks: Buffer[] = []
    try {
      for await (const chunk of req) chunks.push(chunk)
    } catch {
      return
    }
    received = Buffer.concat(chunks)
    res.end('complete')
    return
  }
  if (status === -2) return res.writeHead(413).end('oversized')
  if (status === 0) return req.destroy()
  if (status === -1) return
  const chunks: Buffer[] = []
  try {
    for await (const chunk of req) chunks.push(chunk)
  } catch {
    return
  }
  received = Buffer.concat(chunks)
  res.writeHead(status, {
    'Content-Type': 'application/json',
    ETag: 'sample-tag',
    ...(location ? { location } : {}),
  })
  res.end('{"echo":"sample-secret"}')
})
beforeEach(async () => {
  status = 201
  location = ''
  requests = []
  received = Buffer.alloc(0)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  url = 'http://127.0.0.1:' + (server.address() as { port: number }).port + '/upload'
  const app = useVault([])
  vault = app.vault as unknown as Vault
  await vault.createBinary(first, original.buffer)
  await vault.createBinary(second, new ArrayBuffer(0))
  app.secretStorage.setSecret('sample-id', 'sample-secret')
  const config = AbeleConfig.getInstance()
  config.ai = { ...DEFAULT_AI_SETTINGS, secrets: [{ name: 'sample', keyId: 'sample-id' }] }
  vi.spyOn(config, 'saveSettings').mockResolvedValue()
  initializeDestinations(config)
  await allowSecretOrigin('sample', url)
  approve.mockReset()
  vi.stubGlobal('require', createRequire(import.meta.url))
  const open = vi.fn(async (path: string) => ({
    close,
    read: async (bytes: Uint8Array, offset: number, length: number, position: number) => {
      const data = new Uint8Array(await vault.adapter.readBinary(path)).subarray(
        position,
        position + length
      )
      bytes.set(data, offset)
      stop?.()
      return { bytesRead: data.length }
    },
  }))
  vi.spyOn(guard, 'nativeChunkPort').mockReturnValue({
    available: true,
    fullPath: (p: string) => p,
    open,
    utimes: undefined,
  } as never)
})
afterEach(async () => {
  Object.assign(Platform, { isMobile: false })
  stop = undefined
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  server.closeAllConnections()
  await new Promise<void>((resolve) => server.close(() => resolve()))
})

// Use the runtime's independent multipart parser, outside the browser fixture.
async function parsed() {
  const req = requests[0]
  expect(Number(req.headers['content-length'])).toBe(received.length)
  // The DOM fixture replaces Response and loses empty parts. Parse with the Node
  // runtime in an isolated realm, then bring the ordered entries back as values.
  const worker = new Worker(
    `
    const {parentPort,workerData}=require('node:worker_threads');
    new Response(workerData.bytes,{headers:workerData.headers}).formData().then(async form=>{
      const entries=[];
      for(const [key,value] of form){
        entries.push([key,typeof value==='string'?value:{
          name:value.name,type:value.type,bytes:await value.arrayBuffer()
        }]);
      }
      parentPort.postMessage(entries);
    });
  `,
    {
      eval: true,
      workerData: { bytes: received, headers: { 'Content-Type': req.headers['content-type'] } },
    }
  )
  try {
    const entries = await new Promise<
      [string, string | { name: string; type: string; bytes: ArrayBuffer }][]
    >((resolve, reject) => {
      worker.once('message', resolve)
      worker.once('error', reject)
    })
    const form = new FormData()
    for (const [key, value] of entries) {
      if (typeof value === 'string') form.append(key, value)
      else form.append(key, new File([value.bytes], value.name, { type: value.type }))
    }
    return form
  } finally {
    await worker.terminate()
  }
}
it('posts literal fields and ordered files and redacts an authorized response', async () => {
  const post = JSON.stringify({ name: 'Пример "текст"\n', key: marker })
  const result = await script().fetch(url, {
    method: 'POST',
    headers,
    multipart: {
      fields: { post, empty: '', lines: 'a\nb\r\nc' },
      files: [
        files[0],
        { ...files[1], filename: 'тест "2" ' + marker, mime: 'application/x-sample' },
      ],
    },
  })
  expect(result).toMatchObject({
    status: 201,
    headers: { etag: 'sample-tag' },
    data: { echo: '[saved key]' },
  })
  expect(requests[0].headers.authorization).toBe('Bearer sample-secret')
  expect(received.includes(Buffer.from('other/'))).toBe(false)
  const form = await parsed()
  expect([...form.keys()]).toEqual(['post', 'empty', 'lines', 'files', 'files'])
  expect(form.get('post')).toBe(post)
  expect(form.get('empty')).toBe('')
  expect(form.get('lines')).toBe('a\nb\r\nc')
  const parts = form.getAll('files') as File[]
  expect(parts.map((f) => [f.name, f.type, f.size])).toEqual([
    ['обложка.jpg', 'image/jpeg', original.length],
    ['тест "2" ' + marker, 'application/x-sample', 0],
  ])
  for (const [i, part] of parts.entries()) {
    const expected = digest(i ? new Uint8Array() : original)
    expect(digest(new Uint8Array(await part.arrayBuffer()))).toBe(expected)
    expect(await script().hashFile(files[i].path, 'SHA-256')).toBe(expected)
  }
})
it.each([200, 409, 412, 413, 415])('keeps status %i and duplicate basenames', async (code) => {
  status = code
  expect(
    (await script().fetch(url, { ...sample, method: 'PUT', maxUploadBytes: original.length }))
      .status
  ).toBe(code)
  expect(((await parsed()).getAll('files') as File[]).map((f) => f.name)).toEqual([
    'обложка.jpg',
    'обложка.jpg',
  ])
  expect(requests).toHaveLength(1)
})
it('patches fields only', async () => {
  await script().fetch(url, { method: 'PATCH', multipart: { fields: { sample: marker } } })
  expect((await parsed()).get('sample')).toBe(marker)
  expect(requests[0].method).toBe('PATCH')
})
it.each([
  [{ method: 'GET' }, 'INVALID_MULTIPART'],
  [{ body: '' }, 'INVALID_MULTIPART'],
  [{ headers: { 'content-TYPE': 'text/plain' } }, 'INVALID_MULTIPART'],
  [{ headers: { 'Content-Length': '2' } }, 'INVALID_MULTIPART'],
  [{ multipart: {} }, 'INVALID_MULTIPART'],
  [{ multipart: { fields: { field: 1 } } }, 'INVALID_MULTIPART'],
  [{ multipart: { files: [{ ...files[0], field: 'a\r\nb' }] } }, 'INVALID_MULTIPART'],
  [{ multipart: { files: [{ ...files[0], filename: 'a/b' }] } }, 'INVALID_MULTIPART'],
  [{ multipart: { files: [{ ...files[0], mime: 'invalid' }] } }, 'INVALID_MULTIPART'],
  [{ multipart: { files: [files[0], { field: 'x', path: 'missing.bin' }] } }, 'FILE_NOT_FOUND'],
  [{ maxUploadBytes: 1 }, 'UPLOAD_TOO_LARGE'],
  [{ maxUploadBytes: -1 }, 'INVALID_MULTIPART'],
] as const)('rejects invalid input %j before sending', async (options, code) => {
  await expect(script().fetch(url, { ...sample, ...options } as never)).rejects.toMatchObject({
    code,
    sent: false,
  })
  expect(requests).toHaveLength(0)
})
it.each(['/absolute', '../sample', 'a/../b', 'https://example.invalid', 'C:\\sample', 'sample'])(
  'refuses %s for uploads and hashes',
  async (path) => {
    await expect(script().hashFile(path, 'SHA-256')).rejects.toThrow()
    await expect(
      script().fetch(url, { method: 'POST', multipart: { files: [{ field: 'f', path }] } })
    ).rejects.toThrow()
    expect(requests).toHaveLength(0)
  }
)
it('does not send after denied destination approval', async () => {
  approve.mockRejectedValueOnce(new Error('refused'))
  await expect(script().fetch(url, { ...sample, headers })).rejects.toMatchObject({
    code: 'UPLOAD_DENIED',
    sent: false,
  })
  expect(requests).toHaveLength(0)
})
it('never replays a redirect to another origin', async () => {
  const other = createServer((_, res) => res.end())
  const hit = vi.fn()
  other.on('request', hit)
  await new Promise<void>((resolve) => other.listen(0, '127.0.0.1', resolve))
  try {
    status = 307
    location = 'http://127.0.0.1:' + (other.address() as { port: number }).port
    expect((await script().fetch(url, { ...sample, headers })).status).toBe(307)
    expect(hit).not.toHaveBeenCalled()
  } finally {
    other.closeAllConnections()
    other.close()
  }
})
it.each([0, -1])('does not retry a disconnected or stalled request %i', async (code) => {
  status = code
  await expect(script().fetch(url, { ...sample, timeout: 500 })).rejects.toMatchObject({
    code: code ? 'UPLOAD_TIMEOUT' : 'UPLOAD_FAILED',
    sent: true,
  })
  expect(requests).toHaveLength(1)
})
it('cancels a read and closes its handle', async () => {
  const abort = controller()
  stop = () => abort.abort()
  await expect(script(abort.signal).fetch(url, sample)).rejects.toMatchObject({
    code: 'UPLOAD_ABORTED',
  })
  expect(close).toHaveBeenCalled()
})
it('detects mutation while hashing', async () => {
  stop = () => {
    vi.spyOn(vault.adapter, 'stat').mockResolvedValue({
      size: 1,
      type: 'file',
      mtime: 100,
      ctime: 0,
    })
  }
  await expect(script().hashFile(first, 'SHA-256')).rejects.toMatchObject({ code: 'FILE_CHANGED' })
  expect(close).toHaveBeenCalled()
})
it('rejects oversized mobile requests before reading', async () => {
  Object.assign(Platform, { isMobile: true })
  vi.stubGlobal('CapacitorWebFetch', vi.fn())
  vi.spyOn(vault.adapter, 'stat').mockResolvedValue({
    type: 'file',
    size: 16 * 1024 * 1024,
    mtime: 0,
    ctime: 0,
  })
  const read = vi.spyOn(vault.adapter, 'readBinary')
  await expect(script().fetch(url, sample)).rejects.toMatchObject({ code: 'UPLOAD_TOO_LARGE' })
  expect(read).not.toHaveBeenCalled()
})

it('returns a refusal parsed after the upload write fails', async () => {
  const incoming = Object.assign(new PassThrough(), { statusCode: 413, headers: {} })
  const error = Object.assign(new Error('Broken pipe'), { code: 'EPIPE' })
  const req = Object.assign(new EventEmitter(), {
    destroyed: false,
    destroy: vi.fn(),
    end: vi.fn(),
    write: vi.fn((_bytes: Uint8Array, callback: (error: Error) => void) => {
      callback(error)
      req.emit('error', error)
      setImmediate(() => {
        req.emit('response', incoming)
        incoming.end('too large')
      })
    }),
  })
  const load = createRequire(import.meta.url)
  vi.stubGlobal('require', (name: string) =>
    name === 'http' ? { request: () => req } : load(name)
  )
  await expect(
    desktopUpload({
      url,
      method: 'POST',
      length: 2,
      maxBytes: 32,
      signal: controller().signal,
      produce: async (write) => {
        await write(Uint8Array.of(1))
        await write(Uint8Array.of(2))
      },
      beforeSend: () => ({ url, headers: {} }),
    })
  ).resolves.toMatchObject({ status: 413, text: 'too large' })
  expect(req.write).toHaveBeenCalledOnce()
  expect(req.end).not.toHaveBeenCalled()
})

it('returns an early refusal without reading the rest of a large file', async () => {
  status = -2
  const size = 512 * 1024 ** 2
  vi.spyOn(vault.adapter, 'stat').mockResolvedValue({ type: 'file', size, mtime: 0, ctime: 0 })
  const read = vi.fn(async (buffer: Uint8Array) => {
    if (buffer.length > 256 * 1024) throw new Error('Unbounded read')
    await new Promise((resolve) => setTimeout(resolve, 2))
    return { bytesRead: buffer.length }
  })
  vi.mocked(guard.nativeChunkPort).mockReturnValue({
    available: true,
    fullPath: (p: string) => p,
    open: async () => ({ read, close }),
  } as never)
  const result = await script().fetch(url, {
    method: 'POST',
    multipart: { files: Array.from({ length: 4 }, () => files[0]) },
    timeout: 5000,
  })
  expect(result.status).toBe(413)
  expect(requests).toHaveLength(1)
  expect(Number(requests[0].headers['content-length'])).toBeGreaterThan(2 * 1024 ** 3)
  expect(read.mock.calls.length).toBeLessThan(128)
  expect(close).toHaveBeenCalledTimes(4)
})
it('refuses a second unreadable original before sending and closes the first', async () => {
  const open = vi.mocked(guard.nativeChunkPort(vault.adapter).open!)
  open.mockResolvedValueOnce({ close } as never).mockRejectedValueOnce(new Error('unavailable'))
  await expect(script().fetch(url, sample)).rejects.toMatchObject({
    code: 'FILE_NOT_FOUND',
    sent: false,
  })
  expect(requests).toHaveLength(0)
  expect(close).toHaveBeenCalledOnce()
})
it('rejects a linked ancestor before opening either source', async () => {
  vi.spyOn(guard, 'assertVaultPath').mockRejectedValue(new Error('link'))
  await expect(script().fetch(url, sample)).rejects.toMatchObject({
    code: 'FILE_NOT_FOUND',
    sent: false,
  })
  expect(requests).toHaveLength(0)
})
it('refuses a changed file during upload and closes both handles', async () => {
  stop = () => {
    vi.spyOn(vault.adapter, 'stat').mockResolvedValue({
      size: original.length,
      type: 'file',
      mtime: 100,
      ctime: 0,
    })
  }
  await expect(script().fetch(url, sample)).rejects.toMatchObject({
    code: 'FILE_CHANGED',
    sent: true,
    index: 0,
  })
  expect(close).toHaveBeenCalledTimes(2)
})
it('counts response bytes separately', async () => {
  await expect(script().fetch(url, { ...sample, maxBytes: 1 })).rejects.toMatchObject({
    code: 'RESPONSE_TOO_LARGE',
    sent: true,
  })
  expect(requests).toHaveLength(1)
})
it('stops hashing at cancellation', async () => {
  const abort = controller()
  stop = () => abort.abort()
  await expect(script(abort.signal).hashFile(first, 'SHA-256')).rejects.toMatchObject({
    code: 'UPLOAD_ABORTED',
  })
  expect(close).toHaveBeenCalledOnce()
})
it('checks the mobile transport before reading and preserves bytes on a supported phone', async () => {
  Object.assign(Platform, { isMobile: true })
  const read = vi.spyOn(vault.adapter, 'readBinary')
  await expect(script().fetch(url, sample)).rejects.toMatchObject({
    code: 'UPLOAD_UNSUPPORTED',
    sent: false,
  })
  expect(read).not.toHaveBeenCalled()
  const send = vi.fn(async (_url: string, options: RequestInit) => {
    expect(options.redirect).toBe('error')
    const body = Buffer.from(options.body as Uint8Array)
    expect(body.includes(original)).toBe(true)
    return new Response('sample-secret', { status: 201, headers: { etag: 'sample-tag' } })
  })
  vi.stubGlobal('CapacitorWebFetch', send)
  expect(await script().fetch(url, { ...sample, headers })).toMatchObject({
    status: 201,
    text: '[saved key]',
    headers: { etag: 'sample-tag' },
  })
  expect(send).toHaveBeenCalledOnce()
})
it('hashes a phone resource only from exact local ranges', async () => {
  Object.assign(Platform, { isMobile: true })
  Object.assign(vault.adapter, {
    getResourcePath: () => 'capacitor://localhost/_capacitor_file_/sample.bin',
  })
  const read = vi.spyOn(vault.adapter, 'readBinary')
  const fetcher = vi.fn(
    async () =>
      new Response(original, {
        status: 206,
        headers: { 'Content-Range': 'bytes 0-' + (original.length - 1) + '/' + original.length },
      })
  )
  vi.stubGlobal('CapacitorWebFetch', fetcher)
  expect(await script().hashFile(first, 'SHA-256')).toBe(digest(original))
  expect(read).not.toHaveBeenCalled()
  expect(fetcher).toHaveBeenCalledExactlyOnceWith(
    'capacitor://localhost/_capacitor_file_/sample.bin',
    expect.objectContaining({ headers: { Range: 'bytes=0-' + (original.length - 1) } })
  )
})

it('reuses bounded reads across a full upload and a hash', async () => {
  const large = new Uint8Array(1024 * 1024 + 53)
  for (let i = 0; i < large.length; i++) large[i] = i % 251
  const path = 'sample/multi.bin'
  await vault.createBinary(path, large.buffer)
  const buffers = new Set<ArrayBufferLike>()
  const read = vi.fn(
    async (buffer: Uint8Array, offset: number, length: number, position: number) => {
      buffers.add(buffer.buffer)
      buffer.set(large.subarray(position, position + length), offset)
      return { bytesRead: length }
    }
  )
  vi.mocked(guard.nativeChunkPort).mockReturnValue({
    available: true,
    fullPath: (p: string) => p,
    open: async () => ({ read, close }),
  } as never)
  const whole = vi.spyOn(vault.adapter, 'readBinary')
  const result = await script().fetch(url, {
    method: 'POST',
    multipart: { files: [{ field: 'sample', path }] },
  })
  expect(result.status).toBe(201)
  expect(received.includes(large)).toBe(true)
  expect(await script().hashFile(path, 'SHA-256')).toBe(digest(large))
  expect(buffers.size).toBe(2)
  expect(read).toHaveBeenCalledTimes(10)
  expect(whole).not.toHaveBeenCalled()
  expect(close).toHaveBeenCalledTimes(2)
})
it('refuses a file change during approval before sending', async () => {
  approve.mockImplementationOnce(async () => {
    vi.spyOn(vault.adapter, 'stat').mockResolvedValue({
      size: original.length,
      type: 'file',
      mtime: 100,
      ctime: 0,
    })
  })
  await expect(script().fetch(url, { ...sample, headers })).rejects.toMatchObject({
    code: 'FILE_CHANGED',
    sent: false,
  })
  expect(requests).toHaveLength(0)
})
it('rejects a phone upload if an earlier file changes during buffering', async () => {
  Object.assign(Platform, { isMobile: true })
  const send = vi.fn()
  vi.stubGlobal('CapacitorWebFetch', send)
  const read = vault.adapter.readBinary.bind(vault.adapter)
  const stat = vault.adapter.stat.bind(vault.adapter)
  vi.spyOn(vault.adapter, 'readBinary').mockImplementation(async (path) => {
    if (path === second)
      vi.spyOn(vault.adapter, 'stat').mockImplementation(async (name) =>
        name === first ? { type: 'file', size: original.length, mtime: 100, ctime: 0 } : stat(name)
      )
    return read(path)
  })
  await expect(script().fetch(url, sample)).rejects.toMatchObject({
    code: 'FILE_CHANGED',
    sent: false,
  })
  expect(send).not.toHaveBeenCalled()
})

it.each([-3, -4])('handles early success headers with response mode %i', async (mode) => {
  status = mode
  const read = vault.adapter.readBinary.bind(vault.adapter)
  vi.spyOn(vault.adapter, 'readBinary').mockImplementation(async (path) => {
    await new Promise((resolve) => setTimeout(resolve, 80))
    return read(path)
  })
  const pending = script().fetch(url, { ...sample, timeout: 1500 })
  if (mode === -3) {
    await expect(pending).rejects.toMatchObject({ code: 'UPLOAD_INCOMPLETE', sent: true })
  } else {
    await expect(pending).resolves.toMatchObject({ status: 200, text: 'complete' })
    expect(received.length).toBe(Number(requests[0].headers['content-length']))
  }
  expect(close).toHaveBeenCalledTimes(2)
})
it('settles a request closed without a response on switching protocols', async () => {
  status = 101
  const pending = script().fetch(url, { ...sample, timeout: 1000 })
  await expect(
    Promise.race([pending, new Promise((resolve) => setTimeout(() => resolve('stuck'), 1800))])
  ).rejects.toMatchObject({ code: 'UPLOAD_FAILED', sent: true })
  expect(close).toHaveBeenCalledTimes(2)
})
it('checks destination approval again after mobile buffering and key rotation', async () => {
  Object.assign(Platform, { isMobile: true })
  const send = vi.fn(async () => new Response('received'))
  vi.stubGlobal('CapacitorWebFetch', send)
  const read = vault.adapter.readBinary.bind(vault.adapter)
  vi.spyOn(vault.adapter, 'readBinary').mockImplementation(async (path) => {
    if (path === second) {
      const config = AbeleConfig.getInstance()
      config.ai.secrets[0].allowedOrigins = []
      const { GlobalStore } = await import('@/stores/GlobalStore')
      GlobalStore.getInstance().app.secretStorage.setSecret('sample-id', 'replacement-sample')
    }
    return read(path)
  })
  await expect(script().fetch(url, { ...sample, headers })).rejects.toMatchObject({
    code: 'UPLOAD_DENIED',
    sent: false,
  })
  expect(send).not.toHaveBeenCalled()
})
