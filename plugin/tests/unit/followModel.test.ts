import { describe, expect, it } from 'vitest'
import { followItem } from '@/ai/followModel'

const item = (id: string, size = '') => ({ id, size })
const follow = (before: ReturnType<typeof item>[], after: typeof before, index: number) =>
  followItem(before, after, index, (entry) => entry.id)

describe('finding an item again in a replaced list', () => {
  it('follows a unique id even when the rest of the item changed', () => {
    expect(follow([item('a'), item('b')], [item('b'), item('a', 'large')], 0)).toBe(1)
  })

  it('tells repeated ids apart by content', () => {
    const [small, large] = [item('a', 'small'), item('a', 'large')]
    expect(follow([small, large], [large, small], 0)).toBe(1)
    expect(follow([small, large], [large], 0)).toBe(-1)
    expect(follow([small, large], [large, item('a', 'other')], 0)).toBe(-1)
  })

  it('keeps the position among identical items', () => {
    expect(follow([item('a'), item('a')], [item('a'), item('a')], 1)).toBe(1)
  })

  it('does not guess when a changed item has gained a twin', () => {
    expect(follow([item('a')], [item('a', 'one'), item('a', 'two')], 0)).toBe(-1)
  })
})
