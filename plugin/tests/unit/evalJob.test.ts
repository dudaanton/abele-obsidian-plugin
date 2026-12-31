// @vitest-environment node
import { expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { runInNewContext } from 'node:vm'
import { transformSync } from 'esbuild'
import {
  serializeRendererError,
  restoreRendererError,
  rendererReloadError,
} from '../e2e/helpers/rendererError'
import { phoneLifecycle } from '../e2e/helpers/phoneLifecycle'
import { nativeInputSource } from '../e2e/helpers/nativeInput'

it.each(['reader failure', 'deadline'])(
  'does not retain a late large result after abandonment by %s',
  async (failure) => {
    let release!: (value: string) => void
    const waiting = new Promise<string>((resolve) => {
      release = resolve
    })
    let abandoned: { cancelled?: boolean; out?: unknown } | undefined
    const page = { __e2eJobs: {} as Record<string, unknown> }
    const source = readFileSync(resolve(__dirname, '../e2e/helpers/obsidianCli.ts'), 'utf8')
    const body = source
      .match(/export async function evalLong[\s\S]*?\n}\n/)![0]
      .replace('export ', '')
    const compiled = transformSync(body, { loader: 'ts', target: 'es2022' }).code
    const evaluate = (code: string) =>
      runInNewContext(code, {
        window: page,
        waiting,
        AbortController,
        setTimeout: (fn: () => void) => fn(),
      })
    const run = new Function(
      'nativeInputSource',
      'evalRawIdempotent',
      'evalJsonIdempotent',
      'pauseAsync',
      'getCurrentTest',
      'assertPhoneTransport',
      'serializeRendererError',
      'restoreRendererError',
      'rendererReloadError',
      'TARGET_VAULT',
      'onPhone',
      'phoneLifecycle',
      compiled + '; return evalLong'
    )(
      nativeInputSource,
      evaluate,
      () => {
        abandoned = Object.values(page.__e2eJobs)[0] as typeof abandoned
        if (failure === 'deadline') return abandoned
        throw new Error('sample reader abandoned')
      },
      () => new Promise((resolve) => setTimeout(resolve, 1)),
      () => undefined,
      () => {},
      serializeRendererError,
      restoreRendererError,
      rendererReloadError,
      'sample-vault',
      () => false,
      phoneLifecycle
    ) as (code: string, timeoutMs?: number) => Promise<string>
    await expect(run('waiting', failure === 'deadline' ? 0 : 1000)).rejects.toThrow(
      failure === 'deadline' ? 'did not finish' : 'sample reader abandoned'
    )
    expect(Object.keys(page.__e2eJobs)).toEqual([])
    expect(abandoned?.cancelled).toBe(true)
    release('x'.repeat(1024 * 1024))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(Object.keys(page.__e2eJobs)).toEqual([])
    expect(abandoned).not.toHaveProperty('out')
  }
)
