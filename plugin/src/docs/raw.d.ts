/**
 * Markdown carried compressed and read as text by calling the import; see
 * `scripts/packed-assets.mjs`.
 *
 * Vite's own `vite/client` types declare this, but the plugin's tsconfig does not pull them in
 * — it compiles `src` alone. One line here is cheaper than widening the whole configuration.
 */
declare module '*.md?packed' {
  const read: () => string
  export default read
}
