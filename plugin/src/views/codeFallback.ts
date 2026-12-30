interface Registry {
  getTypeByExtension(extension: string): string | undefined
}

/** Leaf opening uses this lookup. Embed selection and extension ownership use other registries. */
export function installCodeFallback(app: unknown, viewType: string): () => void {
  const registry = (app as { viewRegistry?: Partial<Registry> }).viewRegistry
  const previous = registry?.getTypeByExtension
  if (!registry || typeof previous !== 'function') return () => {}
  const own = Object.getOwnPropertyDescriptor(registry, 'getTypeByExtension')
  let active = true
  const lookup = function (this: Registry, extension: string) {
    const type = previous.call(this, extension)
    return active && (typeof type !== 'string' || !type) ? viewType : type
  }
  registry.getTypeByExtension = lookup
  return () => {
    active = false
    if (registry.getTypeByExtension !== lookup) return
    if (own) Object.defineProperty(registry, 'getTypeByExtension', own)
    else delete registry.getTypeByExtension
  }
}
