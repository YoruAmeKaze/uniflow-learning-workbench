import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Context } from 'cordis'
import Server from '@cordisjs/plugin-server'
import Database from '@cordisjs/plugin-database'
import MemoryDriver from '@cordisjs/plugin-database-memory'
import { apply as models } from '../models'
import { apply as assignmentRoutes } from './assignment'

test('assignment refresh reports invalid credentials, failure and partial success', async () => {
  const ctx = new Context()
  ctx.provide('auth', { verifyToken: async () => ({ uid: 1 }) } as any)
  await ctx.plugin(Database)
  await ctx.plugin(MemoryDriver, {})
  await ctx.plugin(Server, { host: '127.0.0.1', port: 0 })
  await ctx.plugin(models)
  await ctx.plugin(assignmentRoutes)
  await ctx.database.create('user', { id: 1, student_id: '1', username: 'test', is_active: true } as any)
  const address = ctx.server._http.address() as { port: number }
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input)
    if (url.includes('smartestu.cn/api/auth/login')) return new Response('', { status: 401 })
    if (url.includes('passport2.chaoxing.com/fanyalogin')) return Response.json({ status: true })
    if (url.includes('mooc1.chaoxing.com/visit/courses')) return new Response('<html></html>')
    return originalFetch(input, init)
  }) as typeof fetch
  const request = async (body: object) => {
    const response = await originalFetch(`http://127.0.0.1:${address.port}/api/assignments/refresh`, {
      method: 'POST', headers: { authorization: 'Bearer test', 'content-type': 'application/json' }, body: JSON.stringify(body),
    })
    return { status: response.status, body: await response.json() as any }
  }
  try {
    assert.equal((await request({ smartestu_id: 'student' })).status, 400)
    const failed = await request({ smartestu_id: 'student', smartestu_password: 'invalid' })
    assert.equal(failed.status, 502)
    assert.match(failed.body.message, /数你最灵.*401/)
    const partial = await request({ smartestu_id: 'student', smartestu_password: 'invalid', chaoxing_username: 'student', chaoxing_password: 'password' })
    assert.equal(partial.status, 200)
    assert.equal(partial.body.imported, 0)
    assert.match(partial.body.errors[0], /数你最灵.*401/)
  } finally {
    globalThis.fetch = originalFetch
    await new Promise<void>((resolve, reject) => ctx.server._http.close(error => error ? reject(error) : resolve()))
  }
})
