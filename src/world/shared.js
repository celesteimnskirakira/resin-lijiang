import * as THREE from 'three'
import { PALETTE, WATER_LEVEL } from './config'
import { RAFTS, RIPPLES } from './shaders'

// 全场共用的 uniform：地形/道具的水下焦散 和 水面着色器都读这里
export const shared = {
  uTime: { value: 0 },
  uWaterLevel: { value: WATER_LEVEL },
  uSunColor: { value: new THREE.Color(PALETTE.sun) },
  // 夕阳下远山的暖色雾霭
  uHazeColor: { value: new THREE.Color('#e4cfb0') },
  uHaze: { value: 0.55 },
  uDeepTint: { value: new THREE.Color('#2f3560') },
  uSunDirW: { value: new THREE.Vector3(0, 1, 0) },
  uSkyHorizon: { value: new THREE.Color('#ff8f42') },
  uSkyMid: { value: new THREE.Color('#c77380') },
  uSkyTop: { value: new THREE.Color('#434d8c') },
  uGlitter: { value: 1 },
  uSkyRefl: { value: 1 },
  uDeepMix: { value: 0.78 },
  uDeepRange: { value: 1.4 },
  uVegTint: { value: new THREE.Vector3(1, 1, 1) },
  uRockTint: { value: new THREE.Vector3(1, 1, 1) },
}

export const ripples = Array.from({ length: RIPPLES }, () => new THREE.Vector4(0, 0, -100, 0))
export const rafts = Array.from({ length: RAFTS }, () => new THREE.Vector4(0, 0, 0, 0))

// 鼠标拨雾：最近几次划过的视线（起点+时间、方向+力度、划动速度）
export const MIST_STIRS = 12
export const mistStirO = Array.from({ length: MIST_STIRS }, () => new THREE.Vector4(0, 0, 0, -100))
export const mistStirD = Array.from({ length: MIST_STIRS }, () => new THREE.Vector4(0, 1, 0, 0))
export const mistStirV = Array.from({ length: MIST_STIRS }, () => new THREE.Vector4())
let stirCursor = 0
export function addMistStir(origin, dir, vel, strength) {
  mistStirO[stirCursor].set(origin.x, origin.y, origin.z, shared.uTime.value)
  mistStirD[stirCursor].set(dir.x, dir.y, dir.z, strength)
  mistStirV[stirCursor].set(vel.x, vel.y, vel.z, 0)
  stirCursor = (stirCursor + 1) % MIST_STIRS
}

let cursor = 0
export function addRipple(x, z, strength) {
  ripples[cursor].set(x, z, shared.uTime.value, strength)
  cursor = (cursor + 1) % RIPPLES
}

export const QUALITY = {
  high: { dpr: [1, 1.6], refract: 0.85, reflect: 768, foliage: 9000, bamboo: 70, shadow: 2048, samples: 4, multisampling: 4, dof: true, terrainRes: 300 },
  medium: { dpr: [1, 1.3], refract: 0.7, reflect: 512, foliage: 6000, bamboo: 50, shadow: 1024, samples: 3, multisampling: 0, dof: false, terrainRes: 240 },
  low: { dpr: [1, 1], refract: 0.5, reflect: 320, foliage: 3200, bamboo: 30, shadow: 1024, samples: 2, multisampling: 0, dof: false, terrainRes: 180 },
}
