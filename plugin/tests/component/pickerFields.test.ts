import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import dayjs from 'dayjs'
import Input from '@/components/obsidian/Input.vue'
import DateTimePicker from '@/components/DateTimePicker.vue'
import DateRangePicker from '@/components/DateRangePickerModal.vue'
import Checkbox from '@/components/obsidian/Checkbox.vue'
import Icon from '@/components/obsidian/Icon.vue'
import RecurrencePicker from '@/components/RecurrencePicker.vue'
import { useVault } from '../helpers/testEnv'

beforeEach(() => useVault([]))
describe('platform fields in the shared kit', () => {
  it.each(['number', 'date', 'time'] as const)(
    'preserves %s values and constraints through the native control',
    async (type) => {
      const view = mount(Input, {
        props: { type, modelValue: '' },
        attrs: { min: '1', max: '99', 'aria-label': 'Sample value' },
      })
      expect(view.get('input').attributes('type')).toBe(type)
      expect(view.get('input').attributes('min')).toBe('1')
      expect(view.get('input').attributes('aria-label')).toBe('Sample value')
      view.unmount()
    }
  )
  it('shares the native ref and focus helper without losing decorated-field parts or attributes', () => {
    const view = mount(Input, {
      props: { type: 'time', modelValue: '09:15', icon: 'clock', invalid: true, loading: true },
      attrs: {
        class: 'sample-picker-host',
        min: '08:00',
        max: '18:00',
        'aria-label': 'Sample time',
      },
      slots: { trailing: '<span class="sample-trailing">Ready</span>' },
      attachTo: document.body,
    })
    try {
      const native = view.get('input')
      const api = view.vm as unknown as { inputRef: HTMLInputElement; focus: () => void }
      expect(api.inputRef).toBe(native.element)
      api.focus()
      expect(document.activeElement).toBe(native.element)
      expect(view.classes()).toContain('sample-picker-host')
      expect(native.classes()).not.toContain('sample-picker-host')
      expect(native.attributes('aria-label')).toBe('Sample time')
      expect(native.attributes('aria-invalid')).toBe('true')
      expect(native.attributes('min')).toBe('08:00')
      expect(native.attributes('max')).toBe('18:00')
      expect(view.find('.abele-obsidian-input__leading-icon').exists()).toBe(true)
      expect(view.find('.abele-obsidian-input__loading-icon').exists()).toBe(true)
      expect(view.find('.sample-trailing').exists()).toBe(false)
    } finally {
      view.unmount()
    }
  })
  it('opens the platform time picker from a synchronous button gesture', () => {
    const view = mount(Input, { props: { type: 'time', modelValue: '' } })
    const showPicker = vi.fn()
    ;(view.get('input').element as HTMLInputElement).showPicker = showPicker
    ;(view.vm as unknown as { showPicker: () => void }).showPicker()
    expect(showPicker).toHaveBeenCalledOnce()
    view.unmount()
  })
})
describe('picker field behaviour', () => {
  it('applies the date edited before a completed touch without Enter or a compatibility click', async () => {
    const view = mount(DateRangePicker, {
      props: { initialFrom: dayjs('2030-01-01'), initialTo: dayjs('2030-01-10') },
      attachTo: document.body,
      global: { stubs: { ObsidianModal: { template: '<div><slot/><slot name="footer"/></div>' } } },
    })
    try {
      const field = view.get('input').element as HTMLInputElement
      // The DOM emulator does not synthesize the native dirty-field change on blur.
      field.addEventListener('blur', () =>
        field.dispatchEvent(new Event('change', { bubbles: true }))
      )
      field.focus()
      field.value = '2030-01-03'
      field.dispatchEvent(new Event('input', { bubbles: true }))
      const button = view.get('button.mod-cta').element
      const point = { identifier: 0, clientX: 20, clientY: 20 }
      for (const type of ['touchstart', 'touchend']) {
        const event = new Event(type, { bubbles: true, cancelable: true })
        Object.assign(event, {
          touches: type === 'touchstart' ? [point] : [],
          changedTouches: [point],
        })
        button.dispatchEvent(event)
      }
      await view.vm.$nextTick()
      const range = view.emitted('apply')?.[0]?.[0] as { from: dayjs.Dayjs; to: dayjs.Dayjs }
      expect(range.from.format('YYYY-MM-DD')).toBe('2030-01-03')
      expect(range.to.format('YYYY-MM-DD')).toBe('2030-01-10')
    } finally {
      view.unmount()
    }
  })
  it('keeps typed and platform-picked time, clear and confirm in agreement', async () => {
    const view = mount(DateTimePicker, {
      props: { initialDate: dayjs('2024-05-06') },
      global: { stubs: { Calendar: true } },
    })
    await view.get('input[type="text"]').setValue('9:05')
    ;(view.vm as unknown as { confirm: () => void }).confirm()
    expect(view.emitted('confirm')?.[0]?.[0]).toMatchObject({ time: '09:05' })
    await view.get('input[type="time"]').setValue('14:30')
    expect((view.get('input[type="text"]').element as HTMLInputElement).value).toBe('14:30')
    view.unmount()
  })
  /** Types as a keyboard does: each key is offered to the field and goes in unless refused. */
  const type = async (field: HTMLInputElement, keys: string) => {
    for (const data of keys) {
      const event = new InputEvent('beforeinput', {
        data,
        inputType: 'insertText',
        bubbles: true,
        cancelable: true,
      })
      field.dispatchEvent(event)
      if (!event.defaultPrevented) {
        const at = field.selectionStart ?? 0
        field.value = field.value.slice(0, at) + data + field.value.slice(field.selectionEnd ?? at)
        field.setSelectionRange(at + 1, at + 1)
        field.dispatchEvent(new Event('input', { bubbles: true }))
      }
      await nextTick()
    }
  }
  type Picker = { confirm: () => void; canConfirm: boolean }

  it.each([
    ['9:30', '09:30'],
    ['930', '09:30'],
    ['09:30', '09:30'],
    ['0930', '09:30'],
    ['1230', '12:30'],
    ['12:30', '12:30'],
  ])('takes a time typed as %s', async (keys, time) => {
    const view = mount(DateTimePicker, {
      props: { initialDate: dayjs('2024-05-06') },
      global: { stubs: { Calendar: true } },
    })
    await type(view.get('input[type="text"]').element as HTMLInputElement, keys)
    ;(view.vm as unknown as Picker).confirm()
    expect(view.emitted('confirm')?.[0]?.[0]).toMatchObject({ time })
    view.unmount()
  })
  it('does not confirm a time that is not one, and confirms again once it is cleared', async () => {
    const view = mount(DateTimePicker, {
      props: { initialDate: dayjs('2024-05-06'), initialTime: '10:00' },
      global: { stubs: { Calendar: true } },
    })
    const picker = view.vm as unknown as Picker
    for (const text of ['9', '9:', '25:00', '12:75']) {
      await view.get('input[type="text"]').setValue(text)
      expect(picker.canConfirm).toBe(false)
      picker.confirm()
    }
    expect(view.emitted('confirm')).toBeUndefined()
    await view.get('input[type="text"]').setValue('')
    expect(picker.canConfirm).toBe(true)
    picker.confirm()
    expect(view.emitted('confirm')?.[0]?.[0]).toMatchObject({ time: null })
    view.unmount()
  })
  it('preserves numbered recurrence and month-day parsing', async () => {
    const view = mount(RecurrencePicker, {
      props: { initialPattern: 'every 2 month on 1, 15 from completion' },
    })
    await view.get('input[type="number"]').setValue('3')
    await view.get('input[placeholder="e.g. 1, 15"]').setValue('2, 20')
    ;(view.vm as unknown as { confirm: () => void }).confirm()
    expect(view.emitted('confirm')).toEqual([['every 3 month on 2, 20 from completion']])
    view.unmount()
  })
  it.each([
    ['every year', 'every year from completion'],
    ['every 2 years', 'every 2 year from completion'],
    ['every first day of year', 'every first day of year from completion'],
    ['on Monday, Fri', 'every week on Mon, Fri from completion'],
    ['on 1, 15', 'every month on 1, 15 from completion'],
  ])('reads %s into the controls, so one edit keeps the rest of it', async (from, to) => {
    const view = mount(RecurrencePicker, { props: { initialPattern: from } })
    await view.getComponent(Checkbox).vm.$emit('toggle')
    ;(view.vm as unknown as { confirm: () => void }).confirm()
    expect(view.emitted('confirm')).toEqual([[to]])
    view.unmount()
  })
  it('chooses between the same date and the first or last day of a year', async () => {
    const view = mount(RecurrencePicker, { props: { initialPattern: 'every year' } })
    const choice = (text: string) =>
      view.findAllComponents(Icon).find((icon) => icon.props('textRight') === text)!
    await choice('First/Last day').vm.$emit('click')
    expect(view.get('.abele-recurrence-picker__pattern').text()).toBe('every first day of year')
    await choice('Same date').vm.$emit('click')
    expect(view.get('.abele-recurrence-picker__pattern').text()).toBe('every year')
    view.unmount()
  })
  it('normalizes a reversed typed range without changing day boundaries', async () => {
    const view = mount(DateRangePicker, {
      global: { stubs: { ObsidianModal: { template: '<div><slot/><slot name="footer"/></div>' } } },
    })
    const fields = view.findAll('input')
    await fields[0].setValue('2024-05-20')
    await fields[0].trigger('change')
    await fields[1].setValue('2024-05-02')
    await fields[1].trigger('change')
    await view.get('button.mod-cta').trigger('click')
    const range = view.emitted('apply')?.[0]?.[0] as { from: dayjs.Dayjs; to: dayjs.Dayjs }
    expect(range.from.format('YYYY-MM-DD HH:mm:ss')).toBe('2024-05-02 00:00:00')
    expect(range.to.format('YYYY-MM-DD HH:mm:ss')).toBe('2024-05-20 23:59:59')
    view.unmount()
  })
})
