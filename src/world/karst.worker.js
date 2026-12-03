// 后台线程里生成喀斯特峰（MarchingCubes 要几秒，不能卡住页面）
import { buildKarst } from './karst.js'

self.onmessage = (e) => {
  const t0 = performance.now()
  const k = buildKarst(e.data.foliage, e.data.indices)
  const ms = Math.round(performance.now() - t0)
  const g = k.geometry
  const attrs = {}
  const transfer = []
  for (const name of ['position', 'normal', 'aVeg', 'aOcc']) {
    const a = g.attributes[name]
    attrs[name] = { array: a.array, itemSize: a.itemSize }
    transfer.push(a.array.buffer)
  }
  self.postMessage({ attrs, spots: k.spots, ms }, transfer)
}
