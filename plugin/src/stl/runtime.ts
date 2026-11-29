import {
  Box3,
  Group,
  BufferAttribute,
  BufferGeometry,
  DirectionalLight,
  DoubleSide,
  GridHelper,
  HemisphereLight,
  Mesh,
  MeshStandardMaterial,
  MOUSE,
  PerspectiveCamera,
  Scene,
  SRGBColorSpace,
  Vector3,
  WebGLRenderer,
} from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { parseThreeMf } from './parse3mf'

/** Initialized by the deferred bundle only when a model is shown. */
const THREE = {
  Box3,
  Group,
  BufferAttribute,
  BufferGeometry,
  DirectionalLight,
  DoubleSide,
  GridHelper,
  HemisphereLight,
  Mesh,
  MeshStandardMaterial,
  MOUSE,
  PerspectiveCamera,
  Scene,
  SRGBColorSpace,
  Vector3,
  WebGLRenderer,
}

export function loadStlRuntime(): {
  THREE: typeof THREE
  OrbitControls: typeof OrbitControls
  parseThreeMf: typeof parseThreeMf
} {
  return { THREE, OrbitControls, parseThreeMf }
}
