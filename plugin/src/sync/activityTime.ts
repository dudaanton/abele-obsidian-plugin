/** Formatting options are constant; constructing a formatter per action is expensive. */
let clock: Intl.DateTimeFormat | undefined
/** Made with the first row: the host loads its date tables for it. */
const timeOfDay = () =>
  (clock ??= new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' }))

export function activityTime(at: number): string {
  return timeOfDay().format(at)
}
