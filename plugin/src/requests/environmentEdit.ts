// An environment open in its dialog while something else writes it: a script keeping a token, or
// another device. The dialog saves what was changed in it, beside what is there by then, instead
// of the whole environment as it was when it opened.
import { agentText } from '@/i18n/streamBText'
import type { FileEnvironmentBase } from './FileCollections'
import type { RequestsModel } from './RequestsModel'
import { isEnvironmentChanged } from './shapes'
import type { EnvironmentDoc, EnvVar } from './wire'

/** The lines of each name: one may stand twice, once switched off. */
function byKey(env: EnvironmentDoc) {
  const lines = new Map<string, EnvVar[]>()
  for (const v of env.vars) lines.set(v.key, [...(lines.get(v.key) ?? []), v])
  return lines
}

/** What is written of these lines: of a secret, only that it is one. */
const written = (lines: EnvVar[] = []) =>
  JSON.stringify(lines.map((v) => (v.secret ? 'secret' : [v.value ?? '', !!v.off])))

/** Puts what was changed between `opened` and `edited` into `now`. `clashes` names what was also
 * changed in `now`, to something else, since `seen`. */
export function mergeEnvironment(
  opened: EnvironmentDoc,
  edited: EnvironmentDoc,
  now: EnvironmentDoc,
  seen = opened
): { env: EnvironmentDoc; clashes: string[] } {
  const [was, mine, theirs, before] = [opened, edited, now, seen].map(byKey)
  const changed = (key: string) => written(mine.get(key)) !== written(was.get(key))
  const keys = [...new Set([...theirs.keys(), ...mine.keys()])]
  const vars = keys.flatMap((key) => {
    const lines = (changed(key) ? mine : theirs).get(key) ?? []
    // Only the dialog has a secret's value, typed there: it is kept on this device.
    return lines.map((v) => (v.secret ? (mine.get(key)?.find((m) => m.secret) ?? v) : v))
  })
  const clashes = [...new Set([...keys, ...was.keys()])].filter(
    (key) =>
      changed(key) &&
      written(theirs.get(key)) !== written(before.get(key)) &&
      written(theirs.get(key)) !== written(mine.get(key))
  )
  const stepHeader = !!edited.step_header !== !!opened.step_header ? edited : now
  return {
    env: {
      name: edited.name,
      vars,
      ...(stepHeader.step_header ? { step_header: true } : {}),
      ...(now.revision ? { revision: now.revision } : {}),
    },
    clashes,
  }
}

export class EnvironmentEditing {
  /** What the person was last told is there: only a change since is worth stopping for. */
  private seen: EnvironmentDoc
  private readonly base?: FileEnvironmentBase

  constructor(
    private readonly model: RequestsModel,
    private readonly opened: EnvironmentDoc
  ) {
    this.seen = opened
    this.base = model.files?.environmentBase(opened.name)
  }

  /** Saves what the dialog holds. A value also changed elsewhere stops it once, saying which:
   * saved again, the dialog's stays. */
  async save(edited: EnvironmentDoc) {
    const { model, opened } = this
    try {
      return await model.saveEnvironment({ ...edited, revision: opened.revision }, this.base)
    } catch (error) {
      if (!isEnvironmentChanged(error)) throw error
      console.debug('[requests] Environment changed while it was open', error)
    }
    const now = await model.environmentNow(opened.name)
    const { env, clashes } = mergeEnvironment(opened, edited, now.env, this.seen)
    if (clashes.length) {
      this.seen = now.env
      throw new Error(agentText('requests.env.changedToo', { names: clashes.join(', ') }))
    }
    return model.saveEnvironment(env, now.base)
  }
}
