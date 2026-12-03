import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { MarchingCubes } from 'three/examples/jsm/objects/MarchingCubes.js'
import { BLOCK, WATER_LEVEL } from './config.js'
import { noise3, rng } from './noise.js'

/*
 * 喀斯特峰丛：每座峰是一根独立的「石笋」网格（不是高度场），
 * 竖直的崖壁才有足够的面数去表现竖向溶沟、水痕、岩檐和挂在崖上的灌木。
 *
 * 位置和高度照参考照片里各峰排布：左边双峰大山体，中间一排细高的远峰，
 * 右边临江高峭壁 + 前面一根石笋。
 *   x, z, 高, 底半径, x向拉伸, z向拉伸, 倾斜x, 倾斜z
 */
export const PEAKS = [
  // 左：照片里最大的那组双峰
  [-2.2, -2.55, 2.0, 0.5, 1.35, 0.9, 0.08, 0.0],
  [-1.38, -2.65, 2.6, 0.48, 1.1, 0.95, 0.0, -0.05],
  [-0.9, -2.55, 2.1, 0.36, 1.0, 0.9, 0.06, 0.0],
  [-2.75, -2.45, 1.5, 0.26, 1.0, 1.0, -0.05, 0.0],
  [-1.85, -1.95, 1.15, 0.3, 1.1, 0.9, 0.0, 0.04],
  // 中：远处一排细高的峰
  [0.08, -2.9, 1.45, 0.24, 1.0, 1.0, -0.04, 0.0],
  [0.5, -2.95, 1.75, 0.25, 0.95, 1.0, 0.03, 0.0],
  [0.88, -2.85, 1.3, 0.23, 1.0, 1.0, 0.0, 0.0],
  [1.22, -2.95, 1.4, 0.3, 1.2, 0.9, 0.0, 0.0],
  [-0.35, -2.95, 1.2, 0.27, 1.0, 1.0, 0.0, 0.0],
  [1.9, -2.75, 1.85, 0.38, 1.0, 1.0, -0.05, 0.0],
  // 右：临江高峭壁和它前面那根石笋
  [1.25, -1.28, 1.95, 0.26, 0.9, 1.0, -0.05, 0.03],
  [1.62, -1.25, 2.35, 0.34, 1.0, 1.0, 0.0, 0.0],
  [2.15, -1.1, 2.95, 0.52, 1.1, 1.1, -0.06, -0.04],
  [2.72, -1.75, 2.45, 0.5, 1.0, 1.2, 0.0, 0.0],
  [2.8, -2.6, 2.0, 0.42, 1.0, 1.0, 0.0, 0.0],
  [2.85, -0.55, 1.6, 0.36, 0.9, 1.1, 0.04, 0.0],
  // 左岸：照第二张参考图，近处一根很高的峭壁，往后再排几座
  [-2.75, 0.45, 3.1, 0.55, 0.9, 1.25, 0.05, 0.0],
  [-2.85, -0.75, 2.3, 0.45, 1.0, 1.1, 0.0, 0.0],
  [-2.85, 1.75, 1.9, 0.4, 0.9, 1.15, 0.04, 0.0],
  [-2.9, 2.75, 1.2, 0.3, 1.0, 1.0, 0.0, 0.0],
  // 右岸往前：峰脚泡在水里
  [2.95, 0.65, 2.1, 0.36, 0.9, 1.2, -0.05, 0.0],
  [3.0, 1.75, 1.35, 0.28, 1.0, 1.0, 0.0, 0.0],
]

const { halfW, halfD, radius } = BLOCK

function blockSdf(x, z) {
  const qx = Math.abs(x) - (halfW - radius)
  const qz = Math.abs(z) - (halfD - radius)
  return Math.hypot(Math.max(qx, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qz), 0) - radius
}

/** 把底半径收到不会戳出树脂壁 */
function fitted([x, z, H, R, sx, sz, lx, lz]) {
  const room = -blockSdf(x, z) - 0.06
  const reach = 1.3 * Math.max(sx, sz)
  return { x, z, H, R: Math.min(R, room / reach), sx, sz, lx, lz }
}
export const TOWERS = PEAKS.map(fitted)

const BASE_Y = -0.4

/** 半径随高度的轮廓：脚下外扩，崖壁近乎直立，顶上收成圆顶 */
function profile(tt) {
  const t = Math.max(0, tt)
  const body = 1 - 0.42 * t
  const flare = 0.38 * Math.exp(-t * 7)
  const dome = t < 0.55 ? 1 : Math.sqrt(Math.max(0, 1 - ((t - 0.55) / 0.45) ** 2))
  return (body + flare) * dome
}

const C = (h) => new THREE.Color(h)
const ROCK = { light: C('#8e8b84'), mid: C('#6a6862'), dark: C('#2e2d2b'), ochre: C('#7d6348'), wet: C('#2a2927') }
const GREEN = ['#1c2a1a', '#22321e', '#2a3b22', '#324526', '#26361f'].map(C)
const GREEN_LIT = ['#4a5a2a', '#55622e', '#43532a'].map(C)
const sstep = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

// ---------------- 有向距离场 ----------------
const smin = (a, b, k) => {
  const h = Math.max(k - Math.abs(a - b), 0) / k
  return Math.min(a, b) - h * h * k * 0.25
}
const smax = (a, b, k) => -smin(-a, -b, k)

function ellipsoid(x, y, z, rx, ry, rz) {
  const k0 = Math.hypot(x / rx, y / ry, z / rz)
  const k1 = Math.hypot(x / (rx * rx), y / (ry * ry), z / (rz * rz))
  return k1 > 0 ? (k0 * (k0 - 1)) / k1 : -Math.min(rx, ry, rz)
}

/**
 * 每座峰的形状特征：侧面挖进去的岩龛/浅洞、往外鼓的岩檐（下面就是悬垂）。
 * 位置都贴在峰的表面上，按峰自己的种子随机。
 */
function features(T, seed) {
  const rand = rng(Math.floor(seed * 1000) + 7)
  const caves = []
  const bulges = []
  const nCave = 2 + Math.floor(rand() * 3 + T.H)
  for (let k = 0; k < nCave; k++) {
    const a = rand() * Math.PI * 2
    const tt = 0.12 + rand() * 0.6
    const r = T.R * profile(tt)
    const size = T.R * (0.28 + rand() * 0.3)
    const deep = 0.35 + rand() * 0.4 // 越大挖得越深，像个洞口
    caves.push({
      x: Math.cos(a) * r * T.sx * (1 + 0.1 - deep * 0.35),
      y: tt * T.H,
      z: Math.sin(a) * r * T.sz * (1 + 0.1 - deep * 0.35),
      rx: size * (0.8 + rand() * 0.5),
      ry: size * (0.6 + rand() * 0.6),
      rz: size * (0.8 + rand() * 0.5),
    })
  }
  const nBulge = 1 + Math.floor(rand() * 3)
  for (let k = 0; k < nBulge; k++) {
    const a = rand() * Math.PI * 2
    const tt = 0.25 + rand() * 0.5
    const r = T.R * profile(tt)
    const size = T.R * (0.22 + rand() * 0.22)
    bulges.push({ x: Math.cos(a) * r * T.sx * 0.95, y: tt * T.H, z: Math.sin(a) * r * T.sz * 0.95, r: size, flat: 0.55 + rand() * 0.3 })
  }
  return { caves, bulges }
}

/** 一座峰的有向距离（局部坐标，峰中心在原点）：负数在石头里 */
function towerSdf(T, seed, F, x, y, z) {
  const tt = y / T.H
  const lean = Math.max(0, tt) ** 2
  let px = x - T.lx * lean * T.H
  let pz = z - T.lz * lean * T.H
  const R = T.R
  // 快速剔除：离得远就不算噪声
  const far = Math.hypot(px / T.sx, pz / T.sz) - R * 2.2
  if (far > 0.12) return far
  if (y > T.H + 0.15) return y - T.H
  // 窄带：离表面远（山体深处或外面空气）就直接用粗略形状，细节噪声只在表面附近算
  {
    const rr0 = Math.hypot(px / T.sx, pz / T.sz)
    const coarse = (rr0 - R * profile(tt)) * Math.min(T.sx, T.sz)
    const band = R * 0.55 + 0.06
    if (coarse > band) return coarse - band * 0.5
    if (coarse < -band && y < T.H - 0.2) return coarse + band * 0.5
  }
  // 峰身随高度扭一扭：上下几段错开，出现凸肚和歪斜
  px += R * 0.28 * noise3(y * 1.4 + seed, seed * 2.1, 0.3)
  pz += R * 0.28 * noise3(0.7, y * 1.4 - seed, seed * 1.3)
  const rr = Math.hypot(px / T.sx, pz / T.sz)
  const dx = px / (rr * T.sx + 1e-6)
  const dz = pz / (rr * T.sz + 1e-6)
  let r = R * profile(tt)
  const lumps = 0.24 * noise3(dx * 1.3 + seed, y * 0.95, dz * 1.3 - seed) + 0.11 * noise3(dx * 2.7 - seed, y * 2.0 + seed, dz * 2.7)
  const groove = 0.08 * noise3(dx * 6 + seed * 2, y * 0.3, dz * 6)
  const ledge = 0.05 * sstep(0.3, 0.65, noise3(dx * 1.8, y * 7.5 + seed * 3, dz * 1.8))
  // 水线溶蚀凹槽：江水常年冲刷，峰脚贴水面处往里凹一圈
  const notch = 0.2 * Math.exp(-(((y - 0.07) / 0.07) ** 2))
  r *= Math.max(0.05, 1 + lumps + groove + ledge - notch)
  let d = (rr - r) * Math.min(T.sx, T.sz)
  d = smax(d, y - T.H, 0.05)
  // 岩檐：往外鼓的扁球，下面自然形成悬垂
  for (const b of F.bulges) d = smin(d, ellipsoid(x - b.x, y - b.y, z - b.z, b.r, b.r * b.flat, b.r), 0.05)
  // 岩龛和浅洞
  for (const c of F.caves) d = smax(d, -ellipsoid(x - c.x, y - c.y, z - c.z, c.rx, c.ry, c.rz), 0.04)
  return d
}

/** 用 MarchingCubes 把距离场提取成网格（能做出凹陷、悬垂，这是车削体做不到的） */
function buildTower(T, seed) {
  const F = features(T, seed)
  // 边界框留宽一点：峰身扭摆、岩檐外鼓都不会被框切平
  const ext = T.R * 2.4 * Math.max(T.sx, T.sz) + Math.abs(T.lx) * T.H + Math.abs(T.lz) * T.H + 0.2
  const y0 = BASE_Y - 0.05
  const y1 = T.H + 0.2
  const ey = (y1 - y0) / 2
  const ym = (y0 + y1) / 2
  const size = Math.min(68, Math.round(34 + 11 * T.H))
  const mc = new MarchingCubes(size, new THREE.MeshBasicMaterial(), false, false, 90000)
  mc.isolation = 0
  const f = mc.field
  const half = size / 2
  for (let k = 0; k < size; k++) {
    const wz = ((k - half) / half) * ext
    for (let j = 0; j < size; j++) {
      const wy = ym + ((j - half) / half) * ey
      for (let i = 0; i < size; i++) {
        const wx = ((i - half) / half) * ext
        // 网格边上一圈强制在外面，保证网格是封闭的；底面例外（埋在地下）
        const edge = i < 2 || i > size - 3 || k < 2 || k > size - 3 || j > size - 3
        f[k * size * size + j * size + i] = edge ? -1 : -towerSdf(T, seed, F, wx, wy, wz)
      }
    }
  }
  mc.update()
  const n = mc.count
  const pos = new Float32Array(n * 3)
  const nrm = new Float32Array(n * 3)
  const veg = new Float32Array(n)
  const occ = new Float32Array(n)
  const v = new THREE.Vector3()
  for (let q = 0; q < n; q++) {
    const lx = mc.positionArray[q * 3] * ext
    const ly = ym + mc.positionArray[q * 3 + 1] * ey
    const lz = mc.positionArray[q * 3 + 2] * ext
    pos[q * 3] = T.x + lx
    pos[q * 3 + 1] = ly
    pos[q * 3 + 2] = T.z + lz
    // 网格是各向异性缩放的，法线要按缩放修正
    v.set(mc.normalArray[q * 3] / ext, mc.normalArray[q * 3 + 1] / ey, mc.normalArray[q * 3 + 2] / ext).normalize()
    nrm[q * 3] = v.x
    nrm[q * 3 + 1] = v.y
    nrm[q * 3 + 2] = v.z
    // 遮蔽：沿法线往外走一点还在石头附近，说明在凹处
    const probe = towerSdf(T, seed, F, lx + v.x * 0.12, ly + v.y * 0.12, lz + v.z * 0.12)
    occ[q] = Math.min(1, Math.max(0, probe / 0.12))
    // 植被：崖顶、岩檐、缓坡长满；陡崖、凹进去的岩龛里不长
    const vg = v.y * 0.7 + 0.75 * noise3(pos[q * 3] * 2.0, ly * 1.6, pos[q * 3 + 2] * 2.0) + 0.3
    veg[q] = ly < 0.03 ? 0 : sstep(0.15, 0.4, vg) * sstep(0.35, 0.8, occ[q])
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3))
  g.setAttribute('aVeg', new THREE.BufferAttribute(veg, 1))
  g.setAttribute('aOcc', new THREE.BufferAttribute(occ, 1))
  mc.geometry.dispose()
  return { geometry: g, veg }
}

/** 所有峰合成一个网格，并给灌木团返回挂点 */
/** indices：只造其中几座（给多个 worker 分工） */
export function buildKarst(foliagePerUnit = 1, indices = null) {
  const geos = []
  const spots = []
  const rand = rng(77)
  TOWERS.forEach((T, ti) => {
    if (indices && !indices.includes(ti)) return
    const { geometry, veg } = buildTower(T, ti * 1.73 + 0.4)
    geos.push(geometry)
    const p = geometry.attributes.position
    const n = geometry.attributes.normal
    const want = Math.round(T.H * T.R * 900 * foliagePerUnit)
    let tries = 0
    let got = 0
    while (got < want && tries++ < want * 20) {
      const k = Math.floor(rand() * p.count)
      if (veg[k] < 0.7 || p.getY(k) < 0.05 || n.getY(k) < 0.25) continue
      const s = (0.012 + rand() * 0.018) * (0.7 + 0.6 * T.R)
      spots.push({
        x: p.getX(k) + n.getX(k) * s * 0.35,
        y: p.getY(k) + n.getY(k) * s * 0.2,
        z: p.getZ(k) + n.getZ(k) * s * 0.35,
        size: s,
        tint: rand(),
        sun: Math.max(0, n.getY(k)) * rand(),
        rot: rand() * Math.PI * 2,
      })
      got++
    }
  })
  return { geometry: mergeGeometries(geos), spots }
}

/** 峰脚在水面的占地：给水面高度图用，峰脚一圈才有白沫、峰里不画水 */
export function karstFootprint(x, z) {
  let h = -Infinity
  for (const T of TOWERS) {
    const dx = (x - T.x) / (T.sx * T.R)
    const dz = (z - T.z) / (T.sz * T.R)
    const d = Math.hypot(dx, dz)
    if (d < 1.22) h = Math.max(h, WATER_LEVEL + 0.15 * (1.22 - d) / 1.22 + 0.01)
  }
  return h
}

/**
 * 云雾分布图（给体积雾用）：每个像素存 [浓度, 云带中心高度/4, 云带厚度/2]。
 * 每座峰的峰腰缠一圈，越高的峰缠得越厚；后排峰谷之间再压一道雾带。
 */
export function buildMistMap(size = 128) {
  const data = new Uint8Array(size * size * 4)
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const x = ((i + 0.5) / size * 2 - 1) * halfW
      const z = ((j + 0.5) / size * 2 - 1) * halfD
      let w = 0
      let cSum = 0
      let tSum = 0
      let wSum = 0
      for (const T of TOWERS) {
        const r = Math.hypot((x - T.x) / (T.sx * T.R), (z - T.z) / (T.sz * T.R))
        const k = sstep(4.2, 0.9, r) * Math.min(1, T.H / 2.2)
        if (k <= 0) continue
        const seedN = noise3(T.x * 3.1, T.z * 2.7, 0.5) * 0.5 + 0.5
        w = Math.max(w, k)
        cSum += k * T.H * (0.42 + 0.22 * seedN)
        tSum += k * (0.16 + T.H * 0.11)
        wSum += k
      }
      // 后排峰谷之间的雾带
      const back = sstep(-1.0, -2.3, z) * 0.9
      if (back > 0) {
        w = Math.max(w, back)
        cSum += back * 0.75
        tSum += back * 0.36
        wSum += back
      }
      const center = wSum > 0 ? cSum / wSum : 1
      const thick = wSum > 0 ? tSum / wSum : 0.2
      const o = (j * size + i) * 4
      data[o] = Math.round(Math.min(1, w) * 255)
      data[o + 1] = Math.round(Math.min(1, center / 4) * 255)
      data[o + 2] = Math.round(Math.min(1, thick / 2) * 255)
      data[o + 3] = 255
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat)
  tex.magFilter = THREE.LinearFilter
  tex.minFilter = THREE.LinearFilter
  tex.needsUpdate = true
  return tex
}
