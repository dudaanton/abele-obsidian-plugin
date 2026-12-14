import { readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { driverAsync } from './phone'
import { ensurePhoneVisible, phonePageReadiness } from './phoneVisibility'

/** Direct, bounded evaluation works before host installation and outside case load ownership. */
export async function verifyPhoneVisible(
  previousFile = basename(globalThis.expect?.getState().testPath ?? 'native file opening')
): Promise<void> {
  const page = await ensurePhoneVisible({
    previousFile,
    run: (args) => driverAsync(args, 10_000),
    probe: async () => {
      const [raw, native] = await Promise.all([
        driverAsync(
          ['eval', '--envelope', '--timeout', '2', `(${phonePageReadiness.toString()})(window)`],
          3_000
        ),
        driverAsync(['call', '/state', JSON.stringify({ bundle: 'md.obsidian' })], 3_000)
          .then((raw) => JSON.parse(raw).state as unknown)
          .catch(() => null),
      ])
      const reply = JSON.parse(raw) as { value?: ReturnType<typeof phonePageReadiness> }
      if (!reply.value) throw new Error('phone visibility probe returned no page')
      // Unknown native state is pending evidence, never permission to drive a responsive page.
      const foreground = native === 4 ? true : [1, 2, 3].includes(native as number) ? false : null
      return { ...reply.value, foreground }
    },
    event: (event) =>
      console.warn('[phone infrastructure] native screen recovery', JSON.stringify(event)),
  })
  console.info('Phone readiness:', JSON.stringify({ previousFile, ...page }))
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
  await verifyPhoneVisible(previousFile)
  const file = currentFile ?? globalThis.expect?.getState().testPath
  if (file) writeFileSync(path, basename(file))
}
