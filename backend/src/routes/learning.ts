import { Context } from 'cordis'
import z from 'schemastery'
import { HttpError, formatDateTime, parseBody, route, requireUser, send } from '../utils/http'

const ReplanSchema = z.object({
  title: z.string().default(''),
  sessions: z.array(z.object({
    task_id: z.number(),
    start_at: z.string(),
    end_at: z.string(),
    locked: z.boolean().default(false),
  })).default([]),
})

const EventCreateSchema = z.object({
  title: z.string().required(), start_at: z.string().required(), end_at: z.string().required(),
  is_fixed: z.boolean().default(false),
})
const EventUpdateSchema = z.object({
  title: z.string(), start_at: z.string(), end_at: z.string(), is_fixed: z.boolean(),
})

function eventValues(body: any, existing?: any) {
  const title = body.title === undefined ? existing?.title : body.title.trim()
  const start = body.start_at === undefined ? existing?.start_at : new Date(body.start_at)
  const end = body.end_at === undefined ? existing?.end_at : new Date(body.end_at)
  if (!title || title.length > 200) throw new HttpError(400, '日程标题不合法')
  if (!(start instanceof Date) || !(end instanceof Date) || !Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || end <= start) throw new HttpError(400, '日程时段不合法')
  return { title, start_at: start, end_at: end, is_fixed: body.is_fixed ?? existing?.is_fixed ?? false }
}

function manualEventQuery(id: number, userId: number) {
  return { id, user_id: userId, source: 'user', status: 'active', task_id: { $exists: false }, session_id: { $exists: false } }
}

function eventId(raw: string) {
  const id = Number(raw)
  if (!Number.isSafeInteger(id) || id <= 0 || !/^\d+$/.test(raw)) throw new HttpError(404, '日程不存在')
  return id
}

function serialize(row: any) {
  return {
    ...row,
    start_at: formatDateTime(row.start_at),
    end_at: formatDateTime(row.end_at),
    created_at: formatDateTime(row.created_at),
    confirmed_at: formatDateTime(row.confirmed_at),
  }
}

function overlap(aStart: Date, aEnd: Date, bStart: Date, bEnd: Date) {
  return aStart < bEnd && bStart < aEnd
}

async function validateCandidate(ctx: Context, userId: number, sessions: any[]) {
  const tasks = await ctx.database.get('task', { user_id: userId })
  const fixed = await ctx.database.get('schedule_event', { user_id: userId, is_fixed: true, status: 'active' })
  const seen: Array<[Date, Date]> = []
  for (const item of sessions) {
    const task = tasks.find((candidate: any) => candidate.id === Number(item.task_id)) as any
    if (!task) throw new HttpError(400, `任务不存在: ${item.task_id}`)
    const start = new Date(item.start_at)
    const end = new Date(item.end_at)
    if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || end <= start) throw new HttpError(400, `任务“${task.title}”时段不合法`)
    if (task.due_at && end > new Date(task.due_at)) throw new HttpError(409, `任务“${task.title}”安排晚于截止时间`)
    if (fixed.some((event: any) => overlap(start, end, new Date(event.start_at), new Date(event.end_at)))) throw new HttpError(409, `任务“${task.title}”与固定日程冲突`)
    if (seen.some(([a, b]) => overlap(start, end, a, b))) throw new HttpError(409, `任务“${task.title}”与其他学习时段重叠`)
    seen.push([start, end])
  }
}

export function apply(ctx: Context) {
  ctx.server.get('/api/learning/schedule', route(async (req, res) => {
    const user = await requireUser(ctx, req)
    const events = await ctx.database.get('schedule_event', { user_id: user.id, status: 'active' }, { sort: { start_at: 'asc' } })
    send(res, { items: events.map(serialize) })
  }))

  ctx.server.post('/api/learning/schedule', route(async (req, res) => {
    const user = await requireUser(ctx, req)
    const body = await parseBody<any>(req, EventCreateSchema)
    const row = await ctx.database.create('schedule_event', {
      ...eventValues(body), user_id: user.id, event_type: 'personal', task_id: null,
      session_id: null, source: 'user', status: 'active',
    })
    send(res, serialize(row), 201)
  }))

  ctx.server.get('/api/learning/schedule/:id', route<{ id: string }>(async (req, res) => {
    const user = await requireUser(ctx, req)
    const row = (await ctx.database.get('schedule_event', { id: eventId(req.params.id), user_id: user.id, status: 'active' }))[0]
    if (!row) throw new HttpError(404, '日程不存在')
    send(res, serialize(row))
  }))

  ctx.server.put('/api/learning/schedule/:id', route<{ id: string }>(async (req, res) => {
    const user = await requireUser(ctx, req)
    const query = manualEventQuery(eventId(req.params.id), user.id)
    const row = (await ctx.database.get('schedule_event', query))[0]
    if (!row) throw new HttpError(404, '日程不存在')
    const body = await parseBody<any>(req, EventUpdateSchema)
    const values = eventValues(body, row)
    const update: Record<string, unknown> = {}
    for (const key of ['title', 'start_at', 'end_at', 'is_fixed'] as const) {
      if (body[key] !== undefined) update[key] = values[key]
    }
    const result = await ctx.database.set('schedule_event', query, update)
    if (!result.matched) throw new HttpError(404, '日程不存在')
    const updated = (await ctx.database.get('schedule_event', query))[0]
    if (!updated) throw new HttpError(404, '日程不存在')
    send(res, serialize(updated))
  }))

  ctx.server.delete('/api/learning/schedule/:id', route<{ id: string }>(async (req, res) => {
    const user = await requireUser(ctx, req)
    const result = await ctx.database.remove('schedule_event', manualEventQuery(eventId(req.params.id), user.id))
    if (!result.removed) throw new HttpError(404, '日程不存在')
    send(res, { ok: true })
  }))

  ctx.server.put('/api/plans/:id/sessions/:sessionId/lock', route<{ id: string; sessionId: string }>(async (req, res) => {
    const user = await requireUser(ctx, req)
    const planId = Number(req.params.id)
    const sessionId = Number(req.params.sessionId)
    const plan = await ctx.database.get('study_plan', { id: planId, user_id: user.id })
    if (!plan.length) throw new HttpError(404, '计划不存在')
    const result = await ctx.database.set('study_session', { id: sessionId, plan_id: planId }, { locked: true })
    if (!result.matched) throw new HttpError(404, '学习时段不存在')
    const session = (await ctx.database.get('study_session', { id: sessionId }))[0]
    send(res, serialize(session))
  }))

  ctx.server.post('/api/plans/:id/replan', route<{ id: string }>(async (req, res) => {
    const user = await requireUser(ctx, req)
    const planId = Number(req.params.id)
    const old = (await ctx.database.get('study_plan', { id: planId, user_id: user.id }))[0] as any
    if (!old) throw new HttpError(404, '计划不存在')
    const body = await parseBody<any>(req, ReplanSchema)
    const oldSessions = await ctx.database.get('study_session', { plan_id: planId }) as any[]
    const preserved = oldSessions.filter((session) => session.locked || session.status === 'completed' || session.status === 'started')
    const preservedTaskIds = new Set(preserved.map((session) => session.task_id))
    const next = [
      ...body.sessions.filter((session: any) => !preservedTaskIds.has(Number(session.task_id))),
      ...preserved.map((session) => ({ task_id: session.task_id, start_at: session.start_at.toISOString(), end_at: session.end_at.toISOString(), locked: session.locked })),
    ]
    await validateCandidate(ctx, user.id, next)
    const plan = await ctx.database.create('study_plan', {
      user_id: user.id,
      title: body.title || `${old.title}（重规划）`,
      status: 'proposed',
      source: 'replanned',
      version: Number(old.version || 1) + 1,
      based_on_plan_id: planId,
      created_at: new Date(),
    })
    for (const session of next) {
      await ctx.database.create('study_session', {
        plan_id: plan.id,
        task_id: Number(session.task_id),
        start_at: new Date(session.start_at),
        end_at: new Date(session.end_at),
        status: preservedTaskIds.has(Number(session.task_id)) ? 'confirmed' : 'proposed',
        created_by: preservedTaskIds.has(Number(session.task_id)) ? 'user' : 'ai',
        note: preservedTaskIds.has(Number(session.task_id)) ? '继承原计划时段' : '',
        locked: Boolean(session.locked),
      })
    }
    send(res, { ...serialize(plan), preserved: [...preservedTaskIds] }, 201)
  }))
}

apply.inject = ['server', 'database', 'auth']
