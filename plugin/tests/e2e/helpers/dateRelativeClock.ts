/** Keep date fixtures and the UI on the same local day, including across separate probes.
 * Time still advances monotonically, so readiness deadlines and timers keep working.
 * The probe owns the clock only until completion, failure or generator cancellation.
 */
export function dateRelativeScript(script: string, generator = false): string {
  return `(async function${generator ? '*' : ''} () {
    const RealDate = globalThis.Date
    const started = performance.now()
    const anchor = new RealDate(2032, 5, 15, 12).getTime()
    const now = () => anchor + performance.now() - started
    globalThis.Date = class extends RealDate {
      constructor(...args) { if (args.length) super(...args); else super(now()) }
      // Transport admission deadlines use absolute wall time from the test runner.
      // Keep Date.now real; only calendar constructors use the controlled local day.
      static now() { return RealDate.now() }
    }
    try { return ${generator ? 'yield*' : 'await'} (${script}) }
    finally { globalThis.Date = RealDate }
  })()`
}
