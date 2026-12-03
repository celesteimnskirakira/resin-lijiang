import { useEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { shared } from '../../world/shared'
import { patchSurface } from '../../world/shaders'
import { bedAt } from '../../world/bed'
import { blockSdf } from '../../world/terrain'
import { rng } from '../../world/noise'
import { WATER_LEVEL } from '../../world/config'

/*
 * 江底：成片的苦草（长飘带叶，随水流摇）、几丛矮水草、带青苔的石头。
 * 叶片的摇摆在顶点着色器里做：越往叶梢摆得越大，每片节奏不同，再叠一点统一的水流方向。
 */

function bladeGeometry(seg = 7) {
  const pos = []
  const col = []
  const idx = []
  const base = new THREE.Color('#2d4a22')
  const tip = new THREE.Color('#8fae4a')
  const c = new THREE.Color()
  for (let i = 0; i <= seg; i++) {
    const t = i / seg
    const w = 0.5 * (1 - t * 0.75)
    pos.push(-w, t, 0, w, t, 0)
    c.copy(base).lerp(tip, Math.pow(t, 0.8))
    col.push(c.r, c.g, c.b, c.r, c.g, c.b)
    if (i < seg) {
      const a = i * 2
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2)
    }
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3))
  g.setIndex(idx)
  g.computeVertexNormals()
  return g
}

function swayMaterial(stiff = 1) {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, side: THREE.DoubleSide })
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = shared.uTime
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTime;').replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      float ph = instanceMatrix[3].x * 3.1 + instanceMatrix[3].z * 2.3;
      float h = position.y;
      float bend = h * h;
      // 叶片自己的摇摆 + 叶面扭一扭
      transformed.x += (sin(uTime * (0.9 + fract(ph) * 0.5) + ph + h * 2.0) * 0.32 + 0.12) * bend * ${(1 / stiff).toFixed(3)};
      transformed.z += sin(uTime * 1.3 + ph * 1.7 + h * 3.0) * 0.12 * bend * ${(1 / stiff).toFixed(3)};`
    )
  }
  // 再叠上水下焦散和深水染色；缓存键要区分不同硬度，不然着色器会串
  patchSurface(m, shared, { haze: false })
  m.customProgramCacheKey = () => `sway-${stiff}`
  return m
}

function lumpyRock(seed) {
  const g = new THREE.IcosahedronGeometry(1, 2)
  const p = g.attributes.position
  const rand = rng(seed)
  const v = new THREE.Vector3()
  const bumps = Array.from({ length: 5 }, () => new THREE.Vector3(rand() - 0.5, rand() - 0.5, rand() - 0.5).normalize())
  const col = []
  const c = new THREE.Color()
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i)
    let s = 1
    for (const b of bumps) s += Math.max(0, v.dot(b) - 0.55) * 0.6
    v.multiplyScalar(s)
    v.y *= 0.6
    p.setXYZ(i, v.x, v.y, v.z)
    // 朝上的面长青苔
    c.set('#6b665c').lerp(new THREE.Color('#3f5a30'), THREE.MathUtils.smoothstep(v.y / 0.6, 0.2, 0.7) * 0.8)
    col.push(c.r, c.g, c.b)
  }
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3))
  g.computeVertexNormals()
  return g
}

/** 在江底找满足条件的位置 */
function bedSpot(rand, minDepth, maxDepth, nearWall = 0) {
  for (let k = 0; k < 300; k++) {
    const x = (rand() * 2 - 1) * 3.3
    const z = (rand() * 2 - 1) * 3.2
    const sdf = blockSdf(x, z)
    if (sdf > -0.08) continue
    // 偏爱贴着树脂壁的地方：从侧面看进去最好看
    if (nearWall && sdf < -nearWall && rand() < 0.7) continue
    const bed = bedAt(x, z)
    const depth = WATER_LEVEL - bed
    if (depth < minDepth || depth > maxDepth || bed > 1) continue
    return { x, z, y: bed }
  }
  return null
}

function useInstances(ref, items, colorFn) {
  useEffect(() => {
    const mesh = ref.current
    const m = new THREE.Matrix4()
    const q = new THREE.Quaternion()
    const c = new THREE.Color()
    items.forEach((it, i) => {
      q.setFromEuler(new THREE.Euler(it.tx ?? 0, it.yaw, it.tz ?? 0))
      m.compose(new THREE.Vector3(it.x, it.y, it.z), q, new THREE.Vector3(it.sx, it.sy, it.sz ?? it.sx))
      mesh.setMatrixAt(i, m)
      if (colorFn) mesh.setColorAt(i, colorFn(it, c))
    })
    mesh.count = items.length
    mesh.instanceMatrix.needsUpdate = true
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
    mesh.computeBoundingSphere()
  }, [items])
}

export function Plants({ density = 1 }) {
  const grassRef = useRef()
  const tuftRef = useRef()
  const rockRef = useRef()

  const { grass, tufts, rocks } = useMemo(() => {
    const rand = rng(303)
    const grass = []
    const tufts = []
    const rocks = []
    // 苦草：成片长，一片几十上百根
    const patches = Math.round(26 * density)
    for (let p = 0; p < patches; p++) {
      const c = bedSpot(rand, 0.25, 1.2, 0.6)
      if (!c) continue
      const n = Math.round((40 + rand() * 90) * density)
      const spread = 0.12 + rand() * 0.22
      const tall = 0.25 + rand() * 0.35
      for (let k = 0; k < n; k++) {
        const r = Math.sqrt(rand()) * spread
        const a = rand() * Math.PI * 2
        const x = c.x + Math.cos(a) * r
        const z = c.z + Math.sin(a) * r
        const bed = bedAt(x, z)
        const depth = WATER_LEVEL - bed
        if (depth < 0.12 || blockSdf(x, z) > -0.06) continue
        // 叶梢不出水
        const h = Math.min(tall * (0.5 + rand() * 0.7) * (1 - r / spread * 0.5), depth - 0.06)
        grass.push({ x, y: bed - 0.01, z, yaw: rand() * Math.PI, sx: 0.012 + rand() * 0.008, sy: h, tint: rand() })
      }
    }
    // 矮丛水草：一丛十几片短叶往外散
    for (let p = 0; p < Math.round(40 * density); p++) {
      const c = bedSpot(rand, 0.2, 1.2, 0.8)
      if (!c) continue
      const n = 10 + Math.floor(rand() * 12)
      const red = rand() < 0.3
      for (let k = 0; k < n; k++) {
        const a = rand() * Math.PI * 2
        tufts.push({ x: c.x, y: c.y - 0.005, z: c.z, yaw: a, tx: (0.3 + rand() * 0.6) * (rand() < 0.5 ? 1 : -1), tz: (rand() - 0.5) * 0.6, sx: 0.016, sy: 0.05 + rand() * 0.07, red, tint: rand() })
      }
    }
    // 石头：大大小小散在江底，石头边上常有一丛草
    for (let p = 0; p < Math.round(70 * density); p++) {
      const c = bedSpot(rand, 0.1, 1.2, 0.9)
      if (!c) continue
      const s = 0.02 + Math.pow(rand(), 2.5) * 0.12
      rocks.push({ x: c.x, y: c.y + s * 0.15, z: c.z, yaw: rand() * Math.PI * 2, sx: s * (0.8 + rand() * 0.5), sy: s, sz: s * (0.8 + rand() * 0.5), tint: rand() })
    }
    return { grass, tufts, rocks }
  }, [density])

  const blade = useMemo(() => bladeGeometry(7), [])
  const shortBlade = useMemo(() => bladeGeometry(4), [])
  const grassMat = useMemo(() => swayMaterial(1), [])
  const tuftMat = useMemo(() => swayMaterial(2.2), [])
  const rockGeo = useMemo(() => lumpyRock(5), [])
  const rockMat = useMemo(() => patchSurface(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }), shared, { haze: false }), [])

  useInstances(grassRef, grass, (it, c) => c.setHSL(0.24 + it.tint * 0.05, 0.45, 0.42 + it.tint * 0.12))
  useInstances(tuftRef, tufts, (it, c) => (it.red ? c.setHSL(0.02 + it.tint * 0.04, 0.5, 0.45) : c.setHSL(0.2 + it.tint * 0.06, 0.4, 0.45)))
  useInstances(rockRef, rocks, (it, c) => c.setScalar(0.8 + it.tint * 0.35))

  return (
    <group>
      <instancedMesh ref={grassRef} args={[blade, grassMat, Math.max(1, grass.length)]} frustumCulled={false} receiveShadow />
      <instancedMesh ref={tuftRef} args={[shortBlade, tuftMat, Math.max(1, tufts.length)]} frustumCulled={false} receiveShadow />
      <instancedMesh ref={rockRef} args={[rockGeo, rockMat, Math.max(1, rocks.length)]} frustumCulled={false} castShadow receiveShadow />
    </group>
  )
}
