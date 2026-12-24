declare module 'virtual:abele-changelog' {
  import type { Release } from '@/changelog/model'
  export const runningVersion: string
  /** Expands and parses the history on each call. */
  const readReleases: () => Release[]
  export default readReleases
}
