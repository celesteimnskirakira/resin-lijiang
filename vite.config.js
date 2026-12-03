import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import fs from 'node:fs'
import path from 'node:path'

// 开发时用：截图模式把画布 POST 到 /__shot，存进 ref/ 方便和原图比对
const shotSaver = {
  name: 'shot-saver',
  configureServer(server) {
    server.middlewares.use('/__shot', (req, res) => {
      const name = (new URL(req.url, 'http://x').searchParams.get('name') || 'render').replace(/[^\w-]/g, '')
      let body = ''
      req.on('data', (c) => (body += c))
      req.on('end', () => {
        const b64 = body.replace(/^data:image\/png;base64,/, '')
        fs.writeFileSync(path.resolve('ref', `${name}.png`), Buffer.from(b64, 'base64'))
        res.end('ok')
      })
    })
  },
}

export default defineConfig({ plugins: [react(), shotSaver], base: './' })
