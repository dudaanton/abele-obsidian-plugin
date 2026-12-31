// @vitest-environment node
import { expect, it, vi } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import { downloadSpeechFile, localSpeechLanguage } from '@/audio/local/models'
import { indexedSpeechStore } from '@/audio/local/store'
import { LOCAL_LANGUAGES, SPEECH_PACKS, speechFiles } from '@/audio/local/models'

it('publishes metadata for every pack and resolves every supported language', () => {
  expect(SPEECH_PACKS).toHaveLength(38)
  for (const pack of SPEECH_PACKS) {
    expect(pack.size).toBeGreaterThan(0)
    expect(pack.hash).toMatch(/^[a-f0-9]{64}$/)
  }
  for (const language of LOCAL_LANGUAGES) expect(speechFiles(language)).toHaveLength(3)
})

it('uses the selected supported language, then the app language, then English', () => {
  expect(localSpeechLanguage('zh-TW')).toBe('zh-Hant')
  expect(localSpeechLanguage('uz-Cyrl-UZ')).toBe('uz-Cyrl')
  expect(localSpeechLanguage('sr-Latn-RS')).toBe('sr_latn')
  expect(localSpeechLanguage('Russian')).toBe('ru')
  for (const code of LOCAL_LANGUAGES) {
    expect(localSpeechLanguage(code)).toBe(code)
    expect(localSpeechLanguage(code + '-001')).toBe(code)
    expect(LOCAL_LANGUAGES).toContain(
      localSpeechLanguage(code.includes('-') ? code : code + '-Latn-001')
    )
  }
  expect(localSpeechLanguage('uk', 'ru')).toBe('uk')
  expect(localSpeechLanguage('', 'ru-RU')).toBe('ru')
  expect(localSpeechLanguage('unsupported', 'unsupported')).toBe('en')
})

it('stores common weights once and preserves them when another pack is deleted', async () => {
  const database = new IDBFactory()
  const russian = indexedSpeechStore(database, 'ru')
  const japanese = indexedSpeechStore(database, 'ja')
  const bytes = (value: number) => Uint8Array.of(value).buffer
  await russian.write([bytes(1), bytes(2), bytes(3)], new AbortController().signal)
  const common = await japanese.readShared()
  expect(common).toEqual([bytes(2), bytes(3)])
  await japanese.write([bytes(4), ...(common ?? [])], new AbortController().signal)
  await russian.remove()
  expect(await japanese.read()).toEqual([bytes(4), bytes(2), bytes(3)])
  await japanese.remove()
  expect(await japanese.readShared()).toBeUndefined()
})

const file = {
  name: 'sample.gz',
  size: 3,
  hash: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
}

it('refuses an unknown checksum before opening the network and can retry after going offline', async () => {
  const signal = new AbortController().signal
  const request = vi
    .fn<typeof fetch>()
    .mockRejectedValueOnce(new TypeError('Offline'))
    .mockResolvedValueOnce(new Response('abc'))
  await expect(
    downloadSpeechFile({ ...file, hash: '' }, signal, () => {}, request)
  ).rejects.toThrow('Missing model checksum')
  expect(request).not.toHaveBeenCalled()
  await expect(downloadSpeechFile(file, signal, () => {}, request)).rejects.toThrow('Offline')
  await expect(downloadSpeechFile(file, signal, () => {}, request)).resolves.toHaveProperty(
    'byteLength',
    3
  )
})

it('rejects a same-size response with the wrong SHA-256', async () => {
  const signal = new AbortController().signal
  await expect(
    downloadSpeechFile(
      file,
      signal,
      () => {},
      async () => new Response('bad')
    )
  ).rejects.toThrow('SHA-256')
})

it('cancels a download and restarts it from the beginning', async () => {
  const controller = new AbortController()
  const request = vi.fn(async () => new Response('abc'))
  await expect(
    downloadSpeechFile(file, controller.signal, () => controller.abort(), request)
  ).rejects.toHaveProperty('name', 'AbortError')
  const bytes = await downloadSpeechFile(file, new AbortController().signal, () => {}, request)
  expect(new TextDecoder().decode(bytes)).toBe('abc')
  expect(request).toHaveBeenCalledTimes(2)
})

it('publishes atomically across windows and lets a reader finish after deletion', async () => {
  const storage = new IDBFactory()
  const first = indexedSpeechStore(storage)
  const second = indexedSpeechStore(storage)
  const chunks = [new Uint8Array([5]).buffer]
  const signal = new AbortController().signal
  expect(await first.has()).toBe(false)
  await Promise.all([first.write(chunks, signal), second.write(chunks, signal)])
  const leased = await second.read()
  await first.remove()
  expect(await second.read()).toBeUndefined()
  expect(leased).toEqual(chunks)
})

it('leaves storage retryable if a write fails with quota exhaustion', async () => {
  const store = indexedSpeechStore(new IDBFactory())
  const { IDBObjectStore } = await import('fake-indexeddb')
  const put = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementationOnce(() => {
    throw new DOMException('Storage is full', 'QuotaExceededError')
  })
  try {
    const signal = new AbortController().signal
    const files = [new Uint8Array([1]).buffer]
    await expect(store.write(files, signal)).rejects.toHaveProperty('name', 'QuotaExceededError')
    expect(await store.has()).toBe(false)
    await store.write(files, signal)
    expect(await store.has()).toBe(true)
  } finally {
    put.mockRestore()
  }
})
