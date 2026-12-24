import { describe, expect, it, vi } from 'vitest'
import { TFile, type App } from 'obsidian'
import { buildFakeVault } from '../helpers/fakeVault'
import { canvasDocuments } from '@/canvas/documentRegistry'
import { ObsidianCanvasStore } from '@/canvas/obsidianStore'
import { parseCanvas, serializeCanvas } from '@/canvas/core/model'
import { planCanvasEdit } from '@/canvas/core/service'

const path = 'sample.canvas',
  old = 'sample-assets/sample-image.svg',
  moved = 'sample-assets/sample-renamed.svg'
const initial = parseCanvas({
  nodes: [
    {
      id: 'image',
      type: 'file',
      file: old,
      subpath: '#sample',
      x: 0,
      y: 0,
      width: 100,
      height: 100,
      future: { file: old },
    },
    { id: 'group', type: 'group', background: old, x: -20, y: -20, width: 200, height: 200 },
    { id: 'text', type: 'text', text: 'Sample text', x: 300, y: 0, width: 100, height: 100 },
  ],
  edges: [],
  future: { file: old },
})
const edit = (x: number) => (graph: typeof initial) =>
  planCanvasEdit(graph, [{ op: 'update', id: 'image', patch: { x } }])
async function setup() {
  const app = buildFakeVault([
    { path, raw: serializeCanvas(initial) },
    { path: old, raw: '<svg/>' },
  ])
  Object.assign(app, { workspace: { getLeavesOfType: () => [] } })
  const host = app as unknown as App,
    store = new ObsidianCanvasStore(host),
    file = app.vault.getAbstractFileByPath(path) as TFile
  const lease = await store.open(file, {})
  const asset = app.vault.getAbstractFileByPath(old) as TFile
  const rename = async () => {
    await app.vault.rename(asset, moved)
    app.emit('vault', 'rename', asset, old)
  }
  const nativeRewrite = async () => {
    const graph = parseCanvas(await app.vault.read(file))
    graph.nodes[0].file = moved
    graph.nodes[1].background = moved
    await app.vault.modify(file, serializeCanvas(graph))
    app.emit('vault', 'modify', file)
    await canvasDocuments(host).flush(file)
  }
  return { app, host, store, file, lease, rename, nativeRewrite }
}
describe('canvas rename closure', () => {
  it('goes on editing when a moved note leaves its short link as it is written', async () => {
    const { app, host, file, lease } = await setup()
    const linked = parseCanvas(await app.vault.read(file))
    linked.nodes[2].text = 'See [[Sample note#Part|this]] and [[Sample note]]'
    await app.vault.modify(file, serializeCanvas(linked))
    app.emit('vault', 'modify', file)
    const note = await app.vault.create('sample-a/Sample note.md', 'Sample')
    await canvasDocuments(host).flush(file)
    await app.vault.rename(note, 'sample-b/Sample note.md')
    app.emit('vault', 'rename', note, 'sample-a/Sample note.md')
    await canvasDocuments(host).flush(file)
    expect(lease.document.referencesPending).toBe(false)
    expect(() => lease.document.beginDraft()).not.toThrow()
    lease.document.cancelDraft()
    // Under another name the short link is rewritten, so that is waited for.
    await app.vault.rename(note, 'sample-b/Sample other.md')
    app.emit('vault', 'rename', note, 'sample-b/Sample note.md')
    expect(lease.document.referencesPending).toBe(true)
  })
  it('stops waiting for a rewrite that never comes, and writes what was drawn before it', async () => {
    const { host, store, file, lease, rename, app } = await setup()
    lease.document.beginDraft()
    lease.document.updateDraft(edit(40))
    lease.document.finishDraft()
    const flush = vi.fn(async () => {
      await store.publishDraft(file)
      return true
    })
    lease.document.writes = { flush }
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      await rename()
      await vi.advanceTimersByTimeAsync(5_000)
      expect(lease.document.referencesPending).toBe(true)
      expect(flush).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(10_000)
    } finally {
      vi.useRealTimers()
    }
    await vi.waitFor(() => expect(lease.document.referencesPending).toBe(false))
    await vi.waitFor(() => expect(flush).toHaveBeenCalledTimes(1))
    await flush.mock.results[0].value
    await canvasDocuments(host).flush(file)
    expect(parseCanvas(await app.vault.read(file)).nodes[0]).toMatchObject({ file: old, x: 40 })
    expect(() => lease.document.beginDraft()).not.toThrow()
  })
  /** The host has still not rewritten the links when the wait for it ends. */
  const waitOut = async ({ host, file, lease, rename }: Awaited<ReturnType<typeof setup>>) => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      await rename()
      await vi.advanceTimersByTimeAsync(11_000)
    } finally {
      vi.useRealTimers()
    }
    await canvasDocuments(host).flush(file)
    expect(lease.document.referencesPending).toBe(false)
  }
  const draw = (document: Awaited<ReturnType<typeof setup>>['lease']['document'], x: number) => {
    document.beginDraft()
    document.updateDraft(edit(x))
    document.finishDraft()
  }
  it('takes a rewrite that comes after the wait into newer unwritten work and its history', async () => {
    const canvas = await setup()
    const { store, file, lease, nativeRewrite } = canvas
    await store.change(path, (await store.snapshot(path)).revision, edit(20))
    await waitOut(canvas)
    draw(lease.document, 40)
    await nativeRewrite()
    expect(lease.document.session.conflict).toBe(false)
    expect(lease.document.session.graph.nodes[0]).toMatchObject({ file: moved, x: 40 })
    const saved = await store.publishDraft(file)
    const undo = await store.undo(path, saved.revision)
    expect(undo.after.nodes[0]).toMatchObject({ file: moved, x: 20 })
    const again = await store.undo(path, undo.revision)
    expect(again.after.nodes[0]).toMatchObject({ file: moved, x: 0 })
  })
  it('takes a late rewrite after newer work was already written with the old path', async () => {
    const canvas = await setup()
    const { store, file, lease, nativeRewrite } = canvas
    await waitOut(canvas)
    draw(lease.document, 30)
    await store.publishDraft(file)
    draw(lease.document, 40)
    await nativeRewrite()
    expect(lease.document.session.conflict).toBe(false)
    expect(lease.document.session.graph.nodes[0]).toMatchObject({ file: moved, x: 40 })
  })
  it('takes a late rewrite of a file that was moved again after the wait', async () => {
    const canvas = await setup()
    const { app, host, file, lease } = canvas
    await waitOut(canvas)
    draw(lease.document, 40)
    const last = 'sample-assets/sample-last.svg',
      asset = app.vault.getAbstractFileByPath(moved) as TFile
    await app.vault.rename(asset, last)
    app.emit('vault', 'rename', asset, moved)
    expect(lease.document.referencesPending).toBe(true)
    const graph = parseCanvas(await app.vault.read(file))
    graph.nodes[0].file = last
    graph.nodes[1].background = last
    await app.vault.modify(file, serializeCanvas(graph))
    app.emit('vault', 'modify', file)
    await canvasDocuments(host).flush(file)
    expect(lease.document.referencesPending).toBe(false)
    expect(lease.document.session.conflict).toBe(false)
    expect(lease.document.session.graph.nodes[0]).toMatchObject({ file: last, x: 40 })
  })
  /** The picture moves once more, the canvas still holding the path from before both moves. */
  const moveAgain = async ({ app, host, file, lease }: Awaited<ReturnType<typeof setup>>) => {
    const last = 'sample-assets/sample-last.svg',
      asset = app.vault.getAbstractFileByPath(moved) as TFile
    await app.vault.rename(asset, last)
    app.emit('vault', 'rename', asset, moved)
    // The canvas is read again at once, before the host has written anything.
    await canvasDocuments(host).flush(file)
    expect(lease.document.referencesPending).toBe(true)
    return last
  }
  it('waits for the rewrite of a second move though the first was never written', async () => {
    const canvas = await setup()
    const { app, host, file, lease } = canvas
    await waitOut(canvas)
    draw(lease.document, 40)
    const last = await moveAgain(canvas)
    const graph = parseCanvas(await app.vault.read(file))
    graph.nodes[0].file = last
    graph.nodes[1].background = last
    await app.vault.modify(file, serializeCanvas(graph))
    app.emit('vault', 'modify', file)
    await canvasDocuments(host).flush(file)
    expect(lease.document.referencesPending).toBe(false)
    expect(lease.document.session.conflict).toBe(false)
    expect(lease.document.session.graph.nodes[0]).toMatchObject({ file: last, x: 40 })
  })
  it('stops waiting for the rewrite of a second move as well', async () => {
    const canvas = await setup()
    await waitOut(canvas)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      await moveAgain(canvas)
      await vi.advanceTimersByTimeAsync(11_000)
    } finally {
      vi.useRealTimers()
    }
    await canvasDocuments(canvas.host).flush(canvas.file)
    expect(canvas.lease.document.referencesPending).toBe(false)
    expect(() => canvas.lease.document.beginDraft()).not.toThrow()
  })
  it('takes the rewrite of the first path after a link added since was moved on', async () => {
    const canvas = await setup()
    const { app, host, file, lease } = canvas
    await waitOut(canvas)
    const write = async (change: (nodes: typeof initial.nodes) => void) => {
      const graph = parseCanvas(await app.vault.read(file))
      change(graph.nodes)
      await app.vault.modify(file, serializeCanvas(graph))
      app.emit('vault', 'modify', file)
      await canvasDocuments(host).flush(file)
    }
    draw(lease.document, 40)
    await canvas.store.publishDraft(file)
    await canvas.store.change(path, (await canvas.store.snapshot(path)).revision, (graph) => ({
      ...graph,
      nodes: [...graph.nodes, { ...graph.nodes[0], id: 'new', file: moved, y: 200 }],
    }))
    const last = await moveAgain(canvas)
    await write((nodes) => (nodes.find((node) => node.id === 'new')!.file = last))
    expect(lease.document.referencesPending).toBe(false)
    draw(lease.document, 60)
    await write((nodes) => {
      nodes[0].file = last
      nodes[1].background = last
    })
    expect(lease.document.session.conflict).toBe(false)
    expect(lease.document.session.graph.nodes[0]).toMatchObject({ file: last, x: 60 })
  })
  it('goes on waiting for a newer rename when the rewrite of an earlier one comes late', async () => {
    const canvas = await setup()
    const { app, host, file, lease, nativeRewrite } = canvas
    const other = await app.vault.create('sample-assets/sample-other.svg', '<svg/>')
    const both = parseCanvas(await app.vault.read(file))
    both.nodes.push({ ...both.nodes[0], id: 'other', file: other.path })
    await app.vault.modify(file, serializeCanvas(both))
    app.emit('vault', 'modify', file)
    await canvasDocuments(host).flush(file)
    await waitOut(canvas)
    draw(lease.document, 40)
    await app.vault.rename(other, 'sample-assets/sample-other-moved.svg')
    app.emit('vault', 'rename', other, 'sample-assets/sample-other.svg')
    await nativeRewrite()
    expect(lease.document.session.conflict).toBe(false)
    expect(lease.document.referencesPending).toBe(true)
    const graph = parseCanvas(await app.vault.read(file))
    graph.nodes[3].file = other.path
    await app.vault.modify(file, serializeCanvas(graph))
    app.emit('vault', 'modify', file)
    await canvasDocuments(host).flush(file)
    expect(lease.document.referencesPending).toBe(false)
    expect(lease.document.session.conflict).toBe(false)
    expect(lease.document.session.graph.nodes[0]).toMatchObject({ file: moved, x: 40 })
    expect(lease.document.session.graph.nodes[3].file).toBe(other.path)
  })
  it('keeps the way out of a failed agent change when a late rewrite comes', async () => {
    const canvas = await setup()
    const { app, store, lease, nativeRewrite } = canvas
    await waitOut(canvas)
    vi.spyOn(app.vault, 'process').mockRejectedValueOnce(new Error('Sample write failure'))
    await expect(
      store.change(path, (await store.snapshot(path)).revision, edit(50), undefined, {
        actor: 'sample-agent',
        tool: 'canvas_edit',
      })
    ).rejects.toThrow()
    const failed = lease.document.recovery
    expect(failed).not.toBeNull()
    await nativeRewrite()
    expect(lease.document.recovery?.proposal).toBe(failed.proposal)
    expect(lease.document.session.graph.nodes[0]).toMatchObject({ file: moved, x: 50 })
  })
  it.each([
    ['right after the rename', 0],
    ['at the end of the wait', 10_000],
  ])('goes on editing after one failed read %s', async (_when, failsAt) => {
    const { host, file, lease, rename } = await setup()
    const document = lease.document,
      flush = vi.fn(async () => true)
    draw(document, 40)
    document.writes = { flush }
    const load = vi.spyOn(document, 'load')
    const fail = () => load.mockRejectedValueOnce(new Error('Sample read failure'))
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      if (!failsAt) fail()
      await rename()
      await canvasDocuments(host).flush(file)
      if (failsAt) {
        await vi.advanceTimersByTimeAsync(failsAt - 1)
        fail()
      }
      await vi.advanceTimersByTimeAsync(2)
      await canvasDocuments(host).flush(file)
      expect(document.error).toContain('Sample read failure')
      await vi.advanceTimersByTimeAsync(11_000)
      await canvasDocuments(host).flush(file)
    } finally {
      vi.useRealTimers()
    }
    expect(document.referencesPending).toBe(false)
    expect(document.error).toBeNull()
    expect(flush).toHaveBeenCalledTimes(1)
  })
  it('stops trying to read a canvas nobody has open any more', async () => {
    const { host, file, lease, rename } = await setup()
    const load = vi.spyOn(lease.document, 'load').mockRejectedValue(new Error('Sample failure'))
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      await rename()
      await vi.advanceTimersByTimeAsync(11_000)
      await canvasDocuments(host).flush(file)
      lease.release()
      load.mockClear()
      await vi.advanceTimersByTimeAsync(40_000)
      expect(load).not.toHaveBeenCalled()
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })
  it('still refuses an outside edit that comes with a late rewrite', async () => {
    const canvas = await setup()
    const { app, host, file, lease } = canvas
    await waitOut(canvas)
    draw(lease.document, 40)
    const external = edit(90)(initial)
    external.nodes[0].file = moved
    external.nodes[1].background = moved
    await app.vault.modify(file, serializeCanvas(external))
    app.emit('vault', 'modify', file)
    await canvasDocuments(host).flush(file)
    expect(lease.document.session.conflict).toBe(true)
    expect(lease.document.session.graph.nodes[0].x).toBe(40)
  })
  it('blocks publication between the rename event and the native reference rewrite', async () => {
    const { app, store, file, lease, rename } = await setup()
    lease.document.beginDraft()
    lease.document.updateDraft(edit(40))
    lease.document.finishDraft()
    await rename()
    const process = vi.spyOn(app.vault, 'process')
    await expect(store.publishDraft(file)).rejects.toThrow(/conflict|rename/i)
    expect(process).not.toHaveBeenCalled()
    expect(lease.document.session.graph.nodes[0].x).toBe(40)
  })
  it('reconciles a dirty draft and undo/redo only with the confirmed standard-field rewrite', async () => {
    const { app, store, file, lease, rename, nativeRewrite } = await setup()
    const first = await store.snapshot(path)
    await store.change(path, first.revision, edit(20))
    lease.document.beginDraft()
    lease.document.updateDraft(edit(40))
    lease.document.finishDraft()
    await rename()
    await nativeRewrite()
    expect(lease.document.session.conflict).toBe(false)
    expect(lease.document.session.graph.nodes[0]).toMatchObject({
      file: moved,
      x: 40,
      subpath: '#sample',
      future: { file: old },
    })
    const saved = await store.publishDraft(file)
    const undo = await store.undo(path, saved.revision)
    expect(undo.after.nodes[0]).toMatchObject({ file: moved, x: 20 })
    const undoAgain = await store.undo(path, undo.revision)
    expect(undoAgain.after.nodes[0]).toMatchObject({ file: moved, x: 0 })
    const redo = await store.redo(path, undoAgain.revision)
    expect(redo.after.nodes[0]).toMatchObject({ file: moved, x: 20 })
    expect(parseCanvas(await app.vault.read(file)).future).toEqual({ file: old })
  })
  it('refuses an agent batch whose attachment moves at the final write boundary', async () => {
    const { app, store, file, lease, rename } = await setup()
    const snapshot = await store.snapshot(path),
      process = app.vault.process.bind(app.vault)
    vi.spyOn(app.vault, 'process').mockImplementationOnce(async (target, transform) => {
      await rename()
      return process(target, transform)
    })
    await expect(store.change(path, snapshot.revision, edit(50))).rejects.toThrow(
      /stale|conflict|rename|changed/i
    )
    expect(parseCanvas(await app.vault.read(file))).toEqual(initial)
    expect(lease.document.session.history.undo).toBe(0)
  })
  it('does not expose a stale captured agent planner as Reapply after an in-flight rename', async () => {
    const { app, host, store, file, lease, rename } = await setup()
    const snapshot = await store.snapshot(path),
      process = app.vault.process.bind(app.vault)
    vi.spyOn(app.vault, 'process').mockImplementationOnce(async (target, transform) => {
      await rename()
      return process(target, transform)
    })
    const captured = edit(50)(initial)
    await expect(
      store.change(path, snapshot.revision, () => captured, undefined, {
        actor: 'sample-agent',
        tool: 'canvas_edit',
      })
    ).rejects.toThrow(/rename/i)
    const external = edit(90)(initial)
    external.nodes[0].file = moved
    external.nodes[1].background = moved
    await app.vault.modify(file, serializeCanvas(external))
    app.emit('vault', 'modify', file)
    await canvasDocuments(host).flush(file)
    expect(lease.document.recovery).toBeNull()
    expect(lease.document.session.graph.nodes[0].x).toBe(50)
  })
  it('rejects a closed-canvas agent write when an attachment moves during its transaction', async () => {
    const { app, store, file, lease, rename } = await setup()
    lease.release()
    const snapshot = await store.snapshot(path),
      process = app.vault.process.bind(app.vault)
    vi.spyOn(app.vault, 'process').mockImplementationOnce(async (target, transform) => {
      await rename()
      return process(target, transform)
    })
    await expect(store.change(path, snapshot.revision, edit(60))).rejects.toThrow(/rename|changed/i)
    expect(parseCanvas(await app.vault.read(file))).toEqual(initial)
  })
  it('retains dirty text and refuses stale retry when native rename rewrites its links', async () => {
    const { app, host, store, file, lease, rename } = await setup()
    const withLink = parseCanvas(await app.vault.read(file))
    withLink.nodes[2].text = '[[sample-assets/sample-image.svg#sample|Picture]]'
    await app.vault.modify(file, serializeCanvas(withLink))
    app.emit('vault', 'modify', file)
    await canvasDocuments(host).flush(file)
    lease.document.beginDraft()
    lease.document.updateDraft((g) =>
      planCanvasEdit(g, [
        { op: 'update', id: 'text', patch: { text: withLink.nodes[2].text + ' Human draft' } },
      ])
    )
    lease.document.finishDraft()
    await rename()
    const rewritten = { ...withLink, nodes: withLink.nodes.map((n) => ({ ...n })) }
    rewritten.nodes[0].file = moved
    rewritten.nodes[1].background = moved
    rewritten.nodes[2].text = '[[sample-assets/sample-renamed.svg#sample|Picture]]'
    await app.vault.modify(file, serializeCanvas(rewritten))
    app.emit('vault', 'modify', file)
    await canvasDocuments(host).flush(file)
    await expect(store.publishDraft(file)).rejects.toThrow(/conflict/i)
    expect(lease.document.session.graph.nodes[2].text).toContain('Human draft')
    expect(parseCanvas(await app.vault.read(file))).toEqual(rewritten)
  })
  it('blocks old history if a native rewrite is observed before its rename event', async () => {
    const { app, host, store, file, lease, rename, nativeRewrite } = await setup()
    const snapshot = await store.snapshot(path)
    await store.change(path, snapshot.revision, edit(20))
    await nativeRewrite()
    await rename()
    await canvasDocuments(host).flush(file)
    const current = await store.snapshot(path)
    await expect(store.undo(path, current.revision)).rejects.toThrow(/conflict/i)
    expect(parseCanvas(await app.vault.read(file)).nodes[0]).toMatchObject({ file: moved, x: 20 })
    expect(lease.document.session.history.undo).toBe(1)
  })
  it('never reconciles unrelated native edits into a dirty draft', async () => {
    const { app, host, store, file, lease, rename } = await setup()
    lease.document.beginDraft()
    lease.document.updateDraft(edit(40))
    lease.document.finishDraft()
    await rename()
    const external = edit(90)(initial)
    external.nodes[0].file = moved
    external.nodes[1].background = moved
    await app.vault.modify(file, serializeCanvas(external))
    app.emit('vault', 'modify', file)
    await canvasDocuments(host).flush(file)
    await expect(store.publishDraft(file)).rejects.toThrow(/conflict/i)
    expect(lease.document.session.graph.nodes[0].x).toBe(40)
    expect(parseCanvas(await app.vault.read(file)).nodes[0].x).toBe(90)
  })
})
