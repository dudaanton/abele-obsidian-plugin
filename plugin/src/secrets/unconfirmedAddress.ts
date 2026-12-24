/** A key and the address it does not go to until a person allows it. Kept beside the address. */
export interface UnconfirmedAddress {
  keyId: string
  origin: string
}

/** The note as a settings file or another device left it; undefined when nothing waits. */
export function unconfirmedAddressesFrom(raw: unknown): UnconfirmedAddress[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const kept = raw
    .filter(
      (one): one is UnconfirmedAddress =>
        !!one &&
        typeof one === 'object' &&
        typeof (one as UnconfirmedAddress).keyId === 'string' &&
        typeof (one as UnconfirmedAddress).origin === 'string'
    )
    .map(({ keyId, origin }) => ({ keyId, origin }))
  return kept.length ? kept : undefined
}
