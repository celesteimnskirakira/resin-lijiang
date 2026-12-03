import { forwardRef, useEffect, useMemo } from 'react'
import { useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { BlendFunction, Effect, EffectAttribute } from 'postprocessing'
import { BLOCK, WATER_LEVEL } from '../world/config'
import { buildMistMap } from '../world/karst'
import { addMistStir, MIST_STIRS, mistStirD, mistStirO, mistStirV, shared } from '../world/shared'

/*
 * 体积云雾（后期光线步进）
 *
 * 思路参考：
 *   - ameobea/three-volumetric-pass（pmndrs postprocessing 下的屏幕空间体积步进，按深度截断）
 *   - Inigo Quilez 的 Clouds（fbm 噪声塑形 + 朝光源再走几步算自遮挡）
 *   - Maxime Heckel《On Shaping Light》（postprocessing Effect 里读深度重建世界坐标）
 * 没有直接用这些包：前者锁定 three ≤ 0.159，@takram/three-clouds 是地球尺度的，
 * 这里只需要树脂块里那一小方空气，所以按同样的原理写了一个专用的。
 *
 * 雾的分布：每座峰的峰腰缠一圈（由 buildMistMap 预先算成一张 2D 贴图），加江面一层低雾，
 * 再用 3D fbm 噪声把边缘蚀成一缕一缕的，随风慢慢飘。
 * 光照：Henyey–Greenstein 相位（逆光时雾边发亮）+ 朝太阳走三步的自遮挡 + 天光/地面环境光。
 */

const fragment = /* glsl */ `
uniform mat4 uMistInvProj;
uniform mat4 uMistCamWorld;
uniform vec3 uMistCamPos;
uniform float uMistTime;
uniform vec3 uMistSunDir;
uniform vec3 uMistSunColor;
uniform vec3 uMistSkyAmb;
uniform vec3 uMistGroundAmb;
uniform float uMistAmount;
uniform float uMistLow;
uniform float uMistSigma;
uniform float uMistForward;
uniform vec3 uMistBoxMin;
uniform vec3 uMistBoxMax;
uniform vec2 uMistHalf;
uniform sampler2D uMistMap;
uniform vec4 uMistStirO[${MIST_STIRS}];
uniform vec4 uMistStirD[${MIST_STIRS}];
uniform vec4 uMistStirV[${MIST_STIRS}];

float mistHash(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float mistNoise(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(mistHash(i), mistHash(i + vec3(1, 0, 0)), f.x), mix(mistHash(i + vec3(0, 1, 0)), mistHash(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(mistHash(i + vec3(0, 0, 1)), mistHash(i + vec3(1, 0, 1)), f.x), mix(mistHash(i + vec3(0, 1, 1)), mistHash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
float mistFbm(vec3 p, int oct) {
  float s = 0.0;
  float a = 0.5;
  for (int i = 0; i < 5; i++) {
    if (i >= oct) break;
    s += a * mistNoise(p);
    p = p * 2.07 + vec3(1.7, 9.2, 3.1);
    a *= 0.5;
  }
  return s;
}

float mistDensity(vec3 p, int oct, bool stir) {
  vec2 muv = p.xz / (uMistHalf * 2.0) + 0.5;
  vec4 m = texture2D(uMistMap, muv);
  float center = m.g * 4.0 + 0.08 * sin(uMistTime * 0.15 + p.x * 1.3 + p.z * 0.7);
  float thick = max(m.b * 2.0, 0.04) * (0.85 + 0.3 * mistNoise(vec3(p.xz * 0.7, uMistTime * 0.05)));
  float band = m.r * exp(-pow((p.y - center) / thick, 2.0)) * uMistAmount;
  float low = uMistLow * exp(-max(p.y - ${WATER_LEVEL.toFixed(3)}, 0.0) / 0.12);
  float base = band + low;
  if (base < 0.015) return 0.0;
  // 鼠标划过：沿那条视线把雾拨开、顺着划动方向拖一下、绕视线打个旋，几秒后慢慢合拢
  float clear = 0.0;
  vec3 drag = vec3(0.0);
  if (stir) {
    for (int i = 0; i < ${MIST_STIRS}; i++) {
      vec4 o = uMistStirO[i];
      vec4 dd = uMistStirD[i];
      float age = uMistTime - o.w;
      if (dd.w <= 0.0 || age < 0.0 || age > 3.2) continue;
      vec3 rel = p - o.xyz;
      vec3 perp = rel - dd.xyz * dot(rel, dd.xyz);
      float pl = length(perp) + 1e-4;
      // 影响范围随时间扩大：雾被推开后继续往外飘散
      float rad = 0.2 + age * 0.22;
      float f = exp(-pl * pl / (rad * rad)) * dd.w * (1.0 - smoothstep(0.5, 3.2, age));
      clear = max(clear, f * 0.55);
      // 往外推 + 顺着划动方向带走 + 一点卷曲
      vec3 outward = perp / pl;
      drag += (outward * (0.12 + age * 0.3) + uMistStirV[i].xyz * (0.25 + age * 0.2) + cross(dd.xyz, outward) * 0.12) * f;
    }
  }
  // 雾在飘：先用一层低频噪声把空间扭一扭（一缕缕拉长、翻卷），再整体顺风漂
  vec3 pw = p - drag;
  vec3 warp = vec3(mistNoise(pw * 0.9 + vec3(0.0, uMistTime * 0.07, 3.1)), mistNoise(pw * 0.9 + vec3(5.2, uMistTime * 0.05, 1.3)), mistNoise(pw * 0.9 + vec3(9.4, uMistTime * 0.06, 7.7))) - 0.5;
  vec3 q = (pw + warp * 0.55) * vec3(1.2, 2.2, 1.2) + vec3(uMistTime * 0.11, uMistTime * 0.012, uMistTime * 0.04);
  float n = mistFbm(q, oct);
  // 边缘柔：噪声只是把雾蚀薄，不是一刀切
  float d = smoothstep(0.0, 0.9, n + base * 0.85 - 0.62) * min(base, 1.0);
  // 拨开的地方边缘也是毛的，不是一个干净的圆洞
  d *= 1.0 - clear * smoothstep(0.15, 0.6, 1.0 - n * 0.8);
  // 贴着树脂块边缘淡出
  vec2 e = uMistHalf - abs(p.xz);
  return d * smoothstep(0.0, 0.4, min(e.x, e.y));
}

void mainImage(const in vec4 inputColor, const in vec2 uv, const in float depth, out vec4 outputColor) {
  if (uMistAmount + uMistLow < 0.001) { outputColor = inputColor; return; }
  vec4 vp = uMistInvProj * vec4(uv * 2.0 - 1.0, 1.0, 1.0);
  vec3 dv = normalize(vp.xyz / vp.w);
  vec3 rd = normalize((uMistCamWorld * vec4(dv, 0.0)).xyz);
  float tScene = depth >= 0.99999 ? 1e6 : getViewZ(depth) / dv.z;

  vec3 inv = 1.0 / rd;
  vec3 t0 = (uMistBoxMin - uMistCamPos) * inv;
  vec3 t1 = (uMistBoxMax - uMistCamPos) * inv;
  vec3 tmn = min(t0, t1);
  vec3 tmx = max(t0, t1);
  float tn = max(max(tmn.x, tmn.y), max(tmn.z, 0.0));
  float tf = min(min(tmx.x, tmx.y), tmx.z);
  tf = min(tf, tScene);
  if (tf <= tn) { outputColor = inputColor; return; }

  const int STEPS = 44;
  float dt = (tf - tn) / float(STEPS);
  float jitter = fract(sin(dot(gl_FragCoord.xy + fract(uMistTime) * 97.0, vec2(12.9898, 78.233))) * 43758.5453);
  float cosT = dot(rd, uMistSunDir);
  float g = uMistForward;
  float hg = (1.0 - g * g) / pow(1.0 + g * g - 2.0 * g * cosT, 1.5);
  float phase = mix(1.0, hg, 0.75);

  float T = 1.0;
  vec3 acc = vec3(0.0);
  for (int i = 0; i < STEPS; i++) {
    float t = tn + (float(i) + jitter) * dt;
    vec3 p = uMistCamPos + rd * t;
    float d = mistDensity(p, 4, true);
    if (d < 0.003) continue;
    float ld = 0.0;
    for (int k = 1; k <= 3; k++) ld += mistDensity(p + uMistSunDir * 0.14 * float(k), 2, false);
    float Tl = exp(-ld * uMistSigma * 0.14);
    float powder = 1.0 - exp(-d * uMistSigma * 0.5);
    vec3 amb = mix(uMistGroundAmb, uMistSkyAmb, clamp((p.y + 0.2) / 2.5, 0.0, 1.0));
    vec3 L = uMistSunColor * Tl * phase * mix(0.45, 1.0, powder) + amb;
    float a = 1.0 - exp(-d * uMistSigma * dt);
    acc += T * a * L;
    T *= 1.0 - a;
    if (T < 0.02) break;
  }
  outputColor = vec4(inputColor.rgb * T + acc, inputColor.a);
}
`

class VolumetricMistEffect extends Effect {
  constructor() {
    super('VolumetricMistEffect', fragment, {
      blendFunction: BlendFunction.NORMAL,
      attributes: EffectAttribute.DEPTH,
      uniforms: new Map([
        ['uMistInvProj', new THREE.Uniform(new THREE.Matrix4())],
        ['uMistCamWorld', new THREE.Uniform(new THREE.Matrix4())],
        ['uMistCamPos', new THREE.Uniform(new THREE.Vector3())],
        ['uMistTime', new THREE.Uniform(0)],
        ['uMistSunDir', new THREE.Uniform(new THREE.Vector3(0, 1, 0))],
        ['uMistSunColor', new THREE.Uniform(new THREE.Color())],
        ['uMistSkyAmb', new THREE.Uniform(new THREE.Color())],
        ['uMistGroundAmb', new THREE.Uniform(new THREE.Color())],
        ['uMistAmount', new THREE.Uniform(1)],
        ['uMistLow', new THREE.Uniform(0.3)],
        ['uMistSigma', new THREE.Uniform(9)],
        ['uMistForward', new THREE.Uniform(0.55)],
        ['uMistBoxMin', new THREE.Uniform(new THREE.Vector3(-BLOCK.halfW, WATER_LEVEL, -BLOCK.halfD))],
        ['uMistBoxMax', new THREE.Uniform(new THREE.Vector3(BLOCK.halfW, 3.6, BLOCK.halfD))],
        ['uMistHalf', new THREE.Uniform(new THREE.Vector2(BLOCK.halfW, BLOCK.halfD))],
        ['uMistMap', new THREE.Uniform(null)],
        ['uMistStirO', new THREE.Uniform(mistStirO)],
        ['uMistStirD', new THREE.Uniform(mistStirD)],
        ['uMistStirV', new THREE.Uniform(mistStirV)],
      ]),
    })
    this.cam = null
  }
  set mainCamera(c) {
    this.cam = c
  }
  update() {
    const c = this.cam
    if (!c) return
    const u = this.uniforms
    u.get('uMistInvProj').value.copy(c.projectionMatrixInverse)
    u.get('uMistCamWorld').value.copy(c.matrixWorld)
    u.get('uMistCamPos').value.setFromMatrixPosition(c.matrixWorld)
    u.get('uMistTime').value = shared.uTime.value
    u.get('uMistSunDir').value.copy(shared.uSunDirW.value).normalize()
  }
}

/** 监听鼠标：每次划动记下当前视线和划动速度，交给雾去拨开 */
export function MistStirrer() {
  const { gl, camera } = useThree()
  useEffect(() => {
    const el = gl.domElement
    const ndc = new THREE.Vector2()
    const ray = new THREE.Raycaster()
    let last = null
    const onMove = (e) => {
      const r = el.getBoundingClientRect()
      ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1)
      ray.setFromCamera(ndc, camera)
      const t = shared.uTime.value
      // 在视线上取离块中心最近的那一点，算它这一帧挪了多少，当作划动速度
      const center = new THREE.Vector3(0, 1.2, 0)
      const along = center.clone().sub(ray.ray.origin).dot(ray.ray.direction)
      const pt = ray.ray.origin.clone().addScaledVector(ray.ray.direction, along)
      if (last && t - last.t < 0.035) return
      const vel = last ? pt.clone().sub(last.pt).divideScalar(Math.max(t - last.t, 0.016)) : new THREE.Vector3()
      const speed = vel.length()
      if (last && pt.distanceTo(last.pt) < 0.03) return
      addMistStir(ray.ray.origin, ray.ray.direction, vel.clampLength(0, 3), Math.min(1, 0.35 + speed * 0.25))
      last = { pt, t }
    }
    el.addEventListener('pointermove', onMove)
    return () => el.removeEventListener('pointermove', onMove)
  }, [gl, camera])
  return null
}

export const VolumetricMist = forwardRef(function VolumetricMist({ amount, low, sunColor, sunIntensity, sky, ground, forward, sigma }, ref) {
  const camera = useThree((s) => s.camera)
  const effect = useMemo(() => new VolumetricMistEffect(), [])
  const map = useMemo(buildMistMap, [])
  useEffect(() => {
    effect.mainCamera = camera
  }, [camera, effect])
  useEffect(() => {
    const u = effect.uniforms
    u.get('uMistMap').value = map
    u.get('uMistAmount').value = amount
    u.get('uMistLow').value = low
    u.get('uMistSunColor').value.set(sunColor).multiplyScalar(sunIntensity)
    u.get('uMistSkyAmb').value.set(sky)
    u.get('uMistGroundAmb').value.set(ground)
    u.get('uMistForward').value = forward
    u.get('uMistSigma').value = sigma
  }, [effect, map, amount, low, sunColor, sunIntensity, sky, ground, forward, sigma])
  return <primitive ref={ref} object={effect} dispose={null} />
})
