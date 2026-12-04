import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { TOWERS } from './karst'

/*
 * 喀斯特峰只生成一次：页面一加载就在几个 Web Worker 里并行开工，结果缓存住。
 * 画质切换、画布重建都直接复用，不会再从头算。
 */
let promise = null
export let karstReady = false

// 进度：几个 worker 里完成了几个，给加载提示用
const listeners = new Set()
let progress = { done: 0, total: 1 }
export function onKarstProgress(cb) {
  listeners.add(cb)
  cb(progress)
  return () => listeners.delete(cb)
}
function report(done, total) {
  progress = { done, total }
  listeners.forEach((cb) => cb(progress))
}

export function loadKarst() {
  if (promise) return promise
  promise = new Promise((resolve) => {
    const n = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 1))
    const jobs = Array.from({ length: n }, (_, w) => TOWERS.map((_, i) => i).filter((i) => i % n === w))
    const results = []
    const t0 = performance.now()
    report(0, jobs.length)
    jobs.forEach((indices) => {
      const worker = new Worker(new URL('./karst.worker.js', import.meta.url), { type: 'module' })
      worker.onerror = (err) => console.error('[karst] worker failed:', err.message || err)
      worker.onmessage = (e) => {
        const g = new THREE.BufferGeometry()
        for (const [name, a] of Object.entries(e.data.attrs)) g.setAttribute(name, new THREE.BufferAttribute(a.array, a.itemSize))
        results.push({ geometry: g, spots: e.data.spots })
        worker.terminate()
        report(results.length, jobs.length)
        if (results.length === jobs.length) {
          const geometry = mergeGeometries(results.map((r) => r.geometry))
          geometry.computeBoundingSphere()
          if (import.meta.env.DEV) console.log('[karst] built in', Math.round(performance.now() - t0), 'ms with', n, 'workers')
          karstReady = true
          resolve({ geometry, spots: results.flatMap((r) => r.spots) })
        }
      }
      worker.postMessage({ foliage: 1, indices })
    })
  })
  return promise
}

// 模块一被引用就开工，和主线程的初始化并行
loadKarst()
