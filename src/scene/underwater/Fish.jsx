import { useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { ripples, shared } from '../../world/shared'
import { bedAt, waterRoom } from '../../world/bed'
import { noise2, rng } from '../../world/noise'
import { BLOCK } from '../../world/config'
import { buildFishGeometry, SPECIES } from './species'

/*
 * 每条鱼自己决定往哪游（不是沿固定路线）：
 *   漫游 + 同种聚群（靠拢/对齐/避让）+ 偏好水层 + 前方避障（壁、江底、峰脚、水面）
 *   + 被划水惊动时四散，再按各自的转向能力平滑转过去。
 * 转弯时身体侧倾，上下游时抬头低头，游得越快尾巴摆得越急。
 */

function fishMaterial(sp) {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: sp.metal, side: THREE.DoubleSide, envMapIntensity: 0.7 })
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uDeepTint = shared.uDeepTint
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 aSwim;\nvarying float vDepth;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        // 身体波动：波从头往尾传，尾部摆幅最大，头部有一点点反向的摆
        float env = smoothstep(0.35, -0.62, position.x);
        transformed.z += aSwim.y * sin(aSwim.x - position.x * 6.5) * (0.08 + env * env * 1.1);`
      )
      .replace('#include <project_vertex>', '#include <project_vertex>\nvDepth = -(modelMatrix * instanceMatrix * vec4(transformed, 1.0)).y;')
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uDeepTint;\nvarying float vDepth;')
      .replace(
        '#include <opaque_fragment>',
        `outgoingLight = mix(outgoingLight, uDeepTint * 1.5, smoothstep(0.1, 1.4, vDepth) * 0.4);
        #include <opaque_fragment>`
      )
  }
  m.customProgramCacheKey = () => `fish-${sp.key}`
  return m
}

const V = () => new THREE.Vector3()

function spawn(sp, rand, anchor) {
  const [y0, y1] = sp.behavior.depth
  for (let k = 0; k < 400; k++) {
    const x = anchor ? anchor.x + (rand() - 0.5) * 0.5 : (rand() * 2 - 1) * (BLOCK.halfW - 0.4)
    const z = anchor ? anchor.z + (rand() - 0.5) * 0.5 : (rand() * 2 - 1) * (BLOCK.halfD - 0.4)
    const bed = bedAt(x, z)
    let y = y0 + rand() * (y1 - y0)
    if (sp.behavior.bottom) y = bed + sp.behavior.bottom
    if (waterRoom(x, y, z) > 0.08) return new THREE.Vector3(x, y, z)
  }
  return new THREE.Vector3(0, -0.3, 1.5)
}

function useFishState(sp, seed) {
  return useMemo(() => {
    const rand = rng(seed)
    const groups = Array.from({ length: sp.behavior.groups }, () => spawn(sp, rand))
    return Array.from({ length: sp.count }, (_, i) => {
      const g = i % sp.behavior.groups
      const pos = spawn(sp, rand, sp.behavior.school > 0.3 ? groups[g] : null)
      const a = rand() * Math.PI * 2
      return {
        group: g,
        pos,
        dir: new THREE.Vector3(Math.cos(a), 0, Math.sin(a)),
        speed: sp.behavior.cruise,
        len: sp.length[0] + rand() * (sp.length[1] - sp.length[0]),
        seed: rand() * 100,
        phase: rand() * 10,
        roll: 0,
        yaw: a,
        panic: 0,
        burst: 0,
        mode: 'swim',
        modeT: 2 + rand() * 6,
      }
    })
  }, [sp, seed])
}

function School({ sp, seed }) {
  const ref = useRef()
  const fish = useFishState(sp, seed)
  const geometry = useMemo(() => {
    const g = buildFishGeometry(sp)
    g.setAttribute('aSwim', new THREE.InstancedBufferAttribute(new Float32Array(sp.count * 2), 2))
    return g
  }, [sp])
  const material = useMemo(() => fishMaterial(sp), [sp])
  const tmp = useMemo(
    () => ({ d: V(), c: V(), al: V(), sep: V(), g: V(), ahead: V(), w: V(), m: new THREE.Matrix4(), q: new THREE.Quaternion(), e: new THREE.Euler(0, 0, 0, 'YZX'), s: V() }),
    []
  )
  const B = sp.behavior

  useFrame((_, rawDt) => {
    const dt = Math.min(rawDt, 0.05)
    const t = shared.uTime.value
    const mesh = ref.current
    const swim = geometry.attributes.aSwim

    for (let i = 0; i < fish.length; i++) {
      const f = fish[i]
      const d = tmp.d.copy(f.dir)

      // ---- 行为模式：游 / 悬停（鳜鱼、黄颡）/ 拱食（鲤鱼）/ 突然蹿一下 ----
      f.modeT -= dt
      if (f.modeT <= 0) {
        const r = Math.random()
        if (B.hover && r < B.hover) f.mode = 'hover'
        else if (B.root && r < 0.5) f.mode = 'root'
        else f.mode = 'swim'
        f.modeT = f.mode === 'swim' ? 4 + Math.random() * 8 : 2 + Math.random() * 4
        if (f.mode !== 'swim' && Math.random() < 0.35) f.burst = 0.5 // 鳜鱼悬停完突然一扑
      }
      if (Math.random() < B.dart * dt) f.burst = 0.35

      // ---- 漫游：方向慢慢地、不规则地偏 ----
      const wy = f.yaw + noise2(t * 0.18 * B.wander + f.seed, f.seed) * 1.6
      const wp = noise2(t * 0.12 + f.seed, f.seed + 7) * 0.25
      d.add(tmp.w.set(Math.cos(wy), wp, Math.sin(wy)).multiplyScalar(0.7))

      // ---- 聚群：同种同群的邻居 ----
      if (B.school > 0) {
        tmp.c.set(0, 0, 0)
        tmp.al.set(0, 0, 0)
        tmp.sep.set(0, 0, 0)
        let n = 0
        const R = 0.45
        for (let j = 0; j < fish.length; j++) {
          if (j === i) continue
          const o = fish[j]
          if (o.group !== f.group) continue
          const dx = o.pos.x - f.pos.x
          const dy = o.pos.y - f.pos.y
          const dz = o.pos.z - f.pos.z
          const dist2 = dx * dx + dy * dy + dz * dz
          if (dist2 > R * R) continue
          n++
          tmp.c.add(o.pos)
          tmp.al.add(o.dir)
          const minD = f.len * 1.6
          if (dist2 < minD * minD) tmp.sep.add(tmp.g.set(-dx, -dy, -dz).divideScalar(Math.max(dist2, 1e-4)).multiplyScalar(minD * 0.6))
        }
        if (n > 0) {
          tmp.c.divideScalar(n).sub(f.pos).multiplyScalar(2.2 * B.school)
          tmp.al.divideScalar(n).multiplyScalar(1.2 * B.school)
          d.add(tmp.c).add(tmp.al).add(tmp.sep.multiplyScalar(1.5))
        }
      }

      // ---- 水层偏好 / 贴底 ----
      const bed = bedAt(f.pos.x, f.pos.z)
      if (B.bottom) {
        d.y += (bed + B.bottom + f.len * 0.2 - f.pos.y) * 5
      } else {
        const [y0, y1] = B.depth
        if (f.pos.y < y0) d.y += (y0 - f.pos.y) * 5
        if (f.pos.y > y1) d.y -= (f.pos.y - y1) * 5
      }

      // ---- 前方避障：看前面一点的位置，离边界太近就沿梯度往开阔水域拐 ----
      const look = 0.12 + f.speed * 0.6 + f.len
      tmp.ahead.copy(f.pos).addScaledVector(f.dir, look)
      const clear = f.len * 0.4
      const room = waterRoom(tmp.ahead.x, tmp.ahead.y, tmp.ahead.z, clear)
      if (room < 0.15) {
        const e = 0.04
        const ax = tmp.ahead.x
        const ay = tmp.ahead.y
        const az = tmp.ahead.z
        tmp.g.set(
          waterRoom(ax + e, ay, az, clear) - waterRoom(ax - e, ay, az, clear),
          waterRoom(ax, ay + e, az, clear) - waterRoom(ax, ay - e, az, clear),
          waterRoom(ax, ay, az + e, clear) - waterRoom(ax, ay, az - e, clear)
        )
        if (tmp.g.lengthSq() > 1e-8) d.addScaledVector(tmp.g.normalize(), ((0.15 - room) / 0.15) * 6)
      }

      // ---- 被划水惊动：附近刚起的涟漪 ----
      for (const r of ripples) {
        const age = t - r.z
        if (r.w <= 0 || age < 0 || age > 0.5) continue
        const dx = f.pos.x - r.x
        const dz = f.pos.z - r.y
        const dist = Math.hypot(dx, dz)
        const reach = 0.5 + 0.4 * r.w
        if (dist < reach && f.pos.y > -0.8) {
          d.add(tmp.g.set(dx / (dist + 1e-3), -0.4, dz / (dist + 1e-3)).multiplyScalar(5 * (1 - dist / reach)))
          f.panic = 1
        }
      }

      // ---- 速度 ----
      let target = B.cruise * (0.75 + 0.5 * (noise2(t * 0.2 + f.seed, 3.3) * 0.5 + 0.5))
      if (f.mode === 'hover') target = B.cruise * 0.08
      if (f.mode === 'root') target = B.cruise * 0.15
      if (f.burst > 0 || f.panic > 0.2) target = B.burst
      f.burst = Math.max(0, f.burst - dt)
      f.panic = Math.max(0, f.panic - dt * 0.8)
      f.speed += (target - f.speed) * (1 - Math.exp(-(target > f.speed ? 6 : 1.5) * dt))

      // ---- 转向：按转向能力平滑转过去，不让鱼竖起来 ----
      d.normalize()
      d.y = THREE.MathUtils.clamp(d.y, -0.45, 0.45)
      d.normalize()
      const turn = B.turn * (1 + f.panic * 1.5) * dt
      const prevYaw = f.yaw
      f.dir.lerp(d, Math.min(1, turn)).normalize()

      // ---- 移动 + 兜底：真要穿出水域就退回去掉头 ----
      const step = f.speed * dt
      const nx = f.pos.x + f.dir.x * step
      const ny = f.pos.y + f.dir.y * step
      const nz = f.pos.z + f.dir.z * step
      if (waterRoom(nx, ny, nz, f.len * 0.25) > -0.01) f.pos.set(nx, ny, nz)
      else f.dir.multiplyScalar(-1).setY(0).normalize()

      f.yaw = Math.atan2(f.dir.z, f.dir.x)
      let yawRate = f.yaw - prevYaw
      yawRate = Math.atan2(Math.sin(yawRate), Math.cos(yawRate)) / Math.max(dt, 1e-3)
      f.roll += (THREE.MathUtils.clamp(-yawRate * 0.12, -0.6, 0.6) - f.roll) * (1 - Math.exp(-5 * dt))
      let pitch = Math.asin(THREE.MathUtils.clamp(f.dir.y, -1, 1))
      if (f.mode === 'root') pitch -= 0.35 // 鲤鱼低头拱江底

      // ---- 摆尾：频率跟着每秒游过几个体长走 ----
      const bodyLens = f.speed / f.len
      f.phase += dt * Math.PI * 2 * (1.1 + 1.25 * bodyLens)
      swim.setXY(i, f.phase, 0.045 + 0.06 * Math.min(1, bodyLens / 4))

      tmp.e.set(f.roll, -f.yaw, pitch, 'YZX')
      tmp.q.setFromEuler(tmp.e)
      tmp.m.compose(f.pos, tmp.q, tmp.s.setScalar(f.len))
      mesh.setMatrixAt(i, tmp.m)
    }
    mesh.instanceMatrix.needsUpdate = true
    swim.needsUpdate = true
  })

  return <instancedMesh ref={ref} args={[geometry, material, sp.count]} castShadow frustumCulled={false} />
}

export function Fish() {
  return (
    <group>
      {SPECIES.map((sp, i) => (
        <School key={sp.key} sp={sp} seed={101 + i * 17} />
      ))}
    </group>
  )
}
