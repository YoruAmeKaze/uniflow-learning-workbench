import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Context } from 'cordis'
import Server from '@cordisjs/plugin-server'
import Database from '@cordisjs/plugin-database'
import MemoryDriver from '@cordisjs/plugin-database-memory'
import { apply as models } from '../models'
import { apply as learning } from './learning'

test('personal schedule CRUD isolates users and preserves plan events', async () => {
  const ctx = new Context()
  ctx.provide('auth', { verifyToken: async (token: string) => ({ uid: Number(token) }) } as any)
  await ctx.plugin(Database)
  await ctx.plugin(MemoryDriver, {})
  await ctx.plugin(Server, { host: '127.0.0.1', port: 0 })
  await ctx.plugin(models)
  await ctx.plugin(learning)
  const address = ctx.server._http.address() as { port: number }
  const base = `http://127.0.0.1:${address.port}/api/learning/schedule`
  const request = async (method: string, path = '', body?: unknown, token = '1') => {
    const response = await fetch(base + path, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), 'content-type': 'application/json' }, ...(body === undefined || method === 'GET' ? {} : { body: JSON.stringify(body) }) })
    return { status: response.status, body: await response.json() as any }
  }
  try {
    await ctx.database.create('user', { id: 1, student_id: '1', username: 'one', is_active: true } as any)
    await ctx.database.create('user', { id: 2, student_id: '2', username: 'two', is_active: true } as any)
    const plan = await ctx.database.create('schedule_event', { user_id: 1, event_type: 'study', title: 'plan', start_at: new Date('2026-01-01T10:00:00Z'), end_at: new Date('2026-01-01T11:00:00Z'), is_fixed: true, source: 'plan', status: 'active', session_id: 42, task_id: 1 })
    const data = { title: ' personal ', start_at: '2026-01-01T12:00:00Z', end_at: '2026-01-01T13:00:00Z', is_fixed: true, source: 'plan', user_id: 2, session_id: 42 }
    for (const method of ['GET', 'POST', 'PUT', 'DELETE']) {
      assert.equal((await request(method, method === 'PUT' || method === 'DELETE' ? '/1' : '', data, '')).status, 401)
    }
    assert.equal((await request('POST', '', {})).status, 422)
    for (const override of [{ source: 'user', session_id: 99 }, { source: 'user', task_id: 99 }, { source: 'user', status: 'cancelled', session_id: null, task_id: null }]) {
      const protectedRow = await ctx.database.create('schedule_event', { user_id: 1, event_type: 'study', title: 'protected', start_at: plan.start_at, end_at: plan.end_at, is_fixed: true, status: 'active', task_id: null, session_id: null, ...override })
      assert.equal((await request('PUT', `/${protectedRow.id}`, { title: 'forbidden' })).status, 404)
      assert.equal((await request('DELETE', `/${protectedRow.id}`)).status, 404)
      await ctx.database.remove('schedule_event', { id: protectedRow.id })
    }
    const created = await request('POST', '', data)
    assert.equal(created.status, 201)
    assert.equal(created.body.title, 'personal')
    assert.equal(created.body.source, 'user')
    assert.equal(created.body.user_id, 1)
    assert.equal(created.body.session_id, null)
    const id = created.body.id
    assert.equal((await request('GET')).body.items.length, 2)
    assert.equal((await request('GET', `/${id}`)).status, 200)
    assert.equal((await request('GET', `/${id}`, undefined, '2')).status, 404)
    assert.equal((await request('PUT', `/${id}`, { title: 'other' }, '2')).status, 404)
    assert.equal((await request('DELETE', `/${id}`, undefined, '2')).status, 404)
    assert.equal((await request('PUT', `/${plan.id}`, { title: 'changed' })).status, 404)
    assert.equal((await request('DELETE', `/${plan.id}`)).status, 404)
    assert.equal((await request('PUT', `/${id}`, { start_at: '2026-01-01T14:00:00Z' })).status, 400)
    assert.equal((await request('POST', '', { ...data, title: '  ' })).status, 400)
    assert.equal((await request('POST', '', { ...data, end_at: 'bad' })).status, 400)
    const updated = await request('PUT', `/${id}`, { title: 'updated', is_fixed: false, source: 'plan', session_id: 42 })
    assert.equal(updated.status, 200)
    assert.equal(updated.body.title, 'updated')
    assert.equal(updated.body.source, 'user')
    assert.equal(updated.body.session_id, null)
    assert.equal((await request('DELETE', `/${id}`)).status, 200)
    assert.equal((await request('GET', `/${id}`)).status, 404)
    assert.equal((await request('GET')).body.items[0].title, 'plan')
  } finally {
    await new Promise<void>((resolve, reject) => ctx.server._http.close((error) => error ? reject(error) : resolve()))
  }
})
