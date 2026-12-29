import { expect, it, vi } from 'vitest'
import { tapDrawingPhoneTarget } from '../e2e/helpers/drawingPhoneTarget'
import { readFileSync } from 'node:fs'
import ts from 'typescript'

it.each([false, true])(
  'taps the reveal surface rather than its pointer-transparent image (cropped: %s)',
  async (cropped) => {
    const source = readFileSync('tests/e2e/drawingEmbedPhone.e2e.test.ts', 'utf8')
    const tree = ts.createSourceFile('drawingEmbedPhone', source, ts.ScriptTarget.Latest, true)
    let script = ''
    const visit = (node: ts.Node) => {
      if (
        ts.isCallExpression(node) &&
        node.expression.getText(tree) === 'run' &&
        node.arguments[0]?.getText(tree).includes('const hidden')
      )
        script = new Function(`return ${node.arguments[0].getText(tree)}`)()
      ts.forEachChild(node, visit)
    }
    visit(tree)
    expect(script).not.toBe('')
    const surface = document.createElement('div')
    const image = document.createElement('img')
    image.style.pointerEvents = 'none'
    const actions = document.createElement('div')
    actions.className = 'abele-drawing-embed__actions'
    surface.append(image, actions)
    surface.getBoundingClientRect = () => ({ left: 10, top: 20, width: 100, height: 80 }) as DOMRect
    Object.defineProperty(surface, 'clientWidth', { value: 100 })
    // A cropped picture can extend beyond the visible embed; it is not the touch surface.
    image.getBoundingClientRect = () =>
      (cropped
        ? { left: -100, top: -100, width: 1000, height: 1000 }
        : { left: 10, top: 20, width: 100, height: 80 }) as DOMRect
    surface.className = 'abele-drawing-embed'
    const button = document.createElement('button')
    button.className = 'abele-drawing-embed__adjust'
    surface.append(button)
    document.body.append(surface)
    const hit = vi
      .spyOn(document, 'elementFromPoint')
      .mockImplementation((x, y) => (x === 60 && y === 60 ? surface : null))
    const sent = new Error('native touch sent')
    const send = vi.fn(async () => {
      throw sent
    })
    try {
      const execute = new Function(
        'until',
        'box',
        'getComputedStyle',
        'tap',
        `return (async()=>{${script}})()`
      )
      await expect(
        execute(
          async (resolve: () => unknown) => resolve(),
          () => surface,
          () => ({ opacity: '0' }),
          (resolve: () => Element) => tapDrawingPhoneTarget(resolve, send, async () => {})
        )
      ).rejects.toMatchObject({ cause: sent })
      expect(send).toHaveBeenCalledExactlyOnceWith(60, 60)
    } finally {
      hit.mockRestore()
      surface.remove()
    }
  }
)

it('waits for a hittable center despite fractional layout movement', async () => {
  let frame = 0
  const send = vi.fn(async () => {})
  const target = document.createElement('button')
  document.body.append(target)
  target.getBoundingClientRect = () =>
    ({ left: 10 + (frame % 2) * 0.1, top: 20, width: 100, height: 80 }) as DOMRect
  const hit = vi
    .spyOn(document, 'elementFromPoint')
    .mockImplementation(() => (frame < 5 ? null : target))
  try {
    await tapDrawingPhoneTarget(
      () => target,
      send,
      async () => {
        frame++
      }
    )
    expect(frame).toBeGreaterThanOrEqual(5)
    expect(send).toHaveBeenCalledTimes(1)
  } finally {
    hit.mockRestore()
    target.remove()
  }
})

it('waits for the image and reacquires a replacement before the single touch', async () => {
  const first = document.createElement('img')
  const second = document.createElement('img')
  const rect = { left: 10, top: 20, width: 100, height: 80 } as DOMRect
  first.getBoundingClientRect = () => rect
  second.getBoundingClientRect = () => ({ ...rect, top: 40 })
  let current: Element | null = null
  let frames = 0
  const send = vi.fn(async () => {})
  const hit = vi.spyOn(document, 'elementFromPoint').mockImplementation(() => current ?? null)
  try {
    await tapDrawingPhoneTarget(
      () => current,
      send,
      async () => {
        frames++
        current = frames < 3 ? first : second
      }
    )
    expect(send).toHaveBeenCalledExactlyOnceWith(60, 80)
    expect(frames).toBeGreaterThan(3)
  } finally {
    hit.mockRestore()
  }
})

it('never sends native input for an image that fails to mount', async () => {
  const send = vi.fn()
  await expect(
    tapDrawingPhoneTarget(
      () => null,
      send,
      async () => {}
    )
  ).rejects.toThrow('Drawing phone target did not settle')
  expect(send).not.toHaveBeenCalled()
})

it('never taps through an occluding element', async () => {
  const target = document.createElement('button')
  target.getBoundingClientRect = () => ({ left: 10, top: 20, width: 100, height: 80 }) as DOMRect
  const hit = vi.spyOn(document, 'elementFromPoint').mockReturnValue(document.body)
  const send = vi.fn()
  try {
    await expect(
      tapDrawingPhoneTarget(
        () => target,
        send,
        async () => {}
      )
    ).rejects.toThrow('Drawing phone target did not settle')
    expect(send).not.toHaveBeenCalled()
  } finally {
    hit.mockRestore()
  }
})

it('waits for the scrolling editor even when the target rectangle is stationary', async () => {
  const scroller = document.createElement('div')
  const target = document.createElement('button')
  scroller.append(target)
  document.body.append(scroller)
  target.getBoundingClientRect = () => ({ left: 10, top: 20, width: 100, height: 80 }) as DOMRect
  const hit = vi.spyOn(document, 'elementFromPoint').mockReturnValue(target)
  let frame = 0
  const send = vi.fn(async () => {
    expect(frame).toBeGreaterThanOrEqual(8)
  })
  try {
    await tapDrawingPhoneTarget(
      () => target,
      send,
      async () => {
        scroller.scrollTop = Math.min(++frame, 5)
      }
    )
    expect(send).toHaveBeenCalledOnce()
  } finally {
    hit.mockRestore()
    scroller.remove()
  }
})
