import type { ConditionalFiles } from '../conditionalFiles'

/**
 * Upkeep of retained copies, one bounded step at a time, only while sync is idle. Leaving the
 * idle period aborts the step in the air, and whoever ends the period waits for it to stop.
 */
export class RetentionIdle {
  private retentionIdle = false
  private retentionTimer?: number
  private retentionRunning?: Promise<void>
  private retentionScheduling?: Promise<void>
  private retentionAbort?: AbortController
  private retentionGeneration = 0

  constructor(
    private readonly conditional: Pick<ConditionalFiles, 'maintenanceDelay' | 'maintenanceStep'>
  ) {}

  set(idle: boolean): Promise<void> {
    if (idle === this.retentionIdle)
      return Promise.all([this.retentionRunning, this.retentionScheduling]).then(() => {})
    this.retentionIdle = idle
    this.retentionAbort?.abort()
    const controller = new AbortController()
    this.retentionAbort = controller
    const generation = ++this.retentionGeneration
    window.clearTimeout(this.retentionTimer)
    this.retentionTimer = undefined
    if (!idle) return Promise.all([this.retentionRunning, this.retentionScheduling]).then(() => {})
    let retryDelay = 0
    const schedule = async () => {
      await this.retentionRunning
      if (!this.retentionIdle || generation !== this.retentionGeneration) return
      const delay = await this.conditional.maintenanceDelay()
      if (!this.retentionIdle || generation !== this.retentionGeneration || delay === null) return
      this.retentionTimer = window.setTimeout(
        () => {
          if (!this.retentionIdle || generation !== this.retentionGeneration) return
          this.retentionRunning = this.conditional
            .maintenanceStep(() => {
              if (!this.retentionIdle || generation !== this.retentionGeneration)
                throw new Error('retention idle period ended')
            }, controller.signal)
            .then(() => {
              retryDelay = 0
            })
            .catch((error) => {
              retryDelay = 1000
              if (this.retentionIdle && generation === this.retentionGeneration)
                console.debug('[abele-sync] retention maintenance remains pending', error)
            })
            .finally(() => {
              this.retentionRunning = undefined
              if (this.retentionIdle && generation === this.retentionGeneration)
                this.retentionScheduling = schedule().catch((error) =>
                  console.debug('[abele-sync] retention scheduling remains pending', error)
                )
            })
        },
        Math.max(25, retryDelay, Math.min(delay, 0x7fffffff))
      )
    }
    this.retentionScheduling = schedule().catch((error) =>
      console.debug('[abele-sync] retention scheduling remains pending', error)
    )
    return Promise.resolve()
  }
}
