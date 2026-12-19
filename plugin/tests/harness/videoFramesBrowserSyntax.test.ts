import { expect, it } from 'vitest'
import { frameProbe } from '../fixtures/video/frameProbe'

it('emits a self-contained browser script for desktop and phone', () => {
  const script = frameProbe('AQID', 'sample-clip.mp4')
  expect(() => new Function(script)).not.toThrow()
  expect(script).toContain('T.OpenAIClient.prototype.stream = stream')
})
