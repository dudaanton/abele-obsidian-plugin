import { expect, it, vi } from 'vitest'
import 'obsidian'
import { registerViewCodeblock } from '@/editor/ViewCodeblock'

const activeView = vi.hoisted(() => vi.fn())
vi.mock('@/stores/GlobalStore', () => ({
  GlobalStore: { getInstance: () => ({ app: { workspace: { getActiveViewOfType: activeView } } }) },
}))

it('prints the live view through the sanitizer and expands collapsed details', () => {
  const reading = document.body.createDiv()
  const root = document.body.createDiv('print')
  const printed = root.createDiv()
  const register = vi.fn<Parameters<typeof registerViewCodeblock>[0]>()
  registerViewCodeblock(register)
  const render = register.mock.calls[0][1]
  const children: { onunload(): void }[] = []
  const ctx = {
    sourcePath: 'Sample.md',
    addChild: (child: { onunload(): void }) => children.push(child),
  } as Parameters<typeof render>[2]
  const source = '<p>Sample source text</p>'
  activeView.mockReturnValue({ file: { path: ctx.sourcePath }, containerEl: reading })
  try {
    render(source, reading, ctx)
    const doc = reading.querySelector('iframe')!.contentDocument!
    const range = doc.createRange()
    doc.body.append(
      range.createContextualFragment(
        '<details><summary>Sample summary</summary><p style="height:20px;overflow:auto" onclick="sample()">Sample live text</p></details>' +
          '<script type="application/json">{}</script>'
      )
    )
    render(source, printed, ctx)
    expect(printed.querySelector('details')?.open).toBe(true)
    expect(printed.textContent).toContain('Sample live text')
    expect(printed.querySelector('p')?.style.height).toBe('')
    expect(printed.querySelector('script, [onclick]')).toBeNull()
    expect(printed.querySelector('iframe')).toBeNull()
  } finally {
    activeView.mockReset()
    children.forEach((child) => child.onunload())
    reading.remove()
    root.remove()
  }
})

it('prints the source as text when sanitizing leaves an empty view', () => {
  const root = document.body.createDiv('print')
  const source = '<script>sample()</script>'
  try {
    registerViewCodeblock((_language, render) =>
      render(source, root, { sourcePath: 'Sample.md' } as Parameters<typeof render>[2])
    )
    expect(root.querySelector('pre code')?.textContent).toBe(source)
    expect(root.querySelector('script')).toBeNull()
  } finally {
    root.remove()
  }
})
