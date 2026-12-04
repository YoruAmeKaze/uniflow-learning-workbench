import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { courseRangesForDay, apply as planRoutes } from './plan'
import { Context } from 'cordis'
import Server from '@cordisjs/plugin-server'
import Database from '@cordisjs/plugin-database'
import MemoryDriver from '@cordisjs/plugin-database-memory'
import { apply as models } from '../models'

test('course ranges match the weekday and active week', () => {
  const monday = new Date(2026, 10, 16, 9)
  const courses = [
    { weekday: 1, start_week: 1, end_week: 12, start_time: '09:30', end_time: '11:00' },
    { weekday: 2, start_week: 1, end_week: 12, start_time: '09:00', end_time: '10:00' },
    { weekday: 1, start_week: 13, end_week: 18, start_time: '13:00', end_time: '14:00' },
  ]
  const ranges = courseRangesForDay(courses, monday, 12)
  assert.equal(ranges.length, 1)
  assert.equal(ranges[0][0].getHours(), 9)
  assert.equal(ranges[0][0].getMinutes(), 30)
  assert.equal(ranges[0][1].getHours(), 11)
  assert.equal(courseRangesForDay(courses, monday, 13).length, 1)
})

test('plan validation, ownership and cancellation preserve schedule state', async () => {
  const ctx = new Context()
  ctx.provide('auth', { verifyToken: async (token: string) => ({ uid: Number(token) }) } as any)
  await ctx.plugin(Database)
  await ctx.plugin(MemoryDriver, {})
  await ctx.plugin(Server, { host: '127.0.0.1', port: 0 })
  await ctx.plugin(models)
  await ctx.plugin(planRoutes)
  const address = ctx.server._http.address() as { port: number }
  const request = async (method: string, path: string, body?: unknown, token = '1') => {
    const response = await fetch(`http://127.0.0.1:${address.port}/api/plans${path}`, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
    return { status: response.status, body: await response.json() as any }
  }
  try {
    await ctx.database.create('user', { id: 1, student_id: '1', username: 'one', is_active: true } as any)
    await ctx.database.create('user', { id: 2, student_id: '2', username: 'two', is_active: true } as any)
    const task = await ctx.database.create('task', { user_id: 1, title: 'task', status: 'pending' } as any)
    const session = { task_id: task.id, start_at: '2026-11-17T09:00:00Z', end_at: '2026-11-17T10:00:00Z' }
    assert.equal((await request('POST', '', { sessions: [session, { ...session, task_id: 999 }] })).status, 400)
    assert.equal((await ctx.database.get('study_plan', { user_id: 1 })).length, 0)
    const created = await request('POST', '', { sessions: [session] })
    assert.equal(created.status, 201)
    const id = created.body.id
    assert.equal((await request('POST', `/${id}/confirm`, {}, '2')).status, 404)
    assert.equal((await request('POST', `/${id}/confirm`, {})).status, 200)
    assert.equal((await request('POST', `/${id}/confirm`, {})).status, 200)
    assert.equal((await ctx.database.get('schedule_event', { user_id: 1, status: 'active' })).length, 1)
    assert.equal((await request('POST', `/${id}/cancel`, {})).status, 200)
    assert.equal((await ctx.database.get('schedule_event', { user_id: 1, status: 'active' })).length, 0)
    assert.equal((await request('POST', `/${id}/confirm`, {})).status, 409)
    const overlapPlan = await request('POST', '', { sessions: [session, { ...session, task_id: task.id }] })
    assert.equal(overlapPlan.status, 409)
    const fixedEvent = await ctx.database.create('schedule_event', { user_id: 1, event_type: 'personal', title: 'fixed', start_at: new Date(session.start_at), end_at: new Date(session.end_at), is_fixed: true, source: 'user', status: 'active' } as any)
    const fixedConflict = await request('POST', '', { sessions: [{ ...session, start_at: '2026-11-17T09:00:00Z', end_at: '2026-11-17T10:00:00Z' }] })
    assert.equal(fixedConflict.status, 409)
    await ctx.database.remove('schedule_event', { id: fixedEvent.id })
    const taskTwo = await ctx.database.create('task', { user_id: 1, title: 'task two', status: 'pending' } as any)
    const overlappingDifferentTasks = await request('POST', '', { sessions: [session, { ...session, task_id: taskTwo.id }] })
    assert.equal(overlappingDifferentTasks.status, 409)
    const today = new Date(); const weekday = today.getDay() || 7; const dayOffset = (2 - weekday + 7) % 7; const collisionDay = new Date(today); collisionDay.setDate(collisionDay.getDate() + dayOffset); collisionDay.setHours(9, 0, 0, 0)
    const course = await ctx.database.create('course', { user_id: 1, name: 'collision course', weekday: 2, start_week: 1, end_week: 99, start_time: '09:00', end_time: '10:00' } as any)
    const courseConflict = await request('POST', '', { sessions: [{ task_id: taskTwo.id, start_at: collisionDay.toISOString(), end_at: new Date(collisionDay.getTime() + 30 * 60000).toISOString() }] })
    assert.equal(courseConflict.status, 409)
    await ctx.database.remove('course', { id: course.id })
    const futureStart = new Date(); futureStart.setDate(futureStart.getDate() + 7); futureStart.setHours(9, 0, 0, 0)
    const futureEnd = new Date(futureStart.getTime() + 30 * 60000)
    const taskThree = await ctx.database.create('task', { user_id: 1, title: 'replan task', status: 'pending', estimated_minutes: 30, due_at: new Date(futureStart.getTime() + 14 * 86400000) } as any)
    const original = await request('POST', '', { title: 'original', sessions: [{ task_id: taskThree.id, start_at: futureStart.toISOString(), end_at: futureEnd.toISOString() }] })
    await request('POST', `/${original.body.id}/confirm`, {})
    const replanFrom = new Date(futureStart.getTime() + 7 * 86400000)
    const preview = await request('POST', '/preview', { replan_id: original.body.id, from: replanFrom.toISOString(), days: 3 })
    assert.equal(preview.status, 200)
    assert.equal(preview.body.based_on_plan_id, original.body.id)
    assert.ok(Array.isArray(preview.body.changes.added))
    assert.ok(Array.isArray(preview.body.changes.removed))
    const next = await request('POST', '', { ...preview.body, based_on_plan_id: original.body.id })
    assert.equal(next.status, 201)
    assert.equal((await request('POST', `/${next.body.id}/confirm`, {})).status, 200)
    assert.equal((await ctx.database.get('study_plan', { id: original.body.id }))[0].status, 'cancelled')
    assert.equal((await ctx.database.get('schedule_event', { user_id: 1, status: 'active' })).length, next.body.sessions.length)
  } finally {
    await new Promise<void>((resolve, reject) => ctx.server._http.close(error => error ? reject(error) : resolve()))
  }
})
