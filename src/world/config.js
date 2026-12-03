// 树脂块尺寸、水位、调色板：整个场景只从这里取数，换题材时先改这里

export const BLOCK = {
  halfW: 3.4,
  halfD: 3.3,
  radius: 0.5,
  bottom: -1.25, // 树脂块底面（水下最深处）
  base: 0.14, // 底座厚度
  inset: 0.014, // 地形比树脂壁往里缩一点，壁和土层不打架
}

export const WATER_LEVEL = 0

// 漓江：玉绿色的水，灰白石灰岩，浓绿灌木
export const PALETTE = {
  background: '#ffffff',
  contactShadow: '#7d6a58',
  base: '#ece6e1',

  water: '#a3a4c8',
  waterDeep: '#56608e',
  foam: '#f6fffc',
  rim: '#ffe7cf',
  resinTint: '#e3dcef',

  bedShallow: '#d9cba4',
  bedDeep: '#a39b78',
  bedAlgae: '#7b8a58',
  pebbleLight: '#ddd2b6',
  pebbleDark: '#b3a78b',

  rockLight: '#cdb7a4',
  rockMid: '#6c635b',
  rockDark: '#302b29',
  rockOchre: '#b08a6a',
  rockWet: '#2b2826',

  foliage: ['#1a2a1f', '#1f3123', '#253826', '#2b3f2a', '#1c2c24', '#18281f'],
  foliageSunlit: ['#6b6a35', '#7a7238', '#5d6232'],
  grass: ['#7c8f45', '#8c9c4e', '#6f8440'],
  paddy: ['#a4b84e', '#c4c56a', '#8fae47', '#b9c45e'],
  paddyRidge: '#7a6f4e',
  dirt: '#c7b58b',
  soil: '#6c5a43',
  strata: ['#c8bc9f', '#b3a688', '#d4c9ad', '#a29579'],

  bamboo: ['#8fae4c', '#a5c05c', '#7c9c40'],
  bambooRaft: '#ccb873',
  bambooRaftDark: '#a38d4f',
  wallWhite: '#eee8dc',
  wallGrey: '#a59f94',
  roof: '#3d4147',
  wood: '#7a5a3c',

  clothBlue: '#34465f',
  skin: '#c8946c',
  straw: '#e2c47c',
  strawDark: '#9a6c3c',
  cormorant: '#1c1f22',
  beak: '#e0a83c',
  parasol: '#e9b23a',
  buffalo: '#3c3a38',
  horn: '#d8cfbd',

  sun: '#ffae66',
  skyLight: '#b4a8cc',
  groundLight: '#2a2433',
}
