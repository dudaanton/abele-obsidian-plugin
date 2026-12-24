import { expect, it } from 'vitest'
import { probeSnippet, runProbe } from '../helpers/probeSnippet'

/** The classes the page is left with after `setTheme(dark)`, started from the other theme. */
async function themeAfter(dark: string, saved: boolean): Promise<string[]> {
  const classes = new Set([saved ? 'theme-light' : 'theme-dark'])
  const toggle = (name: string, on: boolean) => (on ? classes.add(name) : classes.delete(name))
  const code = probeSnippet(
    'bookDarkPictures',
    "\n  document.body.classList.toggle('theme-dark'",
    "\n  app.workspace.trigger('css-change')",
    { dark }
  )
  await runProbe(code, {
    window: { __abeleThemeSaved: saved },
    document: { body: { classList: { toggle } } },
  })
  return [...classes]
}

it.each([
  [true, 'theme-dark'],
  [false, 'theme-light'],
])('puts back the theme it saved (dark: %s)', async (saved, theme) => {
  expect(await themeAfter('window.__abeleThemeSaved === true', saved)).toEqual([theme])
})

it('draws the pictures in a dark theme', async () => {
  expect(await themeAfter('true', false)).toEqual(['theme-dark'])
})
