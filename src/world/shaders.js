import { BLOCK } from './config'

const f = (n) => n.toFixed(5)

export const commonGlsl = /* glsl */ `
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash12(i), hash12(i + vec2(1.0, 0.0)), u.x),
             mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), u.x), u.y);
}
float blockSdf(vec2 p) {
  vec2 q = abs(p) - vec2(${f(BLOCK.halfW - BLOCK.radius)}, ${f(BLOCK.halfD - BLOCK.radius)});
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - ${f(BLOCK.radius)};
}
vec2 blockUv(vec2 p) {
  return p / vec2(${f(BLOCK.halfW * 2)}, ${f(BLOCK.halfD * 2)}) + 0.5;
}
/** 两层错开流动的噪声相等处连成亮线：浅水底的焦散 */
float caustic(vec2 p, float t) {
  vec2 q = p * 5.5;
  float a = vnoise(q + vec2(t * 0.35, t * 0.2));
  float b = vnoise(q * 1.37 + vec2(-t * 0.3, t * 0.27) + 4.1);
  float l = 1.0 - abs(a - b) * 3.2;
  return pow(clamp(l, 0.0, 1.0), 5.0);
}
uniform vec3 uSkyHorizon;
uniform vec3 uSkyMid;
uniform vec3 uSkyTop;
/** 天空：地平线 → 中段 → 头顶三段渐变，颜色随场景预设切换 */
vec3 studioSky(vec3 r) {
  // 夕阳：地平线橙金，往上过渡到粉紫，头顶是暮蓝
  vec3 sky = mix(uSkyHorizon, uSkyMid, smoothstep(0.0, 0.25, r.y));
  sky = mix(sky, uSkyTop, smoothstep(0.2, 0.75, r.y));
  return sky;
}
`

export const waterVertex = /* glsl */ `
uniform mat4 textureMatrix;
varying vec4 vReflUv;
varying vec3 vWorld;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  vReflUv = textureMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`

export const RIPPLES = 16
export const RAFTS = 2

export const waterFragment = /* glsl */ `
uniform sampler2D tDiffuse;   // 倒影（Reflector 渲染，透明处 alpha=0）
uniform sampler2D tRefract;   // 水面以下的场景
uniform sampler2D uHeight;    // 地形高度图
uniform vec2 uResolution;
uniform float uTime;
uniform float uWaterLevel;
uniform vec3 uWaterColor;
uniform vec3 uDeepColor;
uniform vec3 uFoam;
uniform vec3 uRim;
uniform vec3 uSunDir;
uniform float uClarity;
uniform float uReflect;
uniform float uWave;
uniform vec4 uRipples[${RIPPLES}];
uniform vec4 uRafts[${RAFTS}];
uniform float uReflBlur;
uniform float uDebug;
uniform float uGlitter;
uniform float uSkyRefl;
uniform vec3 uSunColorW;
varying vec4 vReflUv;
varying vec3 vWorld;

${commonGlsl}

vec2 windSlope(vec2 p) {
  float e = 0.02;
  float t = uTime;
  #define W(q) (vnoise((q) * 3.0 + vec2(t * 0.22, t * 0.1)) + 0.5 * vnoise((q) * 7.3 - vec2(t * 0.12, t * 0.3)))
  float b = W(p);
  return vec2(W(p + vec2(e, 0.0)) - b, W(p + vec2(0.0, e)) - b) / e;
}

void main() {
  vec2 p = vWorld.xz;
  float inside = -blockSdf(p);
  if (inside < 0.0) discard;
  float ground = texture2D(uHeight, blockUv(p)).r;
  float depth = uWaterLevel - ground;
  if (depth < -0.03) discard;
  depth = max(depth, 0.0);
  float shoreFade = smoothstep(0.0, 0.12, depth);

  // ---- 起伏：风吹的细纹 + 鼠标划出的波纹 ----
  vec2 slope = windSlope(p) * 0.012 * uWave * (0.4 + 0.6 * shoreFade);
  float ripple = 0.0;
  vec2 rslope = vec2(0.0);
  for (int i = 0; i < ${RIPPLES}; i++) {
    vec4 r = uRipples[i];
    if (r.w <= 0.0) continue;
    float age = uTime - r.z;
    if (age < 0.0 || age > 4.5) continue;
    vec2 d = p - r.xy;
    float dist = length(d) + 1e-4;
    float env = exp(-pow((dist - age * 0.55) / 0.22, 2.0)) * exp(-age * 0.6) * r.w;
    float ph = dist * 30.0 - age * 15.0;
    ripple += sin(ph) * env;
    rslope += d / dist * cos(ph) * env * 0.17;
  }

  slope += rslope;
  // 这一点有没有波纹经过：用来让碎金跟着波纹走
  float rmask = smoothstep(0.02, 0.12, length(rslope));

  // ---- 竹筏：贴着船身一圈白沫，后面拖出八字形的尾迹 ----
  float wake = 0.0;
  for (int i = 0; i < ${RAFTS}; i++) {
    vec4 r = uRafts[i];
    if (r.w <= 0.0) continue;
    vec2 fw = vec2(cos(r.z), sin(r.z));
    vec2 d = p - r.xy;
    float along = dot(d, fw);
    float lat = dot(d, vec2(-fw.y, fw.x));
    vec2 q = abs(vec2(along, lat)) - vec2(0.68, 0.04);
    float bd = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0);
    wake += (1.0 - smoothstep(0.0, 0.03, bd)) * 0.7;
    float behind = -along - 0.66;
    if (behind > 0.0) {
      float line = exp(-abs(abs(lat) - 0.05 - behind * 0.3) * 60.0) * exp(-behind * 2.2) * r.w;
      wake += line;
      slope += vec2(sin(behind * 40.0 - uTime * 6.0)) * line * 0.08;
    }
  }

  vec3 n = normalize(vec3(-slope.x, 1.0, -slope.y));
  vec3 v = normalize(cameraPosition - vWorld);

  // ---- 透射：水下的东西按坡度错位，再按深度被水吸收 ----
  vec2 screenUv = gl_FragCoord.xy / uResolution;
  vec2 bend = vec2(n.x, -n.z) * 0.04 * shoreFade;
  vec3 under = texture2D(tRefract, screenUv + bend).rgb;
  // 江底本身已染成深水色；吸收只算到一定深度，靠近水面游的鱼才透得出来
  vec3 trans = exp(-min(depth, 0.45) * vec3(3.2, 1.25, 1.55) * uClarity);
  vec3 tone = mix(uWaterColor, uDeepColor, smoothstep(0.1, 0.95, depth));
  vec3 color = under * trans + tone * (1.0 - trans);

  // ---- 反射：摄影棚天光 + 山的倒影 ----
  vec3 rv = reflect(-v, n);
  float fresnel = 0.02 + 0.98 * pow(1.0 - clamp(dot(n, v), 0.0, 1.0), 5.0);
  // 天空反射：夕阳下压低，水才是通透的，不是一层白皮
  color = mix(color, studioSky(rv), clamp(fresnel * 0.9, 0.0, 0.45) * uSkyRefl);
  vec2 ruv = vReflUv.xy / vReflUv.w + vec2(n.x, n.z) * 0.03;
  // 长曝光：倒影沿竖直方向拉开
  vec4 refl = vec4(0.0);
  float wsum = 0.0;
  for (int k = -4; k <= 4; k++) {
    float wk = exp(-float(k * k) / 8.0);
    refl += texture2D(tDiffuse, ruv + vec2(0.0, float(k) * uReflBlur)) * wk;
    wsum += wk;
  }
  refl /= wsum;
  color = mix(color, refl.rgb, refl.a * clamp(uReflect * (0.28 + fresnel * 1.5), 0.0, 0.9) * shoreFade);

  // 波纹的明暗：迎光面亮、背光面暗，划出的圈才看得见
  float facing = dot(vec2(n.x, n.z), normalize(uSunDir.xz));
  color *= 1.0 - clamp(facing * 1.6, -0.22, 0.2);
  // 波纹：迎光的波面亮、背光的暗，波峰上带一点天光的亮线
  float rshade = dot(rslope, normalize(uSunDir.xz + 1e-4)) * 2.2;
  color *= 1.0 - clamp(rshade, -0.38, 0.38);
  color += studioSky(vec3(0.0, 0.6, 0.0)) * smoothstep(0.08, 0.45, ripple) * 0.14;

  // 太阳高光 + 细碎闪点
  float spec = pow(max(dot(rv, normalize(uSunDir)), 0.0), 380.0);
  float sparkle = step(0.985, vnoise(p * 60.0 + uTime * 0.7)) * pow(max(dot(rv, normalize(uSunDir)), 0.0), 18.0);
  // 朝太阳那一侧的江面泛暖金，背光那侧留冷紫
  float sunward = pow(max(dot(normalize(vec3(rv.x, 0.25, rv.z)), normalize(vec3(uSunDir.x, 0.25, uSunDir.z))), 0.0), 7.0);
  color = mix(color, color * vec3(1.3, 0.98, 0.78) + uSunColorW * 0.06, sunward * 0.4 * uGlitter);

  // ---- 波光粼粼：太阳在山后，逆光看江面，细碎的波尖各自反射一下太阳 ----
  vec3 sunD = normalize(uSunDir);
  vec2 gp = p * 30.0;
  vec2 gn = vec2(vnoise(gp + vec2(uTime * 0.9, uTime * 0.35)) - vnoise(gp * 1.7 - vec2(uTime * 0.45, uTime * 1.05)),
                 vnoise(gp * 1.3 + vec2(3.1, -uTime * 0.8)) - vnoise(gp * 0.8 + vec2(uTime * 0.6, 1.7)));
  // 波纹经过的地方，波面的坡度说了算：碎金顺着水圈排开
  vec3 ng = normalize(n + vec3(gn.x, 0.0, gn.y) * 0.32 * (1.0 - 0.6 * rmask));
  float glint = pow(max(dot(reflect(-v, ng), sunD), 0.0), 1400.0);
  // 太阳倒影那一条光带：只有光带里才有闪点，越靠中间越密越亮
  float rd = max(dot(rv, sunD), 0.0);
  float sheen = pow(rd, 60.0);
  float band = smoothstep(0.1, 0.7, pow(rd, 320.0));
  // 光带里的闪点再稀疏一点，一闪一闪
  float sparse = smoothstep(0.55, 0.8, vnoise(p * 9.0 + vec2(uTime * 0.25, -uTime * 0.2)));
  // 光带只体现为碎金闪点，不铺一层均匀的橙色
  color += uSunColorW * sheen * 0.08 * uGlitter;
  color += mix(uSunColorW, vec3(1.0), 0.4) * glint * band * (4.0 + 10.0 * sparse) * uGlitter;
  // 波纹的斜面把太阳反进眼睛：水圈上亮起一道道金色的弧，跟着波纹一起荡开
  // 只在朝太阳的那一片水里、而且被细碎的波尖打断成一粒粒，不是一整圈金环
  float rgold = pow(max(dot(reflect(-v, n), sunD), 0.0), 240.0) * rmask * smoothstep(0.02, 0.4, pow(rd, 30.0));
  float rbreak = smoothstep(0.45, 0.75, vnoise(p * 70.0 + vec2(uTime * 1.3, -uTime * 0.9)));
  color += mix(uSunColorW, vec3(1.0), 0.3) * rgold * rbreak * 4.0 * uGlitter;

  // ---- 浪花：岸边一线白沫 + 竹筏尾迹 ----
  float shore = 1.0 - smoothstep(0.0, 0.045, depth);
  float breakup = vnoise(p * 34.0 + vec2(uTime * 0.6, -uTime * 0.4));
  // 漓江是平静的河，峰脚直插水里不起白浪：贴岸处只是水色压暗一点（湿痕、接触阴影），
  // 偶尔有一点很淡的、断断续续的水沫
  color *= 1.0 - 0.28 * shore;
  float foam = shore * smoothstep(0.7, 0.9, breakup) * 0.18;
  foam += clamp(wake, 0.0, 1.0) * smoothstep(0.3, 0.6, breakup + 0.25);
  color = mix(color, uFoam, clamp(foam, 0.0, 0.92));

  // 树脂顶面边缘的弯月面亮线
  float meniscus = 1.0 - smoothstep(0.0, 0.03, inside);
  color = mix(color, uRim, meniscus * 0.55);
  color += uRim * (1.0 - smoothstep(0.0, 0.007, inside)) * 0.35;

  gl_FragColor = vec4(color, 1.0);
  // 开发调试：单独看某一项
  if (uDebug > 0.5 && uDebug < 1.5) gl_FragColor = vec4(under, 1.0);
  if (uDebug > 1.5 && uDebug < 2.5) gl_FragColor = vec4(trans, 1.0);
  if (uDebug > 2.5 && uDebug < 3.5) gl_FragColor = vec4(vec3(depth), 1.0);
  if (uDebug > 3.5) gl_FragColor = vec4(refl.rgb * refl.a, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`

/**
 * 给标准材质打补丁：
 * - underwater：水下焦散、水线湿痕
 * - haze：空气透视，越靠后的山越淡、越蓝（照参考图里峰峦的层次）
 */
export function patchSurface(material, uniforms, { underwater = true, haze = true } = {}) {
  const prev = material.onBeforeCompile
  material.onBeforeCompile = (shader, renderer) => {
    prev?.call(material, shader, renderer)
    Object.assign(shader.uniforms, uniforms)
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWorldPos;\nvarying vec3 vWorldNormal;')
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        vec4 wpos = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          wpos = instanceMatrix * wpos;
        #endif
        vWorldPos = (modelMatrix * wpos).xyz;
        vWorldNormal = normalize(transpose(mat3(viewMatrix)) * transformedNormal);`
      )
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vWorldPos;
        varying vec3 vWorldNormal;
        uniform float uTime;
        uniform float uWaterLevel;
        uniform vec3 uSunColor;
        uniform vec3 uHazeColor;
        uniform float uHaze;
        uniform vec3 uDeepTint;
        uniform float uDeepMix;
        uniform float uDeepRange;
        uniform vec3 uSunDirW;
        ${commonGlsl}`
      )
      .replace(
        '#include <opaque_fragment>',
        `${
          underwater
            ? `{
          float below = uWaterLevel - vWorldPos.y;
          if (below > 0.0) {
            float c = caustic(vWorldPos.xz, uTime);
            float fade = smoothstep(0.0, 0.05, below) * exp(-below * 1.5);
            outgoingLight += diffuseColor.rgb * uSunColor * c * fade * 0.7;
            // 越深越被江水吞掉，透过树脂看是渐变的深水
            outgoingLight = mix(outgoingLight, uDeepTint, smoothstep(0.0, uDeepRange, below) * uDeepMix);
          } else {
            outgoingLight *= mix(0.78, 1.0, smoothstep(0.0, 0.035, -below));
          }
        }`
            : ''
        }
        ${
          haze
            ? `{
          // 往后排越远，雾霭越重；山脚比山顶更朦胧
          float back = smoothstep(-0.6, -3.4, vWorldPos.z);
          float low = 1.0 - 0.35 * smoothstep(0.2, 2.6, vWorldPos.y);
          // 逆光：朝着太阳看过去，雾被照亮成一层金光，山的轮廓发亮
          vec3 viewDir = normalize(vWorldPos - cameraPosition);
          float fwd = pow(max(dot(viewDir, normalize(uSunDirW)), 0.0), 5.0);
          vec3 haze = uHazeColor * (1.0 + 0.7 * fwd);
          outgoingLight = mix(outgoingLight, haze, clamp(uHaze * back * low * (1.0 + 0.6 * fwd), 0.0, 0.92) * step(uWaterLevel, vWorldPos.y));
        }`
            : ''
        }
        #include <opaque_fragment>`
      )
  }
  material.customProgramCacheKey = () => `surface-${underwater}-${haze}`
  material.needsUpdate = true
  return material
}

export const patchUnderwater = (material, uniforms) => patchSurface(material, uniforms, { haze: false })
