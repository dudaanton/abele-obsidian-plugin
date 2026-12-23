import { beforeEach, expect, it, vi } from 'vitest'
import { beginPhoneCase, endPhoneCase, installPhoneHost, phoneEval } from '../e2e/helpers/phone'

const exec = vi.hoisted(() => vi.fn())
vi.mock('node:child_process', () => ({
  default: { execFileSync: exec },
  execFileSync: exec,
}))
beforeEach(() => {
  exec.mockReset()
  endPhoneCase()
})

const identity = { timeOrigin: 123, loadId: 'first-load' }
const envelope = (value: unknown) => JSON.stringify({ type: 'object', value })
it('retries a lost eval reply once using the same job without repeating mutations', () => {
  exec.mockReturnValueOnce(envelope(identity))
  beginPhoneCase()
  exec
    .mockReturnValueOnce('')
    .mockReturnValueOnce(envelope({ identity, answer: { type: 'number', value: 7 } }))
  expect(phoneEval('window.mutations++;7', 1000)).toBe('=> 7')
  expect(exec.mock.calls[1][1]).toEqual(exec.mock.calls[2][1])
})
it('reports reload before executing an action in the replacement WebView', () => {
  exec.mockReturnValueOnce(envelope(identity))
  beginPhoneCase()
  exec.mockImplementationOnce(() => {
    throw Object.assign(new Error('driver'), { stderr: 'JSONDecodeError: empty reply' })
  })
  exec.mockReturnValueOnce(
    envelope({ identity: { timeOrigin: 456, loadId: 'new-load' }, answer: { type: 'undefined' } })
  )
  expect(() => phoneEval('mutate()', 1000)).toThrow('Obsidian was reloaded during the case')
  expect(exec).toHaveBeenCalledTimes(3)
  expect(() => endPhoneCase()).toThrow('page reloaded during eval')
})
it('recovers a replacement page, restores the host, and replays only a read', () => {
  vi.stubEnv('ABELE_PHONE_HOST_PORT', '12345')
  try {
    exec.mockReturnValueOnce(envelope(identity))
    beginPhoneCase()
    const replacement = { timeOrigin: 456, loadId: 'new-load' }
    exec
      .mockReturnValueOnce(
        envelope({ identity: replacement, lifecycle: { previous: { action: 'sync-action' } } })
      )
      .mockReturnValueOnce(
        envelope({ identity: replacement, lifecycle: {}, memory: { usedJSHeapSize: 42 } })
      )
      .mockReturnValueOnce(envelope('ok'))
      .mockReturnValueOnce(
        envelope({ identity: replacement, answer: { type: 'number', value: 7 } })
      )
    expect(phoneEval('readValue()', 1000, { idempotent: true, step: 'read value' })).toBe('=> 7')
    expect(exec.mock.calls[3][1].at(-1)).toContain('__e2eHost')
    expect(exec.mock.calls[4][1].at(-1)).toContain('readValue()')
    expect(() => endPhoneCase()).toThrow(/page reloaded during read value.*usedJSHeapSize/)
  } finally {
    endPhoneCase()
    vi.unstubAllEnvs()
  }
})

it('restores the replacement page but never replays a mutation', () => {
  vi.stubEnv('ABELE_PHONE_HOST_PORT', '12345')
  try {
    exec.mockReturnValueOnce(envelope(identity))
    beginPhoneCase()
    const replacement = { timeOrigin: 456, loadId: 'new-load' }
    exec
      .mockReturnValueOnce(envelope({ identity: replacement, lifecycle: {} }))
      .mockReturnValueOnce(envelope({ identity: replacement, lifecycle: {} }))
      .mockReturnValueOnce(envelope('ok'))
    expect(() => phoneEval('mutate()', 1000, { step: 'save note' })).toThrow(
      'page reloaded during save note'
    )
    expect(
      exec.mock.calls.filter((call) => String(call[1].at(-1)).includes('mutate()'))
    ).toHaveLength(1)
    expect(() => endPhoneCase()).toThrow('page reloaded during save note')
  } finally {
    endPhoneCase()
    vi.unstubAllEnvs()
  }
})
it('waits for a page after two lost replies and retries only a read', () => {
  vi.stubEnv('ABELE_PHONE_HOST_PORT', '12345')
  try {
    exec.mockReturnValueOnce(envelope(identity))
    beginPhoneCase()
    const replacement = { timeOrigin: 456, loadId: 'new-load' }
    exec
      .mockReturnValueOnce('')
      .mockReturnValueOnce('')
      .mockReturnValueOnce(envelope({ identity: replacement, lifecycle: {} }))
      .mockReturnValueOnce(envelope('ok'))
      .mockReturnValueOnce(
        envelope({ identity: replacement, answer: { type: 'number', value: 9 } })
      )
    expect(phoneEval('readValue()', 1000, { idempotent: true, step: 'read value' })).toBe('=> 9')
    expect(exec.mock.calls[1][1]).toEqual(exec.mock.calls[2][1])
    expect(exec.mock.calls[5][1].at(-1)).toContain('readValue()')
    expect(() => endPhoneCase()).toThrow('page reloaded during read value')
  } finally {
    endPhoneCase()
    vi.unstubAllEnvs()
  }
})
it('keeps the original deadline when a recovered read stalls', () => {
  vi.stubEnv('ABELE_PHONE_HOST_PORT', '12345')
  const now = vi.spyOn(Date, 'now')
  let clock = 1000
  now.mockImplementation(() => (clock += 100))
  try {
    exec.mockReturnValueOnce(envelope(identity))
    beginPhoneCase()
    const replacement = { timeOrigin: 456, loadId: 'new-load' }
    exec
      .mockImplementationOnce((_bin, _args, _options) => {
        clock += 4_000
        return envelope({ identity: replacement, lifecycle: {} })
      })
      .mockReturnValueOnce(envelope({ identity: replacement, lifecycle: {} }))
      .mockReturnValueOnce(envelope('ok'))
      .mockImplementation((_bin, _args, options) => {
        expect(options.timeout).toBeLessThan(6_000)
        clock += options.timeout
        throw Object.assign(new Error('timeout'), { signal: 'SIGKILL' })
      })
    expect(() => phoneEval('readValue()', 6000, { idempotent: true, step: 'read value' })).toThrow()
    expect(
      exec.mock.calls.filter((call) => String(call[1].at(-1)).includes('readValue()'))
    ).toHaveLength(2)
    expect(() => endPhoneCase()).toThrow('page reloaded during read value')
  } finally {
    endPhoneCase()
    now.mockRestore()
    vi.unstubAllEnvs()
  }
})
it('keeps a repeated driver failure distinct from a reload', () => {
  exec.mockReturnValueOnce(envelope(identity))
  beginPhoneCase()
  exec.mockReturnValue('')
  expect(() => phoneEval('probe()', 1000)).toThrow(/phone.*transport/)
  expect(exec).toHaveBeenCalledTimes(3)
})
it('the page job executes once and refuses a replacement load before mutating it', async () => {
  exec.mockReturnValueOnce(envelope(identity))
  beginPhoneCase()
  exec.mockReturnValue(envelope({ identity, answer: { type: 'number', value: 1 } }))
  phoneEval('++window.mutations', 1000)
  const code = exec.mock.calls[1][1].at(-1)
  const evaluate = new Function('window', 'performance', `return ${code}`)
  // The serialized action now records lifecycle evidence through Window APIs.
  // Give both synthetic loads their own browser surfaces, rather than omitting
  // window.performance while supplying only the global performance argument.
  const makePage = (timeOrigin: number) =>
    Object.assign(new EventTarget(), {
      performance: { timeOrigin, getEntriesByType: () => [] },
      document: Object.assign(new EventTarget(), { visibilityState: 'visible' }),
      sessionStorage: { getItem: () => null, setItem: () => {} },
      mutations: 0,
    })
  const page = Object.assign(makePage(123), { __abelePhoneLoadIdentity: identity })
  await Promise.all([evaluate(page, page.performance), evaluate(page, page.performance)])
  expect(page.mutations).toBe(1)
  const replacement = makePage(456)
  const reply = await evaluate(replacement, replacement.performance)
  expect(replacement.mutations).toBe(0)
  expect(reply.identity.timeOrigin).toBe(456)
  expect(reply.answer).toBeUndefined()
})

it('reports a host failure before a caller tries to parse a feature report', () => {
  exec.mockReturnValue(
    JSON.stringify({ thrown: 'Phone host transport (swipe): network connection lost' })
  )
  expect(() => phoneEval('probe()', 1000)).toThrow(
    /phone host transport.*swipe.*network connection lost/i
  )
})

it('does not classify a feature exception as transport', () => {
  exec.mockReturnValue(JSON.stringify({ thrown: 'Error: missing timeline' }))
  expect(phoneEval('probe()', 1000)).toBe('Error: missing timeline')
})

it('names malformed driver output as transport instead of throwing a JSON syntax error', () => {
  exec.mockReturnValue('Error: Request lost')
  expect(() => phoneEval('probe()', 1000)).toThrow(/phone.*transport.*Request lost/i)
})

it('preserves the host operation on reversed-port failure and never retries a gesture', async () => {
  vi.stubEnv('ABELE_PHONE_HOST_PORT', '12345')
  vi.useFakeTimers()
  const target = document.createElement('button')
  document.body.append(target)
  vi.spyOn(document, 'elementFromPoint').mockReturnValue(target)
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
  try {
    exec.mockReturnValue(JSON.stringify({ type: 'string', value: 'ok' }))
    installPhoneHost()
    const code = exec.mock.calls[0][1].at(-1)
    const page: { __e2eHost?: { swipe: (...args: number[]) => Promise<unknown> } } = {}
    const request = vi.fn().mockRejectedValue(new Error('connection lost'))
    new Function('window', 'requestUrl', 'setTimeout', code)(page, request, setTimeout)
    const result = expect(page.__e2eHost!.swipe(1, 2, 3, 4)).rejects.toThrow(
      /Phone host transport \(swipe\).*connection lost/
    )
    await vi.advanceTimersByTimeAsync(150)
    await result
    expect(request).toHaveBeenCalledOnce()

    // Alert inspection can take ten seconds before the driver even starts the gesture.
    request
      .mockClear()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) =>
            setTimeout(() => resolve({ status: 500, text: 'driver refused gesture' }), 17000)
          )
      )
    const slow = expect(page.__e2eHost!.swipe(1, 2, 3, 4)).rejects.toThrow(
      /Phone host transport \(swipe\).*driver refused gesture/
    )
    await Promise.all([slow, vi.advanceTimersByTimeAsync(17500)])

    expect(request).toHaveBeenCalledOnce()
  } finally {
    target.remove()
    vi.restoreAllMocks()
    vi.useRealTimers()
    vi.unstubAllEnvs()
  }
})
