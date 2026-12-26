type Operators = {
  save: number
  restore: number
  transform: number
  paintImageXObject: number
  paintInlineImageXObject: number
}

/** PDF image operators paint a unit square in the current graphics transform. */
export function pdfImageBounds(
  list: { fnArray: number[]; argsArray: number[][] },
  ops: Operators
): number[][] {
  let matrix = [1, 0, 0, 1, 0, 0]
  const stack: number[][] = []
  const bounds: number[][] = []
  for (const [index, operator] of list.fnArray.entries()) {
    if (operator === ops.save) stack.push(matrix)
    if (operator === ops.restore) matrix = stack.pop() ?? matrix
    const [a, b, c, d, x, y] = matrix
    if (operator === ops.transform) {
      const [e, f, g, h, u, v] = list.argsArray[index]
      matrix = [
        a * e + c * f,
        b * e + d * f,
        a * g + c * h,
        b * g + d * h,
        a * u + c * v + x,
        b * u + d * v + y,
      ]
    }
    if (operator === ops.paintImageXObject || operator === ops.paintInlineImageXObject) {
      const xs = [x, x + a, x + c, x + a + c]
      const ys = [y, y + b, y + d, y + b + d]
      bounds.push([Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)])
    }
  }
  return bounds
}

/** Sample the final page bitmap inside the image operators, excluding surrounding note text. */
export function samplePrintedPictures(
  canvas: HTMLCanvasElement,
  viewport: { convertToViewportRectangle(rect: number[]): number[] },
  rectangles: number[][],
  modelAspect: number,
  pdfAspect: number
) {
  let model = false
  const pdfPixels: Uint8ClampedArray[] = []
  for (const rect of rectangles) {
    const [left, top, right, bottom] = viewport.convertToViewportRectangle(rect)
    const width = Math.abs(right - left)
    const height = Math.abs(bottom - top)
    if (width < 80 || height < 80) continue
    const isModel = Math.abs(width / height - modelAspect) < 0.015
    const isPdf = Math.abs(width / height - pdfAspect) < 0.015
    if (!isModel && !isPdf) continue
    const sample = canvas.ownerDocument.createElement('canvas')
    sample.width = sample.height = 128
    const context = sample.getContext('2d')!
    context.drawImage(
      canvas,
      Math.min(left, right),
      Math.min(top, bottom),
      width,
      height,
      0,
      0,
      128,
      128
    )
    const pixels = context.getImageData(0, 0, 128, 128).data
    if (isModel) {
      let ink = 0
      for (let index = 0; index < pixels.length; index += 4)
        if (Math.min(pixels[index], pixels[index + 1], pixels[index + 2]) < 220) ink++
      model ||= ink > 128 && ink < 16384 - 128
    }
    if (isPdf) pdfPixels.push(pixels)
  }
  return { model, pdfPixels }
}

/** The selected-page embed repeats page two and gives a baseline for raster noise. */
export function distinctEmbeddedPages(pixels: Uint8ClampedArray[]): boolean {
  if (pixels.length !== 3) return false
  for (const page of pixels) {
    let ink = 0
    for (let index = 0; index < page.length; index += 4) if (page[index] < 220) ink++
    if (ink < 16 || ink > page.length / 4 - 16) return false
  }
  const difference = (first: Uint8ClampedArray, second: Uint8ClampedArray) => {
    let changed = 0
    for (let index = 0; index < first.length; index += 4)
      if (Math.abs(first[index] - second[index]) > 32) changed++
    return changed
  }
  return difference(pixels[0], pixels[1]) > Math.max(12, difference(pixels[1], pixels[2]) * 2)
}
