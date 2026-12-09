import { beforeAll, beforeEach, describe, it } from 'vitest'
import { calendarTaskSetup } from '../../helpers/calendarTaskProbe'

describe('first profile', () => {
  it('already verified its outcome', () => {})
})

describe('second profile', () => {
  const setup = calendarTaskSetup()
  beforeAll(() =>
    setup.run(async () => {
      throw Error('Sample original renderer deadline')
    })
  )
  beforeEach(() => setup.assertReady())
  it('reports the original setup failure as a failed case', () => {
    throw Error('A failed setup must never run the case body')
  })
  it('does not continue against the failed fixture', () => {
    throw Error('A failed setup must never run another case body')
  })
})
