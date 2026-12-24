// Two devices change one saved request: a node that keeps revisions refuses the save made over
// something its author never saw. An older node is asked nothing about it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { forgetRequestSecrets, RequestsModel } from '@/requests/RequestsModel'
import { nodeHttpRevisions } from '@/requests/wire'
import { doc, fakeNode, ports } from '../helpers/requestsFakeNode'

const id = 'Samples/Create sample.http'
const STALE = 'The data has changed. Refresh before trying again.'
const at = (path: string) => doc({ url: `https://example.test/${path}` })

const opened = async (revisions = true) => {
  const node = fakeNode({ revisions })
  const model = new RequestsModel(node.rpc, 'project-1', ports())
  await model.load()
  await model.open(id)
  return { node, model }
}
beforeEach(() => {
  forgetRequestSecrets()
  vi.useFakeTimers()
})
afterEach(() => vi.useRealTimers())

describe('a request changed on another device', () => {
  it('is not overwritten by an edit of what it was', async () => {
    const { node, model } = await opened()
    node.files.set(id, at('elsewhere'))
    model.change(id, at('typed'))
    await vi.advanceTimersByTimeAsync(1000)
    expect(node.files.get(id)?.url).toBe('https://example.test/elsewhere')
    expect(model.entry(id).error).toBe(`Not saved: ${STALE}`)
    expect(model.entry(id).doc?.url).toBe('https://example.test/typed')
  })

  it('is saved again once it was read again', async () => {
    const { node, model } = await opened()
    node.files.set(id, at('elsewhere'))
    model.change(id, at('typed'))
    await vi.advanceTimersByTimeAsync(1000)
    await model.open(id)
    expect(model.entry(id).doc?.url).toBe('https://example.test/elsewhere')
    model.change(id, at('again'))
    await model.flush(id)
    expect(node.files.get(id)?.url).toBe('https://example.test/again')
  })

  it('is not renamed over', async () => {
    const { node, model } = await opened()
    node.files.set(id, at('elsewhere'))
    await expect(model.rename(id, 'Other')).rejects.toThrow(STALE)
    expect([...node.files.keys()]).toEqual([id])
  })

  it('is not replaced by an agent, which finds the new one when it reads again', async () => {
    const { node, model } = await opened()
    node.files.set(id, at('elsewhere'))
    await expect(model.replace(id, at('agent'))).rejects.toThrow(STALE)
    expect(model.entry(id).doc?.url).toBe('https://example.test/elsewhere')
    await model.replace(id, at('agent'))
    expect(node.files.get(id)?.url).toBe('https://example.test/agent')
  })
})

describe('the saves of one device', () => {
  /** Holds every save until it is let go, in the order they were sent. */
  const slow = (node: ReturnType<typeof fakeNode>) => {
    const save = node.rpc.save.bind(node.rpc)
    const go: (() => void)[] = []
    vi.spyOn(node.rpc, 'save').mockImplementation(async (...args) => {
      await new Promise<void>((resolve) => go.push(resolve))
      return save(...args)
    })
    return go
  }

  it('do not refuse each other', async () => {
    const { node, model } = await opened()
    const go = slow(node)
    model.change(id, at('one'))
    await vi.advanceTimersByTimeAsync(1000)
    model.change(id, at('two'))
    await vi.advanceTimersByTimeAsync(1000)
    expect(go).toHaveLength(1)
    go[0]()
    await vi.advanceTimersByTimeAsync(0)
    go[1]()
    await vi.advanceTimersByTimeAsync(0)
    expect(node.files.get(id)?.url).toBe('https://example.test/two')
    expect(model.entry(id).error).toBeUndefined()
  })

  it('go on after a rename', async () => {
    const { node, model } = await opened()
    const to = await model.rename(id, 'Other')
    model.change(to, { ...at('typed'), name: 'Other' })
    await model.flush(to)
    expect(node.files.get(to)?.url).toBe('https://example.test/typed')
  })

  it('go on after one whose answer never came, though it was written', async () => {
    const { node, model } = await opened()
    const save = node.rpc.save.bind(node.rpc)
    vi.spyOn(node.rpc, 'save').mockImplementationOnce(async (...args) => {
      await save(...args)
      throw Object.assign(new Error('outcome_unknown'), { code: 'outcome_unknown' })
    })
    model.change(id, at('one'))
    await vi.advanceTimersByTimeAsync(1000)
    expect(model.entry(id).error).toContain('Not saved')
    model.change(id, at('two'))
    await model.flush(id)
    expect(node.files.get(id)?.url).toBe('https://example.test/two')
  })

  /** Fails saves one by one: written first or not, and with what. */
  const failing = (node: ReturnType<typeof fakeNode>, saves: { written: boolean }[]) => {
    const save = node.rpc.save.bind(node.rpc)
    vi.spyOn(node.rpc, 'save').mockImplementation(async (...args) => {
      const next = saves.shift()
      if (!next || next.written) {
        const saved = await save(...args)
        if (!next) return saved
      }
      throw Object.assign(new Error('outcome_unknown'), { code: 'outcome_unknown' })
    })
  }

  it('go on when only the first of two without an answer was written', async () => {
    const { node, model } = await opened()
    failing(node, [{ written: true }, { written: false }])
    model.change(id, at('one'))
    await vi.advanceTimersByTimeAsync(1000)
    model.change(id, at('two'))
    await vi.advanceTimersByTimeAsync(1000)
    model.change(id, at('three'))
    await model.flush(id)
    expect(node.files.get(id)?.url).toBe('https://example.test/three')
    expect(model.entry(id).error).toBeUndefined()
  })

  it('go on when the answer is lost again to the save tried over', async () => {
    const { node, model } = await opened()
    const save = node.rpc.save.bind(node.rpc)
    const lost = () => Object.assign(new Error('outcome_unknown'), { code: 'outcome_unknown' })
    let n = 0
    vi.spyOn(node.rpc, 'save').mockImplementation(async (...args) => {
      const saved = await save(...args)
      // A refusal is thrown above: these are the first and the one tried over after it.
      if (++n <= 2) throw lost()
      return saved
    })
    model.change(id, at('one'))
    await vi.advanceTimersByTimeAsync(1000)
    model.change(id, at('two'))
    await vi.advanceTimersByTimeAsync(1000)
    expect(node.files.get(id)?.url).toBe('https://example.test/two')
    model.change(id, at('three'))
    await model.flush(id)
    expect(node.files.get(id)?.url).toBe('https://example.test/three')
  })

  it('leave at once when the plugin unloads while another is on its way', async () => {
    const { node, model } = await opened()
    const go = slow(node)
    model.change(id, at('one'))
    await vi.advanceTimersByTimeAsync(1000)
    model.change(id, at('two'))
    model.destroy()
    expect(go).toHaveLength(2)
    go.forEach((f) => f())
    await vi.advanceTimersByTimeAsync(0)
    expect(node.files.get(id)?.url).toBe('https://example.test/two')
  })
})

describe('an environment changed on another device', () => {
  const vars = (value: string) => [{ key: 'base', value }]

  it('is not overwritten, and shows the new values when opened again', async () => {
    const { node, model } = await opened()
    const base = model.state.env!
    node.envs.set('local', { name: 'local', vars: vars('https://elsewhere.test') })
    await expect(
      model.saveEnvironment({ ...base, vars: vars('https://typed.test') })
    ).rejects.toThrow(STALE)
    expect(node.envs.get('local')?.vars).toEqual(vars('https://elsewhere.test'))
    expect(model.state.env?.vars).toEqual(vars('https://elsewhere.test'))
    await model.saveEnvironment({ ...model.state.env!, vars: vars('https://typed.test') })
    await model.saveEnvironment({ ...model.state.env!, vars: vars('https://more.test') })
    expect(node.envs.get('local')?.vars).toEqual(vars('https://more.test'))
  })
})

describe('a node that keeps no revisions', () => {
  it('is asked for none and takes every save, as before', async () => {
    const { node, model } = await opened(false)
    node.files.set(id, at('elsewhere'))
    model.change(id, at('typed'))
    await model.flush(id)
    expect(node.files.get(id)?.url).toBe('https://example.test/typed')
    await model.saveEnvironment({ ...model.state.env!, vars: [] })
    expect(node.envs.get('local')?.vars).toEqual([])
    await model.rename(id, 'Other')
  })

  it('is told apart by what it says of itself', () => {
    const says = (http_v1: unknown) => ({ capabilities: { capabilities: { http_v1 } } })
    expect(nodeHttpRevisions(says({ status: 'supported', save_revision: true }))).toBe(true)
    expect(nodeHttpRevisions(says({ status: 'supported' }))).toBe(false)
    expect(nodeHttpRevisions(says({ status: 'unavailable', save_revision: true }))).toBe(false)
    expect(nodeHttpRevisions(undefined)).toBe(false)
  })
})
