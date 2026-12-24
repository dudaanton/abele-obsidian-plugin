/**
 * The settings screens address providers and models by position. When settings arrive from
 * another device the lists are replaced, and a position held across that must be found again.
 */

interface ModelOwner<M> {
  id: string
  models: M[]
}

/**
 * Where item `index` of `before` stands in `after`, or -1 when it is gone. Image ids are typed
 * by hand and may repeat; repeated ones are told apart by their content, never guessed.
 */
export function followItem<T>(
  before: T[],
  after: T[],
  index: number,
  keyOf: (item: T) => string
): number {
  const key = keyOf(before[index])
  const matches = after.flatMap((item, at) => (keyOf(item) === key ? [at] : []))
  const wasUnique = before.filter((item) => keyOf(item) === key).length === 1
  if (wasUnique && matches.length < 2) return matches[0] ?? -1
  const content = JSON.stringify(before[index])
  const same = matches.filter((at) => JSON.stringify(after[at]) === content)
  return same.includes(index) ? index : (same[0] ?? -1)
}

/** An open editor moved to where its model is now, or null when the model or provider is gone. */
export function followEditedModel<M, E extends { pIdx: number; mIdx: number; isNew: boolean }>(
  before: ModelOwner<M>[],
  after: ModelOwner<M>[],
  editing: E,
  modelKey: (model: M) => string
): E | null {
  const pIdx = followItem(before, after, editing.pIdx, (provider) => provider.id)
  if (pIdx < 0) return null
  const models = after[pIdx].models
  // A model not saved yet goes after whatever its provider holds by now.
  const mIdx = editing.isNew
    ? models.length
    : followItem(before[editing.pIdx].models, models, editing.mIdx, modelKey)
  return mIdx < 0 ? null : { ...editing, pIdx, mIdx }
}
