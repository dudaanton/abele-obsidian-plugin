import jsQR from 'jsqr'

/** Its version tables take megabytes; the build evaluates them on the first call. */
export function decodeQr(...args: Parameters<typeof jsQR>): ReturnType<typeof jsQR> {
  return jsQR(...args)
}
