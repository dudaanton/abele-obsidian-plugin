import { expect, it, vi } from 'vitest'
import { placeMenu } from '@/components/mapBase/menus'
import timeline from '@/components/TimelineSidebar.vue?raw'
import diagram from '@/components/mermaid/MermaidDiagram.vue?raw'

it('groups existing map open actions so the host does not add another set', () => {
  const menu = placeMenu({} as Parameters<typeof placeMenu>[0], {
    open: vi.fn(),
    card: vi.fn(),
    copy: vi.fn(),
    remove: vi.fn(),
  }) as unknown as { items: { section: string }[] }
  expect(menu.items.filter((item) => item.section === 'open')).toHaveLength(3)
})

it('allows native presentation of ordinary sidebar actions', () => {
  for (const source of [timeline, diagram])
    expect(source.includes('setUseNativeMenu(false)')).toBe(false)
})
