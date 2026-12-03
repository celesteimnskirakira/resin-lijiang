# 树脂块 · 漓江 / Resin Li River

一块可以玩的树脂微缩漓江：两岸喀斯特峰丛夹着一江水，竹筏上的老渔翁一会儿坐着钓鱼、一会儿起身撑篙，水下有鱼群和水草，峰腰缠着会被鼠标拨散的云雾。

A playable resin-block miniature of the Li River in Guilin — karst towers, a fisherman who alternates between fishing and poling his bamboo raft, fish and waterweed under the surface, and volumetric mist you can stir with your mouse.

## 怎么玩

- **移动鼠标**划过水面起波纹，划过云雾把雾拨散
- **按住拖动**旋转，滚轮缩放
- 左上角切换场景：**夕阳**（山后逆光、江心碎金）/ **烟雨青山**（峰腰白云、翡翠色江水）
- 右上角「场景调参」可以调水色、倒影、雾、太阳方位等
- 网址参数：`?scene=misty` 直接打开烟雨青山，`?quality=low|medium|high` 指定画质（默认按设备自动选，掉帧会自动降一档）

## 里面有什么

| | 做法 |
|---|---|
| 树脂块 | `MeshTransmissionMaterial` 侧壁 + 水面以下场景的折射缓冲共用 |
| 水面 | 自写着色器：平面倒影（长曝光模糊）、折射、焦散、鼠标波纹、太阳倒影里的碎金会跟着波纹走 |
| 喀斯特峰 | 有向距离场 + `MarchingCubes`，能做出岩龛、岩檐悬垂、水线溶蚀凹槽；在 Web Worker 里并行生成 |
| 山体表面 | 片元着色器里按世界坐标逐像素生成石灰岩水痕、层理和树冠起伏，并扰动法线 |
| 云雾 | postprocessing 后期里的体积光线步进：读深度、HG 相位、朝太阳自遮挡；鼠标划过会把雾推开、带走、飘散 |
| 竹筏和老翁 | 骨架动画：垂钓（浮漂、咬钩提竿）和撑篙（插篙起水圈、筏一冲一冲）之间自动切换 |
| 水下 | 7 种漓江常见鱼，各自漫游 + 聚群 + 避障 + 受惊四散；苦草、矮丛水草、青苔石 |

技术栈：Vite · React · @react-three/fiber · drei · postprocessing · three.js

## 本地运行

```bash
npm install
npm run dev     # http://localhost:5173
npm run build   # 输出到 dist/，纯静态，可以放到任何静态托管
```

## 致谢与参考

- 整体风格（树脂块微缩、摄影棚光、水面做法）受 [island.wuanwan.top](https://island.wuanwan.top)「树脂块微缩岛屿」启发。本项目代码是重写的，没有使用原站的代码。
- 体积雾的思路参考了 [ameobea/three-volumetric-pass](https://github.com/ameobea/three-volumetric-pass)、Inigo Quilez 的 Clouds，以及 Maxime Heckel 的 [On Shaping Light](https://blog.maximeheckel.com/posts/shaping-light-volumetric-lighting-with-post-processing-and-raymarching/)。
- 布局和竹筏摆位参考了一张漓江渔翁照片（`tools/solve_photo.py` 从照片里反推天际线和水岸线，结果在 `src/world/photo.json`）；照片本身有版权，不在仓库里。想用自己的照片，放到 `ref/photo.png` 再运行这个脚本即可。

## License

[MIT](./LICENSE)
