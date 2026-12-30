import { canvasBlob, exportPixels, loadSvgImage, svgMarkup } from '@/mermaid/diagramExport'
import type { Material, Object3D } from 'three'
import { themePalette } from '@/bases/echarts'
import { sceneAxes, sceneFrame, layoutSceneAxes } from './appearance'
import { parseMathLabel } from '@/math/labels'
import { printStyleScope } from '@/markdown/printMode'
import type { SceneGeometry } from './geometry'
import type { Point3 } from './fields'

const svgNamespace = 'http://www.w3.org/2000/svg'

function sceneColors(host: HTMLElement) {
  const doc = host.ownerDocument
  const printScope = printStyleScope(host)
  const scope = printScope ?? host
  const win = doc.defaultView ?? window
  const css = win.getComputedStyle(scope)
  const sample = doc.win.createEl('canvas')
  sample.width = sample.height = 1
  const context = sample.getContext('2d', { willReadFrequently: true })
  const resolved = new Map<string, string | undefined>()
  const rgb = (value: string | undefined) => {
    if (!value || !context) return undefined
    if (resolved.has(value)) return resolved.get(value)
    let paint = value
    if (/var\(|currentcolor/i.test(paint)) {
      const swatch = doc.win.createSpan()
      swatch.style.color = paint
      scope.append(swatch)
      try {
        paint = win.getComputedStyle(swatch).color
      } finally {
        swatch.remove()
      }
    }
    // Computed CSS colours may still use color(), oklch() or another colour space.
    // Read one sRGB pixel so THREE only sees its unambiguous integer rgb() syntax.
    context.clearRect(0, 0, 1, 1)
    context.fillStyle = 'transparent'
    context.fillStyle = paint
    context.fillRect(0, 0, 1, 1)
    const [red, green, blue, alpha] = context.getImageData(0, 0, 1, 1).data
    const result = alpha ? `rgb(${red}, ${green}, ${blue})` : undefined
    resolved.set(value, result)
    return result
  }
  return {
    rgb,
    palette: [...new Set(themePalette(doc, scope).map(rgb).filter(Boolean))],
    foreground: rgb(css.getPropertyValue('--text-normal').trim()) ?? 'rgb(32, 32, 32)',
    background: rgb(css.getPropertyValue('--background-primary').trim()) ?? 'rgb(255, 255, 255)',
    printing: !!printScope,
  }
}

export function createRuntime(
  doc: Document,
  module: typeof import('@/stl/runtime'),
  onIdle: () => void
) {
  const { THREE, OrbitControls } = module.loadStlRuntime()
  let active: { exit(): void; redraw(): void } | undefined
  const attached = new Set<{ resize(): void; setContext(state: string): void }>()
  const contextLost = (event: Event) => {
    event.preventDefault()
    for (const view of attached) view.setContext('lost')
    active?.exit()
  }
  const contextRestored = () => {
    for (const view of attached) view.resize()
  }
  const createRenderer = () => {
    const canvas = doc.win.createEl('canvas')
    const renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
      powerPreference: 'low-power',
    })
    canvas.addEventListener('webglcontextlost', contextLost)
    canvas.addEventListener('webglcontextrestored', contextRestored)
    return { canvas, renderer }
  }
  let { canvas, renderer } = createRenderer()
  const releaseRenderer = () => {
    canvas.removeEventListener('webglcontextlost', contextLost)
    canvas.removeEventListener('webglcontextrestored', contextRestored)
    renderer.dispose()
    if (!renderer.getContext().isContextLost()) renderer.forceContextLoss()
  }

  function attach(host: HTMLElement, data: SceneGeometry, onExit: () => void) {
    const doc = host.ownerDocument
    const win = doc.defaultView ?? window
    const scene = new THREE.Scene()
    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 100)
    camera.up.set(0, 0, 1)
    const scalars = data.axes.map(({ min, max }) => max - min)
    const largest = Math.max(...scalars)
    function world(point: ArrayLike<number>) {
      const result = data.axes.map(
        ({ min, max }, i) =>
          ((point[i] - (min + (max - min) / 2)) * 2) / (data.equal ? largest : scalars[i])
      )
      return new THREE.Vector3(result[0], result[1], result[2])
    }
    const group = new THREE.Group()
    scene.add(group, new THREE.HemisphereLight(0xffffff, 0xbfc4d0, 2.8))
    const light = new THREE.DirectionalLight(0xffffff, 1.8)
    light.position.set(1, -3, 5)
    scene.add(light)
    const { rgb, palette, foreground, background, printing } = sceneColors(host)
    const paper = new THREE.Color(background)
    scene.background = paper
    const objectColors = data.objects.map(
      ({ color }, index) =>
        new THREE.Color(rgb(color) ?? palette[index % palette.length] ?? 'rgb(57, 102, 160)')
    )
    function geometry(positions: Float32Array) {
      const adjusted = new Float32Array(positions.length)
      for (let i = 0; i < positions.length; i += 3) {
        world(positions.subarray(i, i + 3)).toArray(adjusted, i)
      }
      const result = new THREE.BufferGeometry()
      result.setAttribute('position', new THREE.BufferAttribute(adjusted, 3))
      return result
    }
    function prepareGeometry() {
      if (group.children.length) return
      for (const [index, item] of data.objects.entries()) {
        const color = objectColors[index]
        const lines = data.lines.subarray(item.lineStart, item.lineEnd)
        const triangles = data.triangles.subarray(item.triangleStart, item.triangleEnd)
        if (lines.length) {
          const wire = item.surface && triangles.length ? color.clone().lerp(paper, 0.22) : color
          group.add(
            new THREE.LineSegments(geometry(lines), new THREE.LineBasicMaterial({ color: wire }))
          )
        }
        if (!triangles.length) continue
        const surface = geometry(triangles)
        const offset = { polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }
        if (item.surface) {
          let min = Infinity
          let max = -Infinity
          for (let i = 2; i < triangles.length; i += 3) {
            min = Math.min(min, triangles[i])
            max = Math.max(max, triangles[i])
          }
          // A smooth ramp by height: whole triangles of one shade would leave a toothed edge.
          const low = color.clone().lerp(paper, 0.72)
          const high = color.clone().lerp(paper, 0.2)
          const shade = new THREE.Color()
          const colors = new Float32Array(triangles.length)
          for (let i = 0; i < triangles.length; i += 3) {
            const height = (triangles[i + 2] - min) / (max - min || 1)
            shade.lerpColors(low, high, height).toArray(colors, i)
          }
          surface.setAttribute('color', new THREE.BufferAttribute(colors, 3))
          group.add(
            new THREE.Mesh(
              surface,
              new THREE.MeshBasicMaterial({
                ...offset,
                side: THREE.DoubleSide,
                vertexColors: true,
              })
            )
          )
        } else {
          surface.computeVertexNormals()
          group.add(
            new THREE.Mesh(
              surface,
              new THREE.MeshStandardMaterial({
                ...offset,
                color,
                side: THREE.DoubleSide,
                roughness: 0.85,
              })
            )
          )
        }
      }
    }
    function releaseGeometry() {
      function release(object: Object3D) {
        if ('geometry' in object)
          (object.geometry as InstanceType<typeof THREE.BufferGeometry>).dispose()
        if ('material' in object) (object.material as Material).dispose()
      }
      group.traverse(release)
      group.clear()
    }
    const image = doc.win.createEl('img')
    image.alt = data.title ?? ''
    image.className = 'abele-scene-picture'
    image.draggable = false
    const labels = doc.createElementNS(svgNamespace, 'svg')
    labels.classList.add('abele-scene-labels')
    labels.setAttribute('aria-hidden', 'true')
    host.append(image, labels)
    let controls: InstanceType<typeof OrbitControls> | undefined
    let frame = 0

    const size = () => ({
      width: host.clientWidth || 640,
      height: host.clientHeight || 320,
    })
    const extent = new THREE.Box3()
    const sample = new THREE.Vector3()
    const arrays = [data.lines, data.triangles]
    for (const points of arrays) {
      for (let i = 0; i < points.length; i += 3)
        extent.expandByPoint(world(points.subarray(i, i + 3)))
    }
    const center = extent.getCenter(new THREE.Vector3())
    const right = new THREE.Vector3()
    const up = new THREE.Vector3()
    const facing = new THREE.Vector3()
    function axisFrame() {
      camera.updateMatrixWorld()
      facing.setFromMatrixColumn(camera.matrixWorld, 2)
      right.setFromMatrixColumn(camera.matrixWorld, 0)
      up.setFromMatrixColumn(camera.matrixWorld, 1)
      return sceneAxes(data, facing.toArray(), right.toArray())
    }
    function reset() {
      const { width, height } = size()
      const { azimuth, elevation, zoom } = data.view
      const angle = (azimuth * Math.PI) / 180
      const tilt = (elevation * Math.PI) / 180
      camera.position
        .set(
          8 * Math.cos(tilt) * Math.cos(angle),
          8 * Math.cos(tilt) * Math.sin(angle),
          8 * Math.sin(tilt)
        )
        .add(center)
      camera.zoom = zoom
      controls?.target.copy(center)
      camera.lookAt(center)
      const axes = axisFrame()
      let xmin = Infinity,
        xmax = -Infinity,
        ymin = Infinity,
        ymax = -Infinity
      function measure(point: Point3 | Float32Array) {
        sample.copy(world(point)).sub(center)
        const x = sample.dot(right),
          y = sample.dot(up)
        xmin = Math.min(xmin, x)
        xmax = Math.max(xmax, x)
        ymin = Math.min(ymin, y)
        ymax = Math.max(ymax, y)
      }
      for (const points of arrays) {
        for (let i = 0; i < points.length; i += 3) measure(points.subarray(i, i + 3))
      }
      for (const axis of axes) {
        measure(axis.start)
        measure(axis.end)
      }
      for (const [a, b] of sceneFrame(data)) {
        measure(a)
        measure(b)
      }
      const units =
        Math.max(
          (xmax - xmin) / Math.max(1, width - 122),
          (ymax - ymin) / Math.max(1, height - 76)
        ) || 1
      const xmid = (xmin + xmax) / 2,
        ymid = (ymin + ymax) / 2
      camera.left = xmid - (width * units) / 2
      camera.right = xmid + (width * units) / 2
      camera.top = ymid + (height * units) / 2
      camera.bottom = ymid - (height * units) / 2
      camera.updateProjectionMatrix()
      controls?.update()
    }
    function drawLabels(width: number, height: number) {
      labels.setAttribute('viewBox', `0 0 ${width} ${height}`)
      labels.replaceChildren()
      const axes = axisFrame()
      const project = (point: Point3): [number, number] => {
        const projected = world(point).project(camera)
        return [(projected.x / 2 + 0.5) * width, (0.5 - projected.y / 2) * height]
      }
      const layout = layoutSceneAxes(data, axes, project, width, height)
      for (const { start, end, frame: edge } of layout.lines) {
        const line = doc.createElementNS(svgNamespace, 'line')
        const [x1, y1] = start
        const [x2, y2] = end
        for (const [key, value] of Object.entries({ x1, y1, x2, y2 }))
          line.setAttribute(key, String(value))
        line.setAttribute('stroke', foreground)
        if (edge) line.setAttribute('opacity', '0.22')
        labels.append(line)
      }
      for (const {
        at: [x, y],
        text,
      } of layout.text) {
        const node = doc.createElementNS(svgNamespace, 'text')
        node.setAttribute('x', String(x))
        node.setAttribute('y', String(y))
        node.setAttribute('text-anchor', 'middle')
        node.setAttribute('fill', foreground)
        for (const run of parseMathLabel(text)) {
          const span = doc.createElementNS(svgNamespace, 'tspan')
          span.textContent = run.text
          if (run.script !== 'normal') {
            span.setAttribute('baseline-shift', run.script)
            span.setAttribute('font-size', '70%')
          }
          node.append(span)
        }
        if (!printing) {
          const outline = node.cloneNode(true) as SVGTextElement
          outline.setAttribute('fill', 'none')
          outline.setAttribute('stroke', background)
          outline.setAttribute('stroke-width', '3')
          outline.setAttribute('stroke-linejoin', 'round')
          labels.append(outline)
        }
        labels.append(node)
      }
    }
    function draw(snapshot: boolean, capture?: (width: number, height: number) => void) {
      if (renderer.getContext().isContextLost()) {
        view.setContext('lost')
        return
      }
      const { width, height } = size()
      // Canvas cards can be far smaller on screen than their layout dimensions.
      const bounds = host.getBoundingClientRect()
      const visibleScale = snapshot && bounds.width > 0 ? bounds.width / width : 1
      const scale = Math.min(1, 960 / width, visibleScale)
      const pixels = exportPixels({ width, height })
      renderer.setPixelRatio(capture ? 1 : Math.min(win.devicePixelRatio || 1, 1.5))
      renderer.setSize(
        capture ? pixels.width : Math.max(1, width * scale),
        capture ? pixels.height : Math.max(1, height * scale),
        false
      )
      prepareGeometry()
      renderer.render(scene, camera)
      if (renderer.getContext().isContextLost()) {
        view.setContext('lost')
        releaseGeometry()
        return
      }
      view.setContext(snapshot ? 'snapshot' : 'active')
      drawLabels(width, height)
      if (capture) {
        try {
          capture(width, height)
        } finally {
          if (!controls) releaseGeometry()
        }
      } else if (snapshot) {
        try {
          image.src = canvas.toDataURL('image/png')
        } finally {
          releaseGeometry()
        }
      }
    }
    async function exportImage() {
      const output = doc.win.createEl('canvas')
      const context = output.getContext('2d')
      if (!context) throw new Error('No canvas to draw on')
      let overlay: Promise<HTMLImageElement> | undefined
      output.width = 0
      const zoom = camera.zoom
      const previousRatio = renderer.getPixelRatio()
      const previousWidth = canvas.width / previousRatio
      const previousHeight = canvas.height / previousRatio
      camera.zoom = data.view.zoom
      camera.updateProjectionMatrix()
      try {
        draw(false, (width, height) => {
          output.width = canvas.width
          output.height = canvas.height
          context.drawImage(canvas, 0, 0)
          if (labels.childElementCount) {
            labels.setAttribute('width', String(width))
            labels.setAttribute('height', String(height))
            try {
              overlay = loadSvgImage(svgMarkup(labels), win)
            } finally {
              labels.removeAttribute('width')
              labels.removeAttribute('height')
            }
          }
        })
      } finally {
        camera.zoom = zoom
        camera.updateProjectionMatrix()
        if (controls) draw(false)
        else {
          view.setContext('snapshot')
          const { width, height } = size()
          drawLabels(width, height)
          if (active) active.redraw()
          else {
            renderer.setPixelRatio(previousRatio)
            renderer.setSize(previousWidth, previousHeight, false)
          }
        }
      }
      try {
        if (!output.width || !output.height || renderer.getContext().isContextLost()) {
          throw new Error('No scene to export')
        }
        if (overlay !== undefined)
          context.drawImage(await overlay, 0, 0, output.width, output.height)
        const heading = host.parentElement?.querySelector<HTMLElement>('.abele-scene-title')
        if (!heading?.textContent) return await canvasBlob(output)
        const styled = win.getComputedStyle(heading)
        const { width, height } = size()
        const pixels = exportPixels({ width, height: height + heading.offsetHeight })
        const ratio = pixels.width / width
        const titleHeight = Math.round(heading.offsetHeight * ratio)
        const titled = doc.win.createEl('canvas')
        titled.width = pixels.width
        titled.height = pixels.height
        const paint = titled.getContext('2d')
        if (!paint) throw new Error('No canvas to draw the scene title')
        try {
          paint.fillStyle = background
          paint.fillRect(0, 0, titled.width, titleHeight)
          paint.drawImage(output, 0, titleHeight, titled.width, titled.height - titleHeight)
          paint.font = `${styled.fontWeight} ${parseFloat(styled.fontSize) * ratio}px ${styled.fontFamily}`
          paint.fillStyle = styled.color
          paint.textAlign = 'center'
          paint.textBaseline = 'middle'
          paint.fillText(heading.textContent, titled.width / 2, titleHeight / 2, titled.width)
          return await canvasBlob(titled)
        } finally {
          titled.width = titled.height = 0
        }
      } finally {
        output.width = output.height = 0
      }
    }
    const schedule = () => {
      if (frame) return
      frame = win.requestAnimationFrame(() => {
        frame = 0
        draw(false)
      })
    }
    function exit() {
      if (!controls) return
      win.cancelAnimationFrame(frame)
      frame = 0
      controls.dispose()
      controls = undefined
      canvas.remove()
      image.hidden = false
      active = undefined
      host.classList.remove('is-active')
      reset()
      draw(true)
      onExit()
    }
    function activate() {
      if (controls) return !renderer.getContext().isContextLost()
      if (renderer.getContext().isContextLost()) {
        active?.exit()
        const replacement = createRenderer()
        releaseRenderer()
        canvas = replacement.canvas
        renderer = replacement.renderer
        for (const view of attached) view.resize()
      }
      active?.exit()
      active = { exit, redraw: () => draw(false) }
      host.prepend(canvas)
      host.classList.add('is-active')
      image.hidden = true
      controls = new OrbitControls(camera, canvas)
      controls.enablePan = false
      controls.minZoom = 0.25
      controls.maxZoom = 4
      controls.addEventListener('change', schedule)
      reset()
      draw(false)
      if (!renderer.getContext().isContextLost()) return true
      exit()
      return false
    }
    const resize = () => {
      if (!controls) reset()
      else {
        const { width, height } = size()
        const mid = (camera.left + camera.right) / 2
        const span = ((camera.top - camera.bottom) * width) / height
        camera.left = mid - span / 2
        camera.right = mid + span / 2
        camera.updateProjectionMatrix()
      }
      draw(!controls)
      if (!controls) active?.redraw()
    }
    const view = {
      resize,
      setContext: (state: string) => {
        host.dataset.webgl = state
      },
    }
    attached.add(view)
    // A snapshot can borrow the renderer while the live scene is attached. Restore it
    // before returning so the viewer never displays another block's frame.
    resize()
    return {
      activate,
      exportImage,
      snapshotReady: () => (image.src ? image.decode() : Promise.resolve()),
      exit,
      resize,
      reset: () => {
        reset()
        draw(!controls)
      },
      dispose() {
        if (!attached.delete(view)) return
        exit()
        image.remove()
        labels.remove()
        releaseGeometry()
        if (!attached.size) {
          releaseRenderer()
          onIdle()
        }
      },
    }
  }
  return { attach }
}
