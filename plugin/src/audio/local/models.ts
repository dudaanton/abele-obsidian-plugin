export const MODEL_HOST = 'raw.githubusercontent.com'
const MODEL_ROOT = `https://${MODEL_HOST}/dkaraush/tinyasr/c2e03f26442ab2e4b9e14c3919a85eede2f86d84/models/`

export const LOCAL_LANGUAGES = ['en', 'ru', 'uk'] as const
export function localSpeechLanguage(selected?: string, locale?: string): string {
  const language = [selected, locale].map((value) => value?.toLowerCase().split(/[-_]/)[0])
  return language.find((value) => LOCAL_LANGUAGES.some((code) => code === value)) ?? 'en'
}

export interface SpeechFile {
  name: string
  size: number
  hash: string
}

export const SPEECH_FILES: readonly SpeechFile[] = [
  {
    name: 'en-ru-uk.tzf.gz',
    size: 33400935,
    hash: '5215d4e6c90b9c119f1267862d83833ba5b6ea9c28c5df4ebefe4265e26f2f53',
  },
  {
    name: 'silero_vad.onnx.gz',
    size: 1936861,
    hash: '4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13',
  },
  {
    name: 'tinypar.tpar.gz',
    size: 714848,
    hash: 'e8b35212b43fd673de7fd86ced813fe44a2b126132a52b1c394d227e04917f4c',
  },
]

export const SPEECH_BYTES = SPEECH_FILES.reduce((total, file) => total + file.size, 0)
export const SPEECH_MODEL_ID = SPEECH_FILES.map((file) => file.hash).join(':')

export async function downloadSpeechFile(
  file: SpeechFile,
  signal: AbortSignal,
  onBytes: (bytes: number) => void,
  request: typeof fetch
): Promise<ArrayBuffer> {
  if (!/^[0-9a-f]{64}$/.test(file.hash)) throw new Error('Missing model checksum')
  signal.throwIfAborted()
  const response = await request(MODEL_ROOT + file.name, {
    signal,
    redirect: 'error',
    credentials: 'omit',
  })
  if (!response.ok || !response.body)
    throw new Error(`Model download failed (HTTP ${response.status})`)
  const bytes = new Uint8Array(file.size)
  const reader = response.body.getReader()
  let offset = 0
  try {
    while (true) {
      signal.throwIfAborted()
      const { done, value } = await reader.read()
      if (done) break
      if (value.length > bytes.length - offset) throw new Error('Unexpected model size')
      bytes.set(value, offset)
      offset += value.length
      onBytes(value.length)
    }
  } finally {
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
  await verifySpeechFile(file, bytes.buffer, offset)
  signal.throwIfAborted()
  return bytes.buffer
}

export async function verifySpeechFile(
  file: SpeechFile,
  bytes: ArrayBuffer,
  size = bytes.byteLength
) {
  if (size !== file.size || bytes.byteLength !== file.size) throw new Error('Unexpected model size')
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  const hash = Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('')
  if (hash !== file.hash) throw new Error('Model SHA-256 mismatch')
}
