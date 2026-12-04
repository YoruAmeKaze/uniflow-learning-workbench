import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Context } from 'cordis'
import Server from '@cordisjs/plugin-server'
import Database from '@cordisjs/plugin-database'
import MemoryDriver from '@cordisjs/plugin-database-memory'
import { apply as models } from '../models'
import { apply as assignments } from './assignment'

test('yuketang history requires a configured owner and rejects other users', async () => {
  const oldOwner = process.env.UNIFLOW_YUKETANG_OWNER_STUDENT_ID
  const oldPath = process.env.UNIFLOW_CAMPUS_MEMORY_DIR
  const ctx = new Context()
  ctx.provide('auth', { verifyToken: async (token: string) => ({ uid: Number(token) }) } as any)
  await ctx.plugin(Database)
  await ctx.plugin(MemoryDriver, {})
  await ctx.plugin(Server, { host: '127.0.0.1', port: 0 })
  await ctx.plugin(models)
  await ctx.plugin(assignments)
  const { port } = ctx.server._http.address() as { port: number }
  const request = (route: string, token?: string, method = 'GET') => fetch(`http://127.0.0.1:${port}/api/assignments/yuketang/${route}`, { method, headers: token ? { authorization: `Bearer ${token}` } : {} })
  try {
    await ctx.database.create('user', { id: 1, student_id: 'owner', username: 'owner', is_active: true } as any)
    await ctx.database.create('user', { id: 2, student_id: 'other', username: 'other', is_active: true } as any)
    delete process.env.UNIFLOW_YUKETANG_OWNER_STUDENT_ID
    assert.equal((await request('availability')).status, 401)
    assert.deepEqual(await (await request('availability', '1')).json(), { enabled: false, login: 'idle' })
    assert.equal((await request('history', '1', 'POST')).status, 403)
    process.env.UNIFLOW_YUKETANG_OWNER_STUDENT_ID = 'owner'
    process.env.UNIFLOW_CAMPUS_MEMORY_DIR = 'nonexistent-test-folder'
    assert.deepEqual(await (await request('availability', '1')).json(), { enabled: true, login: 'idle' })
    assert.deepEqual(await (await request('availability', '2')).json(), { enabled: false, login: 'idle' })
    assert.equal((await request('login', '2', 'POST')).status, 403)
    assert.equal((await request('history', '2', 'POST')).status, 403)
    assert.equal((await request('history', '1', 'POST')).status, 503)
  } finally {
    if (oldOwner === undefined) delete process.env.UNIFLOW_YUKETANG_OWNER_STUDENT_ID
    else process.env.UNIFLOW_YUKETANG_OWNER_STUDENT_ID = oldOwner
    if (oldPath === undefined) delete process.env.UNIFLOW_CAMPUS_MEMORY_DIR
    else process.env.UNIFLOW_CAMPUS_MEMORY_DIR = oldPath
    await new Promise<void>((resolve, reject) => ctx.server._http.close(error => error ? reject(error) : resolve()))
  }
})
