import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Context } from 'cordis'
import Server from '@cordisjs/plugin-server'
import Database from '@cordisjs/plugin-database'
import MemoryDriver from '@cordisjs/plugin-database-memory'
import { apply as models } from '../models'
import { apply as tasks } from './task'

test('platform submission changes sync existing tasks and expose pending review without crossing users', async () => {
  const ctx = new Context()
  ctx.provide('auth', { verifyToken: async (token: string) => ({ uid: Number(token) }) } as any)
  await ctx.plugin(Database)
  await ctx.plugin(MemoryDriver, {})
  await ctx.plugin(Server, { host: '127.0.0.1', port: 0 })
  await ctx.plugin(models)
  await ctx.plugin(tasks)
  const { port } = ctx.server._http.address() as { port: number }
  const list = async (user = 1) => {
    const response = await fetch(`http://127.0.0.1:${port}/api/tasks`, { headers: { authorization: `Bearer ${user}` } })
    assert.equal(response.status, 200)
    return (await response.json() as any).items
  }
  try {
    for (const id of [1, 2]) await ctx.database.create('user', { id, student_id: String(id), username: `user-${id}`, is_active: true } as any)
    const assignment = await ctx.database.create('assignment', { user_id: 1, source: 'chaoxing', remote_id: 'work-1', title: '课程练习', course_name: '课程', description: '状态: 未提交', is_completed: false, due_time: new Date('2026-12-01T12:00:00Z') })
    let [task] = await list()
    assert.equal(task.status, 'pending')
    assert.equal(task.pending_review, false)
    await ctx.database.set('assignment', { id: assignment.id }, { is_completed: true, description: '状态: 待批阅' })
    let [updated] = await list()
    assert.equal(updated.id, task.id)
    assert.equal(updated.status, 'completed')
    assert.equal(updated.pending_review, true)
    assert.deepEqual(await list(2), [])
    await ctx.database.set('task', { id: task.id }, { user_modified: true, title: '自定义标题', description: '自定义说明', status: 'pending' })
    ;[updated] = await list()
    assert.equal(updated.status, 'completed')
    assert.equal(updated.title, '自定义标题')
    assert.equal(updated.description, '自定义说明')
    await ctx.database.set('assignment', { id: assignment.id }, { is_completed: true, description: '状态: 已批阅' })
    ;[updated] = await list()
    assert.equal(updated.pending_review, false)
    await ctx.database.set('assignment', { id: assignment.id }, { is_completed: false, description: '状态: 未提交' })
    ;[updated] = await list()
    assert.equal(updated.status, 'completed')
    assert.equal(updated.description, '自定义说明')
    await ctx.database.set('task', { id: task.id }, { user_modified: false })
    ;[updated] = await list()
    assert.equal(updated.status, 'pending')
    assert.equal(updated.pending_review, false)
    assert.equal(updated.description, '状态: 未提交')
    const unchanged = (await list())[0]
    assert.equal(unchanged.updated_at, updated.updated_at)
    const courseId = '123'
    const legacy = `https://mooc1.chaoxing.com/mooc-ans/work/doHomeWorkNew?courseId=${courseId}&workId=4`
    const modern = `https://mooc1.chaoxing.com/mooc-ans/mooc2/work/dowork?courseId=${courseId}&workId=4`
    const courseUrl = `https://mooc1.chaoxing.com/mooc2/work/list?courseId=${courseId}`
    await ctx.database.set('assignment', { id: assignment.id }, { course_url: courseUrl })
    assert.equal((await list())[0].submission_url, courseUrl)
    assert.equal((await list())[0].submission_fallback, true)
    const { id: _originalId, ...original } = assignment
    const duplicate = await ctx.database.create('assignment', { ...original, remote_id: 'work-duplicate', course_url: courseUrl, submission_url: legacy })
    const [merged] = await list()
    assert.equal(merged.submission_url, legacy)
    assert.equal(merged.submission_fallback, false)
    await ctx.database.set('assignment', { id: duplicate.id }, { submission_url: modern })
    assert.deepEqual((await list()).map((item: any) => item.submission_url), [modern])
  } finally {
    await new Promise<void>((resolve, reject) => ctx.server._http.close(error => error ? reject(error) : resolve()))
  }
})
