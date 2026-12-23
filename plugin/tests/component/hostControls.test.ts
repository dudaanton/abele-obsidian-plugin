import { readFileSync } from 'node:fs'
import { initCompiler } from 'sass-embedded'
import { expect, it } from 'vitest'

const styles = readFileSync('src/styles.css', 'utf8')

it('clears native navigation once around both composers and yields to the keyboard', () => {
  const compiler = initCompiler()
  const style = document.createElement('style')
  const root = document.createElement('div')
  root.className = 'workspace-split mod-root'
  const chat = root.appendChild(document.createElement('div'))
  chat.className = 'abele-ai-chat'
  const node = chat.appendChild(document.createElement('div'))
  node.className = 'abele-node-chat'
  document.body.append(style, root)
  document.body.classList.add('is-phone', 'is-mobile', 'has-native-chrome')
  try {
    // Resolve CSS math with Sass since happy-dom cannot evaluate max().
    for (const [gap, keyboard, expected] of [
      [52, 0, 34],
      [0, 0, 86],
      [52, 0, 34],
      [30, 0, 56],
      [30, 300, 0],
    ]) {
      const css = styles
        .replaceAll(/var\(--view-bottom-spacing[^)]*\)/g, '86px')
        .replaceAll(/var\(--native-toolbar-clearance[^)]*\)/g, '76px')
        .replaceAll(/var\(--size-4-2\)/g, '8px')
        .replaceAll(/var\(--abele-bottom-gap[^)]*\)/g, gap + 'px')
        .replaceAll(/var\(--keyboard-height[^)]*\)/g, keyboard + 'px')
      style.textContent =
        'body.is-mobile .abele-ai-chat { padding-bottom: 16px }' + compiler.compileString(css).css
      chat.classList.toggle('abele-keyboard-open', keyboard > 0)
      for (const zen of [false, true]) {
        document.body.classList.toggle('abele-zen', zen)
        expect(getComputedStyle(chat).paddingBottom).toBe(expected + 'px')
        expect(parseFloat(getComputedStyle(node).paddingBottom || '0')).toBe(0)
      }
      root.className = 'workspace-drawer'
      expect(getComputedStyle(chat).paddingBottom).toBe('16px')
      root.className = 'workspace-split mod-root'
      document.body.classList.remove('has-native-chrome')
      expect(getComputedStyle(chat).paddingBottom).toBe('16px')
      document.body.classList.add('has-native-chrome')
    }
  } finally {
    compiler.dispose()
    root.remove()
    style.remove()
    document.body.classList.remove('has-native-chrome', 'is-mobile', 'is-phone', 'abele-zen')
  }
})

it('keeps plugin controls visible when native chrome replaces host canvas controls', () => {
  const style = document.createElement('style')
  style.textContent =
    'body.has-native-chrome.is-phone:not(.is-android) .mod-root .canvas-control-group { visibility: hidden }\n' +
    styles
  const root = document.createElement('div')
  root.className = 'mod-root'
  document.body.classList.add('has-native-chrome', 'is-phone')
  document.body.append(style, root)
  try {
    for (const name of [
      'abele-canvas-chrome__view',
      'abele-canvas-chrome__state',
      'abele-map-controls',
      'abele-map-base__plate-group',
      '',
    ]) {
      const controls = document.createElement('div')
      controls.className = `canvas-controls ${name}`
      const group = document.createElement('div')
      group.className = 'canvas-control-group'
      controls.append(group)
      root.replaceChildren(controls)
      expect(getComputedStyle(group).visibility, name).toBe(name ? 'visible' : 'hidden')
    }
  } finally {
    root.remove()
    style.remove()
    document.body.classList.remove('has-native-chrome', 'is-phone')
  }
})

it('reserves a whole native control beside Undo for the save menu', () => {
  const style = document.createElement('style')
  style.textContent = styles
  const root = document.createElement('div')
  root.className = 'mod-root'
  document.body.classList.add('has-native-chrome', 'is-phone')
  document.body.append(style, root)
  try {
    const controls = root.appendChild(document.createElement('div'))
    controls.className = 'canvas-controls abele-canvas-chrome__state'
    controls.style.setProperty('--native-button-size', '46px')
    controls.style.setProperty('--size-4-2', '8px')
    expect(getComputedStyle(controls).marginInlineEnd).toMatch(/54px|46px \+ 8px/)
  } finally {
    root.remove()
    style.remove()
    document.body.classList.remove('has-native-chrome', 'is-phone')
  }
})

it('starts main phone panels below floating controls with or without zen', () => {
  const style = document.createElement('style')
  style.textContent =
    'body.is-phone { --view-top-spacing: 61px; --native-header-bottom: 97px }' +
    '.view-content { margin-top: var(--view-top-spacing) }' +
    styles
  const root = document.createElement('div')
  root.className = 'workspace-split mod-root'
  const leaf = root.appendChild(document.createElement('div'))
  leaf.className = 'workspace-leaf-content'
  // happy-dom cannot resolve a calc inside a var fallback. Give it the computed fallback.
  leaf.style.setProperty('--abele-header-edge', '92px')
  const content = leaf.appendChild(document.createElement('div'))
  content.className = 'view-content'
  document.body.append(style, root)
  document.body.classList.add('is-phone', 'has-native-chrome')
  try {
    for (const zen of [false, true]) {
      document.body.classList.toggle('abele-zen', zen)
      for (const panel of [
        'ai',
        'timeline',
        'todo',
        'finance',
        'accounts',
        'time-tracking',
        'node',
      ]) {
        leaf.dataset.type = panel === 'node' ? 'abele-node-sidebar' : `abele-${panel}-sidebar-view`
        const top = parseFloat(getComputedStyle(content).marginTop)
        expect(top, leaf.dataset.type).toBeGreaterThanOrEqual(97)
      }
    }
    root.className = 'workspace-drawer'
    expect(getComputedStyle(content).marginTop).toBe('61px')
  } finally {
    root.remove()
    style.remove()
    document.body.classList.remove('has-native-chrome', 'is-phone', 'abele-zen')
  }
})
