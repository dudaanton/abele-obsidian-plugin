import { describe, expect, it, vi } from 'vitest'
import { RESTORE_PHONE_SCRIPT, restorePhoneState } from '../e2e/helpers/phoneState'

const state = (portrait = true, keyboard = 0, typing = false) => ({
  width: portrait ? 390 : 844,
  height: portrait ? 844 : 390,
  keyboard,
  typing,
})

describe('phone file boundaries', () => {
  it('restores landscape and dismisses typing before accepting a clean viewport', async () => {
    let current = state(false, 300, true)
    const turn = vi.fn(async () => {
      current = state(true, 300, true)
    })
    const blur = vi.fn(async () => {
      current = state()
    })
    const report = await restorePhoneState(
      () => current,
      turn,
      blur,
      async () => {}
    )
    expect(turn).toHaveBeenCalledOnce()
    expect(blur).toHaveBeenCalledOnce()
    expect(report.before).toEqual(state(false, 300, true))
    expect(report.after).toEqual(state())
  })

  it('waits for orientation and the native keyboard animation, not just blur', async () => {
    let current = state(false, 300, true)
    let waits = 0
    const report = await restorePhoneState(
      () => current,
      async () => {},
      async () => {},
      async () => {
        waits++
        if (waits === 3) current = state()
      }
    )
    expect(waits).toBeGreaterThanOrEqual(3)
    expect(report.after).toEqual(state())
  })

  it('refuses a keyboard or landscape viewport that never settles, with its condition', async () => {
    await expect(
      restorePhoneState(
        () => state(false, 300),
        async () => {},
        async () => {},
        async () => {},
        3
      )
    ).rejects.toThrow(/portrait.*keyboard.*844.*300/)
  })

  it('clears editor focus restored asynchronously during boundary cleanup', async () => {
    let current = state()
    let waits = 0
    const blur = vi.fn(async () => {
      current = state()
    })
    const report = await restorePhoneState(
      () => current,
      async () => {},
      blur,
      async () => {
        if (++waits === 1) current = state(true, 300, true)
      },
      10
    )
    expect(blur).toHaveBeenCalledTimes(2)
    expect(report.after).toEqual(state())
  })
})

it('blurs a drawer editor even when the main page has no focused input', async () => {
  const drawer = document.implementation.createHTMLDocument()
  const input = drawer.body.appendChild(drawer.createElement('input'))
  Object.defineProperty(drawer, 'activeElement', { configurable: true, get: () => input })
  const blur = vi.spyOn(input, 'blur').mockImplementation(() => {
    Object.defineProperty(drawer, 'activeElement', { value: drawer.body })
  })
  const execute = new Function(
    'window',
    'document',
    'innerWidth',
    'innerHeight',
    'setTimeout',
    'return ' + RESTORE_PHONE_SCRIPT
  )
  await execute(
    { __e2eHost: { surfaces: { pages: () => [drawer, document] } } },
    document,
    390,
    844,
    (done: () => void) => done()
  )
  expect(blur).toHaveBeenCalledOnce()
})

it("reports which keyboard measurement kept the phone boundary closed", async () => {
  const execute = new Function(
    "window", "document", "innerWidth", "innerHeight", "getComputedStyle",
    "setTimeout", "return " + RESTORE_PHONE_SCRIPT
  )
  const phone = { visualViewport: { height: 844, offsetTop: 0 } }
  await expect(execute(
    phone, document, 390, 844,
    () => ({ getPropertyValue: () => "328px" }),
    (done: () => void) => done()
  )).rejects.toThrow(/"nativeKeyboard":328,"visualKeyboard":0/)
})
