// Two devices change one saved request: a node that keeps revisions refuses the save made over
// something its author never saw. An older node is asked nothing about it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { forgetRequestSecrets, RequestsModel } from '@/requests/RequestsModel'
import { nodeHttpRevisions } from '@/requests/wire'
import { doc, fakeNode, ports } from '../helpers/requestsFakeNode'

const id = 'Samples/Create sample.http'
const STALE = 'The data has changed. Refresh before trying again.'
const ELSEWHERE = 'This request was changed on another device.'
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
    expect(model.entry(id)).toMatchObject({ error: `Not saved: ${ELSEWHERE}`, unsaved: true })
    expect(model.entry(id).doc?.url).toBe('https://example.test/typed')
  })

  /** Typed here after another device wrote its own, and refused. */
  const refused = async () => {
    const { node, model } = await opened()
    node.files.set(id, at('elsewhere'))
    model.change(id, at('typed'))
    await vi.advanceTimersByTimeAsync(1000)
    return { node, model }
  }

  it('keeps what was typed when it is read again, by the tab or by an agent', async () => {
    const { node, model } = await refused()
    await model.open(id)
    expect(model.entry(id).doc?.url).toBe('https://example.test/typed')
    expect(model.entry(id).error).toBe(`Not saved: ${ELSEWHERE}`)
    await expect(model.replace(id, at('agent'))).rejects.toThrow(ELSEWHERE)
    expect(model.entry(id).doc?.url).toBe('https://example.test/typed')
    expect(node.files.get(id)?.url).toBe('https://example.test/elsewhere')
  })

  it('is not sent or renamed until one of the two is chosen, but can be copied', async () => {
    const { node, model } = await refused()
    await expect(model.send(id, { interactive: true })).rejects.toThrow(ELSEWHERE)
    await expect(model.rename(id, 'Other')).rejects.toThrow(ELSEWHERE)
    expect(node.sent).toHaveLength(0)
    const copy = await model.duplicate(id)
    expect(node.files.get(copy)?.url).toBe('https://example.test/typed')
  })

  it('goes on from the node’s version when that is chosen', async () => {
    const { node, model } = await refused()
    await model.takeTheirs(id)
    expect(model.entry(id).doc?.url).toBe('https://example.test/elsewhere')
    expect(model.entry(id).error).toBeUndefined()
    model.change(id, at('again'))
    await model.flush(id)
    expect(node.files.get(id)?.url).toBe('https://example.test/again')
  })

  it('goes on from what was typed when that is chosen, the last of it too', async () => {
    const { node, model } = await refused()
    model.change(id, at('typed-on'))
    await model.keepMine(id)
    expect(node.files.get(id)?.url).toBe('https://example.test/typed-on')
    expect(model.entry(id).error).toBeUndefined()
    model.change(id, at('again'))
    await model.flush(id)
    expect(node.files.get(id)?.url).toBe('https://example.test/again')
  })

  it('keeps what was typed when the request was deleted there, and can write it again', async () => {
    const { node, model } = await opened()
    node.files.delete(id)
    model.change(id, at('typed'))
    await vi.advanceTimersByTimeAsync(1000)
    await expect(model.takeTheirs(id)).rejects.toThrow()
    expect(model.entry(id).doc?.url).toBe('https://example.test/typed')
    await model.keepMine(id)
    expect(node.files.get(id)?.url).toBe('https://example.test/typed')
  })

  it('does not drop what is typed while the node’s version is read', async () => {
    const { node, model } = await refused()
    const read = node.rpc.read.bind(node.rpc)
    vi.spyOn(node.rpc, 'read').mockImplementationOnce(async (...args) => {
      const answer = await read(...args)
      model.change(id, at('typed-on'))
      return answer
    })
    await model.takeTheirs(id)
    expect(model.entry(id).doc?.url).toBe('https://example.test/typed-on')
  })

  it('leaves the choice in sight while typing goes on', async () => {
    const { model } = await refused()
    model.change(id, at('typed-on'))
    expect(model.entry(id).error).toBe(`Not saved: ${ELSEWHERE}`)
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

describe('an edit the node did not take', () => {
  it('is kept when the request is opened again, and saved once the node answers', async () => {
    const { node, model } = await opened()
    vi.spyOn(node.rpc, 'save').mockRejectedValueOnce(new Error('disconnected'))
    model.change(id, at('typed'))
    await vi.advanceTimersByTimeAsync(1000)
    await model.open(id)
    expect(model.entry(id).doc?.url).toBe('https://example.test/typed')
    await model.flush(id)
    expect(node.files.get(id)?.url).toBe('https://example.test/typed')
    expect(model.entry(id).error).toBeUndefined()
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

describe('values a script gives', () => {
  const other = 'Samples/Read sample.http'
  /** Two requests whose scripts keep a value of their own, a new one each time. */
  const scripted = async (when: 'before' | 'after') => {
    const node = fakeNode({ revisions: true })
    node.files.set(id, doc({ scripts: { [when]: 'One' } }))
    node.files.set(other, doc({ name: 'Read sample', scripts: { [when]: 'Two' } }))
    let n = 0
    const run = vi.fn(async (name: string) => ({ vars: { nonce: `n${++n}`, [name]: 'kept' } }))
    const model = new RequestsModel(node.rpc, 'project-1', ports({ scripts: { run } }))
    await model.load()
    const kept = () =>
      Object.fromEntries(node.envs.get('local')!.vars.map((v) => [v.key, v.value] as const))
    return { node, model, kept }
  }

  it.each(['before', 'after'] as const)(
    'are all kept when two sends go together, run %s them',
    async (when) => {
      const { node, model, kept } = await scripted(when)
      await Promise.all([id, other].map((r) => model.send(r, { interactive: true })))
      expect(node.sent).toHaveLength(2)
      expect(kept()).toMatchObject({ nonce: 'n2', One: 'kept', Two: 'kept' })
    }
  )

  it('go beside what another device changed, and the request goes out', async () => {
    const { node, model, kept } = await scripted('before')
    node.envs.set('local', {
      name: 'local',
      vars: [
        { key: 'base', value: 'https://elsewhere.test' },
        { key: 'region', value: 'north' },
      ],
    })
    await model.send(id, { interactive: true })
    expect(node.sent).toHaveLength(1)
    expect(kept()).toMatchObject({
      base: 'https://elsewhere.test',
      region: 'north',
      nonce: 'n1',
      One: 'kept',
    })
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
