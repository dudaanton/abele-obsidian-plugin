// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { parseAst } from 'vite'
import { z } from 'zod'
import { lazySchema } from '@/helpers/lazySchema'
import { deferSchemas } from '../../scripts/lazy-schemas.mjs'

const defer = (code: string) => deferSchemas(code, parseAst(code), '/helper')
const deferred = (code: string) => (defer(code) ?? '').split('__lazySchema(() => (').length - 1

describe('which declarations are deferred', () => {
  it('wraps whole schemas, the ones built from them, and those inside a plain shape', () => {
    expect(deferred(`import { z } from 'zod'; export const A = z.object({ id: z.string() })`)).toBe(
      1
    )
    expect(
      deferred(`import { z } from 'zod'
        const id = z.string().min(1)
        export const A = id.nullable()
        export const Methods = { read: z.object({ id }), list: [z.array(id)] }
        export const B = Object.freeze({ ...{ id: id.optional() } })`)
    ).toBe(5)
    expect(
      deferred(`import { z } from 'zod'; import { ASchema } from './a.js'
        export const BSchema = ASchema.extend({ id: z.string() }).strict()`)
    ).toBe(1)
  })

  it('leaves everything else as it is written', () => {
    for (const body of [
      `export const parsed = z.string().parse('sample')`,
      `export const read = (value) => z.string().parse(value)`,
      `export function make() { const inner = z.string(); return inner }`,
      `export const described = z.string().describe('kept by identity')`,
      `export const outer = z.object({ id: z.string().meta({ title: 'kept' }) })`,
      `let kinds = ['a']; export const Kind = z.enum(kinds); kinds = ['b']`,
      `export let changed = other.object({})`,
      `export const same = Known`,
    ])
      expect(defer(`import { z } from 'zod'; ${body}`), body).toBeNull()
    expect(defer(`import { z } from './own'; export const A = z.object({})`)).toBeNull()
  })

  it('keeps every line where it was and lets an unused schema go', () => {
    const code = `import { z } from 'zod'\n\nexport const A = z\n  .object({})\n  .strict()\nexport const last = 1\n`
    const result = defer(code)!
    expect(result.split('\n').length).toBe(code.split('\n').length)
    expect(result.split('\n')[5]).toBe('export const last = 1')
    expect(result).toContain('/*#__PURE__*/__lazySchema(')
  })
})

describe('a deferred schema', () => {
  it('is built once, by the first thing asked of it', () => {
    const make = vi.fn(() => z.object({ id: z.string() }))
    const schema = lazySchema(make)
    const outer = lazySchema(() => z.object({ inner: schema.optional() }))
    expect(make).not.toHaveBeenCalled()
    expect(outer.parse({ inner: { id: 'a' } })).toEqual({ inner: { id: 'a' } })
    expect(outer.safeParse({ inner: { id: 1 } }).success).toBe(false)
    expect(make).toHaveBeenCalledTimes(1)
  })

  it('answers as the schema itself does', () => {
    const real = z.object({ kind: z.literal('a'), n: z.number().default(3) }).strict()
    const schema = lazySchema(() => real)
    expect(schema).toBeInstanceOf(z.ZodObject)
    expect(schema).toBeInstanceOf(z.ZodType)
    expect(Object.keys(schema)).toEqual(Object.keys(real))
    expect(Object.getOwnPropertyDescriptor(schema, '_zod')?.value).toBe(real._zod)
    expect('shape' in schema).toBe(true)
    expect(schema.shape).toBe(real.shape)
    expect(schema['~standard'].vendor).toBe('zod')
    expect(z.toJSONSchema(schema)).toEqual(z.toJSONSchema(real))
    expect(schema.safeParse({ kind: 'b', extra: 1 }).error?.issues).toEqual(
      real.safeParse({ kind: 'b', extra: 1 }).error?.issues
    )
  })

  it.each<[string, () => z.ZodType]>([
    ['default', () => z.number().default(10)],
    ['refined default', () => z.number().default(10).refine(Boolean)],
    ['optional', () => z.string().optional()],
    ['nullish', () => z.string().nullish()],
    ['prefault', () => z.string().prefault('a')],
    ['nonoptional', () => z.string().optional().nonoptional()],
    ['catch', () => z.string().catch('a')],
    ['pipe', () => z.string().pipe(z.string().min(1))],
    ['readonly', () => z.array(z.string()).readonly()],
    ['lazy', () => z.lazy(() => z.string())],
    ['nullable', () => z.string().nullable()],
  ])('is described like the schema itself when it wraps another: %s', (_name, make) => {
    for (const options of [{}, { io: 'input' }, { target: 'openapi-3.0' }, { reused: 'ref' }]) {
      const params = options as Parameters<typeof z.toJSONSchema>[1]
      const inside = (one: z.ZodType) => z.object({ a: one, b: z.array(one) })
      const real = make()
      const schema = lazySchema(make)
      expect(z.toJSONSchema(schema, params)).toEqual(z.toJSONSchema(real, params))
      expect(z.toJSONSchema(inside(schema), params)).toEqual(z.toJSONSchema(inside(real), params))
      // Asking twice, and through a schema made from it, leaves nothing behind.
      expect(z.toJSONSchema(schema, params)).toEqual(z.toJSONSchema(real, params))
      expect(z.toJSONSchema(schema.optional(), params)).toEqual(
        z.toJSONSchema(real.optional(), params)
      )
    }
  })

  it('takes part in unions, extensions and refinements', async () => {
    const a = lazySchema(() => z.object({ kind: z.literal('a'), id: z.string() }))
    const b = lazySchema(() =>
      a
        .omit({ id: true })
        .extend({ kind: z.literal('b') })
        .strict()
    )
    const either = lazySchema(() => z.discriminatedUnion('kind', [a, b]))
    const checked = lazySchema(() => z.array(either).refine((all) => all.length < 3, 'too many'))
    expect(checked.parse([{ kind: 'a', id: 'x' }, { kind: 'b' }])).toHaveLength(2)
    expect(checked.safeParse([{ kind: 'c' }]).success).toBe(false)
    expect(checked.safeParse(Array(3).fill({ kind: 'b' })).error?.issues[0].message).toBe(
      'too many'
    )
    expect(await a.partial().parseAsync({})).toEqual({})
    expect(either.options).toEqual([a, b])
    expect(z.lazy(() => either).parse({ kind: 'b' })).toEqual({ kind: 'b' })
  })

  it('tries again when building it failed', () => {
    let fail = true
    const schema = lazySchema(() => {
      if (fail) throw new Error('sample failure')
      return z.string()
    })
    expect(() => schema.parse('a')).toThrow('sample failure')
    fail = false
    expect(schema.parse('a')).toBe('a')
  })
})
