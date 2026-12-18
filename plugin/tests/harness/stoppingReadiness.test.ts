import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

it('waits for the deferred workspace renderer before creating a stop fixture', async () => {
  const source = readFileSync('tests/e2e/stopping.e2e.test.ts', 'utf8')
  const start = source.indexOf('      // Wait for the workspace renderer')
  const end = source.indexOf('      fixture = await saveScriptFixture()', start)
  const root = document.createElement('div')
  root.id = 'abele-vue-root'
  document.body.append(root)
  let ready = false
  const readiness = start < 0 ? '' : source.slice(start, end)
  const work = new Function(`return (async () => { ${readiness} })()`)().then(() => {
    ready = true
  })
  try {
    await Promise.resolve()
    expect(ready).toBe(false)
    root.appendChild(document.createElement('div')).className = 'abele'
    await work
    expect(ready).toBe(true)
  } finally {
    root.remove()
  }
})
