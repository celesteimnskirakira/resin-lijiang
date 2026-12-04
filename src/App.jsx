import { Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { Leva, useControls } from 'leva'
import { PerformanceMonitor } from '@react-three/drei'
import * as THREE from 'three'
import { Scene } from './scene/Scene'
import { QUALITY } from './world/shared'
import { PRESETS } from './world/presets'
import { loadKarst, onKarstProgress } from './world/karstLoader'

const params = new URLSearchParams(location.search)
// 开发用：?shot 时固定画布尺寸，稳定后把画面存到 ref/<name>.png，方便和参考图并排看
const SHOT = params.has('shot')
const SHOT_SIZE = { width: 1200, height: 760 }
// 录屏模式：?record 隐藏所有界面、不自动降画质；键盘 1/2 切场景，H 显示/隐藏界面
const RECORD = params.has('record')

// 按设备选初始画质：手机/触屏、内存小的用低画质，核数少的用中画质；?quality=low|medium|high 可手动指定
function initialQuality() {
  const q = params.get('quality')
  if (q && ['low', 'medium', 'high'].includes(q)) return q
  const coarse = matchMedia('(pointer: coarse)').matches
  const mem = navigator.deviceMemory ?? 8
  const cores = navigator.hardwareConcurrency ?? 8
  if (coarse || mem <= 4) return 'low'
  if (cores <= 4) return 'medium'
  return 'high'
}
const DOWNGRADE = { high: 'medium', medium: 'low', low: 'low' }

/** 山峰生成好、页面再稳定几秒后才开始看帧率（避开加载时的卡顿），一直掉帧就降一档 */
function AutoQuality({ quality, onDowngrade }) {
  const [armed, setArmed] = useState(false)
  useEffect(() => {
    let t
    let alive = true
    loadKarst().then(() => {
      if (alive) t = setTimeout(() => setArmed(true), 6000)
    })
    return () => {
      alive = false
      clearTimeout(t)
    }
  }, [])
  if (!armed || quality === 'low') return null
  return <PerformanceMonitor ms={400} iterations={10} bounds={() => [24, 55]} flipflops={1} onDecline={() => onDowngrade(DOWNGRADE[quality])} />
}

/** 山峰生成好之前：画布模糊 + 中间一个转圈的提示 */
function LoadingOverlay({ ready }) {
  const [prog, setProg] = useState({ done: 0, total: 1 })
  useEffect(() => onKarstProgress(setProg), [])
  const pct = ready ? 100 : Math.round(10 + (prog.done / prog.total) * 85)
  return (
    <div className={`loading ${ready ? 'is-done' : ''}`} role="status" aria-live="polite" aria-hidden={ready}>
      <div className="spinner" />
      <div className="loading-text">正在生成漓江山峰 {pct}%</div>
    </div>
  )
}

function ShotCapture() {
  const { gl } = useThree()
  const n = useRef(0)
  useFrame(() => {
    n.current++
    if (n.current !== 240) return
    const data = gl.domElement.toDataURL('image/png')
    fetch('/__shot?name=' + (params.get('shot') || 'render'), { method: 'POST', body: data }).then(() => console.log('[shot] saved'))
  })
  return null
}

export default function App() {
  const [presetKey, setPresetKey] = useState(params.get('scene') === 'misty' ? 'misty' : 'sunset')
  const preset = PRESETS[presetKey]
  const L = PRESETS[presetKey].leva
  const [p, setLeva] = useControls(() => ({
    水色: L.水色,
    深水色: L.深水色,
    清澈度: { value: L.清澈度, min: 0.3, max: 3, step: 0.05 },
    倒影: { value: L.倒影, min: 0, max: 1.6, step: 0.05 },
    风纹: { value: L.风纹, min: 0, max: 3, step: 0.05 },
    雾霭: { value: L.雾霭, min: 0, max: 1, step: 0.05 },
    烟雨: { value: L.烟雨, min: 0, max: 1.2, step: 0.05 },
    太阳方位: { value: L.太阳方位, min: -180, max: 180, step: 1 },
    太阳高度: { value: L.太阳高度, min: 2, max: 85, step: 1 },
    景深: { value: 0.3, min: 0, max: 1, step: 0.05 },
    旋转灵敏度: { value: 1, min: 0.2, max: 2, step: 0.05 },
    画质: { value: initialQuality(), options: { 高: 'high', 中: 'medium', 低: 'low' } },
  }))
  const choose = (key) => {
    setPresetKey(key)
    setLeva(PRESETS[key].leva)
  }

  const settings = useMemo(() => {
    const az = THREE.MathUtils.degToRad(p.太阳方位)
    const el = THREE.MathUtils.degToRad(p.太阳高度)
    return {
      waterColor: p.水色,
      deepColor: p.深水色,
      clarity: p.清澈度,
      reflection: p.倒影,
      wave: p.风纹,
      haze: p.雾霭,
      mist: p.烟雨,
      sunDir: new THREE.Vector3(Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az)),
      dof: p.景深,
      rotateSpeed: p.旋转灵敏度,
    }
  }, [p])

  const quality = QUALITY[p.画质]
  const [touch] = useState(() => matchMedia('(pointer: coarse)').matches)
  const [ready, setReady] = useState(SHOT)
  const [showUi, setShowUi] = useState(!RECORD)
  useEffect(() => {
    if (!RECORD) return
    const onKey = (e) => {
      const keys = Object.keys(PRESETS)
      if (e.key === '1' || e.key === '2') choose(keys[Number(e.key) - 1])
      if (e.key === 'h' || e.key === 'H') setShowUi((v) => !v)
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  })

  return (
    <div className="app-shell">
      <div className={`stage ${ready ? '' : 'is-loading'}`} style={SHOT ? SHOT_SIZE : { width: '100vw', height: '100dvh' }}>
        <Canvas
          key={p.画质}
          className="scene-canvas"
          shadows
          dpr={SHOT ? 1 : quality.dpr}
          camera={{ fov: 25, near: 0.05, far: 140, position: [12, 13, 14] }}
          gl={{ antialias: true, powerPreference: 'high-performance', toneMapping: THREE.NoToneMapping, preserveDrawingBuffer: SHOT }}
        >
          <Suspense fallback={null}>
            <Scene settings={settings} quality={quality} preset={preset} onReady={() => setReady(true)} />
            {SHOT ? <ShotCapture /> : RECORD ? null : <AutoQuality quality={p.画质} onDowngrade={(q) => setLeva({ 画质: q })} />}
          </Suspense>
        </Canvas>
      </div>
      {SHOT ? null : <LoadingOverlay ready={ready} />}
      {SHOT || !showUi ? <Leva hidden /> : null}
      {SHOT || !showUi ? null : (
        <>
          <div className="preset-switch" role="tablist">
            {Object.entries(PRESETS).map(([key, pr]) => (
              <button key={key} role="tab" aria-selected={key === presetKey} className={key === presetKey ? 'on' : ''} onClick={() => choose(key)}>
                {pr.label}
              </button>
            ))}
          </div>
          <div className="scene-hint">{touch ? '划过水面起浪 · 拖动旋转' : '移动鼠标划水 · 按住拖动旋转'}</div>
          <div className="panel-wrap">
            <Leva collapsed titleBar={{ title: '场景调参', filter: false }} theme={{ colors: { accent1: '#3f6f93', accent2: '#5b8bb0' } }} />
          </div>
        </>
      )}
    </div>
  )
}
