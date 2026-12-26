import { t } from '@/i18n'
import { errorWords } from '@/i18n/saidWords'
import { setIcon, type App, type TFile } from 'obsidian'
import type { Material, Object3D, Texture } from 'three'
import WorkerConstructor from './parse.worker?worker&inline'
import { fitDistance } from './geometry'
import type { CoreResult } from './parse3mfCore'
import { vaultDisk } from '@/sync/vaultPathLinks'

export interface StlViewer {
  failed?: boolean
  texturesReady?: Promise<void>
  snapshot?: (size?: { width: number; height: number }) => string | undefined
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
  let worker: Worker | null = null
  let stopped = false
  let stopRender = (): void => {}
  const result: StlViewer = {
    dispose: () => {
      if (stopped) return
      stopped = true
      worker?.terminate()
      stopRender()
    },
  }
  signal?.addEventListener('abort', () => result.dispose(), { once: true })
  if (signal?.aborted) result.dispose()
  try {
    if (stopped) return result
    status.setText(t('screens.stl.loading'))
    const bytes = await vaultDisk(app.vault).readBinary(file.path)
    if (stopped) return result
    status.setText(t('screens.stl.parsing'))
    const format = file.extension.toLowerCase() === '3mf' ? '3mf' : 'stl'
    worker = new WorkerConstructor()
    const parsed = await new Promise<CoreResult>((resolve, reject) => {
      worker.onmessage = ({ data }: MessageEvent<CoreResult & { error?: string }>) => {
        if (data.error) reject(new Error(data.error))
        else if (data.kind === 'meshes' || data.kind === 'fallback') resolve(data)
        else reject(new Error(t('screens.stl.badGeometry')))
      }
      worker.onerror = () => reject(new Error(t('screens.stl.unparsed')))
      signal?.addEventListener('abort', () => reject(new Error('Model is no longer visible')), {
        once: true,
      })
      const input = format === '3mf' ? bytes.slice(0) : bytes
      worker.postMessage({ format, bytes: input }, [input])
    })
    worker.terminate()
    worker = null
    if (stopped) return result
    const { loadStlRuntime } = await import('virtual:stl-runtime')
    const { THREE, OrbitControls, parseThreeMf } = loadStlRuntime()
    if (stopped) return result
    let content: Object3D
    let requestTextureDraw = () => {}
    if (parsed.kind === 'meshes') {
      const group = new THREE.Group()
      for (const part of parsed.meshes) {
        const geometry = new THREE.BufferGeometry()
        geometry.setAttribute('position', new THREE.BufferAttribute(part.position, 3))
        geometry.setAttribute('normal', new THREE.BufferAttribute(part.normal, 3))
        if (part.colors) geometry.setAttribute('color', new THREE.BufferAttribute(part.colors, 3))
        const material = new THREE.MeshStandardMaterial({
          color: part.color,
          vertexColors: Boolean(part.colors),
          roughness: 0.72,
          metalness: 0.08,
          side: THREE.DoubleSide,
        })
        group.add(new THREE.Mesh(geometry, material))
      }
      content = group
    } else {
      // Textures and richer materials require the full loader's DOM APIs.
      status.setText(t('screens.stl.detailed'))
      content = parseThreeMf(
        bytes,
        () => requestTextureDraw(),
        (ready) => {
          result.texturesReady = ready
        }
      )
    }
    if (format === '3mf') content.rotation.x = -Math.PI / 2
    content.updateMatrixWorld(true)
    const box = new THREE.Box3().setFromObject(content)
    if (box.isEmpty()) throw new Error(t('screens.stl.badGeometry'))
    const center = box.getCenter(new THREE.Vector3())
    const diameter = box.getSize(new THREE.Vector3()).length()
    content.position.sub(center)
    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera(45, 1, 0.01, Math.max(diameter * 100, 100))
    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: 'low-power',
    })
    renderer.setPixelRatio(Math.min(host.ownerDocument.defaultView?.devicePixelRatio ?? 1, 2))
    renderer.outputColorSpace = THREE.SRGBColorSpace
    scene.add(content)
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
    requestTextureDraw = draw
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
    button.setAttribute('aria-label', t('screens.stl.fit'))
    setIcon(button, 'scan')
    button.addEventListener('click', fit)
    host.append(button)
    draw()
    status.setText('')
    result.snapshot = (size) => {
      if (stopped) return
      if (size) {
        camera.aspect = size.width / size.height
        camera.updateProjectionMatrix()
        renderer.setSize(size.width, size.height, false)
      }
      renderer.render(scene, camera)
      return renderer.domElement.toDataURL('image/png')
    }
    stopRender = () => {
      requestTextureDraw = () => {}
      if (frame) host.ownerDocument.defaultView.cancelAnimationFrame(frame)
      observer.disconnect()
      controls.dispose()
      const geometries = new Set<import('three').BufferGeometry>()
      const materials = new Set<Material>()
      const textures = new Set<Texture>()
      content.traverse((object) => {
        if (!(object instanceof THREE.Mesh)) return
        geometries.add(object.geometry)
        for (const material of Array.isArray(object.material) ? object.material : [object.material])
          materials.add(material)
      })
      for (const geometry of geometries) geometry.dispose()
      for (const material of materials) {
        for (const value of Object.values(material))
          if (value && typeof value === 'object' && 'isTexture' in value && value.isTexture)
            textures.add(value as Texture)
        material.dispose()
      }
      for (const texture of textures) texture.dispose()
      grid.geometry.dispose()
      ;(grid.material as Material).dispose()
      renderer.dispose()
      renderer.forceContextLoss()
      renderer.domElement.remove()
      button.remove()
    }
  } catch (error) {
    result.failed = true
    if (!stopped) status.setText(t('screens.stl.failed', { reason: errorWords(error) }))
    worker?.terminate()
  }
  return result
}
