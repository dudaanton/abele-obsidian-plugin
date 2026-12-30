import { expect, it } from 'vitest'
import { requestHostApproval } from '@/ai/tools/node/hostApproval'

it('allows exactly the review published to the current tool row', async () => {
  const signal = new AbortController().signal
  await expect(
    requestHostApproval('sample preview', signal, (review) => {
      expect(review.text).toBe('sample preview')
      review.answer(true)
      review.answer(false)
      return true
    })
  ).resolves.toBe(true)
})

it('denies a review if its turn is aborted or no card can be published', async () => {
  const controller = new AbortController()
  await expect(
    requestHostApproval('sample preview', controller.signal, () => {
      controller.abort()
      return true
    })
  ).resolves.toBe(false)
  await expect(
    requestHostApproval('sample preview', new AbortController().signal, () => false)
  ).rejects.toThrow('approval_required')
})
