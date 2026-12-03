/*
 * 喀斯特峰的表面：不靠顶点色，在片元着色器里按世界坐标逐像素生成细节。
 *   - 石灰岩：灰白底，竖向流下来的黑色水痕、横向层理、零星锈黄，表面粗糙凹凸
 *   - 植被：起伏的树冠（一团团鼓包，缝隙发暗），颜色深浅不一
 *   - 法线扰动：用同一个高度函数的梯度去弯法线，近看有体积感
 * 植被分布由几何上的 aVeg 定大轮廓，再用噪声把边缘弄碎。
 */
const noiseGlsl = /* glsl */ `
float kHash(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float kNoise(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(kHash(i), kHash(i + vec3(1, 0, 0)), f.x), mix(kHash(i + vec3(0, 1, 0)), kHash(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(kHash(i + vec3(0, 0, 1)), kHash(i + vec3(1, 0, 1)), f.x), mix(kHash(i + vec3(0, 1, 1)), kHash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
float kFbm(vec3 p) {
  return kNoise(p) * 0.5 + kNoise(p * 2.03 + 1.7) * 0.25 + kNoise(p * 4.1 + 3.3) * 0.125;
}
// 表面高度：植被是一团团树冠鼓包，岩石是粗糙的竖向沟槽
float kHeight(vec3 p, float veg) {
  // 竖向溶沟 + 细碎的粗糙 + 偶尔一道横向裂隙
  float rock = kFbm(p * vec3(22.0, 4.0, 22.0)) * 0.6 + kNoise(p * 70.0) * 0.25 + smoothstep(0.82, 0.95, kNoise(vec3(p.x * 6.0, p.y * 40.0, p.z * 6.0))) * 0.35;
  float canopy = kFbm(p * 30.0) * 0.8 + kNoise(p * 80.0) * 0.2;
  return mix(rock, canopy, veg);
}
`

export function patchKarst(material, uniforms, { foliage = false } = {}) {
  const prev = material.onBeforeCompile
  material.onBeforeCompile = (shader, renderer) => {
    prev?.call(material, shader, renderer)
    Object.assign(shader.uniforms, uniforms)
    if (!foliage) {
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float aVeg;\nattribute float aOcc;\nvarying float vVeg;\nvarying float vOcc;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvVeg = aVeg;\nvOcc = aOcc;')
    }
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        ${foliage ? 'const float vOcc = 1.0;' : 'varying float vVeg;\nvarying float vOcc;'}
        uniform vec3 uVegTint;
        uniform vec3 uRockTint;
        ${noiseGlsl}`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        vec3 kWp = vWorldPos;
        vec3 kWn = normalize(vWorldNormal);
        float kVeg = ${foliage ? '1.0' : 'smoothstep(0.22, 0.5, vVeg + (kFbm(kWp * 5.0) - 0.45) * 0.55 + 0.08 * kWn.y)'};
        {
          // 石灰岩
          float streak = kFbm(vec3(kWp.x * 11.0, kWp.y * 1.3, kWp.z * 11.0));
          vec3 rock = mix(vec3(0.6, 0.58, 0.54), vec3(0.34, 0.33, 0.31), smoothstep(0.35, 0.65, kFbm(kWp * 3.0)));
          rock = mix(rock, vec3(0.08, 0.08, 0.08), smoothstep(0.46, 0.74, streak) * 0.85);
          // 细的黑色流痕
          rock *= 0.7 + 0.3 * smoothstep(0.25, 0.55, kNoise(vec3(kWp.x * 40.0, kWp.y * 3.0, kWp.z * 40.0)));
          rock = mix(rock, vec3(0.55, 0.42, 0.28), smoothstep(0.6, 0.85, kFbm(kWp * 2.2 + 7.0)) * 0.45);
          rock *= 0.92 + 0.12 * sin(kWp.y * 60.0 + kFbm(kWp * 8.0) * 6.0);
          rock *= uRockTint;
          // 植被：树冠亮、缝隙暗
          float canopy = kFbm(kWp * 30.0);
          vec3 green = mix(vec3(0.035, 0.07, 0.03), vec3(0.12, 0.2, 0.06), smoothstep(0.3, 0.75, canopy));
          green = mix(green, vec3(0.2, 0.24, 0.08), smoothstep(0.62, 0.85, kFbm(kWp * 7.0 + 11.0)) * 0.6);
          green *= uVegTint;
          diffuseColor.rgb = mix(rock, green, kVeg);
          // 岩龛、洞口、岩檐下面：凹进去的地方暗下去
          diffuseColor.rgb *= mix(0.35, 1.0, smoothstep(0.0, 0.85, vOcc));
        }`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        {
          float e = 0.006;
          float h0 = kHeight(kWp, kVeg);
          vec3 grad = vec3(kHeight(kWp + vec3(e, 0, 0), kVeg) - h0, kHeight(kWp + vec3(0, e, 0), kVeg) - h0, kHeight(kWp + vec3(0, 0, e), kVeg) - h0) / e;
          grad -= kWn * dot(grad, kWn);
          vec3 bent = normalize(kWn - grad * mix(0.032, 0.02, kVeg));
          normal = normalize((viewMatrix * vec4(bent, 0.0)).xyz);
        }`
      )
      .replace(
        '#include <aomap_fragment>',
        `#include <aomap_fragment>
        // 树冠缝隙和岩缝里的遮蔽
        reflectedLight.indirectDiffuse *= mix(0.55, 1.0, smoothstep(0.25, 0.65, kHeight(kWp, kVeg))) * mix(0.3, 1.0, vOcc);`
      )
  }
  material.customProgramCacheKey = () => `karst-${foliage}`
  material.needsUpdate = true
  return material
}
