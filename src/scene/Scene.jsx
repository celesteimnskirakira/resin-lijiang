import { useEffect, useMemo, useRef, useState } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import { ContactShadows, Environment, Lightformer, MeshTransmissionMaterial, OrbitControls, useFBO } from '@react-three/drei'
import * as THREE from 'three'
import { Reflector } from 'three/examples/jsm/objects/Reflector.js'
import { BLOCK, PALETTE, WATER_LEVEL } from '../world/config'
import { blockSdf, buildHeightTexture, buildTerrain, heightAt, scatterBamboo, scatterFoliage } from '../world/terrain'
import { patchSurface, RAFTS, RIPPLES, waterFragment, waterVertex } from '../world/shaders'
import { addRipple, rafts, ripples, shared } from '../world/shared'
import { rng } from '../world/noise'
import { Raft, raftState } from './Raft'
import { MistStirrer } from './VolumetricMist'
import { Fish } from './underwater/Fish'
import { Plants } from './underwater/Plants'
import { patchKarst } from '../world/karstShader'
import { TOWERS } from '../world/karst'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { Effects } from './Effects'

const { halfW, halfD, radius, bottom, base } = BLOCK
const surfaceUniforms = shared

// 某些物体在特定渲染里要藏起来
const tags = { refraction: new Set() }
function useTag(ref, ...names) {
  useEffect(() => {
    const o = ref.current
    if (!o) return
    names.forEach((n) => tags[n].add(o))
    return () => names.forEach((n) => tags[n].delete(o))
  }, [ref])
}
function hideTagged(name) {
  const restore = []
  tags[name].forEach((o) => {
    restore.push([o, o.visible])
    o.visible = false
  })
  return () => restore.forEach(([o, v]) => (o.visible = v))
}

// ---------------- 地形 ----------------
function Terrain({ res }) {
  const { top, skirt } = useMemo(() => buildTerrain(res), [res])
  const material = useMemo(
    () => patchSurface(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.93, metalness: 0 }), surfaceUniforms),
    []
  )
  const skirtMat = useMemo(
    // 水下剖面不受光：透过树脂看就是一整块深水
    () => new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }),
    []
  )
  useEffect(() => () => (top.dispose(), skirt.dispose()), [top, skirt])
  return (
    <group>
      <mesh geometry={top} material={material} castShadow receiveShadow />
      <mesh geometry={skirt} material={skirtMat} receiveShadow />
    </group>
  )
}

// ---------------- 山上的灌木团 ----------------
function lumpyBlob(detail = 1, seed = 5) {
  const g = new THREE.IcosahedronGeometry(1, detail)
  const p = g.attributes.position
  const rand = rng(seed)
  const bumps = Array.from({ length: 6 }, () => new THREE.Vector3(rand() - 0.5, rand() - 0.5, rand() - 0.5).normalize())
  const v = new THREE.Vector3()
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i)
    let s = 1
    for (const b of bumps) s += Math.max(0, v.dot(b) - 0.6) * 0.5
    v.multiplyScalar(s)
    v.y *= 0.78
    p.setXYZ(i, v.x, v.y, v.z)
  }
  g.computeVertexNormals()
  return g
}

// ---------------- 喀斯特峰丛 ----------------
/** 在多个 Web Worker 里并行生成峰（距离场 + MarchingCubes），全部生成完再一起显示 */
function useKarst(foliage) {
  const [karst, setKarst] = useState(null)
  useEffect(() => {
    const n = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 1))
    const total = TOWERS.length
    const jobs = Array.from({ length: n }, (_, w) => Array.from({ length: total }, (_, i) => i).filter((i) => i % n === w))
    const results = []
    const t0 = performance.now()
    const workers = jobs.map((indices) => {
      const worker = new Worker(new URL('../world/karst.worker.js', import.meta.url), { type: 'module' })
      worker.onmessage = (e) => {
        const g = new THREE.BufferGeometry()
        for (const [name, a] of Object.entries(e.data.attrs)) g.setAttribute(name, new THREE.BufferAttribute(a.array, a.itemSize))
        results.push({ geometry: g, spots: e.data.spots })
        worker.terminate()
        if (results.length === jobs.length) {
          const geometry = mergeGeometries(results.map((r) => r.geometry))
          geometry.computeBoundingSphere()
          if (import.meta.env.DEV) console.log('[karst] built in', Math.round(performance.now() - t0), 'ms with', n, 'workers')
          setKarst({ geometry, spots: results.flatMap((r) => r.spots) })
        }
      }
      worker.postMessage({ foliage, indices })
      return worker
    })
    return () => workers.forEach((w) => w.terminate())
  }, [foliage])
  return karst
}

const NO_SPOTS = []

function Karst({ karst }) {
  const material = useMemo(
    () => patchKarst(patchSurface(new THREE.MeshStandardMaterial({ roughness: 0.92, metalness: 0 }), surfaceUniforms), surfaceUniforms),
    []
  )
  return <mesh geometry={karst.geometry} material={material} castShadow receiveShadow />
}

function Foliage({ count, extra }) {
  const ref = useRef()
  const items = useMemo(() => [...scatterFoliage(Math.round(count * 0.3)), ...extra], [count, extra])
  const geometry = useMemo(() => lumpyBlob(1, 5), [])
  const material = useMemo(
    () => patchKarst(patchSurface(new THREE.MeshStandardMaterial({ roughness: 0.9, metalness: 0, envMapIntensity: 0.35 }), surfaceUniforms), surfaceUniforms, { foliage: true }),
    []
  )
  useEffect(() => {
    const m = new THREE.Matrix4()
    const q = new THREE.Quaternion()
    const e = new THREE.Euler()
    const c = new THREE.Color()
    const sun = PALETTE.foliageSunlit.map((h) => new THREE.Color(h))
    const greens = PALETTE.foliage.map((h) => new THREE.Color(h))
    items.forEach((it, i) => {
      e.set(0, it.rot, 0)
      q.setFromEuler(e)
      m.compose(new THREE.Vector3(it.x, it.y, it.z), q, new THREE.Vector3(it.size, it.size, it.size))
      ref.current.setMatrixAt(i, m)
      c.copy(greens[Math.floor(it.tint * greens.length)]).lerp(sun[i % sun.length], it.sun * 0.55)
      ref.current.setColorAt(i, c)
    })
    ref.current.count = items.length
    ref.current.instanceMatrix.needsUpdate = true
    if (ref.current.instanceColor) ref.current.instanceColor.needsUpdate = true
    ref.current.computeBoundingSphere()
  }, [items])
  return <instancedMesh ref={ref} args={[geometry, material, Math.max(1, items.length)]} castShadow receiveShadow frustumCulled={false} />
}

// ---------------- 江边的凤尾竹 ----------------
/** 一丛细竹竿从根部往外散开、向上弯；竹梢挂几团细碎的竹叶（和山上树冠同一种材质） */
function Bamboo({ clumps }) {
  const culmRef = useRef()
  const leafRef = useRef()
  const spots = useMemo(() => scatterBamboo(clumps), [clumps])
  const { culms, leaves } = useMemo(() => {
    const rand = rng(21)
    const culms = []
    const leaves = []
    for (const s of spots) {
      const n = 9 + Math.floor(rand() * 8)
      for (let k = 0; k < n; k++) {
        const az = rand() * Math.PI * 2
        const tilt = 0.08 + rand() * 0.35
        const h = (0.22 + rand() * 0.2) * s.scale
        const bx = s.x + Math.cos(az) * 0.015
        const bz = s.z + Math.sin(az) * 0.015
        // 竹竿分两节：下段直一点，上段往外弯得更多
        const seg = [
          [0, 0.55, tilt],
          [0.55, 0.45, tilt * 2.2],
        ]
        let px = bx
        let py = s.y - 0.01
        let pz = bz
        for (const [, frac, t] of seg) {
          const len = h * frac
          culms.push({ x: px, y: py, z: pz, az, tilt: t, len })
          px += Math.cos(az) * Math.sin(t) * len
          pz += Math.sin(az) * Math.sin(t) * len
          py += Math.cos(t) * len
        }
        // 竹叶：沿竹竿上半段挂一串细碎的叶簇，越往梢头越密、越往下垂
        const tufts = 5 + Math.floor(rand() * 4)
        for (let q = 0; q < tufts; q++) {
          const back = q * 0.022
          const side = (rand() - 0.5) * 0.035
          leaves.push({
            x: px - Math.cos(az) * back - Math.sin(az) * side,
            y: py - back * 1.1 - 0.008 - rand() * 0.012,
            z: pz - Math.sin(az) * back + Math.cos(az) * side,
            s: 0.011 + rand() * 0.011,
            rot: rand() * Math.PI * 2,
            tint: rand(),
          })
        }
      }
    }
    return { culms, leaves }
  }, [spots])

  const culmGeo = useMemo(() => new THREE.CylinderGeometry(0.0028, 0.0042, 1, 5).translate(0, 0.5, 0), [])
  const culmMat = useMemo(() => patchSurface(new THREE.MeshStandardMaterial({ color: '#5f7434', roughness: 0.6 }), surfaceUniforms), [])
  const leafGeo = useMemo(() => lumpyBlob(1, 13), [])
  const leafMat = useMemo(
    () => patchKarst(patchSurface(new THREE.MeshStandardMaterial({ roughness: 0.85, envMapIntensity: 0.4 }), surfaceUniforms), surfaceUniforms, { foliage: true }),
    []
  )

  useEffect(() => {
    const m = new THREE.Matrix4()
    const q = new THREE.Quaternion()
    const e = new THREE.Euler()
    culms.forEach((c, i) => {
      // 先绕 z 倾斜，再绕 y 转到它的方位
      e.set(0, -c.az, -c.tilt, 'YXZ')
      q.setFromEuler(e)
      m.compose(new THREE.Vector3(c.x, c.y, c.z), q, new THREE.Vector3(1, c.len, 1))
      culmRef.current.setMatrixAt(i, m)
    })
    culmRef.current.count = culms.length
    culmRef.current.instanceMatrix.needsUpdate = true
    culmRef.current.computeBoundingSphere()
    leaves.forEach((l, i) => {
      q.setFromEuler(e.set(0, l.rot, 0))
      m.compose(new THREE.Vector3(l.x, l.y, l.z), q, new THREE.Vector3(l.s * 1.05, l.s * 1.25, l.s * 1.05))
      leafRef.current.setMatrixAt(i, m)
    })
    leafRef.current.count = leaves.length
    leafRef.current.instanceMatrix.needsUpdate = true
    leafRef.current.computeBoundingSphere()
  }, [culms, leaves])

  return (
    <group>
      <instancedMesh ref={culmRef} args={[culmGeo, culmMat, Math.max(1, culms.length)]} castShadow frustumCulled={false} />
      <instancedMesh ref={leafRef} args={[leafGeo, leafMat, Math.max(1, leaves.length)]} castShadow receiveShadow frustumCulled={false} />
    </group>
  )
}

// ---------------- 水面以下的场景：渲染一张给水面和树脂壁共用 ----------------
function useRefraction(scale) {
  const { size, viewport } = useThree()
  const w = Math.max(2, Math.round(size.width * viewport.dpr * scale))
  const h = Math.max(2, Math.round(size.height * viewport.dpr * scale))
  const fbo = useFBO(w, h, { type: THREE.HalfFloatType, samples: 0 })
  const clip = useMemo(() => [new THREE.Plane(new THREE.Vector3(0, -1, 0), WATER_LEVEL + 0.03)], [])
  useFrame(({ gl, scene, camera }) => {
    const restore = hideTagged('refraction')
    const planes = gl.clippingPlanes
    gl.clippingPlanes = clip
    gl.setRenderTarget(fbo)
    gl.clear()
    gl.render(scene, camera)
    gl.setRenderTarget(null)
    gl.clippingPlanes = planes
    restore()
  }, 0)
  return fbo.texture
}

// ---------------- 水面 ----------------
function Water({ refractTex, heightTex, settings, reflectSize }) {
  const ref = useRef()
  const last = useRef({ x: 0, z: 0, t: 0 })

  const water = useMemo(() => {
    const uniforms = {
      tDiffuse: { value: null },
      color: { value: null },
      textureMatrix: { value: null },
      tRefract: { value: null },
      uHeight: { value: null },
      uResolution: { value: new THREE.Vector2(1, 1) },
      uTime: { value: 0 },
      uWaterLevel: { value: WATER_LEVEL },
      uWaterColor: { value: new THREE.Color() },
      uDeepColor: { value: new THREE.Color() },
      uFoam: { value: new THREE.Color(PALETTE.foam) },
      uRim: { value: new THREE.Color(PALETTE.rim) },
      uSunDir: { value: new THREE.Vector3(0.5, 0.8, 0.3) },
      uClarity: { value: 1 },
      uReflect: { value: 1 },
      uWave: { value: 1 },
      uReflBlur: { value: 0.009 },
      uDebug: { value: 0 },
      uGlitter: { value: 1 },
      uSkyRefl: { value: 1 },
      uSunColorW: { value: new THREE.Color() },
      uSkyHorizon: { value: null },
      uSkyMid: { value: null },
      uSkyTop: { value: null },
      uRipples: { value: Array.from({ length: RIPPLES }, () => new THREE.Vector4()) },
      uRafts: { value: Array.from({ length: RAFTS }, () => new THREE.Vector4()) },
    }
    const r = new Reflector(new THREE.PlaneGeometry(halfW * 2, halfD * 2), {
      textureWidth: reflectSize,
      textureHeight: reflectSize,
      clipBias: 0.002,
      multisample: 0,
      shader: { name: 'ResinWater', uniforms, vertexShader: waterVertex, fragmentShader: waterFragment },
    })
    // UniformsUtils.clone 会复制一份，换回共享的原对象
    const u = r.material.uniforms
    u.uTime = shared.uTime
    u.uWaterLevel = shared.uWaterLevel
    for (const k of ['uSkyHorizon', 'uSkyMid', 'uSkyTop', 'uGlitter', 'uSkyRefl']) u[k] = shared[k]
    u.uSunColorW = shared.uSunColor
    u.uRipples.value = ripples
    u.uRafts.value = rafts
    r.rotation.x = -Math.PI / 2
    r.position.y = WATER_LEVEL
    r.renderOrder = 1
    // 倒影只要山和竹子：背景清成透明，水面着色器按 alpha 混
    const render = r.onBeforeRender
    const cc = new THREE.Color()
    r.onBeforeRender = function (renderer, scene, camera) {
      const bg = scene.background
      renderer.getClearColor(cc)
      const ca = renderer.getClearAlpha()
      scene.background = null
      renderer.setClearColor(0x000000, 0)
      render.call(this, renderer, scene, camera)
      renderer.setClearColor(cc, ca)
      scene.background = bg
    }
    return r
  }, [reflectSize])

  useEffect(() => {
    ref.current = water
    tags.refraction.add(water)
    return () => {
      tags.refraction.delete(water)
      water.getRenderTarget().dispose()
      water.material.dispose()
      water.geometry.dispose()
    }
  }, [water])

  useFrame(({ gl }) => {
    const u = water.material.uniforms
    u.tRefract.value = refractTex
    u.uHeight.value = heightTex
    gl.getDrawingBufferSize(u.uResolution.value)
    u.uWaterColor.value.set(settings.waterColor)
    u.uDeepColor.value.set(settings.deepColor)
    u.uClarity.value = settings.clarity
    u.uReflect.value = settings.reflection
    u.uWave.value = settings.wave
    u.uSunDir.value.copy(settings.sunDir)
  })

  const onMove = (e) => {
    const { x, z } = e.point
    if (blockSdf(x, z) > -0.02 || heightAt(x, z) > WATER_LEVEL - 0.005) return
    const t = shared.uTime.value
    const l = last.current
    const d = Math.hypot(x - l.x, z - l.z)
    if (d < 0.05 && t - l.t < 0.25) return
    const speed = Math.min(1, d / Math.max(t - l.t, 0.016) / 6)
    addRipple(x, z, 0.35 + speed * 0.65)
    Object.assign(l, { x, z, t })
  }

  return <primitive object={water} onPointerMove={onMove} />
}

// ---------------- 树脂壁：只围水面以下，顶面就是水面 ----------------
function resinWallGeometry() {
  const pts = []
  const seg = 18
  const corners = [
    [halfW - radius, halfD - radius, 0],
    [-(halfW - radius), halfD - radius, Math.PI / 2],
    [-(halfW - radius), -(halfD - radius), Math.PI],
    [halfW - radius, -(halfD - radius), Math.PI * 1.5],
  ]
  for (const [cx, cz, a0] of corners) {
    for (let i = 0; i <= seg; i++) {
      const a = a0 + (i / seg) * (Math.PI / 2)
      pts.push([cx + Math.cos(a) * radius, cz + Math.sin(a) * radius, Math.cos(a), Math.sin(a)])
    }
  }
  const rows = [
    [1, 0, 1],
    [0.06, 0, 1],
    [0.025, 0.006, 0.8],
    [0.006, 0.02, 0.45],
    [0, 0.045, 0],
  ]
  const Hh = WATER_LEVEL - bottom
  const pos = []
  const nrm = []
  const idx = []
  pts.forEach(([x, z, nx, nz]) => {
    for (const [ty, inward, side] of rows) {
      pos.push(x - nx * inward, bottom + ty * Hh, z - nz * inward)
      const n = new THREE.Vector3(nx * side, side - 1, nz * side).normalize()
      nrm.push(n.x, n.y, n.z)
    }
  })
  const R = rows.length
  for (let i = 0; i < pts.length; i++) {
    const j = (i + 1) % pts.length
    for (let r = 0; r < R - 1; r++) {
      const a = i * R + r
      const b = j * R + r
      idx.push(a, b, a + 1, b, b + 1, a + 1)
    }
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3))
  g.setIndex(idx)
  return g
}

function Resin({ refractTex, samples }) {
  const ref = useRef()
  useTag(ref, 'refraction')
  const geometry = useMemo(resinWallGeometry, [])
  const baseGeo = useMemo(() => {
    const s = new THREE.Shape()
    const w = halfW + 0.02
    const d = halfD + 0.02
    const r = radius + 0.02
    s.moveTo(-w + r, -d)
    s.lineTo(w - r, -d)
    s.absarc(w - r, -d + r, r, -Math.PI / 2, 0)
    s.lineTo(w, d - r)
    s.absarc(w - r, d - r, r, 0, Math.PI / 2)
    s.lineTo(-w + r, d)
    s.absarc(-w + r, d - r, r, Math.PI / 2, Math.PI)
    s.lineTo(-w, -d + r)
    s.absarc(-w + r, -d + r, r, Math.PI, Math.PI * 1.5)
    const g = new THREE.ExtrudeGeometry(s, { depth: base, bevelEnabled: true, bevelSize: 0.02, bevelThickness: 0.02, bevelSegments: 3, curveSegments: 16 })
    g.rotateX(Math.PI / 2)
    g.translate(0, bottom, 0)
    return g
  }, [])
  return (
    <group>
      {/* 内壁：从块里往外看时，水体到壁为止是一片深水色，而不是透出块外 */}
      <mesh geometry={geometry} frustumCulled={false} scale={[0.997, 1, 0.997]}>
        <meshBasicMaterial color="#173440" side={THREE.BackSide} />
      </mesh>
      <mesh ref={ref} geometry={geometry} frustumCulled={false} renderOrder={2}>
        <MeshTransmissionMaterial
          buffer={refractTex}
          samples={samples}
          transmission={1}
          thickness={0.16}
          roughness={0.015}
          ior={1.22}
          chromaticAberration={0.012}
          anisotropicBlur={0.015}
          distortion={0.04}
          distortionScale={0.6}
          temporalDistortion={0}
          clearcoat={1}
          clearcoatRoughness={0.03}
          envMapIntensity={0.55}
          color="#ffffff"
          attenuationColor={PALETTE.resinTint}
          attenuationDistance={2.6}
        />
      </mesh>
      <mesh geometry={baseGeo} receiveShadow castShadow>
        <meshStandardMaterial color={PALETTE.base} roughness={0.42} metalness={0} />
      </mesh>
    </group>
  )
}

// ---------------- 蓝调时分的灯光 ----------------
function Lights({ settings, shadowSize, preset }) {
  const light = useRef()
  const hemi = useRef()
  const fill = useRef()
  useFrame(() => {
    light.current.position.copy(settings.sunDir).multiplyScalar(14)
    shared.uSunDirW.value.copy(settings.sunDir)
  })
  // 切换场景预设：灯光、天空、雾、深水色
  useEffect(() => {
    light.current.color.set(preset.sun.color)
    light.current.intensity = preset.sun.intensity
    hemi.current.color.set(preset.hemi.sky)
    hemi.current.groundColor.set(preset.hemi.ground)
    hemi.current.intensity = preset.hemi.intensity
    fill.current.color.set(preset.fill.color)
    fill.current.intensity = preset.fill.intensity
    shared.uSunColor.value.set(preset.sun.color)
    shared.uHazeColor.value.set(preset.haze)
    shared.uDeepTint.value.set(preset.deep)
    shared.uSkyHorizon.value.set(preset.sky.horizon)
    shared.uSkyMid.value.set(preset.sky.mid)
    shared.uSkyTop.value.set(preset.sky.top)
    shared.uGlitter.value = preset.glitter
    shared.uSkyRefl.value = preset.skyRefl ?? 1
    shared.uDeepMix.value = preset.deepMix ?? 0.78
    shared.uDeepRange.value = preset.deepRange ?? 1.4
    shared.uVegTint.value.fromArray(preset.vegTint)
    shared.uRockTint.value.fromArray(preset.rockTint)
  }, [preset])
  return (
    <>
      <hemisphereLight ref={hemi} args={[PALETTE.skyLight, PALETTE.groundLight, 0.8]} />
      <directionalLight
        ref={light}
        color={PALETTE.sun}
        intensity={3.2}
        castShadow
        shadow-mapSize={[shadowSize, shadowSize]}
        shadow-bias={-0.0004}
        shadow-normalBias={0.02}
        shadow-camera-left={-5.5}
        shadow-camera-right={5.5}
        shadow-camera-top={5.5}
        shadow-camera-bottom={-5.5}
        shadow-camera-near={1}
        shadow-camera-far={30}
      />
      <directionalLight ref={fill} color="#8291c9" intensity={0.4} position={[4, 5, 8]} />
      <Environment resolution={256} frames={1} environmentIntensity={0.5}>
        <color attach="background" args={['#cdb0b0']} />
        <Lightformer form="rect" intensity={2.4} color="#ffc48a" position={[-6, 2.5, -6]} scale={[9, 2.5, 1]} target={[0, 0, 0]} />
        <Lightformer form="rect" intensity={0.9} color="#e8b8c4" position={[-7.5, 5, 3]} scale={[5, 3, 1]} target={[0, 0, 0]} />
        <Lightformer form="rect" intensity={0.6} color="#9aa6d8" position={[6, 6, 6]} scale={[5, 3, 1]} target={[0, 0, 0]} />
        <Lightformer form="ring" intensity={1.0} color="#ffffff" position={[0, 9, 0]} scale={4} target={[0, 0, 0]} />
      </Environment>
    </>
  )
}

function Clock() {
  useFrame((_, dt) => {
    shared.uTime.value += Math.min(dt, 0.05)
  }, -4)
  return null
}

// 默认视角：从块外正面偏右看，构图对应参考图——江在前，竹筏居中，峰丛在后，峭壁在右
function DefaultView() {
  const { camera, size } = useThree()
  useEffect(() => {
    const aspect = size.width / size.height
    const dist = aspect < 0.8 ? 34 : aspect < 1.2 ? 25 : 19.5
    camera.position.set(Math.sin(0.32) * Math.cos(0.5), Math.sin(0.5), Math.cos(0.32) * Math.cos(0.5)).multiplyScalar(dist).add(new THREE.Vector3(0, 0.4, 0))
    camera.lookAt(0, 0.4, 0)
  }, [])
  return null
}

// 开发用：?follow 时镜头贴近跟拍竹筏，?follow=side 从侧面
const FOLLOW = new URLSearchParams(location.search).get('follow')
function FollowCam() {
  const { camera, controls } = useThree()
  useFrame(() => {
    if (FOLLOW === null) return
    const p = raftState.pos
    const h = raftState.heading + (FOLLOW === 'side' ? Math.PI / 2 : Math.PI * 0.75)
    camera.position.set(p.x + Math.cos(h) * 2.6, 1.1, p.z + Math.sin(h) * 2.6)
    camera.lookAt(p.x, 0.2, p.z)
    if (controls) controls.enabled = false
  }, -1)
  return null
}

// 开发时把场景挂到 window 上，方便在控制台里查问题
function DevHook() {
  const state = useThree()
  useEffect(() => {
    if (import.meta.env.DEV) window.__r3f = state
  }, [state])
  return null
}

function Haze({ amount }) {
  useFrame(() => {
    shared.uHaze.value = amount
  })
  return null
}

export function Scene({ settings, quality, preset }) {
  const refractTex = useRefraction(quality.refract)
  const heightNoKarst = useMemo(() => buildHeightTexture(256, false), [])
  const heightWithKarst = useMemo(() => buildHeightTexture(256, true), [])
  const karst = useKarst(quality.foliage / 9000)
  const heightTex = karst ? heightWithKarst : heightNoKarst
  const calm = useRef(0)
  const contact = useRef()
  const mist = useRef()
  useTag(contact, 'refraction')
  useTag(mist, 'refraction')

  return (
    <>
      <color attach="background" args={[PALETTE.background]} />
      <Clock />
      <DefaultView />
      <MistStirrer />
      <DevHook />
      <FollowCam />
      <Haze amount={settings.haze} />
      <Lights settings={settings} shadowSize={quality.shadow} preset={preset} />
      <Terrain res={quality.terrainRes} />
      {karst ? <Karst karst={karst} /> : null}
      <Foliage count={quality.foliage} extra={karst ? karst.spots : NO_SPOTS} />
      <Fish />
      <Plants density={quality.foliage / 9000} />
      <Bamboo clumps={quality.bamboo} />
      <Raft />
      <Water refractTex={refractTex} heightTex={heightTex} settings={settings} reflectSize={quality.reflect} />
      <Resin refractTex={refractTex} samples={quality.samples} />
      <group ref={contact}>
        <ContactShadows
          position={[0, bottom - base - 0.025, 0]}
          scale={16}
          blur={2.6}
          far={6}
          opacity={0.42}
          color="#6a5866"
          resolution={512}
          frames={1}
        />
      </group>
      <OrbitControls
        makeDefault
        target={[0, 0.4, 0]}
        enablePan={false}
        enableDamping
        dampingFactor={0.08}
        rotateSpeed={0.55 * settings.rotateSpeed}
        minDistance={11}
        maxDistance={40}
        minPolarAngle={0.2}
        maxPolarAngle={1.42}
      />
      <Effects quality={quality} dof={settings.dof} grade={preset.grade} preset={preset} mist={settings.mist} />
    </>
  )
}
