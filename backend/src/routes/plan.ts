import { Context } from 'cordis'
import z from 'schemastery'
import { HttpError, formatDateTime, parseBody, route, requireUser, send } from '../utils/http'
import { config } from '../config'
import { weekIndexOf } from './course'

const PreviewSchema = z.object({
  title: z.string().default('AI 学习计划'),
  task_ids: z.array(z.number()).default([]),
  from: z.string().default(''),
  days: z.number().default(7),
  replan_id: z.number().default(0),
})

function asDate(value: string): Date | null {
  if (!value) return null
  const date = new Date(value)
  return Number.isFinite(date.getTime()) ? date : null
}

function serializeSession(row: any) {
  return { ...row, start_at: formatDateTime(row.start_at), end_at: formatDateTime(row.end_at) }
}

async function planDetail(ctx: Context, id: number, userId: number) {
  const plans = await ctx.database.get('study_plan', { id, user_id: userId })
  if (!plans.length) throw new HttpError(404, '计划不存在')
  const sessions = await ctx.database.get('study_session', { plan_id: id }, { sort: { start_at: 'asc' } })
  return { ...plans[0], created_at: formatDateTime(plans[0].created_at), confirmed_at: formatDateTime(plans[0].confirmed_at), sessions: sessions.map(serializeSession) }
}

function overlaps(start: Date, end: Date, ranges: Array<[Date, Date]>) {
  return ranges.some(([a, b]) => start < b && end > a)
}

export function courseRangesForDay(courses: any[], day: Date, courseWeek: number): Array<[Date, Date]> {
  const weekday = day.getDay() || 7
  return courses.flatMap((course: any) => {
    if (course.weekday !== weekday || course.start_week > courseWeek || course.end_week < courseWeek) return []
    const [startHour, startMinute] = course.start_time.split(':').map(Number)
    const [endHour, endMinute] = course.end_time.split(':').map(Number)
    if (![startHour, startMinute, endHour, endMinute].every(Number.isFinite)) return []
    const start = new Date(day); start.setHours(startHour, startMinute, 0, 0)
    const end = new Date(day); end.setHours(endHour, endMinute, 0, 0)
    return end > start ? [[start, end] as [Date, Date]] : []
  })
}

async function generateSessions(ctx: Context, userId: number, taskIds: number[], from: Date, days: number, excludedEventIds: number[] = []) {
  const tasks = (await ctx.database.get('task', { user_id: userId })).filter((task: any) => ['pending', 'in_progress'].includes(task.status))
  const selected = tasks.filter((task: any) => !taskIds.length || taskIds.includes(task.id))
  const courses = await ctx.database.get('course', { user_id: userId })
  const events = await ctx.database.get('schedule_event', { user_id: userId, status: 'active' })
  const excluded = new Set(excludedEventIds)
  const blocked: Array<[Date, Date]> = events.filter((event: any) => !excluded.has(event.id)).map((event: any) => [new Date(event.start_at), new Date(event.end_at)])
  const sessions: any[] = []
  const cursor = new Date(from); cursor.setMinutes(0, 0, 0)
  const limit = new Date(from); limit.setDate(limit.getDate() + Math.max(1, Math.min(14, days)))
  for (let day = new Date(cursor); day < limit; day.setDate(day.getDate() + 1)) {
    if (day.getDay() === 0 || day.getDay() === 6) continue
    const courseRanges = courseRangesForDay(courses, day, weekIndexOf(day, config.semester.start))
    for (const task of selected as any[]) {
      const minutes = Math.max(30, Math.min(180, Number(task.estimated_minutes ?? 60)))
      let existing = sessions.filter((item: any) => item.task_id === task.id).reduce((sum: number, item: any) => sum + (item.end_at.getTime() - item.start_at.getTime()) / 60000, 0)
      for (let hour = 9; hour <= 20 && existing < minutes; hour++) {
        const start = new Date(day); start.setHours(hour, 0, 0, 0)
        const duration = Math.min(60, minutes - existing)
        const end = new Date(start); end.setMinutes(start.getMinutes() + duration)
        if (start < from || (task.due_at && end > new Date(task.due_at)) || overlaps(start, end, blocked) || overlaps(start, end, courseRanges) || overlaps(start, end, sessions.map((item: any) => [item.start_at, item.end_at]))) continue
        sessions.push({ task_id: task.id, start_at: start, end_at: end, status: 'proposed', created_by: 'ai', note: '', locked: false })
        blocked.push([start, end])
        existing += duration
      }
    }
  }
  return { selected, sessions }
}

async function validatePlanSessions(ctx: Context, userId: number, sessions: any[], exemptSessionIds = new Set<number>()) {
  const tasks = await ctx.database.get('task', { user_id: userId })
  const events = await ctx.database.get('schedule_event', { user_id: userId, status: 'active' })
  const courses = await ctx.database.get('course', { user_id: userId })
  const seen: Array<[Date, Date]> = []
  for (const item of sessions) {
    const task = tasks.find((candidate: any) => candidate.id === item.taskId)
    if (!task) throw new HttpError(400, `任务不存在: ${item.taskId}`)
    if (!(item.start instanceof Date) || !(item.end instanceof Date) || !Number.isFinite(item.start.getTime()) || !Number.isFinite(item.end.getTime()) || item.end <= item.start) throw new HttpError(400, '学习时段不合法')
    if (task.due_at && item.end > new Date(task.due_at)) throw new HttpError(409, `任务“${task.title}”安排晚于截止时间`)
    const courseRanges = courseRangesForDay(courses, item.start, weekIndexOf(item.start, config.semester.start))
    if (overlaps(item.start, item.end, courseRanges)) throw new HttpError(409, `任务“${task.title}”与课程冲突`)
    if (events.some((event: any) => !exemptSessionIds.has(event.session_id) && overlaps(item.start, item.end, [[new Date(event.start_at), new Date(event.end_at)]]))) throw new HttpError(409, `任务“${task.title}”与已有日程冲突`)
    if (seen.some(([start, end]) => overlaps(item.start, item.end, [[start, end]]))) throw new HttpError(409, `任务“${task.title}”与其他学习时段重叠`)
    seen.push([item.start, item.end])
  }
}

async function makePlanPreview(ctx: Context, userId: number, taskIds: number[], from: Date, days: number, title: string, preserved: any[] = [], excludedEventIds: number[] = []): Promise<any> {
  const generated = await generateSessions(ctx, userId, taskIds, from, days, excludedEventIds)
  const preservedRanges: Array<[Date, Date]> = preserved.map((session: any) => [new Date(session.start_at), new Date(session.end_at)])
  const safeGenerated = generated.sessions.filter((session: any) => !overlaps(session.start_at, session.end_at, preservedRanges))
  const sessions = [...preserved.map((session: any) => ({ task_id: session.task_id, start_at: new Date(session.start_at), end_at: new Date(session.end_at), status: session.status, created_by: 'user', note: '保留原计划时段', locked: Boolean(session.locked), original_session_id: session.id })), ...safeGenerated]
  const scheduled = new Set(sessions.map((session: any) => session.task_id))
  const infeasible = generated.selected.filter((task: any) => !scheduled.has(task.id)).map((task: any) => ({ task_id: task.id, reason: task.due_at ? '可用时间不足或存在冲突' : '任务缺少截止时间，未能安排' }))
  return { title, source: 'ai', status: 'proposed', sessions: sessions.map(serializeSession), infeasible }
}

export function apply(ctx: Context) {
  ctx.server.post('/api/plans/preview', route(async (req, res) => {
    const user = await requireUser(ctx, req)
    const body = await parseBody<any>(req, PreviewSchema)
    const from = asDate(body.from) ?? new Date()
    let preserved: any[] = []
    let taskIds = body.task_ids
    let excludedEventIds: number[] = []
    let oldSessions: any[] = []
    if (body.replan_id) {
      if (!(await ctx.database.get('study_plan', { id: body.replan_id, user_id: user.id })).length) throw new HttpError(404, '计划不存在')
      oldSessions = await ctx.database.get('study_session', { plan_id: body.replan_id }) as any[]
      preserved = oldSessions.filter((session) => session.locked || session.status === 'completed' || session.status === 'started' || new Date(session.start_at).getTime() <= Date.now())
      const preservedTasks = new Set(preserved.map((session) => session.task_id))
      taskIds = [...new Set([...taskIds, ...oldSessions.filter((session) => !preservedTasks.has(session.task_id) && ['proposed', 'confirmed'].includes(session.status)).map((session) => session.task_id)])]
      const ids = oldSessions.map((session) => session.id)
      const oldEvents = ids.length ? await ctx.database.get('schedule_event', { user_id: user.id, session_id: { $in: ids }, status: 'active' }) : []
      excludedEventIds = oldEvents.map((event: any) => event.id)
    }
    const proposal = await makePlanPreview(ctx, user.id, taskIds, from, body.days, body.title, preserved, excludedEventIds)
    if (body.replan_id) {
      const key = (session: any) => `${session.task_id}:${new Date(session.start_at).getTime()}:${new Date(session.end_at).getTime()}`
      const oldMap = new Map(oldSessions.map((session) => [key(session), session]))
      const newMap = new Map(proposal.sessions.map((session: any) => [key(session), session]))
      proposal.changes = {
        added: proposal.sessions.filter((session: any) => !oldMap.has(key(session))),
        moved: proposal.sessions.filter((session: any) => session.original_session_id && !oldMap.has(key(session))),
        removed: oldSessions.filter((session: any) => !newMap.has(key(session)) && !preserved.some((item) => item.id === session.id)).map(serializeSession),
        unchanged: proposal.sessions.filter((session: any) => oldMap.has(key(session))),
      }
      proposal.based_on_plan_id = body.replan_id
      proposal.source = 'replanned'
    }
    send(res, proposal)
  }))

  ctx.server.post('/api/plans', route(async (req, res) => {
    const user = await requireUser(ctx, req)
    const body = await req.json() as any
    if (!Array.isArray(body.sessions)) throw new HttpError(400, 'sessions 必须为数组')
    const tasks = await ctx.database.get('task', { user_id: user.id })
    const validated: any[] = []
    for (const session of body.sessions) {
      const task = tasks.find((item: any) => item.id === Number(session.task_id))
      if (!task) throw new HttpError(400, `任务不存在: ${session.task_id}`)
      const start = asDate(session.start_at); const end = asDate(session.end_at)
      if (!start || !end || end <= start) throw new HttpError(400, '学习时段不合法')
      validated.push({ taskId: task.id, start, end, session })
    }
    await validatePlanSessions(ctx, user.id, validated)
    const plan = await ctx.database.create('study_plan', { user_id: user.id, title: body.title || '学习计划', status: body.status === 'draft' ? 'draft' : 'proposed', source: body.source || 'ai', version: 1, based_on_plan_id: body.based_on_plan_id || null })
    for (const { taskId, start, end, session } of validated) {
      const preservedStatus = session.note === '保留原计划时段' && ['completed', 'started', 'confirmed'].includes(session.status) ? session.status : 'proposed'
      await ctx.database.create('study_session', { plan_id: plan.id, task_id: taskId, start_at: start, end_at: end, status: preservedStatus, created_by: session.created_by || 'user', note: session.note || '', locked: Boolean(session.locked) })
    }
    send(res, await planDetail(ctx, plan.id, user.id), 201)
  }))

  ctx.server.get('/api/plans', route(async (req, res) => {
    const user = await requireUser(ctx, req)
    const rows = await ctx.database.get('study_plan', { user_id: user.id }, { sort: { created_at: 'desc' } })
    send(res, { items: rows.map((row: any) => ({ ...row, created_at: formatDateTime(row.created_at), confirmed_at: formatDateTime(row.confirmed_at) })) })
  }))

  ctx.server.get('/api/plans/:id', route<{ id: string }>(async (req, res) => {
    const user = await requireUser(ctx, req)
    send(res, await planDetail(ctx, Number(req.params.id), user.id))
  }))

  ctx.server.post('/api/plans/:id/confirm', route<{ id: string }>(async (req, res) => {
    const user = await requireUser(ctx, req)
    const id = Number(req.params.id)
    const plans = await ctx.database.get('study_plan', { id, user_id: user.id })
    if (!plans.length) throw new HttpError(404, '计划不存在')
    if (plans[0].status === 'confirmed') return send(res, await planDetail(ctx, id, user.id))
    if (!['proposed', 'draft'].includes(plans[0].status)) throw new HttpError(409, '当前计划状态不能确认')
    const sessions = await ctx.database.get('study_session', { plan_id: id })
    await validatePlanSessions(ctx, user.id, sessions.map((session: any) => ({ taskId: session.task_id, start: new Date(session.start_at), end: new Date(session.end_at) })), new Set(sessions.map((session: any) => session.id)))
    for (const session of sessions as any[]) {
      const existing = await ctx.database.get('schedule_event', { user_id: user.id, session_id: session.id })
      if (!existing.length) {
        const task = await ctx.database.get('task', { id: session.task_id, user_id: user.id })
        await ctx.database.create('schedule_event', { user_id: user.id, event_type: 'study', title: task[0]?.title ?? '学习', task_id: session.task_id, session_id: session.id, start_at: session.start_at, end_at: session.end_at, is_fixed: true, source: 'plan', status: 'active' })
      }
      if (!['completed', 'started'].includes(session.status)) await ctx.database.set('study_session', { id: session.id }, { status: 'confirmed' })
    }
    if (plans[0].based_on_plan_id) {
      const oldId = plans[0].based_on_plan_id
      const oldSessions = await ctx.database.get('study_session', { plan_id: oldId }) as any[]
      const preservedKeys = new Set(sessions.filter((session: any) => session.note === '保留原计划时段').map((session: any) => `${session.task_id}:${new Date(session.start_at).getTime()}:${new Date(session.end_at).getTime()}`))
      for (const oldSession of oldSessions) {
        const key = `${oldSession.task_id}:${new Date(oldSession.start_at).getTime()}:${new Date(oldSession.end_at).getTime()}`
        if (preservedKeys.has(key)) continue
        await ctx.database.set('study_session', { id: oldSession.id }, { status: 'cancelled' })
        await ctx.database.set('schedule_event', { user_id: user.id, session_id: oldSession.id, status: 'active' }, { status: 'cancelled' })
      }
      await ctx.database.set('study_plan', { id: oldId, user_id: user.id }, { status: 'cancelled' })
    }
    await ctx.database.set('study_plan', { id, user_id: user.id }, { status: 'confirmed', confirmed_at: new Date() })
    send(res, await planDetail(ctx, id, user.id))
  }))

  ctx.server.post('/api/plans/:id/cancel', route<{ id: string }>(async (req, res) => {
    const user = await requireUser(ctx, req)
    const id = Number(req.params.id)
    const result = await ctx.database.set('study_plan', { id, user_id: user.id }, { status: 'cancelled' })
    if (!result.matched) throw new HttpError(404, '计划不存在')
    const sessions = await ctx.database.get('study_session', { plan_id: id })
    await ctx.database.set('study_session', { plan_id: id }, { status: 'cancelled' })
    await ctx.database.set('schedule_event', { user_id: user.id, session_id: { $in: sessions.map((session: any) => session.id) } }, { status: 'cancelled' })
    send(res, await planDetail(ctx, id, user.id))
  }))
}

apply.inject = ['server', 'database', 'auth']
