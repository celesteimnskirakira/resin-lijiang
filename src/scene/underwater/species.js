import * as THREE from 'three'
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { noise3 } from '../../world/noise'

/*
 * 漓江里常见的几种鱼。几何在局部坐标里：头朝 +x，身长 1（x 从 -0.5 尾柄到 +0.5 吻端），
 * 背朝 +y。每种鱼：体形、鳍、斑纹（顶点色）和习性参数各不相同。
 */

const C = (h) => new THREE.Color(h)
const mix = (a, b, t) => a.clone().lerp(b, Math.min(1, Math.max(0, t)))
const sstep = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

/** 背深腹浅的基础配色：v 从 -1（腹）到 1（背） */
function counterShade(back, side, belly, v) {
  return v > 0 ? mix(side, back, sstep(0.05, 0.75, v)) : mix(side, belly, sstep(-0.05, -0.7, v))
}

export const SPECIES = [
  {
    key: 'baitiao',
    name: '白鲦',
    count: 34,
    length: [0.07, 0.09],
    body: { H: 0.2, W: 0.1, skew: 0.9, hump: 0.1 },
    tail: 'fork',
    tailH: 0.17,
    dorsal: 0.08,
    metal: 0.45,
    finColor: '#a8b3ba',
    color(u, v) {
      const c = counterShade(C('#4e6672'), C('#d6dde2'), C('#f0f2f2'), v)
      return mix(c, C('#8fa6b2'), 0.25 * sstep(0.1, 0.0, Math.abs(v - 0.1)))
    },
    behavior: { cruise: 0.32, burst: 0.9, turn: 4.2, depth: [-0.3, -0.07], school: 1, groups: 2, wander: 1.4, dart: 0.25 },
  },
  {
    key: 'zacco',
    name: '宽鳍鱲',
    count: 10,
    length: [0.08, 0.1],
    body: { H: 0.24, W: 0.11, skew: 0.9, hump: 0.08 },
    tail: 'fork',
    tailH: 0.2,
    dorsal: 0.12,
    anal: 0.14,
    metal: 0.3,
    finColor: '#e07a44',
    color(u, v, z, n) {
      const c = counterShade(C('#4a6660'), C('#c9d3cf'), C('#f2e6dc'), v)
      // 雄鱼身上蓝紫色的竖条，间夹粉红
      const bars = Math.sin(u * 34 + n * 0.8) * 0.5 + 0.5
      const band = sstep(0.75, 0.25, Math.abs(v)) * sstep(0.08, 0.3, u) * sstep(0.95, 0.75, u)
      return mix(mix(c, C('#e8909a'), band * 0.35), C('#3a5aa8'), band * sstep(0.55, 0.8, bars) * 0.85)
    },
    behavior: { cruise: 0.26, burst: 0.8, turn: 3.8, depth: [-0.45, -0.1], school: 0.8, groups: 1, wander: 1.6, dart: 0.2 },
  },
  {
    key: 'jiyu',
    name: '鲫鱼',
    count: 14,
    length: [0.09, 0.13],
    body: { H: 0.42, W: 0.17, skew: 1.1, hump: 0.18 },
    tail: 'fork',
    tailH: 0.22,
    dorsal: 0.1,
    dorsalLen: 0.4,
    metal: 0.35,
    finColor: '#6a6650',
    color(u, v, z, n) {
      const c = counterShade(C('#3d4234'), C('#a9a27c'), C('#e2ddc8'), v)
      // 鳞片：细小的网格明暗
      const scale = (Math.sin(u * 60) * Math.sin(v * 22 + u * 30)) * 0.5 + 0.5
      return c.multiplyScalar(0.92 + 0.12 * scale + 0.06 * n)
    },
    behavior: { cruise: 0.17, burst: 0.55, turn: 2.6, depth: [-0.75, -0.2], school: 0.6, groups: 2, wander: 1.0, dart: 0.08 },
  },
  {
    key: 'caoyu',
    name: '草鱼',
    count: 5,
    length: [0.22, 0.3],
    body: { H: 0.24, W: 0.18, skew: 0.85, hump: 0.06, headWide: 0.15 },
    tail: 'fork',
    tailH: 0.18,
    dorsal: 0.09,
    metal: 0.2,
    finColor: '#5c5a46',
    color(u, v, z, n) {
      const c = counterShade(C('#3b3f2c'), C('#8a845c'), C('#d8d2b4'), v)
      const scale = Math.max(0, Math.sin(u * 46) * Math.sin(v * 16 + u * 23))
      return mix(c, c.clone().multiplyScalar(0.7), scale * 0.4 * sstep(-0.2, 0.6, v))
    },
    behavior: { cruise: 0.12, burst: 0.4, turn: 1.4, depth: [-0.8, -0.2], school: 0.1, groups: 1, wander: 0.6, dart: 0.02 },
  },
  {
    key: 'liyu',
    name: '鲤鱼',
    count: 5,
    length: [0.2, 0.28],
    body: { H: 0.32, W: 0.19, skew: 1.05, hump: 0.14 },
    tail: 'fork',
    tailH: 0.2,
    dorsal: 0.09,
    dorsalLen: 0.42,
    barbels: 2,
    metal: 0.3,
    finColor: '#7a5a36',
    color(u, v, z, n) {
      const c = counterShade(C('#3e3624'), C('#b38a46'), C('#e9d9a8'), v)
      // 大鳞：每片鳞边缘深一圈
      const su = (u * 18) % 1
      const sv = ((v + 1) * 5 + (Math.floor(u * 18) % 2) * 0.5) % 1
      const edge = sstep(0.32, 0.5, Math.max(Math.abs(su - 0.5), Math.abs(sv - 0.5)))
      return mix(c, c.clone().multiplyScalar(0.62), edge * 0.6 * sstep(-0.5, 0.2, v))
    },
    behavior: { cruise: 0.1, burst: 0.35, turn: 1.3, depth: [-1.0, -0.4], school: 0.15, groups: 1, wander: 0.6, dart: 0.01, bottom: 0.08, root: true },
  },
  {
    key: 'guiyu',
    name: '鳜鱼',
    count: 3,
    length: [0.14, 0.18],
    body: { H: 0.34, W: 0.16, skew: 1.0, hump: 0.12, headWide: 0.1 },
    tail: 'round',
    tailH: 0.17,
    dorsal: 0.14,
    dorsalLen: 0.55,
    spiny: true,
    metal: 0.1,
    finColor: '#6b5a3a',
    color(u, v, z, n) {
      const c = counterShade(C('#4b4128'), C('#b09a62'), C('#e6dcc0'), v)
      // 不规则的黑褐色斑块 + 穿过眼睛的一道黑纹
      const blot = noise3(u * 7, v * 3.5, z * 2 + 3.1)
      let out = mix(c, C('#2a2216'), sstep(0.15, 0.45, blot) * 0.85)
      const eyeStripe = sstep(0.12, 0.0, Math.abs(v - (u - 0.85) * 2.2 - 0.05)) * sstep(0.7, 0.85, u)
      return mix(out, C('#1c1710'), eyeStripe * 0.9)
    },
    behavior: { cruise: 0.05, burst: 1.1, turn: 2.0, depth: [-0.95, -0.35], school: 0, groups: 1, wander: 0.4, dart: 0.04, hover: 0.7, bottom: 0.12 },
  },
  {
    key: 'huangsang',
    name: '黄颡鱼',
    count: 4,
    length: [0.12, 0.16],
    body: { H: 0.2, W: 0.2, skew: 0.75, hump: 0.0, headWide: 0.45 },
    tail: 'fork',
    tailH: 0.16,
    dorsal: 0.13,
    dorsalLen: 0.12,
    barbels: 8,
    metal: 0.05,
    finColor: '#6f5a2c',
    color(u, v, z, n) {
      const c = counterShade(C('#3a2e18'), C('#c49a3a'), C('#e7d49a'), v)
      // 背上几块深褐色鞍斑
      const saddle = sstep(0.4, 0.8, Math.sin(u * 13 + 1.2) * 0.5 + 0.5) * sstep(-0.1, 0.4, v)
      return mix(c, C('#2b2112'), saddle * 0.7)
    },
    behavior: { cruise: 0.06, burst: 0.5, turn: 1.6, depth: [-1.1, -0.5], school: 0, groups: 1, wander: 0.8, dart: 0.02, bottom: 0.03, hover: 0.4 },
  },
]

// ---------------- 几何 ----------------

function pushTri(arr, a, b, c) {
  arr.push(...a, ...b, ...c)
}

/** 鱼身：沿身长一圈圈椭圆截面，体高/体宽随位置变化；吻端收成一点 */
function bodyPart(sp, NX = 26, NA = 16) {
  const { H, W, skew, hump, headWide = 0 } = sp.body
  const pos = []
  const col = []
  const rings = []
  for (let i = 0; i <= NX; i++) {
    const u = i / NX
    const x = -0.5 + u
    const shape = Math.pow(Math.sin(Math.PI * Math.pow(Math.min(0.995, u * 0.97 + 0.025), skew)), 0.72)
    const h = H * Math.max(0.1, shape)
    const w = W * Math.max(0.1, shape) * (1 + headWide * sstep(0.55, 0.95, u))
    const yc = hump * h * 0.35 * Math.sin(Math.PI * u)
    const ring = []
    for (let a = 0; a < NA; a++) {
      const ang = (a / NA) * Math.PI * 2
      const vy = Math.sin(ang)
      const vz = Math.cos(ang)
      ring.push([x, yc + (vy * h) / 2, (vz * w) / 2, vy, vz, u])
    }
    rings.push(ring)
  }
  const color = new THREE.Color()
  const vert = (p) => {
    pos.push(p[0], p[1], p[2])
    const n = noise3(p[0] * 9, p[1] * 9, p[2] * 9)
    color.copy(sp.color(p[5], p[3], p[4], n))
    col.push(color.r, color.g, color.b)
  }
  for (let i = 0; i < NX; i++) {
    for (let a = 0; a < NA; a++) {
      const p00 = rings[i][a]
      const p01 = rings[i][(a + 1) % NA]
      const p10 = rings[i + 1][a]
      const p11 = rings[i + 1][(a + 1) % NA]
      ;[p00, p10, p01, p01, p10, p11].forEach(vert)
    }
  }
  // 尾柄端封口
  const tailC = [-0.5, rings[0][0][1] * 0 + rings[0].reduce((s, p) => s + p[1], 0) / NA, 0, 0, 0, 0]
  for (let a = 0; a < NA; a++) [rings[0][(a + 1) % NA], rings[0][a], tailC].forEach(vert)
  return { pos, col }
}

function finPart(sp) {
  const pos = []
  const H = sp.body.H
  const top = (u) => {
    const shape = Math.pow(Math.sin(Math.PI * Math.pow(u * 0.97 + 0.025, sp.body.skew)), 0.72)
    return sp.body.hump * H * shape * 0.35 * Math.sin(Math.PI * u) + (H * Math.max(0.1, shape)) / 2
  }
  // 尾鳍
  const th = sp.tailH
  if (sp.tail === 'fork') {
    pushTri(pos, [-0.47, 0.012, 0], [-0.76, th, 0], [-0.62, 0.0, 0])
    pushTri(pos, [-0.47, -0.012, 0], [-0.62, 0.0, 0], [-0.76, -th, 0])
  } else {
    const fan = 6
    for (let k = 0; k < fan; k++) {
      const a0 = -0.9 + (k / fan) * 1.8
      const a1 = -0.9 + ((k + 1) / fan) * 1.8
      pushTri(pos, [-0.47, 0, 0], [-0.47 - 0.24 * Math.cos(a0), th * Math.sin(a0) * 1.1, 0], [-0.47 - 0.24 * Math.cos(a1), th * Math.sin(a1) * 1.1, 0])
    }
  }
  // 背鳍：鳜鱼是一排硬棘
  const dl = sp.dorsalLen ?? 0.22
  const d0 = 0.5 - dl / 2 - 0.05
  if (sp.spiny) {
    const n = 9
    for (let k = 0; k < n; k++) {
      const ua = d0 + (k / n) * dl
      const ub = d0 + ((k + 1) / n) * dl
      const xa = -0.5 + ua
      const xb = -0.5 + ub
      pushTri(pos, [xa, top(ua) - 0.01, 0], [xa + 0.01, top(ua) + sp.dorsal * (k % 2 ? 0.7 : 1), 0], [xb, top(ub) - 0.01, 0])
    }
  } else {
    const xa = -0.5 + d0
    const xb = -0.5 + d0 + dl
    pushTri(pos, [xb, top(d0 + dl) - 0.01, 0], [xa, top(d0) - 0.01, 0], [xa + dl * 0.25, top(d0) + sp.dorsal, 0])
  }
  // 臀鳍
  const al = sp.anal ?? 0.07
  pushTri(pos, [-0.2, -H * 0.3, 0], [-0.32, -H * 0.3, 0], [-0.3, -H * 0.3 - al, 0])
  // 胸鳍、腹鳍：贴着身体两侧斜伸出去
  for (const s of [-1, 1]) {
    pushTri(pos, [0.28, -H * 0.18, s * sp.body.W * 0.42], [0.2, -H * 0.24, s * sp.body.W * 0.42], [0.12, -H * 0.42, s * sp.body.W * 0.95])
    pushTri(pos, [0.02, -H * 0.38, s * sp.body.W * 0.25], [-0.05, -H * 0.4, s * sp.body.W * 0.25], [-0.1, -H * 0.55, s * sp.body.W * 0.55])
  }
  return pos
}

function sphere(cx, cy, cz, r, seg = 6) {
  const g = new THREE.SphereGeometry(r, seg, seg - 2).toNonIndexed()
  g.translate(cx, cy, cz)
  return Array.from(g.attributes.position.array)
}

function rod(a, b, r) {
  const d = new THREE.Vector3(...b).sub(new THREE.Vector3(...a))
  const g = new THREE.CylinderGeometry(r * 0.4, r, d.length(), 4, 1, true).toNonIndexed()
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize()))
  g.translate((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2)
  return Array.from(g.attributes.position.array)
}

export function buildFishGeometry(sp) {
  const body = bodyPart(sp)
  const fins = finPart(sp)
  const finC = new THREE.Color(sp.finColor)
  const H = sp.body.H
  const W = sp.body.W * (1 + (sp.body.headWide ?? 0))
  // 眼睛
  const eyes = [...sphere(0.38, H * 0.08, W * 0.27, H * 0.07), ...sphere(0.38, H * 0.08, -W * 0.27, H * 0.07)]
  // 须
  let barbels = []
  const nb = sp.barbels ?? 0
  for (let k = 0; k < nb; k++) {
    const s = k % 2 ? 1 : -1
    const lvl = Math.floor(k / 2)
    const len = sp.key === 'huangsang' ? 0.22 - lvl * 0.04 : 0.06
    barbels = barbels.concat(rod([0.48, -H * 0.05 - lvl * 0.02, s * W * 0.12], [0.48 + len * 0.6, -H * 0.18 - lvl * 0.05, s * (W * 0.12 + len * 0.7)], 0.006))
  }
  // 鱼身合并顶点算平滑法线；鳍、眼、须保持薄片
  const bodyG = new THREE.BufferGeometry()
  bodyG.setAttribute('position', new THREE.Float32BufferAttribute(body.pos, 3))
  bodyG.setAttribute('color', new THREE.Float32BufferAttribute(body.col, 3))
  const smooth = mergeVertices(bodyG, 1e-5)
  smooth.computeVertexNormals()
  const rest = [...fins, ...eyes, ...barbels]
  const col = []
  for (let i = 0; i < fins.length / 3; i++) col.push(finC.r, finC.g, finC.b)
  for (let i = 0; i < eyes.length / 3; i++) col.push(0.04, 0.04, 0.05)
  const bc = new THREE.Color(sp.finColor).multiplyScalar(0.8)
  for (let i = 0; i < barbels.length / 3; i++) col.push(bc.r, bc.g, bc.b)
  const restG = new THREE.BufferGeometry()
  restG.setAttribute('position', new THREE.Float32BufferAttribute(rest, 3))
  restG.setAttribute('color', new THREE.Float32BufferAttribute(col, 3))
  restG.computeVertexNormals()
  return mergeGeometries([smooth.toNonIndexed(), restG])
}
