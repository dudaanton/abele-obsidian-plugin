import { describe, expect, it } from 'vitest'
import { keepsAutoHeight } from '@/ai/tools/screenshotLayout'

describe('screenshot block height', () => {
  const css = {
    display: 'block',
    position: 'static',
    overflowX: 'visible',
    overflowY: 'visible',
    paddingBottom: '0px',
    borderBottomWidth: '0px',
    writingMode: 'horizontal-tb',
  } as CSSStyleDeclaration

  it('lets a trailing paragraph margin collapse through an auto-height wrapper', () => {
    const wrapper = document.createElement('div')
    wrapper.append(document.createElement('p'))
    expect(keepsAutoHeight(wrapper, css, 'auto', 'none')).toBe(true)
  })

  it.each([
    { overflowY: 'auto' },
    { paddingBottom: '1px' },
    { borderBottomWidth: '1px' },
    { position: 'absolute' },
    { display: 'flow-root' },
  ])('keeps the measured height with %o', (overrides) => {
    const wrapper = document.createElement('div')
    wrapper.append(document.createElement('p'))
    expect(keepsAutoHeight(wrapper, { ...css, ...overrides }, 'auto', 'none')).toBe(false)
  })

  it('keeps explicit heights, clamps, and replaced elements', () => {
    const wrapper = document.createElement('div')
    wrapper.append(document.createElement('p'))
    expect(keepsAutoHeight(wrapper, css, '40px', 'none')).toBe(false)
    expect(keepsAutoHeight(wrapper, css, 'auto', '2')).toBe(false)
    const video = document.createElement('video')
    video.append(document.createElement('source'))
    expect(keepsAutoHeight(video, css, 'auto', 'none')).toBe(false)
  })
})
