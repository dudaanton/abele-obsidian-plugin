import { setIcon, type App, type TFile } from 'obsidian'
import type { Material } from 'three'
import WorkerConstructor from './parse.worker?worker&inline'
import { fitDistance } from './geometry'

export interface StlViewer {
  failed?: boolean
  dispose(): void
}

/** One WebGL context per visible model; every owned GPU resource is released on disposal. */
export async function createStlViewer(
  app: App,
  file: TFile,
  host: HTMLElement,
  status: HTMLElement,
  signal?: AbortSignal
): Promise<StlViewer> {
  const worker = new WorkerConstructor()
  let stopped = false
  let stopRender = (): void => {}
  const result: StlViewer = {
    dispose: () => {
      stopped = true
      worker.terminate()
      stopRender()
    },
  }
  signal?.addEventListener('abort', () => result.dispose(), { once: true })
  if (signal?.aborted) result.dispose()
  try {
    if (stopped) return result
    status.setText('Loading model…')
    const bytes = await app.vault.readBinary(file)
    if (stopped) return result
    status.setText('Parsing model…')
    const parsed = await new Promise<{ position: Float32Array; normal: Float32Array }>(
      (resolve, reject) => {
        worker.onmessage = ({
          data,
        }: MessageEvent<{ position?: Float32Array; normal?: Float32Array; error?: string }>) => {
          if (data.error) reject(new Error(data.error))
          else if (data.position && data.normal)
            resolve({ position: data.position, normal: data.normal })
          else reject(new Error('Invalid STL geometry'))
        }
        worker.onerror = () => reject(new Error('Could not parse STL model'))
        signal?.addEventListener('abort', () => reject(new Error('Model is no longer visible')), {
          once: true,
        })
        worker.postMessage(bytes, [bytes])
      }
    )
    worker.terminate()
    if (stopped) return result
    const THREE = await import('three')
    const { OrbitControls } = await import('three/addons/controls/OrbitControls.js')
    if (stopped) return result
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.BufferAttribute(parsed.position, 3))
    geometry.setAttribute('normal', new THREE.BufferAttribute(parsed.normal, 3))
    geometry.computeBoundingBox()
    const box = geometry.boundingBox
    if (box.isEmpty()) throw new Error('Invalid STL geometry')
    const center = box.getCenter(new THREE.Vector3())
    const diameter = box.getSize(new THREE.Vector3()).length()
    geometry.translate(-center.x, -center.y, -center.z)
    const material = new THREE.MeshStandardMaterial({
      color: 0xb8bcc2,
      roughness: 0.72,
      metalness: 0.08,
      side: THREE.DoubleSide,
    })
    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera(45, 1, 0.01, Math.max(diameter * 100, 100))
    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: 'low-power',
    })
    renderer.setPixelRatio(Math.min(host.ownerDocument.defaultView?.devicePixelRatio ?? 1, 2))
    renderer.outputColorSpace = THREE.SRGBColorSpace
    const mesh = new THREE.Mesh(geometry, material)
    scene.add(mesh)
    scene.add(new THREE.HemisphereLight(0xffffff, 0x6c7480, 2.4))
    const light = new THREE.DirectionalLight(0xffffff, 2.2)
    light.position.set(1, 2, 3)
    scene.add(light)
    const grid = new THREE.GridHelper(Math.max(diameter * 2, 1), 12, 0x888888, 0x888888)
    ;(grid.material as Material).transparent = true
    ;(grid.material as Material).opacity = 0.2
    grid.position.y = -box.getSize(new THREE.Vector3()).y / 2 - Math.max(diameter * 0.015, 0.005)
    scene.add(grid)
    host.append(renderer.domElement)
    const controls = new OrbitControls(camera, renderer.domElement)
    controls.screenSpacePanning = true
    controls.mouseButtons.RIGHT = THREE.MOUSE.PAN
    let frame = 0
    const draw = () => {
      if (frame) return
      frame = host.ownerDocument.defaultView.requestAnimationFrame(() => {
        frame = 0
        renderer.render(scene, camera)
      })
    }
    controls.addEventListener('change', draw)
    const resize = () => {
      const width = Math.max(host.clientWidth, 1)
      const height = Math.max(host.clientHeight, 1)
      camera.aspect = width / height
      camera.updateProjectionMatrix()
      renderer.setSize(width, height, false)
      draw()
    }
    const fit = () => {
      resize()
      const distance = fitDistance(diameter, camera.fov, camera.aspect)
      camera.position.set(distance * 0.65, distance * 0.45, distance * 0.7)
      controls.target.set(0, 0, 0)
      controls.minDistance = Math.max(diameter * 0.005, 0.001)
      controls.maxDistance = Math.max(diameter * 50, 50)
      controls.update()
    }
    const observer = new ResizeObserver(resize)
    observer.observe(host)
    fit()
    const button = host.ownerDocument.win.createEl('button')
    button.type = 'button'
    button.className = 'clickable-icon abele-stl-reset'
    button.setAttribute('aria-label', 'Fit model to view')
    setIcon(button, 'scan')
    button.addEventListener('click', fit)
    host.append(button)
    draw()
    status.setText('')
    stopRender = () => {
      if (frame) host.ownerDocument.defaultView.cancelAnimationFrame(frame)
      observer.disconnect()
      controls.dispose()
      geometry.dispose()
      material.dispose()
      grid.geometry.dispose()
      ;(grid.material as Material).dispose()
      renderer.dispose()
      renderer.forceContextLoss()
      renderer.domElement.remove()
      button.remove()
    }
  } catch (error) {
    result.failed = true
    if (!stopped)
      status.setText(
        `Could not show model: ${error instanceof Error ? error.message : String(error)}`
      )
    worker.terminate()
  }
  return result
}
