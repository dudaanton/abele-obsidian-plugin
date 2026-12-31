// @vitest-environment node
import { readFile } from 'node:fs/promises'
import { gzipSync } from 'node:zlib'
import { expect, it } from 'vitest'
import { loadSpeechEngine } from '@/audio/local/engine'

it('reports the real engine’s reason for refusing a corrupt model', async () => {
  const wasm = await readFile(new URL('../../src/audio/local/tinyasr.wasm', import.meta.url))
  const fake = gzipSync(new Uint8Array(32))
  const buffer = (bytes: Buffer) => Uint8Array.from(bytes).buffer
  await expect(loadSpeechEngine(buffer(wasm), [buffer(fake), buffer(fake)])).rejects.toThrow(
    /tzf|magic|format/i
  )
})
