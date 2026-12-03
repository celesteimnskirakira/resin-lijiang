import * as THREE from 'three'
import photo from './photo.json'

// 参考照片的拍摄机位（tools/solve_photo.py 反推）。只用来把照片里的竹筏、人物
// 换算成块里的位置，渲染不用它
const HERO = photo.camera
export const IMAGE = photo.image

const heroCamera = new THREE.PerspectiveCamera(HERO.fov, HERO.aspect, 0.5, 30)
heroCamera.position.fromArray(HERO.position)
heroCamera.rotation.set(HERO.pitch, 0, 0)
heroCamera.updateMatrixWorld(true)
heroCamera.updateProjectionMatrix()

/** 照片像素 (u,v) 对应的射线与平面的交点 */
export function heroOnPlane(u, v, plane) {
  const ndc = new THREE.Vector3(((u + 0.5) / IMAGE.width) * 2 - 1, 1 - ((v + 0.5) / IMAGE.height) * 2, 0.5)
  ndc.unproject(heroCamera)
  const ray = new THREE.Ray(heroCamera.position.clone(), ndc.sub(heroCamera.position).normalize())
  return ray.intersectPlane(plane, new THREE.Vector3())
}
