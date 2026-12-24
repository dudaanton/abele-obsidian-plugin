interface Deferred<T> {
  make: (() => T) | null
  /** Nothing until `make` has run. */
  made: T
  /** What everyone else holds instead of `made`. */
  standIn: T
}

/** The parts of a zod schema and its JSON Schema conversion that `describeAsStandIn` touches. */
interface Describable {
  _zod?: {
    processJSONSchema?: (context: { seen: Map<unknown, unknown> }, ...rest: unknown[]) => void
  }
}

/**
 * Lets `z.toJSONSchema` describe a schema it was given by its stand-in.
 *
 * The conversion files its notes under the schema it was handed, the stand-in, while a schema that
 * wraps another (`optional`, `default`, `readonly`...) looks its own up by itself and fails without
 * them. For as long as the schema describes itself, it finds the stand-in's notes.
 */
function describeAsStandIn(made: object, standIn: object): void {
  const internals = (made as Describable)._zod
  const describe = internals?.processJSONSchema
  if (!internals || !describe) return
  internals.processJSONSchema = (context, ...rest) => {
    const { seen } = context
    const notes = seen.get(standIn)
    if (!notes) return describe(context, ...rest)
    const own = seen.get(made)
    seen.set(made, notes)
    try {
      describe(context, ...rest)
    } finally {
      if (own) seen.set(made, own)
      else seen.delete(made)
    }
  }
}

function schemaOf<T extends object>(target: Deferred<T>): T {
  if (target.make) {
    target.made = target.make()
    describeAsStandIn(target.made, target.standIn)
    target.make = null
  }
  return target.made
}

/**
 * One set of traps for every schema. Getters run against the schema itself, so whatever they
 * remember is kept there; methods get the stand-in as `this`, which reads through the same way.
 */
const traps: ProxyHandler<Deferred<object>> = {
  get: (target, key) => (schemaOf(target) as Record<PropertyKey, unknown>)[key],
  set: (target, key, value) => Reflect.set(schemaOf(target), key, value),
  has: (target, key) => Reflect.has(schemaOf(target), key),
  deleteProperty: (target, key) => Reflect.deleteProperty(schemaOf(target), key),
  defineProperty: (target, key, descriptor) =>
    Reflect.defineProperty(schemaOf(target), key, descriptor),
  getPrototypeOf: (target) => Reflect.getPrototypeOf(schemaOf(target)),
  ownKeys: (target) => Reflect.ownKeys(schemaOf(target)),
  getOwnPropertyDescriptor(target, key) {
    const found = Reflect.getOwnPropertyDescriptor(schemaOf(target), key)
    // A proxy may only report as fixed what its own target has.
    return found && { ...found, configurable: true }
  },
}

/**
 * A schema built the first time anything is asked of it.
 *
 * Written by the build around the schemas modules declare at their top level
 * (`scripts/lazy-schemas.mjs`), not by hand: the protocols alone declare over a thousand, and a
 * start needs a handful.
 */
export function lazySchema<T extends object>(make: () => T): T {
  const target = { make } as Deferred<T>
  target.standIn = new Proxy(target, traps) as unknown as T
  return target.standIn
}
