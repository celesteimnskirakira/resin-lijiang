import * as THREE from 'three'
import { BLOCK, PALETTE, WATER_LEVEL } from './config.js'
import { fbm2, noise2, noise3, rng } from './noise.js'
import photo from './photo.json'
import { karstFootprint } from './karst.js'

const { halfW, halfD, radius, bottom, inset } = BLOCK

/** 圆角矩形的有向距离：里面为负 */
export function blockSdf(x, z) {
  const qx = Math.abs(x) - (halfW - radius)
  const qz = Math.abs(z) - (halfD - radius)
  const ox = Math.max(qx, 0)
  const oz = Math.max(qz, 0)
  return Math.hypot(ox, oz) + Math.min(Math.max(qx, qz), 0) - radius
}

const sstep = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}
function smin(a, b, k) {
  const h = Math.max(k - Math.abs(a - b), 0) / k
  return Math.min(a, b) - h * h * k * 0.25
}
const smax = (a, b, k) => -smin(-a, -b, k)

// ---------- 水面：照片里的远岸线 + 画框外自己设计的两岸 ----------
// 照片里江面横贯全幅：右岸是峭壁脚，往右前方伸出块外；左岸沿远岸一直延到块边
const RIGHT_BANK = [
  [2.15, -0.5],
  [2.7, -0.25],
  [5.5, -0.1],
  [5.5, 5.5],
]
const LEFT_BANK = [
  [-2.15, 5.5],
  [-2.2, 2.3],
  [-2.05, 1.1],
  [-2.15, -0.2],
  [-2.45, -1.0],
  [-2.8, -1.62],
]
export const WATER_POLY = [...photo.shore, ...RIGHT_BANK, ...LEFT_BANK]
const PHOTO_SEGMENTS = photo.shore.length - 1

function segDist(px, pz, ax, az, bx, bz) {
  const dx = bx - ax
  const dz = bz - az
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / (dx * dx + dz * dz || 1)))
  return Math.hypot(px - ax - dx * t, pz - az - dz * t)
}

/** 到水面边界的有向距离：负数在江里。照片那段岸线不加扰动，保证从机位看严丝合缝 */
export function waterSdf(x, z) {
  let d = Infinity
  let nearPhoto = false
  let inside = false
  const P = WATER_POLY
  for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
    const [xi, zi] = P[i]
    const [xj, zj] = P[j]
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside
    const dd = segDist(x, z, xj, zj, xi, zi)
    if (dd < d) {
      d = dd
      nearPhoto = i >= 1 && i <= PHOTO_SEGMENTS
    }
  }
  const wobble = nearPhoto ? 0 : 0.1 * fbm2(x * 1.4 + 3.1, z * 1.4 - 2.7, 3)
  return (inside ? -d : d) + wobble
}

// ---------- 山脊：每层一条从照片天际线反推出的山脊线 ----------
// 照片是贴着水面拍的，峰显得矮；做成微缩块要把峰抬高，轮廓比例不变
const LIFT = { trees: 1.5, A: 2.4, B: 2.3, M: 2.6, E: 2.2 }
// 山峰改成 karst.js 里独立的石笋网格，高度场只留远岸的树林带
const LAYERS = photo.layers.filter((L) => L.kind === 'trees').map((L) => {
  const lift = LIFT[L.name] ?? 2.3
  const crest = L.crest.map(([x, y, z, sz]) => ({ x, y: y * lift, z, sz }))
  if (L.name === 'E') {
    // 画框右边以外，峭壁继续往右后方延伸到块边上
    const last = crest[crest.length - 1]
    for (let k = 1; k <= 8; k++) crest.push({ x: last.x + k * 0.12, y: last.y * Math.max(0.15, 1 - k * 0.11), z: last.z - k * 0.12, sz: last.sz + 0.3 })
  }
  if (L.name === 'A' || L.name === 'treeline') {
    const first = crest[0]
    for (let k = 1; k <= 6; k++) crest.unshift({ x: first.x - k * 0.12, y: first.y * (1 - k * 0.04), z: first.z, sz: first.sz })
  }
  return { ...L, crest, x0: crest[0].x, x1: crest[crest.length - 1].x }
})

function crestAt(L, x) {
  const c = L.crest
  let lo = 0
  let hi = c.length - 1
  if (x <= c[0].x) return c[0]
  if (x >= c[hi].x) return c[hi]
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1
    if (c[m].x <= x) lo = m
    else hi = m
  }
  const t = (x - c[lo].x) / (c[hi].x - c[lo].x)
  const a = c[lo]
  const b = c[hi]
  return { x, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t, sz: a.sz + (b.sz - a.sz) * t }
}

const RIDGE_BASE = -0.35

function ridge(L, x, z) {
  const c = crestAt(L, x)
  const out = Math.max(L.x0 - x, x - L.x1, 0)
  const H = c.y * (1 - sstep(0, L.kind === 'trees' ? 0.25 : 0.35, out))
  if (H <= 0.01) return -Infinity
  const dz = z - c.z
  // 朝镜头那面最远只到岸线，背面按山高放宽
  const w = dz > 0 ? Math.max(0.04, Math.min(0.3 * H + 0.12, c.sz - c.z - 0.008)) : L.kind === 'trees' ? 0.6 : 0.3 * H + 0.35
  const t = Math.abs(dz) / w
  // 山脊脚以外不算山，否则会把整片江底托高
  if (t >= 1) return -Infinity
  const prof = Math.pow(1 - Math.pow(t, 2.5), 0.6)
  const rough = L.kind === 'trees' ? 1 : 1 + 0.03 * noise2(x * 9, z * 9) * t
  return RIDGE_BASE + (H - RIDGE_BASE) * prof * rough
}

/** 地形高度和辅助量：h 高度，s 离水边距离，tower 山体贡献，trees 是否属于树林带 */
export function terrainInfo(x, z) {
  const inside = -blockSdf(x, z)
  const s = waterSdf(x, z)
  const land = 0.05 + 0.03 * fbm2(x * 0.8, z * 0.8, 3) + 0.008 * noise2(x * 9, z * 9)
  const bed = -0.1 - Math.min(0.95, Math.max(0, -s) * 0.6) + 0.04 * fbm2(x * 2.2, z * 2.2, 3)
  const k = Math.min(1, Math.max(0, (s + 0.12) / 0.16))
  const flat = bed + (land - bed) * k * k * (3 - 2 * k)
  let tw = -Infinity
  let treeH = -Infinity
  for (const L of LAYERS) {
    const r = ridge(L, x, z)
    if (L.kind === 'trees') treeH = Math.max(treeH, r)
    else tw = tw === -Infinity ? r : smax(tw, r, 0.06)
  }
  const edge = sstep(0.02, 0.25, inside)
  const mount = Math.max(tw, treeH)
  const top = mount === -Infinity ? -Infinity : (mount - RIDGE_BASE) * edge + RIDGE_BASE
  const h = Math.max(top === -Infinity ? flat : Math.max(flat, top), bottom + 0.05)
  return { h, s, tower: Math.max(0, tw === -Infinity ? 0 : tw * edge), trees: treeH > 0.03 && treeH >= tw - 0.02 }
}

export const heightAt = (x, z) => terrainInfo(x, z).h

export function normalAt(x, z, e = 0.012) {
  const hx = heightAt(x + e, z) - heightAt(x - e, z)
  const hz = heightAt(x, z + e) - heightAt(x, z - e)
  return new THREE.Vector3(-hx, 2 * e, -hz).normalize()
}

// ---------- 方形网格 → 圆角矩形的映射 ----------
function boundaryDistance(dx, dz) {
  let lo = 0
  let hi = halfW + halfD
  for (let i = 0; i < 24; i++) {
    const m = (lo + hi) / 2
    if (blockSdf(dx * m, dz * m) < 0) lo = m
    else hi = m
  }
  return lo
}

function mapToBlock(u, v) {
  const x = u * halfW
  const z = v * halfD
  const len = Math.hypot(x, z)
  if (len < 1e-6) return [0, 0]
  const dx = x / len
  const dz = z / len
  const square = 1 / Math.max(Math.abs(dx) / halfW, Math.abs(dz) / halfD)
  const scale = (boundaryDistance(dx, dz) - inset) / square
  return [x * scale, z * scale]
}

const C = (hex) => new THREE.Color(hex)
const pal = {
  bedShallow: C('#a39a84'),
  bedDeep: C('#5d6459'),
  bedAlgae: C('#4a5c3a'),
  pebbleLight: C('#a8a08e'),
  pebbleDark: C('#5d584c'),
  rockLight: C(PALETTE.rockLight),
  rockMid: C(PALETTE.rockMid),
  rockDark: C(PALETTE.rockDark),
  rockOchre: C(PALETTE.rockOchre),
  rockWet: C(PALETTE.rockWet),
  foliage: PALETTE.foliage.map(C),
  foliageSunlit: PALETTE.foliageSunlit.map(C),
  grass: ['#3a5228', '#46602c', '#2f4622'].map(C),
  paddy: ['#6f8a5c', '#86986a', '#5f7d52', '#7d9064'].map(C),
  paddyRidge: C('#4c4a3e'),
  dirt: C('#6b5e48'),
  soil: C('#3e3a33'),
  strata: ['#1d3a46', '#18323e', '#21414e', '#122a34'].map(C),
}

const pick = (arr, n) => arr[Math.min(arr.length - 1, Math.max(0, Math.floor(((n + 1) / 2) * arr.length)))]

export const VILLAGE = { x: -2.45, z: 1.95, r: 0.48 }

// 早期版本村子旁的稻田：村子已经去掉，稻田格子也不要了
function inPaddies() {
  return false
}

function colorTerrain(x, y, z, ny, info, out) {
  const { s, tower, trees } = info
  const n = noise3(x * 6, y * 6, z * 6)
  const tmp = new THREE.Color()

  if (y < WATER_LEVEL - 0.012) {
    const depth = WATER_LEVEL - y
    out.copy(pal.bedShallow).lerp(pal.bedDeep, sstep(0.05, 0.7, depth))
    out.lerp(pal.bedAlgae, sstep(0.2, 0.7, noise2(x * 2.3, z * 2.3) * 0.5 + 0.5) * sstep(0.15, 0.6, depth) * 0.6)
    out.lerp(pal.pebbleDark, Math.max(0, noise2(x * 22, z * 22)) * 0.5)
    if (tower > 0 && ny < 0.6) out.lerp(pal.rockWet, 0.5)
    return
  }

  if (trees) {
    out.copy(pick(pal.foliage, n))
    return
  }

  const steep = 1 - ny
  if (tower > 0.1 || steep > 0.45) {
    const streak = noise3(x * 5, y * 2.4, z * 5) * 0.5 + 0.5
    out.copy(pal.rockMid).lerp(pal.rockDark, streak * 0.8)
    out.lerp(pal.rockLight, sstep(0.55, 0.85, noise3(x * 5, y * 2.2, z * 5)) * 0.8)
    out.lerp(pal.rockOchre, sstep(0.4, 0.8, noise3(x * 2.5, y * 2, z * 2.5)) * 0.3)
    if (y < 0.1) out.lerp(pal.rockWet, sstep(0.1, 0.0, y) * 0.6)
    const veg = sstep(0.05, 0.3, ny + 0.45 * noise3(x * 3.1, y * 3.1, z * 3.1) + 0.12)
    tmp.copy(pick(pal.foliage, noise3(x * 9, y * 9, z * 9))).lerp(pick(pal.foliageSunlit, n), sstep(0.2, 0.8, noise3(x * 4, y * 4 + 7, z * 4)) * ny * 0.5)
    out.lerp(tmp, veg)
    return
  }

  if (s < 0.18 && y < 0.06) {
    out.copy(pal.pebbleLight).lerp(pal.pebbleDark, noise2(x * 26, z * 26) * 0.5 + 0.5)
    out.lerp(pal.rockWet, sstep(0.03, 0.0, y) * 0.35)
    return
  }


  if (inPaddies(x, z)) {
    const a = 0.35
    const u = (x * Math.cos(a) + z * Math.sin(a)) / 0.22
    const v = (-x * Math.sin(a) + z * Math.cos(a)) / 0.16
    const fu = u - Math.floor(u)
    const fv = v - Math.floor(v)
    out.copy(pick(pal.paddy, noise2(Math.floor(u) * 1.7, Math.floor(v) * 2.3)))
    const ridgeLine = Math.min(fu, 1 - fu, fv, 1 - fv)
    out.lerp(pal.paddyRidge, sstep(0.07, 0.02, ridgeLine) * 0.7)
    return
  }

  // 江边草地：深浅不一的草色，夹几片裸土，靠近峰脚和树下更暗
  out.copy(pick(pal.grass, noise2(x * 3, z * 3)))
  out.lerp(pal.grass[2].clone().multiplyScalar(0.6), Math.max(0, noise2(x * 11, z * 11)) * 0.5)
  out.lerp(pal.dirt, sstep(0.55, 0.85, noise2(x * 5 + 7, z * 5) * 0.5 + 0.5) * 0.45)
}

/** 地形顶面 + 沿树脂壁的土层剖面 */
export function buildTerrain(resolution = 300) {
  const N = resolution
  const pos = new Float32Array((N + 1) * (N + 1) * 3)
  const infos = new Array((N + 1) * (N + 1))
  for (let j = 0; j <= N; j++) {
    for (let i = 0; i <= N; i++) {
      const [x, z] = mapToBlock((i / N) * 2 - 1, (j / N) * 2 - 1)
      const info = terrainInfo(x, z)
      const k = j * (N + 1) + i
      pos[k * 3] = x
      pos[k * 3 + 1] = info.h
      pos[k * 3 + 2] = z
      infos[k] = info
    }
  }
  const index = []
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const a = j * (N + 1) + i
      const b = a + 1
      const c = a + N + 1
      const d = c + 1
      index.push(a, c, b, b, c, d)
    }
  }
  const top = new THREE.BufferGeometry()
  top.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  top.setIndex(index)
  top.computeVertexNormals()

  const nrm = top.attributes.normal
  const col = new Float32Array(pos.length)
  const c = new THREE.Color()
  for (let k = 0; k < infos.length; k++) {
    colorTerrain(pos[k * 3], pos[k * 3 + 1], pos[k * 3 + 2], nrm.getY(k), infos[k], c)
    col[k * 3] = c.r
    col[k * 3 + 1] = c.g
    col[k * 3 + 2] = c.b
  }
  top.setAttribute('color', new THREE.BufferAttribute(col, 3))

  const ring = []
  for (let i = 0; i < N; i++) ring.push(i)
  for (let j = 0; j < N; j++) ring.push(j * (N + 1) + N)
  for (let i = N; i > 0; i--) ring.push(N * (N + 1) + i)
  for (let j = N; j > 0; j--) ring.push(j * (N + 1))

  const rows = 28
  const sp = []
  const sc = []
  const sn = []
  const si = []
  for (let r = 0; r < ring.length; r++) {
    const k = ring[r]
    const x = pos[k * 3]
    const h = pos[k * 3 + 1]
    const z = pos[k * 3 + 2]
    const e = 0.01
    const gx = blockSdf(x + e, z) - blockSdf(x - e, z)
    const gz = blockSdf(x, z + e) - blockSdf(x, z - e)
    const gl = Math.hypot(gx, gz) || 1
    for (let q = 0; q <= rows; q++) {
      const t = q / rows
      const y = h + (bottom - h) * Math.pow(t, 0.8)
      sp.push(x, y, z)
      sn.push(gx / gl, 0, gz / gl)
      if (h - y < 0.05 && h > WATER_LEVEL) c.copy(pal.soil)
      else {
        // 水下剖面：越深越暗的一整块深水，只带一点点层理
        const d = Math.min(1, Math.max(0, (WATER_LEVEL - y) / (WATER_LEVEL - bottom)))
        c.copy(pal.strata[2]).lerp(pal.strata[3], d).multiplyScalar(1 + 0.04 * noise2(y * 6, x * 0.7))
      }
      sc.push(c.r, c.g, c.b)
    }
  }
  const R = rows + 1
  for (let r = 0; r < ring.length; r++) {
    const r2 = (r + 1) % ring.length
    for (let q = 0; q < rows; q++) {
      const a = r * R + q
      const b = r2 * R + q
      si.push(a, a + 1, b, b, a + 1, b + 1)
    }
  }
  const skirt = new THREE.BufferGeometry()
  skirt.setAttribute('position', new THREE.Float32BufferAttribute(sp, 3))
  skirt.setAttribute('normal', new THREE.Float32BufferAttribute(sn, 3))
  skirt.setAttribute('color', new THREE.Float32BufferAttribute(sc, 3))
  skirt.setIndex(si)

  return { top, skirt }
}

/** 给水面着色器用的高度图（半浮点，可线性过滤） */
/** withKarst：是否把峰脚算进去（峰还没生成出来时不要，免得水面先出现圆洞） */
export function buildHeightTexture(size = 256, withKarst = true) {
  const data = new Uint16Array(size * size)
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const x = (((i + 0.5) / size) * 2 - 1) * halfW
      const z = (((j + 0.5) / size) * 2 - 1) * halfD
      data[j * size + i] = THREE.DataUtils.toHalfFloat(withKarst ? Math.max(heightAt(x, z), karstFootprint(x, z)) : heightAt(x, z))
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RedFormat, THREE.HalfFloatType)
  tex.magFilter = THREE.LinearFilter
  tex.minFilter = THREE.LinearFilter
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping
  tex.needsUpdate = true
  return tex
}

/** 山体和远岸树林上的灌木团：按坡面面积采样，陡壁上也能长 */
export function scatterFoliage(count, seed = 7) {
  const rand = rng(seed)
  const items = []
  let guard = 0
  while (items.length < count && guard++ < count * 80) {
    const x = (rand() * 2 - 1) * halfW
    const z = (rand() * 2 - 1) * halfD
    if (blockSdf(x, z) > -0.08) continue
    const info = terrainInfo(x, z)
    if (info.h < 0.06) continue
    const isTree = info.trees
    if (!isTree && info.tower < 0.08) continue
    const n = normalAt(x, z)
    const ny = Math.max(n.y, 0.08)
    if (!isTree) {
      const veg = ny + 0.4 * noise3(x * 3.1, info.h * 3.1, z * 3.1) + 0.05
      if (veg < 0.36) continue
    }
    if (rand() > Math.min(1, 0.22 / ny)) continue
    const size = isTree ? 0.04 + rand() * 0.04 : 0.022 + rand() * 0.03 * (0.6 + 0.4 * ny)
    items.push({
      x: x + n.x * size * 0.3,
      y: info.h + n.y * size * 0.2 - 0.012,
      z: z + n.z * size * 0.3,
      size,
      tint: rand(),
      sun: ny * rand(),
      rot: rand() * Math.PI * 2,
    })
  }
  return items
}

/** 画框外两岸的凤尾竹 */
export function scatterBamboo(clumps, seed = 11) {
  const rand = rng(seed)
  const out = []
  let guard = 0
  while (out.length < clumps && guard++ < clumps * 600) {
    const x = (rand() * 2 - 1) * halfW
    const z = (rand() * 2 - 1) * halfD
    if (blockSdf(x, z) > -0.15 || z < -0.3) continue
    const info = terrainInfo(x, z)
    if (info.s < 0.06 || info.s > 0.4 || info.h < 0.02 || info.tower > 0.05) continue
    if (Math.hypot(x - VILLAGE.x, z - VILLAGE.z) < VILLAGE.r * 0.8) continue
    out.push({ x, z, y: info.h, scale: 0.7 + rand() * 0.6, seed: rand() })
  }
  return out
}

/** 在指定点附近找一个水深合适的位置 */
export function findSpot(x0, z0, minDepth, maxDepth, seed = 3) {
  const rand = rng(seed)
  for (let i = 0; i < 4000; i++) {
    const r = 0.05 + i * 0.0006
    const x = x0 + (rand() * 2 - 1) * r
    const z = z0 + (rand() * 2 - 1) * r
    if (blockSdf(x, z) > -0.3) continue
    const d = WATER_LEVEL - heightAt(x, z)
    if (d > minDepth && d < maxDepth) return { x, z, depth: d }
  }
  return { x: x0, z: z0, depth: 0 }
}
