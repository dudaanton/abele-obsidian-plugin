import { inflateSync, strFromU8 } from 'fflate'

/** Expands what the build packed into `main.js`; see `scripts/packed-assets.mjs`. */
export function unpackBytes(packed: string): Uint8Array {
  const binary = atob(packed)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i)
  return inflateSync(bytes)
}

export function unpackText(packed: string): string {
  return strFromU8(unpackBytes(packed))
}
