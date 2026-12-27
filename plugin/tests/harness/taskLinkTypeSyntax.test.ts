// @vitest-environment node
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

it('captures the checklist on the phone without accessing Electron', async () => {
  const source = readFileSync(new URL('../e2e/taskLinkType.e2e.test.ts', import.meta.url), 'utf8')
  const capture = source.slice(
    source.indexOf('const capture = async label'),
    source.indexOf('await capture(app.isMobile')
  )
  const paths: string[] = []
  const script = new Function('shots', 'onPhone', 'return ` ' + capture + ' `')(
    '/sample/shots',
    () => true
  )
  const run = new Function('window', 'wait', script + 'return capture("phone-links")')
  await run({ __e2eHost: { shot: (path: string) => paths.push(path) } }, async () => {})
  await expect(run({}, async () => {})).rejects.toThrow('Phone screenshot bridge unavailable')
  expect(paths).toEqual(['/sample/shots/phone-links.png'])
})
