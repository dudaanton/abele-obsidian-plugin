export const FILE_SAMPLES = 30 * 16000
export type SpeechPieces = Iterable<ArrayBuffer> | AsyncIterable<ArrayBuffer>

/** Slice only after the worker acknowledges the prior piece. The input stays retryable. */
export function* wavPieces(wav: Uint8Array): Generator<ArrayBuffer> {
  const limit = FILE_SAMPLES * 2
  for (let at = 44; at < wav.length; at += limit) {
    yield wav.slice(at, at + limit).buffer
  }
}
