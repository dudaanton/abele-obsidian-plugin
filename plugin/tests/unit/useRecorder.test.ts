/**
 * The recorder as a state machine.
 *
 * The engines it drives belong to the browser, so what is asserted here is everything around
 * them: that pausing stops the clock rather than only the recorder, that the microphone is
 * actually let go of afterwards — a stream left running is a recording light that never goes
 * out — and that a refused microphone leaves the thing usable rather than half started.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { MobileBackground, mobileBackground } from '@/ai/mobileBackground'
import { useRecorder } from '@/audio/useRecorder'
import { deferred } from '../helpers/deferred'

class FakeRecorder {
  static isTypeSupported = (type: string) => type === 'audio/webm;codecs=opus'
  ondataavailable: ((event: { data: Blob }) => void) | null = null
  onstop: (() => void) | null = null
  state = 'inactive'
  constructor(
    public stream: unknown,
    public options?: { mimeType?: string }
  ) {}
  get mimeType() {
    return this.options?.mimeType ?? ''
  }
  start() {
    this.state = 'recording'
  }
  pause() {
    this.state = 'paused'
  }
  resume() {
    this.state = 'recording'
  }
  stop() {
    this.state = 'inactive'
    this.ondataavailable?.({ data: new Blob(['audio']) })
    this.onstop?.()
  }
}

const track = () => ({ stop: vi.fn() })

function fakeWindow(over: { getUserMedia?: () => Promise<unknown> } = {}) {
  let now = 0
  const tracks = [track()]
  const analyser = {
    fftSize: 0,
    getFloatTimeDomainData: (out: Float32Array) => out.fill(0.25),
  }

  return {
    tracks,
    tick: (ms: number) => {
      now += ms
    },
    /** Runs whatever the recorder scheduled, as many times as the clock allows. */
    fire: () => intervals.forEach((fn) => fn()),
    win: {
      performance: { now: () => now },
      setInterval: (fn: () => void) => {
        intervals.push(fn)
        return intervals.length
      },
      clearInterval: (id: number) => {
        intervals.splice(id - 1, 1, () => {})
      },
      navigator: {
        mediaDevices: {
          getUserMedia: over.getUserMedia ?? (() => Promise.resolve({ getTracks: () => tracks })),
        },
      },
      MediaRecorder: FakeRecorder,
      AudioContext: class {
        createAnalyser = () => analyser
        createMediaStreamSource = () => ({ connect: () => {} })
        close = () => Promise.resolve()
      },
    } as unknown as Window & typeof globalThis,
  }
}

let intervals: (() => void)[] = []

beforeEach(() => {
  intervals = []
})

describe('starting', () => {
  it('keeps the PCM tap over resume and releases it on stop', async () => {
    const recorder = useRecorder(fakeWindow().win)
    const release = vi.fn()
    await recorder.start(() => release)
    recorder.pause()
    recorder.resume()
    expect(release).not.toHaveBeenCalled()
    await recorder.stop()
    expect(release).toHaveBeenCalledOnce()
    recorder.dispose()
    expect(release).toHaveBeenCalledOnce()
  })
  it('appends loudness readings without copying the previous waveform', async () => {
    const { win, fire } = fakeWindow()
    const recorder = useRecorder(win)
    await recorder.start()
    const levels = recorder.levels.value
    for (let i = 0; i < 1000; i++) fire()
    expect(recorder.levels.value).toBe(levels)
    expect(levels).toHaveLength(1000)
    recorder.dispose()
  })

  it('is recording, and collecting the loudness for the waveform', async () => {
    const { win, fire } = fakeWindow()
    const recorder = useRecorder(win)

    await recorder.start()
    fire()
    fire()

    expect(recorder.state.value).toBe('recording')
    expect(recorder.levels.value).toHaveLength(2)
    expect(recorder.levels.value[0]).toBeCloseTo(1, 5)
  })

  it('asks for a format the engine actually supports', async () => {
    const { win } = fakeWindow()
    const recorder = useRecorder(win)

    await recorder.start()
    await recorder.stop()

    expect(recorder.recording.value?.type).toBe('audio/webm;codecs=opus')
  })

  /**
   * The first recording on a machine puts the permission question in front of the person, and
   * `getUserMedia` does not return until they answer — which on this machine took forever and
   * looked, from the panel, exactly like nothing happening.
   */
  it('says it is waiting while the permission question is on screen', async () => {
    let answer = (_: unknown) => {}
    const { win } = fakeWindow({ getUserMedia: () => new Promise((resolve) => (answer = resolve)) })
    const recorder = useRecorder(win)

    const starting = recorder.start()
    expect(recorder.state.value).toBe('requesting')

    answer({ getTracks: () => [track()] })
    await starting
    expect(recorder.state.value).toBe('recording')
  })

  it('says so plainly when the microphone is refused', async () => {
    const { win } = fakeWindow({ getUserMedia: () => Promise.reject(new Error('denied')) })
    const recorder = useRecorder(win)

    await recorder.start()

    expect(recorder.state.value).toBe('idle')
    expect(recorder.error.value).toMatch(/microphone/i)
  })
})

describe('pausing', () => {
  it('stops the clock rather than letting it run through the pause', async () => {
    const { win, tick, fire } = fakeWindow()
    const recorder = useRecorder(win)

    await recorder.start()
    tick(1000)
    fire()
    recorder.pause()
    tick(5000)
    recorder.resume()
    tick(500)
    fire()

    expect(recorder.elapsed.value).toBeCloseTo(1500, -1)
  })

  it('collects no bars while it is paused', async () => {
    const { win, fire } = fakeWindow()
    const recorder = useRecorder(win)

    await recorder.start()
    fire()
    recorder.pause()
    fire()
    fire()

    expect(recorder.levels.value).toHaveLength(1)
  })

  it('ignores a resume nobody paused', async () => {
    const { win } = fakeWindow()
    const recorder = useRecorder(win)

    await recorder.start()
    recorder.resume()

    expect(recorder.state.value).toBe('recording')
  })
})

describe('stopping', () => {
  it('hands back what was recorded', async () => {
    const { win } = fakeWindow()
    const recorder = useRecorder(win)

    await recorder.start()
    const blob = await recorder.stop()

    expect(blob).toBeTruthy()
    expect(recorder.state.value).toBe('recorded')
    expect(recorder.recording.value).toBe(blob)
  })

  /** A microphone left open is a recording indicator that never goes out. */
  it('lets go of the microphone', async () => {
    const { win, tracks } = fakeWindow()
    const recorder = useRecorder(win)

    await recorder.start()
    await recorder.stop()

    expect(tracks[0].stop).toHaveBeenCalled()
  })

  it('works from paused as well as from recording', async () => {
    const { win } = fakeWindow()
    const recorder = useRecorder(win)

    await recorder.start()
    recorder.pause()

    await expect(recorder.stop()).resolves.toBeTruthy()
  })

  it('has nothing to hand back when nothing was recorded', async () => {
    const { win } = fakeWindow()
    const recorder = useRecorder(win)

    await expect(recorder.stop()).resolves.toBeNull()
  })
})

describe('starting over', () => {
  // BUG: disposal does not invalidate getUserMedia; a late grant starts an invisible recorder.
  it('releases a microphone granted after the screen was disposed', async () => {
    const permission = deferred<unknown>()
    const { win, tracks } = fakeWindow({ getUserMedia: () => permission.promise })
    const recorder = useRecorder(win)
    const start = vi.spyOn(FakeRecorder.prototype, 'start')
    try {
      const starting = recorder.start()
      expect(recorder.state.value).toBe('requesting')
      recorder.dispose()
      permission.resolve({ getTracks: () => tracks })
      await starting
      expect(tracks[0].stop).toHaveBeenCalledOnce()
      expect(start).not.toHaveBeenCalled()
      expect(recorder.state.value).not.toBe('recording')
    } finally {
      recorder.dispose()
      start.mockRestore()
    }
  })

  it('does not let an older permission result replace a newer recording', async () => {
    const permission = deferred<unknown>()
    const { win, tracks } = fakeWindow({ getUserMedia: () => permission.promise })
    const recorder = useRecorder(win)
    const first = recorder.start()
    const nextTracks = [track()]
    win.navigator.mediaDevices.getUserMedia = (() =>
      Promise.resolve({ getTracks: () => nextTracks })) as never
    await recorder.start()
    permission.resolve({ getTracks: () => tracks })
    await first
    expect(tracks[0].stop).toHaveBeenCalledOnce()
    expect(nextTracks[0].stop).not.toHaveBeenCalled()
    expect(recorder.state.value).toBe('recording')
    recorder.dispose()
  })

  it('forgets the recording, the bars and the clock', async () => {
    const { win, fire } = fakeWindow()
    const recorder = useRecorder(win)

    await recorder.start()
    fire()
    await recorder.stop()
    recorder.reset()

    expect(recorder.state.value).toBe('idle')
    expect(recorder.recording.value).toBeNull()
    expect(recorder.levels.value).toEqual([])
    expect(recorder.elapsed.value).toBe(0)
  })

  it('lets go of the microphone when the screen goes away mid-recording', async () => {
    const { win, tracks } = fakeWindow()
    const recorder = useRecorder(win)

    await recorder.start()
    recorder.dispose()

    expect(tracks[0].stop).toHaveBeenCalled()
  })
})

describe('a recording that ends without Finish', () => {
  /** What a browser does when the microphone is taken away: inactive at once, the audio after. */
  function cutOff(recorder: FakeRecorder, audio = 'audio') {
    recorder.state = 'inactive'
    return () => {
      recorder.ondataavailable?.({ data: new Blob([audio]) })
      recorder.onstop?.()
    }
  }
  async function recording() {
    const made: FakeRecorder[] = []
    const fake = fakeWindow()
    fake.win.MediaRecorder = class extends FakeRecorder {
      constructor(stream: unknown, options?: { mimeType?: string }) {
        super(stream, options)
        made.push(this)
      }
    } as never
    const recorder = useRecorder(fake.win)
    await recorder.start()
    return { ...fake, recorder, native: made[0] }
  }

  it('keeps what was recorded, says it was cut off and lets go of the microphone', async () => {
    const { recorder, native, tracks } = await recording()
    cutOff(native)()
    expect(recorder.state.value).toBe('recorded')
    expect(recorder.recording.value?.size).toBeGreaterThan(0)
    expect(recorder.error.value).toMatch(/kept/)
    expect(tracks[0].stop).toHaveBeenCalled()
    expect(await recorder.stop()).toBe(recorder.recording.value)
  })

  it.each(['recording', 'paused'])(
    'finishes when Finish is pressed as it ends, %s',
    async (was) => {
      const { recorder, native } = await recording()
      if (was === 'paused') recorder.pause()
      const deliver = cutOff(native)
      const finishing = recorder.stop()
      deliver()
      expect((await finishing)?.size).toBeGreaterThan(0)
      expect(recorder.state.value).toBe('recorded')
    }
  )

  it('does not fail when paused as it ends', async () => {
    const { recorder, native } = await recording()
    native.pause = () => {
      throw new Error('InvalidStateError')
    }
    const deliver = cutOff(native)
    expect(() => recorder.pause()).not.toThrow()
    deliver()
    expect(recorder.state.value).toBe('recorded')
  })

  it('ends the recording when the track is gone and the recorder went on', async () => {
    let gone = () => {}
    const track = {
      stop: vi.fn(),
      addEventListener: (name: string, run: () => void) => {
        if (name === 'ended') gone = run
      },
    }
    const { win } = fakeWindow({
      getUserMedia: () => Promise.resolve({ getTracks: () => [track] }),
    })
    const recorder = useRecorder(win)
    await recorder.start()
    gone()
    expect(recorder.state.value).toBe('recorded')
  })

  it('says nothing was recorded rather than offering an empty recording', async () => {
    const { recorder, native } = await recording()
    cutOff(native, '')()
    expect(recorder.state.value).toBe('idle')
    expect(recorder.recording.value).toBeNull()
    expect(recorder.error.value).toMatch(/nothing/i)
  })
})

describe('what is said when the microphone does not start', () => {
  const refusedBy = async (error: Error) => {
    const { win } = fakeWindow({ getUserMedia: () => Promise.reject(error) })
    const recorder = useRecorder(win)
    await recorder.start()
    expect(recorder.state.value).toBe('idle')
    return recorder.error.value
  }

  it('blames permission only when permission was refused', async () => {
    expect(await refusedBy(new DOMException('no', 'NotAllowedError'))).toMatch(/permission/)
    expect(await refusedBy(new DOMException('none', 'NotFoundError'))).not.toMatch(/permission/)
    const busy = await refusedBy(new DOMException('Session is not compatible', 'InvalidStateError'))
    expect(busy).not.toMatch(/permission/)
    expect(busy).toContain('Session is not compatible')
  })

  it('lets go of the microphone when the recorder itself cannot start', async () => {
    const { win, tracks } = fakeWindow()
    win.MediaRecorder = class {
      constructor() {
        throw new Error('unsupported')
      }
    } as never
    const recorder = useRecorder(win)
    await recorder.start()
    expect(recorder.state.value).toBe('idle')
    expect(recorder.error.value).toContain('unsupported')
    expect(tracks[0].stop).toHaveBeenCalled()
  })
})

describe('the audio session of a phone', () => {
  const settled = () => new Promise((resolve) => setTimeout(resolve))

  it('leaves the session to the microphone, and takes it back afterwards', async () => {
    const session = { type: 'auto' }
    const audio = {
      start: async () => void (session.type = 'ambient'),
      stop: () => void (session.type = 'auto'),
      destroy: () => {},
    }
    const background = new MobileBackground(audio)
    const hold = vi
      .spyOn(mobileBackground, 'holdForCapture')
      .mockImplementation(() => background.holdForCapture())
    background.configure(true, { whileAgents: true, always: true })
    try {
      await settled()
      expect(session.type).toBe('ambient')
      const { win } = fakeWindow({
        getUserMedia: () =>
          session.type === 'ambient'
            ? Promise.reject(new DOMException('Session is not compatible', 'InvalidStateError'))
            : Promise.resolve({ getTracks: () => [track()] }),
      })
      const recorder = useRecorder(win)
      await recorder.start()
      expect(recorder.state.value).toBe('recording')

      const endTurn = background.beginTurn()
      background.activate()
      await settled()
      expect(session.type).toBe('auto')
      expect(background.active).toBe(false)

      await recorder.stop()
      await settled()
      expect(session.type).toBe('ambient')
      endTurn()
    } finally {
      background.destroy()
      hold.mockRestore()
    }
  })

  it.each(['refused', 'closed while asking'])(
    'takes it back when recording was %s',
    async (how) => {
      const hold = vi.spyOn(mobileBackground, 'holdForCapture')
      const release = vi.fn()
      hold.mockReturnValue(release)
      try {
        const answer = deferred<unknown>()
        const { win } = fakeWindow({ getUserMedia: () => answer.promise })
        const recorder = useRecorder(win)
        const starting = recorder.start()
        expect(release).not.toHaveBeenCalled()
        if (how === 'refused') answer.reject(new Error('no'))
        else {
          recorder.dispose()
          answer.resolve({ getTracks: () => [track()] })
        }
        await starting
        expect(release).toHaveBeenCalledOnce()
      } finally {
        hold.mockRestore()
      }
    }
  )
})
