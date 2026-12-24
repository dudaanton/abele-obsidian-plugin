import { AbeleConfig } from '@/services/AbeleConfig'

/**
 * Whether scripts and templates wait for a review at all (`ai.reviewScripts`): the one place
 * that decides, asked by the execution gate, the verdicts and everything that shows them.
 *
 * Only a plain `false` switches it off; settings not read yet leave it on. Reads the settings'
 * version, so what is on screen follows the switch, here or from another device.
 */
export function scriptsNeedReview(): boolean {
  const config = AbeleConfig.getInstance()
  void config.version?.value
  return config.ai?.reviewScripts !== false
}
