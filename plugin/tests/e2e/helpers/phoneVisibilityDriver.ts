import { readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { driverAsync } from './phone'
import { ensurePhoneVisible } from './phoneVisibility'

/** Direct, bounded evaluation works before host installation and outside case load ownership. */
export async function verifyPhoneVisible(
  previousFile = basename(globalThis.expect?.getState().testPath ?? 'native file opening'),
  closePreview = true
): Promise<void> {
  await ensurePhoneVisible({
    previousFile,
    closePreview,
    run: (args) => driverAsync(args, 10_000),
    probe: async () => {
      const reply = JSON.parse(
        await driverAsync(
          [
            'eval',
            '--envelope',
            '--timeout',
            '2',
            `({visible:document.visibilityState==='visible',workspace:!!document.querySelector('.workspace')&&!!app.workspace.layoutReady})`,
          ],
          3_000
        )
      ) as { value?: { visible: boolean; workspace: boolean } }
      if (!reply.value) throw new Error('phone visibility probe returned no page')
      return reply.value
    },
    event: (event) =>
      console.warn('[phone infrastructure] native screen recovery', JSON.stringify(event)),
  })
}

/** The host port scopes this breadcrumb to one phone run across isolated Vitest workers. */
export async function recoverPhoneBoundary(currentFile?: string): Promise<void> {
  const port = process.env.ABELE_PHONE_HOST_PORT
  if (!port || !/^\d+$/.test(port)) throw new Error('Phone boundary: host port missing')
  const path = join(tmpdir(), `abele-phone-boundary-${port}.txt`)
  let previousFile = 'initial phone boundary'
  try {
    previousFile = readFileSync(path, 'utf8')
  } catch {
    /* First file in this run. */
  }
  if (currentFile) previousFile = basename(currentFile)
  await verifyPhoneVisible(previousFile, false)
  const file = currentFile ?? globalThis.expect?.getState().testPath
  if (file) writeFileSync(path, basename(file))
}
