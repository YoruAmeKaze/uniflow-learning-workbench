import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Context } from 'cordis'
import Server from '@cordisjs/plugin-server'
import Database from '@cordisjs/plugin-database'
import MemoryDriver from '@cordisjs/plugin-database-memory'
import { apply as models } from '../models'
import { apply as resourceRoutes } from './resource'

test('resource authentication, administrator permissions and favorites are isolated', async () => {
  const ctx = new Context()
  ctx.provide('auth', { verifyToken: async (token: string) => ({ uid: Number(token) }) } as any)
  await ctx.plugin(Database)
  await ctx.plugin(MemoryDriver, {})
  await ctx.plugin(Server, { host: '127.0.0.1', port: 0 })
  await ctx.plugin(models)
  await ctx.plugin(resourceRoutes)
  const address = ctx.server._http.address() as { port: number }
  const request = async (path: string, token?: string, method = 'GET', body?: unknown) => {
    const response = await fetch(`http://127.0.0.1:${address.port}/api/resources${path}`, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) })
    return { status: response.status, body: await response.json() as any }
  }
  try {
    await ctx.database.create('user', { id: 1, student_id: '1', username: 'one', is_active: true, is_admin: false } as any)
    await ctx.database.create('user', { id: 2, student_id: '2', username: 'two', is_active: true, is_admin: false } as any)
    await ctx.database.create('user', { id: 3, student_id: '3', username: 'admin', is_active: true, is_admin: true } as any)
    const item = await ctx.database.create('resource', { uploader_id: 3, title: 'course notes', original_name: 'notes.txt', storage_key: 'nonexistent.txt', mime_type: 'text/plain', size_bytes: 10, course_id: null, category_id: null, description: 'notes', created_at: new Date(), updated_at: new Date() })
    await ctx.database.create('assignment', { user_id: 1, source: 'chaoxing', remote_id: 'a', title: '作业', course_name: '数学', submission_url: 'https://mooc1.chaoxing.com/mooc-ans/mooc2/work/dowork?courseId=12&classId=34&cpi=56' } as any)
    assert.equal((await request('/platform-courses')).status, 401)
    assert.equal((await request('/platform-courses', '1')).body.items.length, 1)
    assert.equal((await request('/platform-courses', '2')).body.items.length, 0)
    assert.equal((await request('')).status, 401)
    assert.equal((await request('/categories', '1', 'POST', { name: 'test' })).status, 403)
    assert.equal((await request(`/${item.id}`, '1', 'DELETE')).status, 403)
    assert.equal((await request('/categories', '3', 'POST', { name: 'test' })).status, 201)
    assert.equal((await request(`/${item.id}/favorite`, '1', 'POST')).body.favorite, true)
    assert.equal((await request('', '1')).body.items[0].favorite, true)
    assert.equal((await request('', '2')).body.items[0].favorite, false)
    assert.equal((await request(`/${item.id}/favorite`, '1', 'POST')).body.favorite, false)
    assert.equal((await request('', '1')).body.items[0].favorite, false)
    assert.equal((await request('/999999/favorite', '1', 'POST')).status, 404)
  } finally {
    await new Promise<void>((resolve, reject) => ctx.server._http.close(error => error ? reject(error) : resolve()))
  }
})
