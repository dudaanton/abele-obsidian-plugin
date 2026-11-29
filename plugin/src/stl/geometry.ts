/** Validate the STL envelope before asking the loader to allocate mesh buffers. */
export function validateStl(bytes: ArrayBuffer): 'binary' | 'ascii' {
  if (bytes.byteLength >= 84) {
    const triangles = new DataView(bytes).getUint32(80, true)
    if (
      triangles > 0 &&
      triangles <= (bytes.byteLength - 84) / 50 &&
      bytes.byteLength === 84 + triangles * 50
    )
      return 'binary'
  }
  const prefix = new TextDecoder().decode(bytes.slice(0, Math.min(bytes.byteLength, 256)))
  if (/^\s*solid(?:\s|$)/i.test(prefix) && /facet\s+normal/i.test(new TextDecoder().decode(bytes)))
    return 'ascii'
  throw new Error('Invalid STL: expected a complete binary or ASCII model')
}

/** Camera distance along its viewing axis, with room for orbiting around the model. */
export function fitDistance(diameter: number, fieldOfView: number, aspect: number): number {
  const radians = (fieldOfView * Math.PI) / 180
  const halfAngle = Math.atan(Math.tan(radians / 2) * Math.max(0.1, Math.min(aspect, 1)))
  return (Math.max(diameter, 0.01) / 2 / Math.sin(halfAngle)) * 1.35
}
