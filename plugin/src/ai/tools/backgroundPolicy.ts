import { z } from 'zod'

export const backgroundPolicy = z.strictObject({
  wake: z.enum(['completion', 'output']).default('completion'),
  contains: z.string().max(256).optional(),
  stream: z.enum(['stdout', 'stderr', 'both']).optional(),
})
