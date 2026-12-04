/**
 * CORS 中间件（前端 :5173 → 后端 :8000）
 */
import { Context } from 'cordis'
import { config } from '../config'

export function apply(ctx: Context) {
  ctx.server.use(async (req, res, next) => {
    const origin = req.headers.get('origin')
    if (origin && config.server.corsOrigins.includes(origin)) {
      res.headers.set('Access-Control-Allow-Origin', origin)
      res.headers.set('Vary', 'Origin')
    }
    res.headers.set('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, PATCH, OPTIONS')
    res.headers.set('Access-Control-Allow-Headers', 'Content-Type, Authorization')
    if (req.method === 'OPTIONS') {
      res.status = 204
      return
    }
    await next()
  })
}

apply.inject = ['server']
