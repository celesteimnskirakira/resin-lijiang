import { BLOCK, WATER_LEVEL } from './config.js'
import { blockSdf, heightAt } from './terrain.js'
import { karstFootprint } from './karst.js'

// 江底高度的缓存网格：鱼每帧都要查好几次，直接算地形太慢
const N = 160
let grid = null

function build() {
  grid = new Float32Array(N * N)
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const x = ((i / (N - 1)) * 2 - 1) * BLOCK.halfW
      const z = ((j / (N - 1)) * 2 - 1) * BLOCK.halfD
      const foot = karstFootprint(x, z)
      // 峰脚当作一直到水面的实心
      grid[j * N + i] = foot > -Infinity ? WATER_LEVEL + 0.2 : heightAt(x, z)
    }
  }
}

/** 江底（或峰脚）高度，双线性插值 */
export function bedAt(x, z) {
  if (!grid) build()
  const fx = ((x / BLOCK.halfW + 1) / 2) * (N - 1)
  const fz = ((z / BLOCK.halfD + 1) / 2) * (N - 1)
  if (fx < 0 || fz < 0 || fx > N - 1 || fz > N - 1) return 10
  const i = Math.min(N - 2, Math.floor(fx))
  const j = Math.min(N - 2, Math.floor(fz))
  const tx = fx - i
  const tz = fz - j
  const a = grid[j * N + i]
  const b = grid[j * N + i + 1]
  const c = grid[(j + 1) * N + i]
  const d = grid[(j + 1) * N + i + 1]
  return (a * (1 - tx) + b * tx) * (1 - tz) + (c * (1 - tx) + d * tx) * tz
}

/** 一点离「安全水域」边界还有多远：离树脂壁、江底、水面都留出余量。正数在水里 */
export function waterRoom(x, y, z, clearance = 0.05) {
  const wall = -blockSdf(x, z) - 0.12
  const floor = y - (bedAt(x, z) + clearance)
  const ceil = WATER_LEVEL - 0.05 - y
  return Math.min(wall, floor, ceil)
}
