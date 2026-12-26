interface CanvasHost {
  viewRegistry?: Record<string, unknown>
  embedRegistry?: Record<string, unknown>
  workspace?: { trigger(name: string): void }
}

const nativeViews = new WeakMap<object, Record<string, unknown>>()

export function hasNativeCanvas(app: unknown): boolean {
  const registry = (app as CanvasHost).viewRegistry
  if (!registry) return false
  const views =
    nativeViews.get(registry) ?? (registry.viewByType as Record<string, unknown> | undefined)
  return typeof views?.canvas === 'function'
}

/** Supply defaults at lookup time. Host mutations always see and update their original tables. */
function fallback(
  registry: Record<string, unknown> | undefined,
  defaults: Record<string, unknown>,
  mutations: string[],
  onCanvasViewRegistered?: () => void
): () => void {
  if (!registry) return () => {}
  let mutating = 0
  let live = true
  const undo: Array<() => void> = []
  for (const [name, value] of Object.entries(defaults)) {
    const table = registry[name]
    if (!table || typeof table !== 'object') continue
    const providesCanvas = () =>
      !mutating && Reflect.isExtensible(table) && !Object.hasOwn(table, 'canvas')
    const proxy = new Proxy(table, {
      get(target, key, receiver) {
        return key === 'canvas' && providesCanvas() ? value : Reflect.get(target, key, receiver)
      },
      has(target, key) {
        return Reflect.has(target, key) || (key === 'canvas' && providesCanvas())
      },
      getOwnPropertyDescriptor(target, key) {
        if (key === 'canvas' && providesCanvas())
          return { value, writable: true, enumerable: true, configurable: true }
        return Reflect.getOwnPropertyDescriptor(target, key)
      },
      ownKeys(target) {
        const keys = Reflect.ownKeys(target)
        if (providesCanvas()) keys.push('canvas')
        return keys
      },
    })
    registry[name] = proxy
    undo.push(() => {
      if (registry[name] === proxy) registry[name] = table
    })
  }
  for (const name of mutations) {
    const original = registry[name]
    if (typeof original !== 'function') continue
    const own = Object.getOwnPropertyDescriptor(registry, name)
    const wrapped = function (this: unknown, ...args: unknown[]): unknown {
      mutating++
      try {
        const result: unknown = Reflect.apply(original, this, args)
        if (name === 'registerView' && args[0] === 'canvas' && onCanvasViewRegistered)
          queueMicrotask(() => {
            if (live) onCanvasViewRegistered()
          })
        return result
      } finally {
        mutating--
      }
    }
    registry[name] = wrapped
    undo.push(() => {
      if (registry[name] !== wrapped) return
      if (own) Object.defineProperty(registry, name, own)
      else delete registry[name]
    })
  }
  return () => {
    live = false
    for (const restore of undo) restore()
  }
}

export function installCanvasFallback(
  app: unknown,
  type: string,
  view: unknown,
  embed: unknown,
  onCanvasViewRegistered?: () => void
): () => void {
  const { viewRegistry, embedRegistry, workspace } = app as CanvasHost
  if (viewRegistry?.viewByType && typeof viewRegistry.viewByType === 'object')
    nativeViews.set(viewRegistry, viewRegistry.viewByType as Record<string, unknown>)
  const restoreViews = fallback(
    viewRegistry,
    { typeByExtension: type, viewByType: view },
    ['registerView', 'unregisterView', 'registerExtensions', 'unregisterExtensions'],
    onCanvasViewRegistered
  )
  const restoreEmbeds = fallback(embedRegistry, { embedByExtension: embed }, [
    'registerEmbed',
    'unregisterEmbed',
    'registerExtension',
    'unregisterExtension',
    'registerExtensions',
    'unregisterExtensions',
  ])
  workspace?.trigger('extensions-updated')
  return () => {
    restoreEmbeds()
    restoreViews()
    if (viewRegistry) nativeViews.delete(viewRegistry)
    workspace?.trigger('extensions-updated')
  }
}
