/**
 * The voice panel, from tapping the microphone to handing over the words.
 *
 * The recorder and the transcriber are stood in for — one belongs to the browser, the other is
 * a paid request — so what is asserted is the part that is ours: which controls a person is
 * offered at each step, that nothing is emitted until there are words, and that a failed
 * transcription leaves the recording where it is rather than throwing it away.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { ref } from 'vue'
import { setTestLocale } from '@/testing/i18nLocale'
import { KeyAddressWaits } from '@/secrets/destinations'
import VoiceRecorder from '@/components/VoiceRecorder.vue'
import Button from '@/components/obsidian/Button.vue'
import Waveform from '@/components/obsidian/Waveform.vue'
import LocalSpeechModel from '@/components/LocalSpeechModel.vue'
import { MissingSpeechModel, stopLocalSpeech } from '@/audio/local/runtime'

const { recorder, transcribe, toWav, options, allow, settings, openLive, capture, hasModel } =
  vi.hoisted(() => {
    const state = { value: 'idle' as string }
    return {
      recorder: {
        state,
        levels: { value: [] as number[] },
        elapsed: { value: 0 },
        recording: { value: null as Blob | null },
        error: { value: '' },
        start: vi.fn(),
        pause: vi.fn(),
        resume: vi.fn(),
        stop: vi.fn(),
        reset: vi.fn(),
        dispose: vi.fn(),
      },
      transcribe: vi.fn(),
      toWav: vi.fn(),
      options: vi.fn(),
      allow: vi.fn(),
      settings: vi.fn(),
      openLive: vi.fn(),
      capture: vi.fn(),
      hasModel: vi.fn(),
    }
  })

vi.mock('@/audio/useRecorder', () => ({ useRecorder: () => recorder }))
vi.mock('@/audio/wav', () => ({ toWav, toLocalSpeechPieces: toWav }))
vi.mock('@/ai/transcription', () => ({
  transcribe: async (wav: unknown, args: unknown) => {
    if (typeof wav === 'function') await wav()
    return transcribe(wav, args)
  },
}))
vi.mock('@/ai/transcriptionSettings', () => ({
  transcriptionOptions: options,
  voiceSettings: settings,
}))
vi.mock('@/audio/local/runtime', async (original) => ({
  ...(await original<typeof import('@/audio/local/runtime')>()),
  openLiveSpeech: openLive,
  supportsLocalSpeech: () => true,
  speechStore: () => ({ has: hasModel }),
}))
vi.mock('@/audio/local/capture', () => ({ captureSpeechPcm: capture }))
vi.mock('@/secrets/manualConsent', () => ({
  allowWaitingService: allow,
  keyConsentError: () => 'Could not save key permission',
}))

const icons = (wrapper: ReturnType<typeof mount>) =>
  wrapper.findAll('.abele-obsidian-icon').map((i) => i.attributes('aria-label'))

const clickIcon = async (wrapper: ReturnType<typeof mount>, label: string) => {
  await wrapper
    .findAll('.abele-obsidian-icon')
    .find((i) => i.attributes('aria-label') === label)
    ?.trigger('click')
  await flushPromises()
}

const clickButton = async (wrapper: ReturnType<typeof mount>, text: string) => {
  await wrapper
    .findAllComponents(Button)
    .find((b) => b.props('text') === text)
    ?.trigger('click')
  await flushPromises()
}

const open = (props: Record<string, unknown> = {}) => mount(VoiceRecorder, { props })

it('offers the local model and keeps the recording available to retry', async () => {
  const blob = new Blob(['sample'], { type: 'audio/wav' })
  recorder.state.value = 'recorded'
  recorder.recording.value = blob
  transcribe.mockRejectedValueOnce(new MissingSpeechModel())
  const wrapper = open()
  await clickButton(wrapper, 'Insert')
  expect(wrapper.findComponent(LocalSpeechModel).exists()).toBe(true)
  expect(wrapper.emitted('text')).toBeUndefined()
  await clickButton(wrapper, 'Insert')
  expect(toWav.mock.calls.map(([recording]) => recording)).toEqual([blob, blob])
  expect(wrapper.emitted('text')).toBeDefined()
  wrapper.unmount()
})

beforeEach(() => {
  recorder.state = ref('idle')
  recorder.state.value = 'idle'
  recorder.levels.value = []
  recorder.elapsed.value = 0
  recorder.recording.value = null
  recorder.error.value = ''
  vi.clearAllMocks()
  capture.mockReset()
  openLive.mockReset()
  recorder.start.mockReset()
  recorder.stop.mockReset()
  recorder.reset.mockReset()
  recorder.dispose.mockReset()
  options.mockReturnValue({ apiKey: 'sk', modelId: 'm' })
  hasModel.mockResolvedValue(true)
  settings.mockReturnValue({ kind: 'chat' })
  allow.mockResolvedValue(undefined)
  toWav.mockResolvedValue(new Uint8Array([1, 2, 3]))
  transcribe.mockResolvedValue('привет как дела')
})

describe('on-device dictation', () => {
  function start(kind: string, props: Record<string, unknown> = {}) {
    settings.mockReturnValue({ kind, localLanguage: 'ru' })
    const cleanup = vi.fn()
    if (kind === 'local') {
      openLive.mockImplementationOnce((_language, update) => {
        update({ settled: 'sample settled', partial: 'sample pending' })
        return { push: vi.fn(), pause: vi.fn(), close: cleanup }
      })
    }
    let release: (() => void | Promise<void>) | undefined
    recorder.start.mockImplementationOnce((tap, win) => {
      recorder.state.value = 'recording'
      release = tap(win, {}, recorder.state)
      recorder.dispose.mockImplementationOnce(() => release?.())
      recorder.reset.mockImplementationOnce(() => release?.())
    })
    recorder.stop.mockImplementationOnce(async () => {
      await release?.()
      recorder.recording.value = new Blob(['sample'])
      recorder.state.value = 'recorded'
    })
    return { wrapper: open(props), cleanup }
  }

  it('disarms an unfinished Send when an Insert retry is cancelled', async () => {
    const { wrapper } = start('local', { canSend: true })
    transcribe
      .mockRejectedValueOnce(new Error('Fixture automatic failure'))
      .mockRejectedValueOnce(new Error('Fixture send failure'))
      .mockImplementationOnce(() => new Promise(() => {}))
    await clickIcon(wrapper, 'Start recording')
    await clickIcon(wrapper, 'Finish recording')
    await clickButton(wrapper, 'Send')
    expect(wrapper.text()).toContain('Use unfinished text')
    await clickButton(wrapper, 'Insert')
    await clickButton(wrapper, 'Cancel')
    expect(wrapper.text()).not.toContain('Use unfinished text')
    expect(wrapper.emitted('send')).toBeUndefined()
    wrapper.unmount()
  })

  it('keeps Finish ownership if the composer closes during the PCM flush', async () => {
    const heir = vi.fn()
    const { wrapper } = start('local', { heir: () => heir })
    let publish = () => {}
    recorder.stop.mockReset().mockImplementationOnce(
      () =>
        new Promise<Blob>((resolve) => {
          publish = () => {
            const blob = new Blob(['sample'])
            recorder.recording.value = blob
            recorder.state.value = 'recorded'
            resolve(blob)
          }
        })
    )
    await clickIcon(wrapper, 'Start recording')
    await clickIcon(wrapper, 'Finish recording')
    wrapper.unmount()
    expect(recorder.dispose).not.toHaveBeenCalled()
    publish()
    await flushPromises()
    expect(heir).toHaveBeenCalledWith('привет как дела')
    expect(recorder.dispose).toHaveBeenCalledOnce()
  })

  it('enters local recognition without waiting for a second availability check', async () => {
    const { wrapper } = start('local')
    hasModel.mockImplementation(() => new Promise(() => {}))
    await clickIcon(wrapper, 'Start recording')
    await clickIcon(wrapper, 'Finish recording')
    expect(transcribe).toHaveBeenCalledOnce()
    wrapper.unmount()
  })

  it('does not start an inherited final pass if the plugin unloads during flushing', async () => {
    const heir = vi.fn()
    const { wrapper } = start('local', { heir: () => heir })
    let publish = () => {}
    recorder.stop.mockReset().mockImplementationOnce(
      () =>
        new Promise<Blob>((resolve) => {
          publish = () => {
            const blob = new Blob(['sample'])
            recorder.recording.value = blob
            recorder.state.value = 'recorded'
            resolve(blob)
          }
        })
    )
    await clickIcon(wrapper, 'Start recording')
    await clickIcon(wrapper, 'Finish recording')
    wrapper.unmount()
    stopLocalSpeech()
    publish()
    await flushPromises()
    expect(transcribe).not.toHaveBeenCalled()
    expect(heir).not.toHaveBeenCalled()
    expect(recorder.dispose).toHaveBeenCalledOnce()
  })

  it('queues the first PCM in live recognition while the model is still being read', async () => {
    const { wrapper } = start('local')
    hasModel.mockImplementation(() => new Promise(() => {}))
    const push = vi.fn()
    openLive.mockReset().mockReturnValueOnce({ push, pause: vi.fn(), close: vi.fn() })
    const sample = new Float32Array([0.25])
    capture.mockImplementationOnce((_win, _source, _state, append) => {
      append(sample)
      return async () => {}
    })
    await clickIcon(wrapper, 'Start recording')
    expect(push).toHaveBeenCalledWith(sample)
    wrapper.unmount()
  })

  it('cancels the queued live startup when the capture fails before the model is read', async () => {
    const { wrapper } = start('local')
    const close = vi.fn()
    openLive.mockReset().mockReturnValueOnce({ push: vi.fn(), pause: vi.fn(), close })
    capture.mockImplementationOnce((_win, _source, _state, _append, fail) => {
      fail()
      return async () => {}
    })
    await clickIcon(wrapper, 'Start recording')
    expect(close).toHaveBeenCalledWith(true)
    wrapper.unmount()
  })

  it.each(['occupied', 'stopped'])(
    'keeps complete PCM over a pause when live text is %s',
    async (mode) => {
      const { wrapper } = start('local')
      let push: (samples: Float32Array) => void = () => {}
      capture.mockImplementationOnce((_win, _source, _state, append) => {
        push = append
        return async () => {}
      })
      let stopLive: (failed: boolean) => void = () => {}
      openLive.mockReset().mockImplementationOnce((_language, _update, ended) => {
        stopLive = ended
        if (mode === 'stopped') return { push: vi.fn(), pause: vi.fn(), close: vi.fn() }
      })
      transcribe
        .mockRejectedValueOnce(new Error('Retry fixture'))
        .mockResolvedValueOnce('sample PCM')
      await clickIcon(wrapper, 'Start recording')
      push(new Float32Array(8000))
      if (mode === 'stopped') stopLive(true)
      recorder.state.value = 'paused'
      await flushPromises()
      recorder.state.value = 'recording'
      push(new Float32Array(8000))
      recorder.elapsed.value = 1000
      await clickIcon(wrapper, 'Finish recording')
      await clickButton(wrapper, 'Insert')
      expect(toWav).not.toHaveBeenCalled()
      expect(transcribe).toHaveBeenCalledTimes(2)
      expect(wrapper.emitted('text')).toEqual([['sample PCM']])
      wrapper.unmount()
    }
  )

  it('hands a pending automatic final result to the composer heir on close', async () => {
    const heir = vi.fn()
    const { wrapper } = start('local', { heir: () => heir })
    let finish: (text: string) => void = () => {}
    transcribe.mockImplementationOnce(
      () =>
        new Promise<string>((resolve) => {
          finish = resolve
        })
    )
    await clickIcon(wrapper, 'Start recording')
    await clickIcon(wrapper, 'Finish recording')
    expect(wrapper.emitted('transcribing')).toBeDefined()
    wrapper.unmount()
    finish('sample inherited')
    await flushPromises()
    expect(heir).toHaveBeenCalledWith('sample inherited')
  })

  it('keeps the saved recording when local recognition returns no words', async () => {
    const { wrapper } = start('local')
    openLive.mockReset().mockReturnValueOnce(undefined)
    transcribe.mockResolvedValueOnce('').mockResolvedValueOnce('sample found on retry')
    await clickIcon(wrapper, 'Start recording')
    await clickIcon(wrapper, 'Finish recording')
    expect(recorder.recording.value).toBeInstanceOf(Blob)
    expect(wrapper.text()).toContain('No speech was recognized.')
    await clickButton(wrapper, 'Insert')
    expect(wrapper.emitted('text')).toEqual([['sample found on retry']])
    wrapper.unmount()
  })

  it('keeps the live words on pause and uses the final words without a second file pass', async () => {
    const { wrapper } = start('local')
    transcribe.mockResolvedValueOnce('sample final')
    await clickIcon(wrapper, 'Start recording')
    expect(wrapper.get('.abele-voice-transcript__partial').text()).toBe('sample pending')
    recorder.state.value = 'paused'
    await flushPromises()
    expect(wrapper.text()).toContain('sample settled')
    await clickIcon(wrapper, 'Finish recording')
    expect(wrapper.get('.abele-voice-transcript').text()).toBe('sample final')
    await clickButton(wrapper, 'Insert')
    expect(wrapper.emitted('text')).toEqual([['sample final']])
    expect(transcribe).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })

  it('retries before offering the unfinished words after a failed final pass', async () => {
    const { wrapper } = start('local')
    transcribe
      .mockRejectedValueOnce(new Error('Sample file error'))
      .mockRejectedValueOnce(new Error('Sample retry error'))
    await clickIcon(wrapper, 'Start recording')
    await clickIcon(wrapper, 'Finish recording')
    expect(wrapper.text()).toContain('Unfinished transcript')
    await clickButton(wrapper, 'Insert')
    expect(wrapper.emitted('text')).toBeUndefined()
    await clickButton(wrapper, 'Use unfinished text')
    expect(wrapper.emitted('text')).toEqual([['sample settled sample pending']])
    expect(transcribe).toHaveBeenCalledTimes(2)
    wrapper.unmount()
  })

  it('displays and copies paragraph breaks without padding', async () => {
    const { wrapper } = start('local')
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    transcribe.mockResolvedValueOnce('one \n two \n\n three')
    await clickIcon(wrapper, 'Start recording')
    await clickIcon(wrapper, 'Finish recording')
    expect(wrapper.get('.abele-voice-transcript').element.textContent).toBe('one\ntwo\n\nthree')
    await clickButton(wrapper, 'Copy')
    expect(writeText).toHaveBeenCalledWith('one\ntwo\n\nthree')
    expect(transcribe).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })

  it.each([false, true])(
    'retries the saved recording after an empty live pass (cut off: %s)',
    async (cutOff) => {
      const { wrapper } = start('local')
      openLive.mockReset().mockReturnValueOnce(undefined)
      transcribe
        .mockRejectedValueOnce(new Error('Sample file error'))
        .mockResolvedValueOnce('sample recovered')
      await clickIcon(wrapper, 'Start recording')
      if (cutOff) {
        recorder.recording.value = new Blob(['sample'])
        recorder.state.value = 'recorded'
        await flushPromises()
      } else await clickIcon(wrapper, 'Finish recording')
      const saved = recorder.recording.value
      expect(saved).toBeInstanceOf(Blob)
      expect(wrapper.text()).toContain('Sample file error')
      expect(recorder.reset).not.toHaveBeenCalled()
      await clickButton(wrapper, 'Insert')
      expect(toWav.mock.calls.map(([blob]) => blob)).toEqual([saved, saved])
      expect(wrapper.emitted('text')).toEqual([['sample recovered']])
      wrapper.unmount()
    }
  )

  it('releases the live session on discard', async () => {
    const { wrapper, cleanup } = start('local')
    await clickIcon(wrapper, 'Start recording')
    await clickIcon(wrapper, 'Throw the recording away')
    expect(cleanup).toHaveBeenCalledOnce()
    wrapper.unmount()
  })

  it('still recognizes the file when live capture cannot start', async () => {
    const { wrapper } = start('local')
    openLive.mockReset().mockReturnValueOnce(undefined)
    transcribe.mockResolvedValueOnce('sample final without live capture')
    await clickIcon(wrapper, 'Start recording')
    expect(wrapper.find('.abele-voice-transcript').exists()).toBe(false)
    await clickIcon(wrapper, 'Finish recording')
    await clickButton(wrapper, 'Insert')
    expect(wrapper.emitted('text')).toEqual([['sample final without live capture']])
    wrapper.unmount()
  })

  it.each(['chat', 'speech'])('does not open a PCM path for %s', async (kind) => {
    const { wrapper } = start(kind)
    await clickIcon(wrapper, 'Start recording')
    await clickIcon(wrapper, 'Finish recording')
    expect(openLive).not.toHaveBeenCalled()
    expect(capture).not.toHaveBeenCalled()
    expect(transcribe).not.toHaveBeenCalled()
    wrapper.unmount()
  })
})

describe('before anything is recorded', () => {
  it('offers the microphone and nothing else to press', () => {
    const wrapper = open()

    expect(icons(wrapper)).toContain('Start recording')
    expect(wrapper.findComponent(Waveform).exists()).toBe(false)
  })

  it('starts recording when asked', async () => {
    const wrapper = open()

    await clickIcon(wrapper, 'Start recording')

    expect(recorder.start).toHaveBeenCalled()
  })

  it('starts on its own when it was opened for that', () => {
    open({ autoStart: true })

    expect(recorder.start).toHaveBeenCalled()
  })

  it('shows why there is no microphone rather than a bare button', () => {
    recorder.error.value = 'No microphone. Obsidian needs permission to use it.'

    expect(open().text()).toContain('No microphone')
  })
})

describe('while recording', () => {
  beforeEach(() => {
    recorder.state.value = 'recording'
    recorder.levels.value = [0.2, 0.9, 0.4]
    recorder.elapsed.value = 65_000
  })

  it('draws what is being heard, and how long it has been going', () => {
    const wrapper = open()

    expect(wrapper.findComponent(Waveform).exists()).toBe(true)
    expect(wrapper.text()).toContain('1:05')
  })

  it('offers a pause, a way out, and a way to finish', () => {
    expect(icons(open())).toEqual(
      expect.arrayContaining(['Pause', 'Throw the recording away', 'Finish recording'])
    )
  })

  it('pauses without letting go of what is recorded so far', async () => {
    await clickIcon(open(), 'Pause')

    expect(recorder.pause).toHaveBeenCalled()
    expect(recorder.reset).not.toHaveBeenCalled()
  })

  it('carries on from a pause', async () => {
    recorder.state.value = 'paused'

    await clickIcon(open(), 'Carry on recording')

    expect(recorder.resume).toHaveBeenCalled()
  })

  it('throws the recording away and closes when asked to', async () => {
    const wrapper = open()

    await clickIcon(wrapper, 'Throw the recording away')

    expect(recorder.reset).toHaveBeenCalled()
    expect(wrapper.emitted('close')).toBeTruthy()
  })
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('once there is a recording', () => {
  it.each(['pause', 'close'] as const)(
    'releases the playback URL on %s, before the audio ends',
    async (action) => {
      vi.stubGlobal(
        'Audio',
        class {
          pause = vi.fn()
          play = async () => {}
        }
      )
      vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:sample-audio')
      const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
      const wrapper = open()
      await clickIcon(wrapper, 'Listen to it')
      if (action === 'pause') await clickIcon(wrapper, 'Pause')
      else wrapper.unmount()
      expect(revoke).toHaveBeenCalledOnce()
      expect(revoke).toHaveBeenCalledWith('blob:sample-audio')
      if (action === 'pause') wrapper.unmount()
    }
  )

  beforeEach(() => {
    recorder.state.value = 'recorded'
    recorder.levels.value = [0.3, 0.7]
    recorder.recording.value = new Blob(['audio'])
  })

  it('says why the recording ended when nobody pressed Finish', () => {
    recorder.error.value = 'The microphone was cut off.'

    expect(open().find('[role="alert"]').text()).toBe('The microphone was cut off.')
  })

  it('offers to listen to it, and every way of taking the words away', () => {
    const wrapper = open({ canSend: true })

    expect(icons(wrapper)).toContain('Listen to it')
    expect(wrapper.findAllComponents(Button).map((b) => b.props('text'))).toEqual([
      'Copy',
      'Insert',
      'Send',
    ])
  })

  /** Two grey buttons and no primary is a panel that does not say what it is for. */
  it('marks out the main action, which is sending in a chat and inserting in a note', () => {
    const accented = (props: Record<string, unknown>) =>
      open(props)
        .findAllComponents(Button)
        .filter((b) => b.props('accent'))
        .map((b) => b.props('text'))

    expect(accented({ canSend: true })).toEqual(['Send'])
    expect(accented({})).toEqual(['Insert'])
  })

  it('offers sending only where there is somewhere to send it', () => {
    const inChat = open({ canSend: true })
      .findAllComponents(Button)
      .map((b) => b.props('text'))
    const inNote = open()
      .findAllComponents(Button)
      .map((b) => b.props('text'))

    expect(inChat).toContain('Send')
    expect(inNote).not.toContain('Send')
  })

  it('hands over the words and closes', async () => {
    const wrapper = open()

    await clickButton(wrapper, 'Insert')

    expect(toWav).toHaveBeenCalled()
    expect(wrapper.emitted('text')?.[0]).toEqual(['привет как дела'])
    expect(wrapper.emitted('close')).toBeTruthy()
  })

  it('asks for the words to be sent, when that is what was pressed', async () => {
    const wrapper = open({ canSend: true })

    await clickButton(wrapper, 'Send')

    expect(wrapper.emitted('send')?.[0]).toEqual(['привет как дела'])
    expect(wrapper.emitted('text')).toBeFalsy()
  })

  /** A refused key or a network that dropped must not cost the recording. */
  it('keeps the recording when transcribing fails, and says why', async () => {
    transcribe.mockRejectedValue(new Error('Insufficient credits'))
    const wrapper = open()

    await clickButton(wrapper, 'Insert')

    expect(wrapper.text()).toContain('Insufficient credits')
    expect(wrapper.emitted('text')).toBeFalsy()
    expect(wrapper.emitted('close')).toBeFalsy()
    expect(recorder.reset).not.toHaveBeenCalled()
  })

  describe('when the key waits for its address', () => {
    const destination = {
      keyId: 'sample-speech',
      name: 'Speech server',
      origin: 'https://speech.example',
    }
    beforeEach(() => {
      options.mockImplementation(() => {
        throw new KeyAddressWaits(destination, 'unconfirmed')
      })
      allow.mockImplementation(async () => {
        options.mockReturnValue({ apiKey: 'sk', modelId: 'm' })
      })
    })

    it.each([
      ['Insert', 'text'],
      ['Send', 'send'],
    ])(
      'one button allows exactly it and finishes %s with the same recording',
      async (label, event) => {
        const wrapper = open({ canSend: true })
        const recording = recorder.recording.value
        await clickButton(wrapper, label)

        expect(wrapper.get('[role="alert"]').text()).toContain('https://speech.example')
        expect(transcribe).not.toHaveBeenCalled()
        expect(recorder.reset).not.toHaveBeenCalled()
        expect(wrapper.emitted('close')).toBeFalsy()

        await clickButton(wrapper, 'Allow and continue')

        expect(allow).toHaveBeenCalledExactlyOnceWith(destination)
        expect(toWav).toHaveBeenCalledExactlyOnceWith(recording, expect.anything())
        expect(wrapper.emitted(event)).toEqual([['привет как дела']])
      }
    )

    it('says it in the language of the interface', async () => {
      await setTestLocale('de')
      try {
        const wrapper = open()
        await wrapper
          .findAllComponents(Button)
          .find((b) => b.props('accent'))!
          .trigger('click')
        await flushPromises()
        const said = wrapper.get('[role="alert"]').text()
        expect(said).toContain('https://speech.example')
        expect(said).not.toContain('was not sent')
      } finally {
        await setTestLocale('en')
      }
    })

    it('keeps the recording and the button when the permission cannot be saved', async () => {
      allow.mockRejectedValue(new Error('disk'))
      const wrapper = open()
      await clickButton(wrapper, 'Insert')
      await clickButton(wrapper, 'Allow and continue')

      expect(wrapper.text()).toContain('Could not save key permission')
      expect(wrapper.text()).toContain('Allow and continue')
      expect(transcribe).not.toHaveBeenCalled()
      expect(recorder.reset).not.toHaveBeenCalled()
    })

    /** The permission is in memory at once; its save is what takes the time. */
    const slowSave = () => {
      let saved!: () => void
      allow.mockImplementation(() => {
        options.mockReturnValue({ apiKey: 'sk', modelId: 'm' })
        return new Promise<void>((resolve) => (saved = resolve))
      })
      return () => (saved(), flushPromises())
    }

    it('offers nothing to press twice while the permission is being saved', async () => {
      const finish = slowSave()
      const wrapper = open({ canSend: true, canNote: true })
      await clickButton(wrapper, 'Insert')
      await clickButton(wrapper, 'Allow and continue')
      expect(wrapper.findAllComponents(Button).map((b) => b.props('text'))).toEqual(['Cancel'])

      await finish()
      expect(allow).toHaveBeenCalledOnce()
      expect(transcribe).toHaveBeenCalledOnce()
      expect(wrapper.emitted('text')).toHaveLength(1)
    })

    it('keeps the recording and goes no further when cancelled meanwhile', async () => {
      const finish = slowSave()
      const wrapper = open({ canSend: true })
      await clickButton(wrapper, 'Insert')
      await clickButton(wrapper, 'Allow and continue')
      await clickButton(wrapper, 'Cancel')
      await finish()
      expect(transcribe).not.toHaveBeenCalled()
      expect(recorder.reset).not.toHaveBeenCalled()

      await clickButton(wrapper, 'Send')
      expect(transcribe).toHaveBeenCalledOnce()
      expect(wrapper.emitted('send')).toHaveLength(1)
      expect(wrapper.emitted('text')).toBeFalsy()
    })

    it('settles whose words they are when they are asked for, not again when allowed', async () => {
      const finish = slowSave()
      const wrapper = open({ canSend: true })
      await clickButton(wrapper, 'Send')
      expect(wrapper.emitted('transcribing')).toHaveLength(1)
      await clickButton(wrapper, 'Allow and continue')
      await finish()
      expect(wrapper.emitted('send')).toHaveLength(1)
      expect(wrapper.emitted('transcribing')).toHaveLength(1)
    })

    it('goes no further when the panel closes meanwhile and nobody takes the words', async () => {
      const finish = slowSave()
      const wrapper = open()
      await clickButton(wrapper, 'Insert')
      await clickButton(wrapper, 'Allow and continue')
      wrapper.unmount()
      await finish()
      expect(transcribe).not.toHaveBeenCalled()
      expect(recorder.reset).not.toHaveBeenCalled()
    })

    it('finishes once for whoever takes the words when the panel closes meanwhile', async () => {
      const finish = slowSave()
      const take = vi.fn()
      const wrapper = open({ heir: () => take })
      await clickButton(wrapper, 'Insert')
      await clickButton(wrapper, 'Allow and continue')
      wrapper.unmount()
      await finish()
      expect(transcribe).toHaveBeenCalledOnce()
      expect(take).toHaveBeenCalledExactlyOnceWith('привет как дела')
    })
  })

  it('cancels a pending request and keeps the recording ready to retry', async () => {
    let finish!: (value: string) => void
    transcribe.mockReturnValue(
      new Promise<string>((resolve) => {
        finish = resolve
      })
    )
    const wrapper = open()
    void clickButton(wrapper, 'Insert')
    await flushPromises()
    const signal = transcribe.mock.calls[0][1].signal as AbortSignal
    await clickButton(wrapper, 'Cancel')
    expect(signal.aborted).toBe(true)
    finish('Late transcript')
    await flushPromises()
    expect(wrapper.text()).toContain('Insert')
    expect(wrapper.emitted('text')).toBeFalsy()
    expect(recorder.reset).not.toHaveBeenCalled()
  })

  it.each(['Insert', 'Send', 'Copy'])(
    'finishes %s for whoever takes the words when the panel goes away',
    async (action) => {
      let finish!: (value: string) => void
      transcribe.mockReturnValue(new Promise<string>((resolve) => (finish = resolve)))
      const take = vi.fn()
      const wrapper = open({ canSend: true, heir: () => take })
      await clickButton(wrapper, action)
      wrapper.unmount()
      expect((transcribe.mock.calls[0][1].signal as AbortSignal).aborted).toBe(false)
      finish('Late transcript')
      await flushPromises()
      expect(take).toHaveBeenCalledExactlyOnceWith('Late transcript')
    }
  )

  it.each([undefined, () => null])(
    'cancels the request when the panel goes away and nobody takes the words',
    async (heir) => {
      transcribe.mockReturnValue(new Promise<string>(() => {}))
      const wrapper = open({ heir })
      await clickButton(wrapper, 'Insert')
      wrapper.unmount()
      expect((transcribe.mock.calls[0][1].signal as AbortSignal).aborted).toBe(true)
    }
  )

  it('says it is working while the model has it', async () => {
    let release = (_: string) => {}
    transcribe.mockReturnValue(new Promise<string>((resolve) => (release = resolve)))
    const wrapper = open()

    void clickButton(wrapper, 'Insert')
    await flushPromises()
    expect(wrapper.text()).toContain('Transcribing')

    release('готово')
    await flushPromises()
    expect(wrapper.emitted('text')?.[0]).toEqual(['готово'])
  })
})

describe('copying the words out', () => {
  let written: string[]

  beforeEach(() => {
    recorder.state.value = 'recorded'
    recorder.recording.value = new Blob(['audio'])
    written = []
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: (text: string) => (written.push(text), Promise.resolve()) },
    })
  })

  it('puts the transcript on the clipboard', async () => {
    await clickButton(open(), 'Copy')

    expect(written).toEqual(['привет как дела'])
  })

  it('is done with the recording afterwards, as the other two are', async () => {
    const wrapper = open()

    await clickButton(wrapper, 'Copy')

    expect(recorder.reset).toHaveBeenCalled()
    expect(wrapper.emitted('close')).toBeTruthy()
  })

  it('does not also put the words where they were not asked for', async () => {
    const wrapper = open({ canSend: true })

    await clickButton(wrapper, 'Copy')

    expect(wrapper.emitted('text')).toBeFalsy()
    expect(wrapper.emitted('send')).toBeFalsy()
  })

  /** The window lost the focus, or the tap is too old: transcribing took a while. */
  it.each(['Copy', 'Insert'])(
    'keeps the words when the clipboard refuses, and %s then uses them unpaid',
    async (next) => {
      let refuse = true
      const writeText = (text: string) =>
        refuse
          ? Promise.reject(new Error('NotAllowedError'))
          : (written.push(text), Promise.resolve())
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
      const wrapper = open()

      await clickButton(wrapper, 'Copy')
      expect(wrapper.find('[role="alert"]').text()).toContain('could not be copied')
      expect(wrapper.emitted('close')).toBeFalsy()
      expect(recorder.reset).not.toHaveBeenCalled()

      refuse = false
      await clickButton(wrapper, next)
      if (next === 'Copy') expect(written).toEqual(['привет как дела'])
      else expect(wrapper.emitted('text')?.[0]).toEqual(['привет как дела'])
      expect(transcribe).toHaveBeenCalledOnce()
      expect(wrapper.emitted('close')).toBeTruthy()
    }
  )

  /** Nothing to copy: the clipboard keeps what it had and the recording is still there. */
  it('leaves the clipboard alone when transcribing failed', async () => {
    transcribe.mockRejectedValue(new Error('Insufficient credits'))
    const wrapper = open()

    await clickButton(wrapper, 'Copy')

    expect(written).toEqual([])
    expect(recorder.reset).not.toHaveBeenCalled()
    expect(wrapper.emitted('close')).toBeFalsy()
  })
})

/**
 * A third thing to do with a transcript, for a panel opened over a comment.
 *
 * A comment keeps notes as well as questions, so dictation has to be able to end in either.
 * The sidebar never asks for this — `canNote` is off by default — and its two buttons are
 * unchanged, which is the whole point of the flag.
 */
describe('dictating a note rather than a message', () => {
  beforeEach(() => {
    recorder.state.value = 'recorded'
    recorder.recording.value = new Blob(['audio'])
  })

  it('is offered only where there is something to keep it in', () => {
    const texts = (props: Record<string, unknown>) =>
      open(props)
        .findAllComponents(Button)
        .map((b) => b.props('text'))

    expect(texts({ canSend: true, canNote: true })).toEqual(['Copy', 'Insert', 'Note', 'Send'])
    expect(texts({ canSend: true })).not.toContain('Note')
  })

  it('says that keeping a note asks the agent nothing', () => {
    const note = open({ canNote: true })
      .findAllComponents(Button)
      .find((b) => b.props('text') === 'Note')

    expect(note?.props('tooltip')).toBe('Transcribe it and keep it, without asking the agent')
  })

  it('hands the words over as a note, and closes', async () => {
    const wrapper = open({ canSend: true, canNote: true })

    await clickButton(wrapper, 'Note')

    expect(wrapper.emitted('note')?.[0]).toEqual(['привет как дела'])
    expect(wrapper.emitted('send')).toBeFalsy()
    expect(wrapper.emitted('text')).toBeFalsy()
    expect(wrapper.emitted('close')).toBeTruthy()
  })
})
