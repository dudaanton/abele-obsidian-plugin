/** Serialize into the page: choose a visible body point, away from edge connection handles. */
export function canvasCardBodyPoint(
  stage: { left: number; top: number; width: number; height: number },
  camera: { x: number; y: number; zoom: number },
  node: { x: number; y: number; width: number; height: number },
  accepts: (x: number, y: number) => boolean
): number[] | null {
  for (const fy of [0.5, 0.35, 0.65])
    for (const fx of [0.5, 0.35, 0.65]) {
      const x = Math.round(stage.left + (node.x + node.width * fx - camera.x) * camera.zoom)
      const y = Math.round(stage.top + (node.y + node.height * fy - camera.y) * camera.zoom)
      if (
        x > stage.left + 2 &&
        x < stage.left + stage.width - 2 &&
        y > stage.top + 2 &&
        y < stage.top + stage.height - 2 &&
        accepts(x, y)
      )
        return [x, y]
    }
  return null
}
