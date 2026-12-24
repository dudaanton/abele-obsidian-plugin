import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { reactive, ref } from 'vue'
import dayjs from 'dayjs'
import 'dayjs/locale/ru'
import { GlobalStore } from '@/stores/GlobalStore'
import Timeline from '@/components/Timeline.vue'
import { Task } from '@/entities/Task'
import { configureAbele, useVault } from '../helpers/testEnv'
import { installFakeIntersectionObserver } from '../helpers/fakeIntersectionObserver'

let currentDay = '2030-06-15'
vi.mock('@/composables/useDate', () => ({ useDate: () => ({ now: ref(dayjs(currentDay)) }) }))
let view: VueWrapper
let owner: HTMLElement
const sample = (name: string, date: string, completed = false) => {
  const task = new Task({ wikilink: `[[Sample/${name}]]`, date: dayjs(date) })
  task.loaded = true
  task.title = name
  task.content = name + '\n'
  if (completed) task.completedAt = dayjs(date)
  return task
}
const days = () =>
  view.findAll('.abele-timeline__date-block').map((d) => d.attributes('data-abele-anchor'))
const row = () => view.find('.abele-timeline__task')
const pointer = async (type: string, x: number, y: number, target: EventTarget = document) => {
  target.dispatchEvent(
    new PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      pointerId: 1,
      pointerType: 'mouse',
      isPrimary: true,
      button: 0,
      clientX: x,
      clientY: y,
    })
  )
  await flushPromises()
}
const touch = async (type: string, x: number, y: number) => {
  const event = new Event(type, { bubbles: true, cancelable: true })
  Object.defineProperties(event, {
    touches: { value: type === 'touchend' ? [] : [{ identifier: 1, clientX: x, clientY: y }] },
    changedTouches: { value: [{ identifier: 1, clientX: x, clientY: y }] },
  })
  row().element.dispatchEvent(event)
  await flushPromises()
  return event
}
const useDragClock = () => {
  // Keep the edge delay and frame timestamps on one clock, independent of host load.
  // Leave setImmediate real so flushPromises can still settle Vue updates.
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) =>
    window.setTimeout(() => callback(window.performance.now()), 16)
  )
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => window.clearTimeout(id))
}
const render = async (tasks: Task[]) => {
  view = mount(Timeline, { props: { tasks }, shallow: true, attachTo: owner })
  await flushPromises()
  vi.spyOn(row().element, 'getBoundingClientRect').mockReturnValue(new DOMRect(20, 180, 250, 40))
}
beforeEach(() => {
  currentDay = '2030-06-15'
  useVault([])
  configureAbele()
  installFakeIntersectionObserver()
  owner = document.createElement('div')
  owner.style.overflowY = 'auto'
  document.body.append(owner)
  vi.spyOn(owner, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 300, 500))
})
afterEach(() => {
  view?.unmount()
  owner.remove()
  dayjs.locale('en')
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('timeline task dragging', () => {
  it.each(['pointer', 'touch'])(
    'keeps a %s drag started near the phone edge still until further movement',
    async (input) => {
      document.body.classList.add('is-phone')
      vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(852)
      vi.spyOn(owner, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 111, 393, 741))
      const navigation = document.createElement('div')
      navigation.className = 'mobile-navbar'
      document.body.append(navigation)
      vi.spyOn(navigation, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 768, 393, 84))
      try {
        await render([sample('sample-current', '2030-06-15')])
        const blocks = view.get('.abele-timeline__blocks').element
        blocks.setAttribute('data-abele-edge-probe', '')
        useDragClock()
        const before = owner.scrollTop
        if (input === 'touch') {
          await touch('touchstart', 196, 750)
          await vi.advanceTimersByTimeAsync(500)
          await touch('touchmove', 196, 762)
        } else {
          await pointer('pointerdown', 196, 750, row().element)
          await pointer('pointermove', 196, 762)
        }
        expect(document.querySelector('.abele-timeline__drag-card')).not.toBeNull()
        await vi.advanceTimersByTimeAsync(1000)
        expect(owner.scrollTop).toBe(before)
        if (input === 'touch') await touch('touchmove', 196, 764)
        else await pointer('pointermove', 196, 764)
        await vi.advanceTimersByTimeAsync(600)
        expect(
          owner.scrollTop,
          blocks.getAttribute('data-abele-edge-result') ?? ''
        ).toBeGreaterThan(before)
      } finally {
        navigation.remove()
        document.body.classList.remove('is-phone')
      }
    }
  )
  it('holds the grabbed row on the first of a month when native scroll moves during expansion', async () => {
    currentDay = '2030-07-01'
    await render([sample('sample-current', '2030-07-01'), sample('sample-past', '2030-06-30')])
    vi.mocked(row().element.getBoundingClientRect).mockRestore()
    const blocks = view.get('.abele-timeline__blocks').element as HTMLElement
    let scrollTop = 0
    let nativeShiftApplied = false
    Object.defineProperty(owner, 'scrollTop', {
      configurable: true,
      get: () => {
        if (!nativeShiftApplied && days().length > 2) {
          scrollTop += 20
          nativeShiftApplied = true
          owner.dispatchEvent(new Event('scroll'))
        }
        return scrollTop
      },
      set: (value: number) => {
        scrollTop = value
      },
    })
    const nativeRect = HTMLElement.prototype.getBoundingClientRect
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement
    ) {
      if (this === blocks) return new DOMRect(0, 0, 300, days().length > 2 ? 240 : 200)
      if (this.classList.contains('abele-timeline__task'))
        return new DOMRect(20, 180 + (days().length > 2 ? 40 : 0) - scrollTop, 250, 40)
      return nativeRect.call(this)
    })
    await pointer('pointerdown', 80, 190, row().element)
    await pointer('pointermove', 80, 205)
    expect(nativeShiftApplied).toBe(true)
    expect(owner.classList.contains('abele-timeline__scroll-hold')).toBe(true)
    expect(row().element.getBoundingClientRect().top).toBe(180)
    owner.scrollTop += 10
    owner.dispatchEvent(new Event('scroll'))
    expect(owner.classList.contains('abele-timeline__scroll-hold')).toBe(false)
  })
  it.each(['drop', 'escape', 'pointercancel', 'pagehide'])(
    'removes expansion compensation after %s',
    async (ending) => {
      const current = sample('sample-current', '2030-06-15')
      await current.writeTaskToFile()
      vi.spyOn(current, 'writeTaskToFile').mockResolvedValue(undefined)
      await render([current])
      useDragClock()
      const blocks = view.get('.abele-timeline__blocks').element as HTMLElement
      vi.spyOn(row().element, 'getBoundingClientRect').mockImplementation(
        () =>
          new DOMRect(
            20,
            180 - (days().length > 2 ? 280 : 0) + (parseFloat(blocks.style.paddingTop) || 0),
            250,
            40
          )
      )
      await pointer('pointerdown', 80, 190, row().element)
      await pointer('pointermove', 80, 205)
      expect(parseFloat(blocks.style.paddingTop)).toBeGreaterThan(0)
      if (ending === 'drop') {
        vi.spyOn(document, 'elementFromPoint').mockReturnValue(
          view.get('[data-abele-anchor="date:2030-06-16"]').element
        )
        await pointer('pointerup', 80, 205)
        expect(parseFloat(blocks.style.paddingTop)).toBeGreaterThan(0)
        await vi.advanceTimersByTimeAsync(1100)
      } else if (ending === 'escape') {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
        await flushPromises()
      } else if (ending === 'pagehide') {
        window.dispatchEvent(new Event('pagehide'))
        await flushPromises()
      } else await pointer('pointercancel', 80, 205)
      expect(blocks.style.paddingTop).toBe('')
      expect(view.get('.abele-timeline__anchor-space').attributes('style') ?? '').not.toContain(
        'height'
      )
      expect(row().element.getBoundingClientRect().top).toBeGreaterThanOrEqual(0)
    }
  )
  it('consumes Escape during a drag before mobile navigation can close the pane', async () => {
    await render([sample('sample-current', '2030-06-15')])
    await pointer('pointerdown', 80, 190, row().element)
    await pointer('pointermove', 80, 205)
    const host = vi.fn()
    document.addEventListener('keydown', host)
    try {
      const escape = new KeyboardEvent('keydown', {
        key: 'Escape',
        bubbles: true,
        cancelable: true,
      })
      document.dispatchEvent(escape)
      await flushPromises()
      expect(escape.defaultPrevented).toBe(true)
      expect(host).not.toHaveBeenCalled()
      expect(document.querySelector('.abele-timeline__drag-card')).toBeNull()
    } finally {
      document.removeEventListener('keydown', host)
    }
  })
  it.each(['lostpointercapture', 'pagehide', 'blur', 'visibilitychange'])(
    'cancels edge scrolling and restores the list on %s',
    async (ending) => {
      const current = sample('sample-current', '2030-06-15')
      await current.writeTaskToFile()
      const write = vi.spyOn(current, 'writeTaskToFile').mockResolvedValue(undefined)
      await render([current, sample('sample-past', '2030-06-14')])
      useDragClock()
      await pointer('pointerdown', 80, 190, row().element)
      await pointer('pointermove', 80, 205)
      await pointer('pointermove', 80, 490)
      await vi.advanceTimersByTimeAsync(600)
      if (ending === 'visibilitychange') {
        vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
        document.dispatchEvent(new Event(ending))
      } else if (ending === 'pagehide' || ending === 'blur') window.dispatchEvent(new Event(ending))
      else await pointer(ending, 80, 490, row().element)
      await flushPromises()
      const stopped = owner.scrollTop
      await vi.advanceTimersByTimeAsync(1000)
      expect(owner.scrollTop).toBe(stopped)
      expect(document.querySelector('.abele-timeline__drag-card')).toBeNull()
      expect(days()).toEqual(['date:2030-06-15'])
      expect(view.get('.abele-timeline__overdue').attributes('style') ?? '').not.toContain('hidden')
      expect(write).not.toHaveBeenCalled()
      await pointer('pointerdown', 80, 190, row().element)
      await pointer('pointermove', 80, 205)
      expect(document.querySelector('.abele-timeline__drag-card')).not.toBeNull()
    }
  )

  it.each(['touchcancel', 'blur', 'dispose'])(
    'disarms a pending long press on %s',
    async (ending) => {
      await render([sample('sample-current', '2030-06-15')])
      useDragClock()
      const source = row().element
      await touch('touchstart', 80, 190)
      if (ending === 'dispose') view.unmount()
      else if (ending === 'blur') window.dispatchEvent(new Event('blur'))
      else await touch('touchcancel', 80, 190)
      await vi.advanceTimersByTimeAsync(1000)
      expect(vi.getTimerCount()).toBe(0)
      source.dispatchEvent(new Event('touchmove', { bubbles: true }))
      expect(document.querySelector('.abele-timeline__drag-card')).toBeNull()
    }
  )

  it.each(['drop', 'outside', 'escape', 'pointercancel', 'touchend', 'touchcancel'])(
    'hides the overdue control during drag and restores it after %s without removing its row',
    async (ending) => {
      const current = sample('sample-current', '2030-06-15')
      await current.writeTaskToFile()
      vi.spyOn(current, 'writeTaskToFile').mockResolvedValue(undefined)
      await render([current, sample('sample-past', '2030-06-14')])
      useDragClock()
      const overdue = () => view.get('.abele-timeline__overdue')
      const visibility = () => getComputedStyle(overdue().element).visibility || 'visible'
      expect(visibility()).toBe('visible')
      if (ending.startsWith('touch')) {
        await touch('touchstart', 80, 190)
        await vi.advanceTimersByTimeAsync(500)
        expect(visibility()).toBe('visible')
        await touch('touchmove', 80, 205)
      } else {
        await pointer('pointerdown', 80, 190, row().element)
        expect(visibility()).toBe('visible')
        await pointer('pointermove', 80, 205)
      }
      expect(visibility()).toBe('hidden')
      expect(getComputedStyle(overdue().element).display).not.toBe('none')
      if (ending === 'escape') {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
        await flushPromises()
      } else if (ending.startsWith('touch')) {
        await touch(ending, 80, 205)
      } else if (ending === 'pointercancel') {
        await pointer('pointercancel', 80, 205)
      } else {
        vi.spyOn(document, 'elementFromPoint').mockReturnValue(
          ending === 'drop'
            ? view.get('[data-abele-anchor="date:2030-06-16"]').element
            : document.body
        )
        await pointer('pointerup', 80, 205)
      }
      expect(visibility()).toBe('visible')
    }
  )

  it.each([
    ['en', true, 'Sat', 'Sun', 'Mon'],
    ['en', false, 'Sat', 'Sun', 'Mon'],
    ['ru', true, 'сбт', 'вск', 'пнд'],
    ['ru', false, 'сбт', 'вск', 'пнд'],
  ] as const)(
    'always labels dates briefly in locale %s with Monday-first=%s without changing links during drag',
    async (locale, monday, saturday, sunday, mondayName) => {
      configureAbele().weekStartsOnMonday = monday
      GlobalStore.getInstance().applySettings()
      dayjs.locale(locale)
      await render([sample('sample-current', '2030-06-15')])
      const label = (day: string) =>
        view.find(`[data-abele-anchor="date:${day}"] .timeline__date`).attributes('text')
      const normal = label('2030-06-15')
      expect(normal).toBe(`[[2030-06-15|Today · ${saturday} 15.06]]`)
      await pointer('pointerdown', 80, 190, row().element)
      await pointer('pointermove', 80, 205)
      for (const [day, weekday] of [
        ['2030-06-15', saturday],
        ['2030-06-16', sunday],
        ['2030-06-17', mondayName],
      ]) {
        expect(label(day)).toContain(`${weekday} ${day.slice(8)}.06`)
        expect(label(day)).toContain(`[[${day}|`)
      }
      expect(label('2030-06-15')).toBe(normal)
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
      await flushPromises()
      expect(label('2030-06-15')).toBe(normal)
    }
  )

  it('shows all seven short English weekdays without a drag', async () => {
    await render(
      Array.from({ length: 7 }, (_, i) => sample(`sample-day-${i}`, `2030-06-${17 + i}`))
    )
    const labels = view.findAll('.timeline__date').map((date) => date.attributes('text'))
    expect(labels).toHaveLength(7)
    for (const [i, weekday] of ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].entries())
      expect(labels[i]).toBe(`[[2030-06-${17 + i}|${weekday} ${17 + i}.06]]`)
  })

  it('leaves a click alone and expands every calendar date only after movement exceeds the threshold', async () => {
    await render([sample('sample-current', '2030-06-15')])
    await pointer('pointerdown', 80, 190, row().element)
    await pointer('pointermove', 83, 193)
    expect(days()).toEqual(['date:2030-06-15'])
    await pointer('pointerup', 83, 193)
    const click = new MouseEvent('click', { bubbles: true, cancelable: true })
    row().element.dispatchEvent(click)
    expect(click.defaultPrevented).toBe(false)
    await pointer('pointerdown', 80, 190, row().element)
    await pointer('pointermove', 80, 205)
    expect(days()).toHaveLength(62)
    expect(days()[0]).toBe('date:2030-05-15')
    expect(days().at(-1)).toBe('date:2030-07-15')
    expect(document.querySelector('.abele-timeline__drag-card')).not.toBeNull()
    const dragClick = new MouseEvent('click', { bubbles: true, cancelable: true })
    row().element.dispatchEvent(dragClick)
    expect(dragClick.defaultPrevented).toBe(true)
  })

  // The completed switch now hides done tasks everywhere, past days included, and the month a
  // drag opens follows it too: it brings the folded past back, but not what the switch hides.
  it('temporarily shows hidden past rows within the month and restores them on Escape', async () => {
    const current = sample('sample-current', '2030-06-15')
    current.dateTime = dayjs('2030-06-15T09:30')
    current.due = dayjs('2030-06-15')
    current.dueTime = dayjs('2030-06-15T17:00')
    const before = {
      date: current.date,
      due: current.due,
      dateTime: current.dateTime,
      dueTime: current.dueTime,
      content: current.content,
    }
    await current.writeTaskToFile()
    const write = vi.spyOn(current, 'writeTaskToFile').mockResolvedValue(undefined)
    const done = sample('sample-done', '2030-06-13', true)
    await render([
      sample('sample-past', '2030-06-14'),
      done,
      sample('sample-archive', '2020-01-01', true),
      current,
    ])
    await pointer('pointerdown', 80, 190, row().element)
    await pointer('pointermove', 80, 205)
    expect(view.findAll('[data-timeline-item]')).toHaveLength(2)
    expect(view.find(`[data-timeline-item="task:${done.id}"]`).exists()).toBe(false)
    expect(days()).not.toContain('date:2020-01-01')
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await flushPromises()
    expect(days()).toEqual(['date:2030-06-15'])
    expect(view.findAll('[data-timeline-item]')).toHaveLength(1)
    expect(write).not.toHaveBeenCalled()
    expect(document.querySelector('.abele-timeline__drag-card')).toBeNull()
    expect(view.find('.abele-timeline__drag-source').exists()).toBe(false)
    expect(view.find('.abele-timeline__dragging').exists()).toBe(false)
    expect(view.find('.abele-timeline__drop-target').exists()).toBe(false)
    for (const field of ['date', 'due', 'dateTime', 'dueTime', 'content'] as const)
      expect(current[field]).toBe(before[field])
    await pointer('pointerup', 80, 205)
    expect(write).not.toHaveBeenCalled()
    await pointer('pointerdown', 80, 190, row().element)
    await pointer('pointermove', 80, 205)
    expect(days()).toHaveLength(62)
    await pointer('pointercancel', 80, 205)
    expect(days()).toEqual(['date:2030-06-15'])
    expect(write).not.toHaveBeenCalled()
  })

  it('uses the task persistence API on drop and keeps the landing day when history is hidden', async () => {
    const current = sample('sample-current', '2030-06-15')
    await current.writeTaskToFile()
    const write = vi.spyOn(current, 'writeTaskToFile').mockResolvedValue(undefined)
    await render([current, sample('sample-done', '2030-06-13', true)])
    await pointer('pointerdown', 80, 190, row().element)
    await pointer('pointermove', 80, 205)
    const target = view.find('[data-abele-anchor="date:2030-06-14"]').element
    vi.spyOn(document, 'elementFromPoint').mockReturnValue(target)
    await pointer('pointermove', 80, 130)
    await pointer('pointerup', 80, 130)
    expect(write).toHaveBeenCalledTimes(1)
    expect(current.date?.format('YYYY-MM-DD')).toBe('2030-06-14')
    expect(days()).toEqual(['date:2030-06-14'])
    expect(view.findAll('[data-timeline-item]')).toHaveLength(1)
    expect(document.querySelector('.abele-timeline__drag-card')).toBeNull()
    // Picking up the landed card and putting it back on the same hidden day must not
    // make it disappear or write the task a second time.
    await pointer('pointerdown', 80, 130, row().element)
    await pointer('pointermove', 80, 145)
    vi.mocked(document.elementFromPoint).mockReturnValue(
      view.find('[data-abele-anchor="date:2030-06-14"]').element
    )
    await pointer('pointerup', 80, 145)
    expect(write).toHaveBeenCalledTimes(1)
    expect(days()).toEqual(['date:2030-06-14'])
    await pointer('pointerdown', 80, 130, row().element)
    await pointer('pointermove', 80, 145)
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await flushPromises()
    expect(write).toHaveBeenCalledTimes(1)
    expect(days()).toEqual(['date:2030-06-14'])
  })

  it.each(['date', 'due', 'range'] as const)(
    'shifts %s tasks without losing times, duration or completion metadata',
    async (kind) => {
      const current = sample('sample-current', '2030-06-15')
      current.dateTime = dayjs('2030-06-15T09:30')
      if (kind !== 'date') {
        current.due = dayjs(kind === 'range' ? '2030-06-17T17:00' : '2030-06-15T17:00')
        current.dueTime = current.due
      }
      if (kind === 'due') {
        current.date = null
        current.dateTime = null
      }
      await current.writeTaskToFile()
      const write = vi.spyOn(current, 'writeTaskToFile').mockResolvedValue(undefined)
      await render([current])
      await pointer('pointerdown', 80, 190, row().element)
      await pointer('pointermove', 80, 205)
      vi.spyOn(document, 'elementFromPoint').mockReturnValue(
        view.find('[data-abele-anchor="date:2030-06-18"]').element
      )
      await pointer('pointerup', 80, 300)
      expect(write).toHaveBeenCalledTimes(1)
      if (kind === 'due') expect(current.date).toBeNull()
      else {
        expect(current.date?.format('YYYY-MM-DD')).toBe('2030-06-18')
        expect(current.dateTime?.format('YYYY-MM-DD HH:mm')).toBe('2030-06-18 09:30')
      }
      if (kind !== 'date') {
        expect(current.due?.format('YYYY-MM-DD')).toBe(
          kind === 'range' ? '2030-06-20' : '2030-06-18'
        )
        expect(current.dueTime?.format('HH:mm')).toBe('17:00')
      }
    }
  )

  // Done tasks used to come back on the past days of the drag's month; the switch hides them
  // everywhere now, the month the drag opens included.
  it('keeps completed tasks hidden in the temporary month while the switch hides them', async () => {
    const done = sample('sample-span-done', '2030-05-01', true)
    done.due = dayjs('2030-06-20')
    await render([sample('sample-current', '2030-06-15'), done])
    await pointer('pointerdown', 80, 190, row().element)
    await pointer('pointermove', 80, 205)
    expect(view.findAll(`[data-timeline-item="task:${done.id}"]`)).toHaveLength(0)
    expect(days().some((day) => day! < 'date:2030-06-15')).toBe(true)
  })

  it('rolls the in-memory dates back and restores filters if persistence fails', async () => {
    const current = sample('sample-current', '2030-06-15')
    await current.writeTaskToFile()
    const write = vi
      .spyOn(current, 'writeTaskToFile')
      .mockRejectedValue(new Error('sample write failure'))
    await render([current])
    await pointer('pointerdown', 80, 190, row().element)
    await pointer('pointermove', 80, 205)
    vi.spyOn(document, 'elementFromPoint').mockReturnValue(
      view.find('[data-abele-anchor="date:2030-06-18"]').element
    )
    await pointer('pointerup', 80, 300)
    expect(write).toHaveBeenCalledTimes(1)
    expect(current.date?.format('YYYY-MM-DD')).toBe('2030-06-15')
    expect(days()).toEqual(['date:2030-06-15'])
    expect(document.querySelector('.abele-timeline__drag-card')).toBeNull()
  })

  it('puts the card back when the note itself could not be written', async () => {
    const app = useVault([
      {
        path: 'Sample/sample-current.md',
        frontmatter: { type: 'task', date: '2030-06-15' },
        content: 'sample-current',
      },
    ])
    vi.spyOn(app.vault as never, 'modify' as never).mockRejectedValue(new Error('locked') as never)
    vi.spyOn(app.fileManager, 'processFrontMatter').mockRejectedValue(new Error('locked'))
    const current = sample('sample-current', '2030-06-15')
    await render([current])
    await pointer('pointerdown', 80, 190, row().element)
    await pointer('pointermove', 80, 205)
    vi.spyOn(document, 'elementFromPoint').mockReturnValue(
      view.find('[data-abele-anchor="date:2030-06-18"]').element
    )
    await pointer('pointerup', 80, 300)
    expect(current.date?.format('YYYY-MM-DD')).toBe('2030-06-15')
    expect(days()).toEqual(['date:2030-06-15'])
  })

  it.each([false, true])(
    'keeps the card where it was let go in every frame until the month folds (reindexed meanwhile: %s)',
    async (reindexed) => {
      const app = useVault([
        {
          path: 'Sample/sample-current.md',
          frontmatter: { type: 'task', date: '2030-06-15' },
          content: 'sample-current',
        },
      ])
      const current = reactive(sample('sample-current', '2030-06-15')) as Task
      await render([current])
      vi.mocked(row().element.getBoundingClientRect).mockRestore()
      useDragClock()
      // Both the note's read and its write take several frames, as on a real disk.
      const slow = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
      const read = app.vault.read.bind(app.vault)
      vi.spyOn(app.vault, 'read').mockImplementation(async (file) => {
        await slow(80)
        return read(file)
      })
      const process = app.fileManager.processFrontMatter.bind(app.fileManager)
      vi.spyOn(app.fileManager, 'processFrontMatter').mockImplementation(async (file, change) => {
        await slow(80)
        await process(file, change)
      })
      const blocks = view.get('.abele-timeline__blocks').element as HTMLElement
      const nativeRect = HTMLElement.prototype.getBoundingClientRect
      vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
        this: HTMLElement
      ) {
        if (this.classList.contains('abele-timeline__drag-card'))
          return new DOMRect(20, parseFloat(this.style.top), 250, 40)
        const day = this.closest<HTMLElement>('.abele-timeline__date-block')?.dataset.abeleAnchor
        if (!day || !this.classList.contains('abele-timeline__task')) return nativeRect.call(this)
        const padding = parseFloat(blocks.style.paddingTop) || 0
        return new DOMRect(20, 180 + padding + days().indexOf(day) * 70 - owner.scrollTop, 250, 40)
      })

      await pointer('pointerdown', 80, 190, row().element)
      await pointer('pointermove', 80, 205)
      vi.spyOn(document, 'elementFromPoint').mockReturnValue(
        view.get('[data-abele-anchor="date:2030-06-16"]').element
      )
      await pointer('pointermove', 80, 270)
      const dropped = document
        .querySelector('.abele-timeline__drag-card')!
        .getBoundingClientRect().top
      await pointer('pointerup', 80, 270)
      const tops: number[] = []
      for (let at = 0; at < 1500 && !blocks.className.includes('settling'); at += 16) {
        tops.push(row().element.getBoundingClientRect().top)
        // An index pass over the note as it was before the drop.
        if (reindexed && tops.length === 3) void current.load(true)
        await vi.advanceTimersByTimeAsync(16)
      }
      expect(tops.length).toBeGreaterThan(10)
      expect(Math.max(...tops.map((top) => Math.abs(top - dropped)))).toBeLessThanOrEqual(1)
      expect(days()).toEqual(['date:2030-06-16'])
      expect(await read(app.vault.getFileByPath('Sample/sample-current.md')!)).toContain(
        '2030-06-16'
      )
    }
  )

  it('cancels a drop outside, a cancelled pointer, and disposal without writing', async () => {
    const current = sample('sample-current', '2030-06-15')
    await current.writeTaskToFile()
    const write = vi.spyOn(current, 'writeTaskToFile').mockResolvedValue(undefined)
    await render([current])
    vi.spyOn(document, 'elementFromPoint').mockReturnValue(document.body)
    await pointer('pointerdown', 80, 190, row().element)
    await pointer('pointermove', 80, 205)
    await pointer('pointerup', 500, 205)
    expect(days()).toEqual(['date:2030-06-15'])
    await pointer('pointerdown', 80, 190, row().element)
    await pointer('pointermove', 80, 205)
    await pointer('pointercancel', 80, 205)
    expect(days()).toEqual(['date:2030-06-15'])
    owner.scrollTop = 100
    await pointer('pointerdown', 80, 190, row().element)
    await pointer('pointermove', 80, 205)
    view.unmount()
    owner.scrollTop = 250
    await flushPromises()
    expect(owner.scrollTop).toBe(250)
    expect(document.querySelector('.abele-timeline__drag-card')).toBeNull()
    expect(write).not.toHaveBeenCalled()
    expect(current.date?.format('YYYY-MM-DD')).toBe('2030-06-15')
  })

  it('lets a touch swipe scroll; a long press still needs movement before starting a drag', async () => {
    await render([sample('sample-current', '2030-06-15')])
    useDragClock()
    await touch('touchstart', 80, 190)
    expect((await touch('touchmove', 80, 230)).defaultPrevented).toBe(false)
    await vi.advanceTimersByTimeAsync(500)
    expect(days()).toHaveLength(1)
    await touch('touchend', 80, 230)
    await touch('touchstart', 80, 190)
    await vi.advanceTimersByTimeAsync(500)
    expect(days()).toHaveLength(1)
    // Once the long press arms dragging, prevent even the first sub-threshold move:
    // WebKit otherwise starts a native pan before the drag can claim the gesture.
    expect((await touch('touchmove', 80, 193)).defaultPrevented).toBe(true)
    expect(days()).toHaveLength(1)
    expect((await touch('touchmove', 80, 205)).defaultPrevented).toBe(true)
    expect(days()).toHaveLength(62)
    await touch('touchcancel', 80, 205)
    expect(days()).toHaveLength(1)
  })

  it('uses the visible phone edge above floating navigation for auto-scroll', async () => {
    document.body.classList.add('is-phone')
    const bar = document.createElement('div')
    bar.className = 'mobile-navbar'
    document.body.append(bar)
    vi.spyOn(bar, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 450, 300, 50))
    try {
      await render([sample('sample-current', '2030-06-15')])
      useDragClock()
      await pointer('pointerdown', 80, 190, row().element)
      await pointer('pointermove', 80, 205)
      await pointer('pointermove', 80, 440)
      const start = owner.scrollTop
      await vi.advanceTimersByTimeAsync(600)
      expect(owner.scrollTop).toBeGreaterThan(start)
    } finally {
      bar.remove()
      document.body.classList.remove('is-phone')
    }
  })

  it('uses visible navigation inside a zero-width wrapper as the phone edge', async () => {
    document.body.classList.add('is-phone')
    const bar = document.createElement('div')
    bar.className = 'mobile-navbar'
    const control = document.createElement('div')
    bar.append(control)
    document.body.append(bar)
    vi.spyOn(bar, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 450, 0, 50))
    vi.spyOn(control, 'getBoundingClientRect').mockReturnValue(new DOMRect(50, 450, 200, 50))
    try {
      await render([sample('sample-current', '2030-06-15')])
      useDragClock()
      await pointer('pointerdown', 80, 190, row().element)
      await pointer('pointermove', 80, 205)
      await pointer('pointermove', 80, 440)
      const start = owner.scrollTop
      await vi.advanceTimersByTimeAsync(600)
      expect(owner.scrollTop).toBeGreaterThan(start)
    } finally {
      bar.remove()
      document.body.classList.remove('is-phone')
    }
  })

  it('uses a zero-width navigation wrapper even when its child controls have no measurable width', async () => {
    document.body.classList.add('is-phone')
    owner.classList.add('cm-scroller')
    const bar = document.createElement('div')
    bar.className = 'mobile-navbar'
    const control = document.createElement('div')
    bar.append(control)
    document.body.append(bar)
    vi.spyOn(bar, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 450, 0, 50))
    vi.spyOn(control, 'getBoundingClientRect').mockReturnValue(new DOMRect(50, 480, 0, 20))
    try {
      await render([sample('sample-current', '2030-06-15')])
      const blocks = view.get('.abele-timeline__blocks').element
      blocks.setAttribute('data-abele-edge-probe', '')
      useDragClock()
      await touch('touchstart', 80, 190)
      await vi.advanceTimersByTimeAsync(500)
      await touch('touchmove', 80, 205)
      await touch('touchmove', 80, 430)
      const start = owner.scrollTop
      await vi.advanceTimersByTimeAsync(600)
      expect(owner.scrollTop).toBeGreaterThan(start)
      const probe = JSON.parse(blocks.getAttribute('data-abele-edge-result') ?? '{}')
      expect(probe.bounds.bottom).toBe(450)
      expect(probe.navigation[0].box.top).toBe(450)
      expect(probe.frames).toBeGreaterThan(0)
      await touch('touchcancel', 80, 430)
    } finally {
      bar.remove()
      document.body.classList.remove('is-phone')
    }
  })

  it('starts a footer touch drag at the lower edge above the phone safe area', async () => {
    document.body.classList.add('is-phone')
    document.body.style.setProperty('--safe-area-inset-bottom', '34px')
    vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(500)
    owner.classList.add('cm-scroller')
    const bar = document.createElement('div')
    bar.className = 'mobile-navbar'
    document.body.append(bar)
    vi.spyOn(bar, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 502, 300, 50))
    try {
      await render([sample('sample-current', '2030-06-15')])
      const blocks = view.get('.abele-timeline__blocks').element
      blocks.setAttribute('data-abele-edge-probe', '')
      blocks.dispatchEvent(new Event('abele-edge-probe'))
      const initial = JSON.parse(blocks.getAttribute('data-abele-edge-result') ?? '{}')
      expect(initial.bounds.safeBottom).toBe(466)
      expect(initial.bounds.bottom).toBe(466)
      useDragClock()
      await touch('touchstart', 80, 190)
      await vi.advanceTimersByTimeAsync(500)
      await touch('touchmove', 80, 205)
      await touch('touchmove', 80, 430)
      const start = owner.scrollTop
      await vi.advanceTimersByTimeAsync(600)
      expect(owner.scrollTop).toBeGreaterThan(start)
      await touch('touchcancel', 80, 430)
    } finally {
      bar.remove()
      document.body.style.removeProperty('--safe-area-inset-bottom')
      document.body.classList.remove('is-phone')
    }
  })

  it.each([false, true])(
    'keeps the visible navbar edge when the bar retracts before the first move=%s',
    async (earlyRetraction) => {
      document.body.classList.add('is-phone')
      document.body.style.setProperty('--safe-area-inset-bottom', '34px')
      vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(500)
      owner.classList.add('cm-scroller')
      const bar = document.createElement('div')
      bar.className = 'mobile-navbar'
      document.body.append(bar)
      let barTop = 450
      vi.spyOn(bar, 'getBoundingClientRect').mockImplementation(
        () => new DOMRect(0, barTop, 300, 50)
      )
      try {
        await render([sample('sample-current', '2030-06-15')])
        const blocks = view.get('.abele-timeline__blocks').element
        blocks.setAttribute('data-abele-edge-probe', '')
        blocks.dispatchEvent(new Event('abele-edge-probe'))
        const before = JSON.parse(blocks.getAttribute('data-abele-edge-result') ?? '{}')
        expect(before.bounds.bottom).toBe(450)
        expect(before.bounds.safeBottom).toBe(466)
        useDragClock()
        await touch('touchstart', 80, 190)
        if (earlyRetraction) barTop = 502
        await vi.advanceTimersByTimeAsync(500)
        await touch('touchmove', 80, 205)
        await touch('touchmove', 80, 410)
        barTop = 502
        const start = owner.scrollTop
        await vi.advanceTimersByTimeAsync(600)
        expect(owner.scrollTop).toBeGreaterThan(start)
        const during = JSON.parse(blocks.getAttribute('data-abele-edge-result') ?? '{}')
        expect(during.bounds.bottom).toBe(466)
        expect(during.bounds.activationBottom).toBe(450)
        await touch('touchcancel', 80, 410)
      } finally {
        bar.remove()
        document.body.style.removeProperty('--safe-area-inset-bottom')
        document.body.classList.remove('is-phone')
      }
    }
  )

  it('keeps the original edge threshold while accepting newly exposed space after navigation retracts', async () => {
    document.body.classList.add('is-phone')
    document.body.style.setProperty('--safe-area-inset-bottom', '34px')
    vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(500)
    owner.classList.add('cm-scroller')
    const bar = document.createElement('div')
    bar.className = 'mobile-navbar'
    document.body.append(bar)
    let barTop = 450
    vi.spyOn(bar, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, barTop, 300, 50))
    try {
      await render([sample('sample-current', '2030-06-15')])
      const blocks = view.get('.abele-timeline__blocks').element
      blocks.setAttribute('data-abele-edge-probe', '')
      useDragClock()
      await touch('touchstart', 80, 190)
      await vi.advanceTimersByTimeAsync(500)
      await touch('touchmove', 80, 205)
      barTop = 502
      await touch('touchmove', 80, 460)
      const start = owner.scrollTop
      await vi.advanceTimersByTimeAsync(600)
      expect(owner.scrollTop).toBeGreaterThan(start)
      const during = JSON.parse(blocks.getAttribute('data-abele-edge-result') ?? '{}')
      expect(during.bounds.bottom).toBe(466)
      expect(during.bounds.activationBottom).toBe(450)
      await touch('touchcancel', 80, 460)
    } finally {
      bar.remove()
      document.body.style.removeProperty('--safe-area-inset-bottom')
      document.body.classList.remove('is-phone')
    }
  })

  it('releases a sampled phone edge when an unarmed touch becomes a native pan', async () => {
    document.body.classList.add('is-phone')
    document.body.style.setProperty('--safe-area-inset-bottom', '34px')
    vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(500)
    const bar = document.createElement('div')
    bar.className = 'mobile-navbar'
    document.body.append(bar)
    let barTop = 450
    vi.spyOn(bar, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, barTop, 300, 50))
    try {
      await render([sample('sample-current', '2030-06-15')])
      const blocks = view.get('.abele-timeline__blocks').element
      blocks.setAttribute('data-abele-edge-probe', '')
      await touch('touchstart', 80, 190)
      await touch('touchmove', 80, 230)
      barTop = 502
      blocks.dispatchEvent(new Event('abele-edge-probe'))
      const probe = JSON.parse(blocks.getAttribute('data-abele-edge-result') ?? '{}')
      expect(probe.bounds.bottom).toBe(466)
      await touch('touchend', 80, 230)
    } finally {
      bar.remove()
      document.body.style.removeProperty('--safe-area-inset-bottom')
      document.body.classList.remove('is-phone')
    }
  })

  it('scrolls a phone note footer at its lower edge even when overlapping header chrome extends below it', async () => {
    document.body.classList.add('is-phone')
    owner.classList.add('cm-scroller')
    const header = document.createElement('div')
    header.className = 'view-header'
    const bar = document.createElement('div')
    bar.className = 'mobile-navbar'
    document.body.append(header, bar)
    vi.spyOn(header, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 300, 480))
    vi.spyOn(bar, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 450, 300, 50))
    try {
      await render([sample('sample-current', '2030-06-15')])
      const blocks = view.get('.abele-timeline__blocks').element
      blocks.setAttribute('data-abele-edge-probe', '')
      useDragClock()
      await touch('touchstart', 80, 190)
      await vi.advanceTimersByTimeAsync(500)
      await touch('touchmove', 80, 205)
      await touch('touchmove', 80, 440)
      const start = owner.scrollTop
      await vi.advanceTimersByTimeAsync(600)
      expect(owner.scrollTop).toBeGreaterThan(start)
      const probe = JSON.parse(blocks.getAttribute('data-abele-edge-result') ?? '{}')
      expect(probe.owner.className).toContain('cm-scroller')
      expect(probe.starts).toBe(1)
      expect(probe.frames).toBeGreaterThan(0)
      await touch('touchcancel', 80, 440)
    } finally {
      header.remove()
      bar.remove()
      document.body.classList.remove('is-phone')
    }
  })

  it('starts gentle edge scrolling after a delay and stops when the pointer leaves the edge', async () => {
    await render([sample('sample-current', '2030-06-15')])
    const blocks = view.get('.abele-timeline__blocks').element
    blocks.setAttribute('data-abele-edge-probe', '')
    blocks.dispatchEvent(new Event('abele-edge-probe'))
    const initial = JSON.parse(blocks.getAttribute('data-abele-edge-result') ?? '{}')
    expect(initial.bounds.bottom).toBe(500)
    expect(initial.bounds.inset).toBe(0)
    useDragClock()
    await pointer('pointerdown', 80, 190, row().element)
    await pointer('pointermove', 80, 205)
    await pointer('pointermove', 80, 490)
    const start = owner.scrollTop
    await vi.advanceTimersByTimeAsync(100)
    expect(owner.scrollTop).toBe(start)
    await vi.advanceTimersByTimeAsync(199)
    expect(owner.scrollTop).toBe(start)
    await vi.advanceTimersByTimeAsync(301)
    expect(owner.scrollTop).toBeGreaterThan(start)
    expect(owner.scrollTop - start).toBeLessThan(100)
    await pointer('pointermove', 80, 250)
    const stopped = owner.scrollTop
    await vi.advanceTimersByTimeAsync(300)
    expect(owner.scrollTop).toBe(stopped)
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
  })
})
