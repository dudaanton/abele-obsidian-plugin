/** Release matrix shards. Each native-input case belongs to exactly one file. */
export const scrollMatrixPartitions = [
  '^wheel/short/',
  '^wheel/medium/',
  '^wheel/long/',
  '^touch/short/',
  '^touch/medium/',
  '^touch/long/idle$',
  '^touch/long/text$',
  '^touch/long/running-tool$',
  '^touch/long/finished-tool$',
  '^touch/long/finished-reply$',
] as const
