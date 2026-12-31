import type { Notice as MockNotice } from '../mocks/obsidian'

// Vitest resolves Obsidian imports to the test mock. Its notice history is test-only.
declare module 'obsidian' {
  namespace Notice {
    const shown: typeof MockNotice.shown
  }
}
