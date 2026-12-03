// 场景预设：网页上一键切换。leva 里的项会同步到调参面板，其余直接给场景用
export const PRESETS = {
  sunset: {
    label: '夕阳',
    leva: { 水色: '#3f6a72', 深水色: '#16303a', 清澈度: 0.75, 倒影: 0.8, 风纹: 0.25, 雾霭: 0.38, 烟雨: 0.35, 太阳方位: -162, 太阳高度: 27 },
    sun: { color: '#ffae66', intensity: 3.2 },
    hemi: { sky: '#b4a8cc', ground: '#2a2433', intensity: 0.8 },
    fill: { color: '#8291c9', intensity: 0.4 },
    haze: '#e4cfb0',
    deep: '#12262e',
    sky: { horizon: '#ff8f42', mid: '#c77380', top: '#434d8c' },
    glitter: 1,
    // 夕阳下水是通透的深青色，暖色只在太阳倒影那一条和逆光反射里
    skyRefl: 0.62,
    // 低角度的夕阳照不进深水：江底很快就沉进深青色
    deepMix: 0.93,
    deepRange: 0.7,
    grade: { saturation: 0, brightness: 0, contrast: 0 },
    // 夕阳：只有几缕逆光发金的薄雾，江面一层低雾
    mist: { low: 0.3, sun: 2.0, sky: '#6d5f7d', ground: '#3a3038', forward: 0.7, sigma: 4 },
    vegTint: [1, 1, 1],
    rockTint: [1.05, 0.98, 0.92],
  },
  misty: {
    // 参考图：两岸青峰夹江，白云缠在峰腰，江水翠绿
    label: '烟雨青山',
    leva: { 水色: '#74cfc4', 深水色: '#1f8a8a', 清澈度: 0.9, 倒影: 0.95, 风纹: 0.35, 雾霭: 0.42, 烟雨: 1, 太阳方位: -140, 太阳高度: 55 },
    sun: { color: '#fff7ea', intensity: 2.6 },
    hemi: { sky: '#d9eeff', ground: '#3f5f3a', intensity: 1.6 },
    fill: { color: '#c8e6ff', intensity: 0.6 },
    haze: '#eef5fb',
    deep: '#1a6b6e',
    sky: { horizon: '#eef8ff', mid: '#b4dcf5', top: '#3f8fd0' },
    glitter: 0.12,
    grade: { saturation: 0.18, brightness: 0.02, contrast: 0.05 },
    // 烟雨：峰腰缠着厚云，阴天的白，背光处发灰
    mist: { low: 0.5, sun: 0.9, sky: '#cfdbe4', ground: '#7d8d96', forward: 0.35, sigma: 4.5 },
    vegTint: [1.15, 1.45, 1.0],
    rockTint: [1.1, 1.12, 1.1],
  },
}
