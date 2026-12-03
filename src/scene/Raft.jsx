import { useLayoutEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { WATER_LEVEL } from '../world/config'
import { addRipple, rafts, shared } from '../world/shared'
import { patchSurface } from '../world/shaders'
import { heroOnPlane } from '../world/hero'
import photo from '../world/photo.json'

/*
 * 参考图里那只竹筏：部件比例按照片像素反推，放进块里放大 SCALE 倍。
 * 老翁两种状态自然切换：
 *   垂钓 —— 坐在小凳上，竹竿伸出筏外，浮漂在水面轻轻点，偶尔提一下竿
 *   撑篙 —— 站起来，长篙插进筏尾水里往后撑，竹筏一冲一冲往前走，再把篙提起来换下一篙
 */
const SCALE = 3.4
const Y = new THREE.Vector3(0, 1, 0)

// ---------- 从照片换算出的筏子尺寸（局部坐标：x 朝筏头，z 朝右舷） ----------
function useLayout() {
  return useMemo(() => {
    const R = photo.raft
    const L = new THREE.Vector3(...R.left)
    const Rr = new THREE.Vector3(...R.right)
    const axis = new THREE.Vector3().subVectors(Rr, L).setY(0)
    const length = axis.length()
    axis.normalize()
    const heading = Math.atan2(axis.z, axis.x)
    const center = L.clone().lerp(Rr, 0.5)
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(new THREE.Vector3(-axis.z, 0, axis.x), L)
    const P = (u, v) => heroOnPlane(u, v, plane)
    const local = (p) => new THREE.Vector3(p.x - center.x, p.y, p.z - center.z).applyAxisAngle(Y, heading)
    const px = P(262, 240).distanceTo(P(263, 240))
    const feet = local(P(...R.anglerFeet))
    const top = local(P(...R.anglerTop))
    return {
      length,
      width: px * 9,
      px,
      deck: 0.009,
      startHeading: heading,
      start: center,
      lantern: local(P(...R.lanternImg)),
      lanternTop: local(P(206, 230)),
      lanternArm: local(P(195.5, 231.5)),
      lanternBase: new THREE.Vector3(local(P(207, 256)).x, 0.009, 0),
      cormorants: R.cormorants.map(([u, v]) => local(P(u, v)).setY(0.009).setZ(0)),
      perched: local(P(...R.perched)),
      basketX: local(P(278, 246)).x,
      handle: [[271, 243], [274, 231], [279.5, 226.5], [285, 231], [287.5, 243]].map(([u, v]) => local(P(u, v))),
      net: [[281, 226.5], [319, 245.5], [287, 245]].map(([u, v]) => local(P(u, v))),
      angler: { x: feet.x, height: top.y - 0.009 },
    }
  }, [])
}

const Mat = ({ color, roughness = 0.8, ...p }) => <meshStandardMaterial color={color} roughness={roughness} metalness={0} {...p} />

/** 一根两端可动的杆：每帧把圆柱摆到 a→b */
function useStick() {
  const ref = useRef()
  const tmp = useMemo(() => ({ d: new THREE.Vector3(), q: new THREE.Quaternion() }), [])
  const set = (a, b) => {
    const m = ref.current
    if (!m) return
    tmp.d.subVectors(b, a)
    const len = tmp.d.length() || 1e-4
    m.position.addVectors(a, b).multiplyScalar(0.5)
    m.quaternion.setFromUnitVectors(Y, tmp.d.multiplyScalar(1 / len))
    m.scale.set(1, len, 1)
  }
  return [ref, set]
}

function Stick({ stick, r, color }) {
  return (
    <mesh ref={stick[0]} castShadow>
      <cylinderGeometry args={[r, r, 1, 6]} />
      <Mat color={color} />
    </mesh>
  )
}

function Cormorant({ position, yaw = 0, s }) {
  const head = useRef()
  const seed = useMemo(() => Math.random() * 10, [])
  useFrame(() => {
    const t = shared.uTime.value + seed
    // 鸬鹚时不时转头、伸脖子
    head.current.rotation.y = Math.sin(t * 0.37) * 0.6 * (Math.sin(t * 0.11) > 0.3 ? 1 : 0.2)
    head.current.position.y = 0.03 + 0.003 * Math.max(0, Math.sin(t * 0.9))
  })
  return (
    <group position={position} rotation={[0, yaw, 0]} scale={s}>
      <mesh position={[0, 0.016, 0]} scale={[1.3, 0.85, 0.8]} castShadow>
        <sphereGeometry args={[0.012, 10, 8]} />
        <Mat color="#1a1c1f" roughness={0.45} />
      </mesh>
      <group ref={head} position={[0.006, 0.03, 0]}>
        <mesh rotation={[0, 0, -0.2]} castShadow>
          <cylinderGeometry args={[0.0035, 0.004, 0.022, 6]} />
          <Mat color="#1a1c1f" roughness={0.45} />
        </mesh>
        <mesh position={[0.003, 0.012, 0]} castShadow>
          <sphereGeometry args={[0.0055, 8, 6]} />
          <Mat color="#1a1c1f" roughness={0.45} />
        </mesh>
        <mesh position={[0.011, 0.011, 0]} rotation={[0, 0, -Math.PI / 2]}>
          <coneGeometry args={[0.0022, 0.012, 5]} />
          <Mat color="#e0a83c" />
        </mesh>
      </group>
    </group>
  )
}

// ---------- 航线：在江面前半部绕一个不规则的圈 ----------
function route(s) {
  return new THREE.Vector3(1.25 * Math.sin(s) + 0.15 * Math.sin(2.3 * s + 1), 0, 1.1 + 0.85 * Math.cos(s) + 0.12 * Math.sin(1.7 * s))
}
function closestOnRoute(p) {
  let best = 0
  let bd = Infinity
  for (let i = 0; i < 720; i++) {
    const s = (i / 720) * Math.PI * 2
    const d = route(s).distanceToSquared(p)
    if (d < bd) {
      bd = d
      best = s
    }
  }
  return best
}

const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}
const damp = (a, b, k, dt) => a + (b - a) * (1 - Math.exp(-k * dt))

/** 竹筏当前的位置和朝向，给跟拍镜头用 */
export const raftState = { pos: new THREE.Vector3(), heading: 0, mode: 'fish' }

export function Raft() {
  const lay = useLayout()
  const root = useRef()
  const body = useRef()
  const torso = useRef()
  const legs = useRef()
  const shins = useRef()
  const lantern = useRef()
  const float = useRef()
  const restingRod = useRef()
  const restingPole = useRef()

  const armL = useStick()
  const armR = useStick()
  const rod = useStick()
  const line = useStick()
  const pole = useStick()

  useLayoutEffect(() => {
    root.current.traverse((o) => {
      if (o.isMesh && o.material?.isMeshStandardMaterial && !o.material.userData.patched) {
        patchSurface(o.material, shared)
        o.material.userData.patched = true
      }
    })
  }, [])

  const H = lay.angler.height
  const ax = lay.angler.x
  const side = 1 // 钓竿和篙都在右舷

  const st = useRef({
    mode: 'fish',
    timer: 14,
    blend: 0, // 0 = 垂钓姿势，1 = 撑篙姿势
    s: closestOnRoute(lay.start),
    pos: lay.start.clone(),
    heading: lay.startHeading,
    speed: 0,
    stroke: 0,
    planted: false,
    bite: 0,
    nextBite: 6,
  })

  const v = useMemo(
    () => ({
      shoulderL: new THREE.Vector3(),
      shoulderR: new THREE.Vector3(),
      handL: new THREE.Vector3(),
      handR: new THREE.Vector3(),
      a: new THREE.Vector3(),
      b: new THREE.Vector3(),
      tip: new THREE.Vector3(),
      floatLocal: new THREE.Vector3(),
      world: new THREE.Vector3(),
    }),
    []
  )

  useFrame((_, rawDt) => {
    const dt = Math.min(rawDt, 0.05)
    const t = shared.uTime.value
    const S = st.current

    // ---- 状态切换：钓一会儿，撑一会儿 ----
    S.timer -= dt
    if (S.timer <= 0) {
      S.mode = S.mode === 'fish' ? 'pole' : 'fish'
      S.timer = S.mode === 'fish' ? 16 + Math.random() * 12 : 12 + Math.random() * 8
      S.stroke = 0
    }
    S.blend = damp(S.blend, S.mode === 'pole' ? 1 : 0, 1.6, dt)
    const poling = smooth(0.6, 0.95, S.blend)
    const fishing = 1 - smooth(0.05, 0.4, S.blend)

    // ---- 撑篙节奏：插下去 → 往后撑 → 提起来往前送 ----
    let push = 0
    let phase = 0
    if (S.mode === 'pole' && S.blend > 0.9) {
      S.stroke += dt / 3.4
      phase = S.stroke % 1
      push = phase < 0.55 ? Math.sin((phase / 0.55) * Math.PI) : 0
      const planted = phase > 0.04 && phase < 0.55
      if (planted && !S.planted) {
        root.current.localToWorld(v.world.set(-lay.length * 0.32, 0, side * lay.width * 2.2))
        addRipple(v.world.x, v.world.z, 0.8)
      }
      S.planted = planted
    } else {
      S.planted = false
    }

    // ---- 竹筏沿航线走：撑一篙冲一下，不撑就慢慢停住、随水漂 ----
    const target = S.mode === 'pole' ? 0.05 + 0.11 * push : 0.004
    S.speed = damp(S.speed, target, S.mode === 'pole' ? 2.2 : 0.35, dt)
    const p0 = route(S.s)
    const p1 = route(S.s + 0.001)
    const ds = (S.speed * dt) / (p1.distanceTo(p0) / 0.001)
    S.s += ds
    const goal = route(S.s)
    S.pos.x = damp(S.pos.x, goal.x, 3, dt)
    S.pos.z = damp(S.pos.z, goal.z, 3, dt)
    const tan = route(S.s + 0.02).sub(route(S.s))
    let want = Math.atan2(tan.z, tan.x)
    if (S.mode === 'fish') want = S.heading + Math.sin(t * 0.05) * 0.002
    let diff = Math.atan2(Math.sin(want - S.heading), Math.cos(want - S.heading))
    S.heading += diff * (1 - Math.exp(-0.8 * dt))

    const r = root.current
    r.position.set(S.pos.x, WATER_LEVEL + 0.004 * Math.sin(t * 1.3) - 0.003 * push, S.pos.z)
    r.rotation.set(0, -S.heading, 0)
    r.rotateX(0.012 * Math.sin(t * 0.9))
    r.rotateZ(0.008 * Math.sin(t * 1.1) - 0.02 * push)
    rafts[0].set(S.pos.x, S.pos.z, S.heading, Math.min(1, S.speed * 9))
    raftState.pos.copy(S.pos)
    raftState.heading = S.heading
    raftState.mode = S.mode

    // ---- 人：坐着钓 ↔ 站着撑 ----
    const sit = fishing
    const hip = H * (0.48 - 0.2 * sit)
    body.current.position.set(ax, lay.deck + hip, 0)
    const lean = sit * 0.12 + poling * (0.08 + 0.32 * push)
    torso.current.rotation.set(sit * 0.05 * Math.sin(t * 0.4), 0, -lean)
    // 钓鱼时侧过身面朝钓竿那一舷，撑篙时面朝筏头
    body.current.rotation.y = -1.3 * sit
    legs.current.rotation.z = -sit * 1.45
    shins.current.scale.y = Math.max(0.001, sit)
    shins.current.visible = sit > 0.05

    // 肩膀（局部坐标）
    torso.current.updateWorldMatrix(true, false)
    const toLocal = (out, x, y, z) => {
      out.set(x, y, z)
      torso.current.localToWorld(out)
      return r.worldToLocal(out)
    }
    toLocal(v.shoulderL, 0, H * 0.3, -H * 0.12)
    toLocal(v.shoulderR, 0, H * 0.3, H * 0.12)

    // 钓竿：从手里斜伸出右舷，竿梢一点一点；鱼咬钩时往上一提
    S.nextBite -= dt * fishing
    if (S.nextBite < 0) {
      S.bite = 1
      S.nextBite = 7 + Math.random() * 9
      root.current.localToWorld(v.world.copy(v.floatLocal))
      addRipple(v.world.x, v.world.z, 0.6)
    }
    S.bite = Math.max(0, S.bite - dt * 0.9)
    const lift = Math.sin(Math.min(1, 1 - S.bite) * Math.PI) * (S.bite > 0 ? 1 : 0)
    const hands = new THREE.Vector3(ax + H * 0.04, lay.deck + H * (0.4 + 0.12 * lift), H * 0.26)
    const rodLen = H * 2.6
    const rodDir = new THREE.Vector3(0.3, 0.42 + 0.35 * lift + 0.04 * Math.sin(t * 1.7), 1).normalize()
    v.tip.copy(hands).addScaledVector(rodDir, rodLen)
    v.floatLocal.set(v.tip.x + 0.01, WATER_LEVEL + 0.002 + 0.003 * Math.sin(t * 2.1) + (lift > 0.1 ? 0.02 * lift : 0), v.tip.z + 0.05)

    // 篙：撑的时候插在筏尾右舷外的水里，手沿着篙往上推
    const poleLen = H * 3.6
    const plantPt = new THREE.Vector3(-lay.length * (0.18 + 0.26 * phase * (phase < 0.55 ? 1 : 0)), -0.25, side * lay.width * 2.2)
    let poleA
    let poleB
    if (phase < 0.55 && S.mode === 'pole') {
      // 篙底插在水下，篙身靠在手上
      const handPt = new THREE.Vector3(ax + H * (0.05 - 0.25 * (phase / 0.55)), lay.deck + H * 0.62, side * H * 0.18)
      const dir = handPt.clone().sub(plantPt).normalize()
      poleA = plantPt
      poleB = plantPt.clone().addScaledVector(dir, poleLen)
      v.handR.copy(handPt)
      v.handL.copy(handPt).addScaledVector(dir, H * 0.28)
    } else {
      // 提篙：篙身抬高往前送，准备下一篙
      const k = S.mode === 'pole' ? (phase - 0.55) / 0.45 : 0
      const handPt = new THREE.Vector3(ax + H * (-0.2 + 0.3 * k), lay.deck + H * (0.7 + 0.1 * Math.sin(k * Math.PI)), side * H * 0.18)
      const dir = new THREE.Vector3(0.25 - 0.45 * k, 0.75, 0.15).normalize()
      poleA = handPt.clone().addScaledVector(dir, -poleLen * 0.35)
      poleB = handPt.clone().addScaledVector(dir, poleLen * 0.65)
      v.handR.copy(handPt)
      v.handL.copy(handPt).addScaledVector(dir, H * 0.28)
    }

    // 两种姿势之间平滑过渡手的位置
    const handsFishL = hands.clone().add(new THREE.Vector3(-H * 0.07, -H * 0.04, -H * 0.05))
    v.handL.lerpVectors(handsFishL, v.handL, poling)
    v.handR.lerpVectors(hands, v.handR, poling)
    armL[1](v.shoulderL, v.handL)
    armR[1](v.shoulderR, v.handR)

    // 拿在手里的才显示，另一样平放在甲板上
    const holdingRod = S.blend < 0.5
    rod[0].current.visible = holdingRod
    line[0].current.visible = holdingRod
    float.current.visible = holdingRod
    restingRod.current.visible = !holdingRod
    pole[0].current.visible = !holdingRod
    restingPole.current.visible = holdingRod
    if (holdingRod) {
      rod[1](hands, v.tip)
      line[1](v.tip, v.floatLocal)
      float.current.position.copy(v.floatLocal)
    } else {
      pole[1](poleA, poleB)
    }

    // 马灯忽明忽暗
    if (lantern.current) lantern.current.intensity = 0.05 + 0.008 * Math.sin(t * 7.3) * Math.sin(t * 3.1)
  })

  const poles = 7
  const w = lay.width
  const handleGeo = useMemo(() => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(lay.handle), 20, lay.px * 0.6, 4), [lay])
  const netGeo = useMemo(() => {
    const g = new THREE.BufferGeometry().setFromPoints(lay.net)
    g.computeVertexNormals()
    return g
  }, [lay])
  const basketR = lay.px * 8.8
  const basketH = lay.px * 10
  const px = lay.px

  return (
    <group>
      <group ref={root} scale={SCALE}>
        {/* 竹筏：七根竹子并排，三道横档 */}
        {Array.from({ length: poles }, (_, i) => (
          <mesh key={i} position={[0, lay.deck * 0.45, (i - (poles - 1) / 2) * (w / poles)]} rotation={[0, 0, Math.PI / 2]} castShadow receiveShadow>
            <cylinderGeometry args={[w / poles / 2, w / poles / 2, lay.length, 6]} />
            <Mat color={i % 2 ? '#8a7656' : '#76654a'} roughness={0.55} />
          </mesh>
        ))}
        {[-0.4, 0, 0.4].map((f) => (
          <mesh key={f} position={[f * lay.length, lay.deck, 0]} castShadow>
            <boxGeometry args={[px * 1.2, px * 0.8, w * 1.05]} />
            <Mat color="#4e3d2c" />
          </mesh>
        ))}

        {/* 筏头挑着的马灯 */}
        <StickStatic a={lay.lanternBase} b={lay.lanternTop} r={px * 0.6} />
        <StickStatic a={lay.lanternTop} b={lay.lanternArm} r={px * 0.5} />
        <StickStatic a={lay.lanternArm} b={lay.lantern.clone().setY(lay.lantern.y + px * 3)} r={px * 0.3} />
        <mesh position={[lay.lantern.x, lay.lantern.y, 0]}>
          <sphereGeometry args={[px * 3.2, 12, 10]} />
          <meshStandardMaterial color="#fff3d6" emissive="#ffb44f" emissiveIntensity={7} toneMapped={false} />
        </mesh>
        <pointLight ref={lantern} position={[lay.lantern.x, lay.lantern.y, 0]} color="#ffae55" intensity={0.05} distance={0.5} decay={2} />

        {/* 鸬鹚 */}
        {lay.cormorants.map((p, i) => (
          <Cormorant key={i} position={p.clone().setZ(i ? -w * 0.25 : w * 0.25)} yaw={Math.PI + (i ? 0.3 : -0.2)} s={(px * 10) / 0.045} />
        ))}
        <Cormorant position={lay.perched.clone().setZ(0).setY(lay.handle[2].y)} yaw={0.4} s={(px * 10) / 0.045} />

        {/* 鱼篓、提梁、抄网 */}
        <mesh position={[lay.basketX, lay.deck + basketH / 2, 0]} castShadow>
          <cylinderGeometry args={[basketR, basketR * 0.82, basketH, 14]} />
          <Mat color="#4a3b2a" />
        </mesh>
        <mesh geometry={handleGeo} position={[0, 0, 0]} castShadow>
          <Mat color="#5a4632" />
        </mesh>
        <StickStatic a={lay.net[0]} b={lay.net[1]} r={px * 0.45} />
        <StickStatic a={lay.net[2]} b={lay.net[1]} r={px * 0.45} />
        <mesh geometry={netGeo}>
          <Mat color="#6d7682" transparent opacity={0.35} side={THREE.DoubleSide} depthWrite={false} />
        </mesh>

        {/* 小板凳 */}
        <mesh position={[ax - H * 0.02, lay.deck + H * 0.13, 0]} castShadow>
          <boxGeometry args={[H * 0.22, H * 0.26, H * 0.2]} />
          <Mat color="#4e3d2c" />
        </mesh>

        {/* 老翁 */}
        <group ref={body}>
          {/* 腿：坐下时大腿往前折 */}
          <group ref={legs}>
            {[-1, 1].map((s) => (
              <mesh key={s} position={[0, -H * 0.22, s * px * 1.7]} castShadow>
                <capsuleGeometry args={[px * 1.6, H * 0.3, 4, 6]} />
                <Mat color="#1f2630" />
              </mesh>
            ))}
          </group>
          {/* 坐下时垂下来的小腿 */}
          <group ref={shins} position={[H * 0.3, 0, 0]}>
            {[-1, 1].map((s) => (
              <mesh key={s} position={[0, -H * 0.15, s * px * 1.8]} castShadow>
                <capsuleGeometry args={[px * 1.4, H * 0.2, 4, 6]} />
                <Mat color="#1f2630" />
              </mesh>
            ))}
          </group>
          <group ref={torso}>
            <mesh position={[0, H * 0.14, 0]} scale={[1, 1, 0.8]} castShadow>
              <capsuleGeometry args={[px * 3.6, H * 0.2, 4, 10]} />
              <Mat color="#26303d" />
            </mesh>
            <mesh position={[0, H * 0.36, 0]} castShadow>
              <sphereGeometry args={[px * 2.6, 12, 10]} />
              <Mat color="#b98563" roughness={0.6} />
            </mesh>
            {/* 斗笠 */}
            <mesh position={[0, H * 0.45, 0]} castShadow>
              <coneGeometry args={[px * 10.5, px * 4.5, 24]} />
              <Mat color="#c9a86a" roughness={0.75} />
            </mesh>
          </group>
        </group>
        <Stick stick={armL} r={px * 1.1} color="#26303d" />
        <Stick stick={armR} r={px * 1.1} color="#26303d" />

        {/* 拿在手里的：钓竿 + 鱼线 + 浮漂，或者长篙 */}
        <Stick stick={rod} r={px * 0.45} color="#6f5a3a" />
        <Stick stick={line} r={px * 0.08} color="#e8eef5" />
        <mesh ref={float}>
          <sphereGeometry args={[px * 0.9, 8, 6]} />
          <meshStandardMaterial color="#ff4a2a" emissive="#ff4a2a" emissiveIntensity={0.6} />
        </mesh>
        <Stick stick={pole} r={px * 0.75} color="#7a6a4a" />

        {/* 放下的那一样平放在甲板上 */}
        <group ref={restingRod}>
          <StickStatic a={new THREE.Vector3(-lay.length * 0.2, lay.deck * 1.6, -w * 0.32)} b={new THREE.Vector3(lay.length * 0.35, lay.deck * 1.6, -w * 0.32)} r={px * 0.45} color="#6f5a3a" />
        </group>
        <group ref={restingPole}>
          <StickStatic a={new THREE.Vector3(-lay.length * 0.48, lay.deck * 1.8, -w * 0.42)} b={new THREE.Vector3(lay.length * 0.5, lay.deck * 1.8, -w * 0.42)} r={px * 0.75} color="#7a6a4a" />
        </group>
      </group>
    </group>
  )
}

function StickStatic({ a, b, r, color = '#3a3026' }) {
  const { pos, quat, len } = useMemo(() => {
    const d = new THREE.Vector3().subVectors(b, a)
    const len = d.length()
    return {
      pos: new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5),
      quat: new THREE.Quaternion().setFromUnitVectors(Y, d.normalize()),
      len,
    }
  }, [a, b])
  return (
    <mesh position={pos} quaternion={quat} castShadow>
      <cylinderGeometry args={[r, r, len, 5]} />
      <Mat color={color} />
    </mesh>
  )
}
