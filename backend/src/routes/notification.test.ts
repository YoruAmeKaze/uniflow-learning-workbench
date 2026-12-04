import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Context } from 'cordis'
import Server from '@cordisjs/plugin-server'
import Database from '@cordisjs/plugin-database'
import MemoryDriver from '@cordisjs/plugin-database-memory'
import { apply as models } from '../models'
import { apply as notificationRoutes } from './notification'
import { SYSTEM_USER_STUDENT_ID } from '../services/noticeCrawler'

test('global read state is isolated per user and private notifications stay private', async () => {
  const ctx = new Context()
  ctx.provide('auth', { verifyToken: async (token: string) => ({ uid: Number(token) }) } as any)
  ctx.provide('noticeCrawler', {} as any)
  ctx.provide('knowledge', {} as any)
  await ctx.plugin(Database)
  await ctx.plugin(MemoryDriver, {})
  await ctx.plugin(Server, { host: '127.0.0.1', port: 0 })
  await ctx.plugin(models)
  await ctx.plugin(notificationRoutes)
  const address = ctx.server._http.address() as { port: number }
  const request = async (path: string, token: string, method = 'GET') => {
    const response = await fetch(`http://127.0.0.1:${address.port}/api/notifications${path}`, { method, headers: { authorization: `Bearer ${token}` } })
    return { status: response.status, body: await response.json() as any }
  }
  try {
    await ctx.database.create('user', { id: 1, student_id: '1', username: 'one', is_active: true } as any)
    await ctx.database.create('user', { id: 2, student_id: '2', username: 'two', is_active: true } as any)
    await ctx.database.create('user', { id: 3, student_id: SYSTEM_USER_STUDENT_ID, username: 'system', is_active: true } as any)
    const global = await ctx.database.create('notification', { user_id: 3, title: 'global', content: '', source: 'http://jwc.cqupt.edu.cn/info/1.htm', source_url: 'http://jwc.cqupt.edu.cn/info/1.htm', is_read: true } as any)
    const personal = await ctx.database.create('notification', { user_id: 1, title: 'private', content: '', is_read: false } as any)
    const find = (result: any, id: number) => result.body.items.find((item: any) => item.id === id)
    assert.equal(find(await request('', '1'), global.id).is_read, false)
    assert.equal(find(await request('', '1'), global.id).source_url, 'http://jw.cqupt.edu.cn/info/1.htm')
    assert.equal(find(await request('', '2'), global.id).is_read, false)
    assert.equal((await request(`/${global.id}/read`, '1', 'PUT')).status, 200)
    assert.equal((await request(`/${global.id}/read`, '1', 'PUT')).status, 200)
    assert.equal(find(await request('', '1'), global.id).is_read, true)
    assert.equal(find(await request('', '2'), global.id).is_read, false)
    assert.equal((await request(`/${personal.id}/read`, '2', 'PUT')).status, 404)
    assert.equal((await request(`/${personal.id}/read`, '1', 'PUT')).status, 200)
    assert.equal(find(await request('', '1'), personal.id).is_read, true)
  } finally {
    await new Promise<void>((resolve, reject) => ctx.server._http.close(error => error ? reject(error) : resolve()))
  }
})
