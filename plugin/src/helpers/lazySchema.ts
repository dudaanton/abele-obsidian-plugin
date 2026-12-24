interface Deferred<T> {
  make: (() => T) | null
  /** Nothing until `make` has run. */
  made: T
}

function schemaOf<T extends object>(target: Deferred<T>): T {
  if (target.make) {
    target.made = target.make()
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
  const target: Deferred<T> = { make, made: undefined as unknown as T }
  return new Proxy(target, traps) as unknown as T
}
