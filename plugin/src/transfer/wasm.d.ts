declare module '*.wasm?packed' {
  /** The module's bytes, expanded on each call; see `scripts/packed-assets.mjs`. */
  const read: () => Uint8Array
  export default read
}
