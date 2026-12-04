import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Context } from 'cordis'
import Server from '@cordisjs/plugin-server'
import Database from '@cordisjs/plugin-database'
import MemoryDriver from '@cordisjs/plugin-database-memory'
import { apply as models } from '../models'
import { apply as taskRoutes } from '../routes/task'
import { AssignmentCrawlerService, assignmentIdentity, preferChaoxingWorkLink, chaoxingBrowserEntry, chaoxingCourseListUrl, parseChaoxingCourses, parseChaoxingDeadline, parseChaoxingList, parseChaoxingPhoneEntry, parseChaoxingWorkPage, safeChaoxingUrl } from './assignmentCrawler'

const coursesHtml = `<ul>
<li><div class="cover"><a href="/visit/stucoursemiddle?courseid=1&amp;clazzid=11&amp;cpi=9"><img></a></div><div class="info"><h3><a title="高等数学（上）">高等数学…</a></h3><p>教师：张老师</p></div></li>
<li><a href="/visit/stucoursemiddle?courseid=2&amp;clazzid=22&amp;cpi=9"><img></a><h3 title="大学英语">大学英语</h3><a href="/visit/stucoursemiddle?courseid=2&amp;clazzid=22&amp;cpi=9">进入课程</a></li>
</ul>`
const workHtml = '<table><tr><td><a href="/work/view?id=42">第一章作业</a></td><td>开始时间：2026-11-01 08:00 截止时间：2026-11-30 23:00</td><td>未提交</td></tr></table>'

test('deduplicates by user and platform identifier without collapsing distinct same-title assignments', async () => {
  const ctx = new Context()
  await ctx.plugin(Database)
  await ctx.plugin(MemoryDriver, {})
  await ctx.plugin(models)
  const crawler = new AssignmentCrawlerService(ctx)
  const due = new Date('2026-12-01T12:00:00Z')
  const first = { source: 'chaoxing' as const, remote_id: 'a', title: '章节练习', course_name: '数学', description: '', due_time: due, is_completed: false }
  const second = { ...first, remote_id: 'b', course_name: '物理' }
  assert.equal(await crawler.upsert(1, [first, first, { ...first, remote_id: 'same-fields' }, second]), 2)
  assert.equal(await crawler.upsert(2, [first]), 1)
  assert.equal(await crawler.upsert(1, [{ ...first, title: '更新后的章节练习', due_time: new Date('2026-12-02T12:00:00Z') }]), 0)
  const rows = await ctx.database.get('assignment', { user_id: 1 })
  assert.equal(rows.length, 2)
  assert.equal(rows.find(row => row.remote_id === 'a')?.title, '更新后的章节练习')
  assert.equal(rows.find(row => row.remote_id === 'b')?.title, '章节练习')
  assert.equal((await ctx.database.get('assignment', { user_id: 2 })).length, 1)
  const legacy = await ctx.database.create('assignment', { ...first, user_id: 3, remote_id: 'legacy-id', course_name: '' })
  assert.deepEqual(await Promise.all([crawler.upsert(3, [first]), crawler.upsert(3, [first])]), [0, 0])
  const legacyRows = await ctx.database.get('assignment', { user_id: 3 })
  assert.equal(legacyRows.length, 1)
  assert.equal(legacyRows[0].id, legacy.id)
  assert.equal(legacyRows[0].remote_id, 'legacy-id')

  const parallel = await Promise.all([crawler.upsert(4, [first]), crawler.upsert(4, [first])])
  assert.deepEqual(parallel, [1, 0])
})

test('resolves truncated course names only when the match is unambiguous', async () => {
  const ctx = new Context()
  await ctx.plugin(Database); await ctx.plugin(MemoryDriver, {}); await ctx.plugin(models)
  const crawler = new AssignmentCrawlerService(ctx)
  const item = { source: 'chaoxing' as const, remote_id: 'old', title: '练习', course_name: '概率论与数理……', description: '', due_time: new Date(Date.now() + 86400000), is_completed: false }
  assert.equal(await crawler.upsert(1, [item]), 1)
  assert.equal(await crawler.upsert(1, [{ ...item, remote_id: 'new', course_name: '概率论与数理统计' }]), 0)
  let rows = await ctx.database.get('assignment', { user_id: 1 })
  assert.equal(rows.length, 1)
  assert.equal(rows[0].course_name, '概率论与数理统计')
  assert.equal(await crawler.upsert(1, [item]), 0)
  rows = await ctx.database.get('assignment', { user_id: 1 })
  assert.equal(rows[0].course_name, '概率论与数理统计')
  const courseHtml = '<li><h3>概率论与数理...</h3><a title="概率论与数理统计" href="/visit/stucoursemiddle?courseid=9&clazzid=1&cpi=2">进入课程</a></li>'
  assert.equal(parseChaoxingCourses(courseHtml)[0].name, '概率论与数理统计')
})

test('refresh skips new expired assignments while preserving and updating existing ones', async () => {
  const ctx = new Context()
  await ctx.plugin(Database)
  await ctx.plugin(MemoryDriver, {})
  await ctx.plugin(models)
  const crawler = new AssignmentCrawlerService(ctx)
  const now = Date.now()
  const base = { source: 'chaoxing' as const, remote_id: 'existing', title: '已有作业', course_name: '数学', description: '', due_time: new Date(now + 86400000), is_completed: false }
  assert.equal(await crawler.upsert(1, [base]), 1)
  const expired = new Date(now - 86400000)
  const records = [
    { ...base, due_time: expired, is_completed: true },
    { ...base, remote_id: 'expired', title: '未导入的逾期作业', due_time: expired },
    { ...base, remote_id: 'future', title: '未到期作业', due_time: new Date(now + 86400000) },
    { ...base, remote_id: 'unknown', due_time: null },
    { ...base, remote_id: 'invalid', due_time: new Date('invalid') },
    { ...base, source: 'smartestu' as const, remote_id: 'other-expired', due_time: expired },
    { ...base, source: 'cqupt-lms' as const, remote_id: 'lms-expired', due_time: expired },
  ]
  assert.equal(await crawler.upsert(1, records), 3)
  const rows = await ctx.database.get('assignment', { user_id: 1 })
  assert.deepEqual(rows.map(row => row.remote_id).sort(), ['existing', 'future', 'invalid', 'unknown'])
  assert.equal(rows.find(row => row.remote_id === 'existing')?.is_completed, true)
  assert.equal(new Date(rows.find(row => row.remote_id === 'existing')!.due_time!).getTime(), expired.getTime())
  assert.equal(rows.find(row => row.remote_id === 'invalid')?.due_time, null)
  assert.equal(await crawler.upsert(1, records), 0)
})

test('prefers the modern course work link and falls back to the legacy entry', () => {
  const modern = 'https://mooc1.chaoxing.com/mooc-ans/mooc2/work/dowork?workId=1'
  const legacy = 'https://mooc1.chaoxing.com/mooc-ans/work/doHomeWorkNew?workId=1'
  assert.equal(preferChaoxingWorkLink(modern, legacy), modern)
  assert.equal(preferChaoxingWorkLink(legacy, modern), modern)
  assert.equal(preferChaoxingWorkLink('', legacy), legacy)
  assert.equal(preferChaoxingWorkLink('https://evil.example/', legacy), legacy)
  for (const path of ['/visit/courses', '/visit/stucoursemiddle', '/work/getAllWork', '/mooc2/work/list', '/mooc-ans/mooc2/work/list']) {
    const list = `https://mooc1.chaoxing.com${path}?courseId=1`
    assert.equal(preferChaoxingWorkLink(list, legacy), legacy)
    assert.equal(preferChaoxingWorkLink(legacy, list), legacy)
    assert.equal(preferChaoxingWorkLink(list, modern), modern)
    assert.equal(chaoxingBrowserEntry(legacy, list), legacy)
    assert.equal(chaoxingBrowserEntry('', list), list)
  }
})

test('refresh preserves newer-version links across repeated and duplicate assignments', async () => {
  const ctx = new Context()
  await ctx.plugin(Database); await ctx.plugin(MemoryDriver, {}); await ctx.plugin(models)
  const crawler = new AssignmentCrawlerService(ctx)
  const modern = 'https://mooc1.chaoxing.com/mooc-ans/mooc2/work/dowork?workId=1'
  const legacy = 'https://mooc1.chaoxing.com/mooc-ans/work/doHomeWorkNew?workId=1'
  const item = { source: 'chaoxing' as const, remote_id: 'one', title: '练习', course_name: '数学', description: '', due_time: null, is_completed: false }
  await crawler.upsert(1, [{ ...item, submission_url: legacy }, { ...item, submission_url: modern }])
  await crawler.upsert(1, [{ ...item, submission_url: legacy }])
  assert.equal((await ctx.database.get('assignment', { user_id: 1 }))[0].submission_url, modern)
  const refreshed = `${modern}&enc=new`
  await crawler.upsert(1, [{ ...item, submission_url: refreshed }])
  assert.equal((await ctx.database.get('assignment', { user_id: 1 }))[0].submission_url, refreshed)
})

test('uses course id and assignment title as the Chaoxing identity', () => {
  assert.equal(assignmentIdentity({ source: 'chaoxing', remote_id: 'a', title: '  第一章  作业 ', submission_url: 'https://mooc1.chaoxing.com/mooc-ans/mooc2/work/dowork?courseId=12&classId=34' }), 'chaoxing:12:第一章 作业')
})

test('mobile app bridge entries fall back to the browser course list', () => {
  assert.equal(chaoxingBrowserEntry('https://mooc1-api.chaoxing.com/mooc-ans/work/phone/doHomeWork?id=4'), 'https://mooc1.chaoxing.com/visit/courses')
  assert.equal(chaoxingBrowserEntry('https://mooc1.chaoxing.com/mooc-ans/mooc2/work/task?workId=4'), 'https://mooc1.chaoxing.com/mooc-ans/mooc2/work/task?workId=4')
  assert.equal(chaoxingBrowserEntry('https://example.com/'), '')
})

test('extracts only safe per-assignment links', () => {
  assert.equal(parseChaoxingWorkPage(workHtml, '数学')[0].submission_url, 'https://mooc1.chaoxing.com/work/view?id=42')
  assert.equal(parseChaoxingWorkPage(workHtml.replace('/work/view?id=42', 'https://evil.example/work'), '数学')[0].submission_url, '')
  assert.equal(parseChaoxingWorkPage(workHtml.replace('/work/view?id=42', 'javascript:alert(1)'), '数学')[0].submission_url, '')
  assert.equal(safeChaoxingUrl('https://chaoxing.com.evil.example/work'), '')
  const split = '<table><tr><td><a href="/work/view?id=2">第二章作业</a></td></tr><tr><td>开始时间：2026-11-01 08:00 截止时间：2026-11-30 23:00</td><td>未提交</td></tr></table>'
  assert.equal(parseChaoxingWorkPage(split, '数学')[0].submission_url, 'https://mooc1.chaoxing.com/work/view?id=2')
  const card = '<ul><li data="/mooc-ans/mooc2/work/task?workId=12&amp;enc=example"><p>第三章作业</p><span>截止时间：2026-11-30 23:00 未提交</span></li></ul>'
  assert.equal(parseChaoxingWorkPage(card, '数学')[0].submission_url, 'https://mooc1.chaoxing.com/mooc-ans/mooc2/work/task?workId=12&enc=example')
  assert.equal(parseChaoxingWorkPage(card.replace('/mooc-ans/mooc2/work/task?workId=12&amp;enc=example', 'https://evil.example/mooc2/work/task'), '数学')[0].submission_url, '')
})

test('infers the nearest deadline year in China time', () => {
  const now = new Date('2026-11-20T06:51:30Z')
  assert.equal(parseChaoxingDeadline('截止时间：01-12 17:15', now)?.toISOString(), '2027-01-12T09:15:00.000Z')
  assert.equal(parseChaoxingDeadline('作答时间:12-25 16:15至01-12 17:15', now)?.toISOString(), '2027-01-12T09:15:00.000Z')
  assert.equal(parseChaoxingDeadline('截止时间：2026-01-12 17:15', now)?.toISOString(), '2026-01-12T09:15:00.000Z')
  assert.equal(parseChaoxingDeadline('截止时间：12-31 23:59', new Date('2027-01-01T02:00:00Z'))?.toISOString(), '2026-12-31T15:59:00.000Z')
  assert.equal(parseChaoxingDeadline('剩余1小时24分钟', new Date('2026-11-20T06:51:00Z'))?.toISOString(), '2026-11-20T08:15:00.000Z')
  assert.equal(parseChaoxingDeadline('截止时间：02-30 17:15', now), null)
  assert.equal(parseChaoxingDeadline('未提供截止时间', now), null)
})

test('parses observed course list and phone detail without guessing signed parameters', () => {
  const course = { courseid: '1', clazzid: '2', cpi: '3', name: '电路原理' }
  const page = `<a data-url="https://mooc1.chaoxing.com/mooc2/work/list?"></a>
    <input id="enc" value="course-token"><input id="workEnc" value="work-token"><input id="t" value="123">`
  const url = new URL(chaoxingCourseListUrl(page, 'https://mooc2-ans.chaoxing.com/course', course))
  assert.equal(url.searchParams.get('stuenc'), 'course-token')
  assert.equal(url.searchParams.get('enc'), 'work-token')
  assert.equal(chaoxingCourseListUrl(page.replace('work-token', ''), url.href, course), '')
  const list = `<li data="/mooc-ans/mooc2/work/task?courseId=1&amp;classId=2&amp;workId=4&amp;enc=signed"><p class="overHidden2 fl">第7章第2次作业</p><p class="status fl">未交</p></li>
    <li data="/mooc-ans/mooc2/work/task?courseId=1&amp;classId=2&amp;workId=5"><p>已完成作业</p><p class="status">待批阅</p></li>`
  const items = parseChaoxingList(list, course.name, url.href, 'course')
  assert.equal(items.length, 2)
  assert.equal(items[0].submission_url, 'https://mooc1.chaoxing.com/mooc-ans/mooc2/work/task?courseId=1&classId=2&workId=4&enc=signed')
  assert.equal(items[0].due_time, null)
  assert.equal(items[1].is_completed, true)
  assert.equal(parseChaoxingList(list.replaceAll('/mooc-ans/mooc2/work/task', 'https://evil.example/mooc2/work/task'), course.name, url.href, 'course').length, 0)
  const detailUrl = 'https://mooc1-api.chaoxing.com/mooc-ans/work/phone/task-work?id=1'
  const detail = `<input type="button" value="开始答题" onclick="jump()"><script>
    var _CP_ = "/mooc-ans"; var ios_focus_problem="keyboardDisplayRequiresUserAction=1";
    function jump(){
      var url = location.origin + _CP_ + '/work/phone/doHomeWork?workId=4&enc=signed' + '&' + ios_focus_problem;
    }
    </script>`
  assert.equal(parseChaoxingPhoneEntry(detail, detailUrl, false), 'https://mooc1-api.chaoxing.com/mooc-ans/work/phone/doHomeWork?workId=4&enc=signed&keyboardDisplayRequiresUserAction=1')
  assert.equal(parseChaoxingPhoneEntry(detail, detailUrl, true), detailUrl)
  assert.equal(parseChaoxingPhoneEntry(detail.replace('开始答题', '查看'), detailUrl, false), detailUrl)
  assert.equal(parseChaoxingPhoneEntry(detail, 'https://evil.example/mooc-ans/work/phone/task-work', false), '')
})

test('Chaoxing course names come from their own cards and duplicate links are merged', () => {
  assert.deepEqual(parseChaoxingCourses(coursesHtml).map(c => c.name), ['高等数学（上）', '大学英语'])
  assert.equal(parseChaoxingCourses('<a title="数据结构" href="/visit/stucoursemiddle?courseid=3">封面</a>')[0].name, '数据结构')
  assert.equal(parseChaoxingCourses('<a href="/visit/stucoursemiddle?courseid=4"><img title="线性代数"></a>')[0].name, '线性代数')
})

test('new course assignments remain stable across refresh and reach the tasks API', async () => {
  const ctx = new Context()
  ctx.provide('auth', { verifyToken: async () => ({ uid: 1 }) } as any)
  await ctx.plugin(Database)
  await ctx.plugin(MemoryDriver, {})
  await ctx.plugin(Server, { host: '127.0.0.1', port: 0 })
  await ctx.plugin(models)
  await ctx.plugin(taskRoutes)
  try {
    await ctx.database.create('user', { id: 1, student_id: '1', username: 'test', is_active: true } as any)
    const html = `<li data="/mooc-ans/mooc2/work/task?courseId=1&amp;classId=2&amp;workId=4&amp;enc=signed"><p class="overHidden2">第7章第2次作业</p><p class="status">未交</p></li>`
    const assignments = parseChaoxingList(html, '电路原理', 'https://mooc1.chaoxing.com/mooc2/work/list', 'course')
    const crawler = new AssignmentCrawlerService(ctx)
    assert.equal(await crawler.upsert(1, assignments), 1)
    assert.equal(await crawler.upsert(1, assignments), 0)
    assert.equal((await ctx.database.get('assignment', { user_id: 1 })).length, 1)
    const address = ctx.server._http.address() as { port: number }
    const response = await fetch(`http://127.0.0.1:${address.port}/api/tasks`, { headers: { authorization: 'Bearer fixture' } })
    const tasks = (await response.json() as any).items
    assert.equal(tasks.length, 1)
    assert.equal(tasks[0].title, '第7章第2次作业')
    assert.equal(tasks[0].submission_url, assignments[0].submission_url)
    assert.equal(tasks[0].status, 'pending')
    assert.equal(tasks[0].due_at, null)
    const deadline = new Date('2027-01-12T09:15:00Z')
    assert.equal(await crawler.upsert(1, [{ ...assignments[0], due_time: deadline }]), 0)
    const refreshed = await fetch(`http://127.0.0.1:${address.port}/api/tasks`, { headers: { authorization: 'Bearer fixture' } })
    const refreshedTasks = (await refreshed.json() as any).items
    assert.equal(refreshedTasks.length, 1)
    assert.ok(refreshedTasks[0].due_at)
    assert.equal(new Date((await ctx.database.get('assignment', { user_id: 1 }))[0].due_time!).getTime(), deadline.getTime())
  } finally {
    await new Promise<void>((resolve, reject) => ctx.server._http.close(error => error ? reject(error) : resolve()))
  }
})

test('refresh reads the current course list and publishes its assignment link', async () => {
  const ctx = new Context()
  ctx.provide('auth', { verifyToken: async () => ({ uid: 1 }) } as any)
  await ctx.plugin(Database)
  await ctx.plugin(MemoryDriver, {})
  await ctx.plugin(Server, { host: '127.0.0.1', port: 0 })
  await ctx.plugin(models)
  await ctx.plugin(taskRoutes)
  const originalFetch = globalThis.fetch
  try {
    await ctx.database.create('user', { id: 1, student_id: '1', username: 'test', is_active: true } as any)
    globalThis.fetch = (async (input: any) => {
      const url = String(input)
      if (url.includes('/fanyalogin')) return Response.json({ status: true })
      if (url.includes('/visit/courses')) return new Response('<li><a href="/visit/stucoursemiddle?courseid=1&clazzid=2&cpi=3">电路原理</a></li>')
      if (url.includes('/visit/stucoursemiddle')) return new Response('<a data-url="https://mooc1.chaoxing.com/mooc2/work/list?"></a><input id="enc" value="course-token"><input id="workEnc" value="work-token"><input id="t" value="123">')
      if (url.includes('/mooc2/work/list')) return new Response('<li data="/mooc-ans/mooc2/work/task?courseId=1&amp;classId=2&amp;workId=4&amp;enc=signed"><p class="overHidden2">第7章第2次作业</p><p class="status">未交</p></li>')
      if (url.includes('/work/stu-work')) return new Response('<li data="/mooc-ans/android/mtaskmsgspecial?taskrefId=4"><p>第7章第2次作业</p><p class="status">未交</p><span>《电路原理》</span></li>')
      if (url.includes('/android/mtaskmsgspecial')) {
        const detail = new Response(`<input type="button" value="开始答题" onclick="jump()"><script>
          var _CP_ = '/mooc-ans';
          function jump() {
            var url = location.origin + _CP_ + '/work/phone/doHomeWork?workId=4&enc=phone-signed';
          }
        </script>`)
        Object.defineProperty(detail, 'url', { value: 'https://mooc1-api.chaoxing.com/mooc-ans/work/phone/task-work?id=4' })
        return detail
      }
      throw new Error('unexpected request')
    }) as typeof fetch
    const crawler = new AssignmentCrawlerService(ctx)
    const result = await crawler.crawlAndUpsert(1, undefined, undefined, 'fixture-user', 'fixture-password')
    assert.deepEqual(result, { imported: 1, errors: [], succeeded: 1 })
    const submissionUrl = 'https://mooc1.chaoxing.com/mooc-ans/mooc2/work/task?courseId=1&classId=2&workId=4&enc=signed'
    assert.equal((await ctx.database.get('assignment', { user_id: 1 }))[0].submission_url, submissionUrl)
    const address = ctx.server._http.address() as { port: number }
    const response = await originalFetch(`http://127.0.0.1:${address.port}/api/tasks`, { headers: { authorization: 'Bearer fixture' } })
    const tasks = (await response.json() as any).items
    assert.equal(tasks[0].title, '第7章第2次作业')
    assert.equal(tasks[0].submission_url, submissionUrl)
  } finally {
    globalThis.fetch = originalFetch
    await new Promise<void>((resolve, reject) => ctx.server._http.close(error => error ? reject(error) : resolve()))
  }
})

test('refresh fills legacy assignment and task course names without changing identity or manual edits', async () => {
  const ctx = new Context()
  ctx.provide('auth', { verifyToken: async (token: string) => ({ uid: token === 'other' ? 2 : 1 }) } as any)
  await ctx.plugin(Database)
  await ctx.plugin(MemoryDriver, {})
  await ctx.plugin(Server, { host: '127.0.0.1', port: 0 })
  await ctx.plugin(models)
  await ctx.plugin(taskRoutes)
  const originalFetch = globalThis.fetch
  const due = new Date(2026, 10, 30, 23, 0)
  try {
    await ctx.database.create('user', { id: 1, student_id: '1', username: 'test', is_active: true } as any)
    await ctx.database.create('user', { id: 2, student_id: '2', username: 'other', is_active: true } as any)
    await ctx.database.create('task', { user_id: 2, source: 'chaoxing', source_type: 'assignment', source_id: 'old-id', title: '其他用户任务', user_modified: true } as any)
    await ctx.database.create('assignment', { user_id: 1, source: 'chaoxing', remote_id: 'old-id', title: '第一章作业', course_name: '', due_time: due } as any)
    const legacyTask = await ctx.database.create('task', { user_id: 1, source: 'chaoxing', source_type: 'assignment', source_id: 'old-id', title: '第一章作业', course_name: '', user_modified: false } as any)
    const manual = await ctx.database.create('task', { user_id: 1, source: 'chaoxing', source_type: 'assignment', source_id: 'manual-id', title: '个人修改作业', course_name: '', user_modified: true } as any)
    await ctx.database.create('assignment', { user_id: 1, source: 'chaoxing', remote_id: 'manual-id', title: '个人修改作业', course_name: '应保留手动设置', due_time: due } as any)
    globalThis.fetch = (async (input: any, init?: RequestInit) => {
      const url = String(input)
      if (url.includes('passport2.chaoxing.com/fanyalogin')) return Response.json({ status: true })
      if (url.includes('/visit/courses')) return new Response(coursesHtml.replace(/<li><a href="\/visit\/stucoursemiddle\?courseid=2[\s\S]*?<\/li>/, ''))
      if (url.includes('/visit/stucoursemiddle')) return new Response('<a data="/work/getAllWork?enc=token"></a>')
      if (url.includes('/work/getAllWork')) return new Response(workHtml)
      throw new Error(`Unexpected request: ${url}`)
    }) as typeof fetch
    const service = new AssignmentCrawlerService(ctx)
    const result = await service.crawlAndUpsert(1, undefined, undefined, 'fixture-user', 'fixture-password')
    assert.deepEqual(result, { imported: 0, errors: [], succeeded: 1 })
    const assignment = (await ctx.database.get('assignment', { remote_id: 'old-id' }))[0]
    assert.equal(assignment.course_name, '高等数学（上）')
    assert.equal(assignment.submission_url, 'https://mooc1.chaoxing.com/work/view?id=42')
    assert.equal((await ctx.database.get('assignment', { title: '第一章作业' })).length, 1)
    const address = ctx.server._http.address() as { port: number }
    const response = await originalFetch(`http://127.0.0.1:${address.port}/api/tasks`, { headers: { authorization: 'Bearer fixture' } })
    assert.equal(response.status, 200)
    const tasks = (await response.json() as any).items
    assert.equal(tasks.find((t: any) => t.id === legacyTask.id).course_name, '高等数学（上）')
    assert.equal(tasks.find((t: any) => t.id === legacyTask.id).submission_url, 'https://mooc1.chaoxing.com/work/view?id=42')
    assert.equal(tasks.find((t: any) => t.id === manual.id).submission_url, '')
    assert.equal(tasks.find((t: any) => t.id === manual.id).course_name, '')
    assert.equal(tasks.length, 2)
    const otherResponse = await originalFetch(`http://127.0.0.1:${address.port}/api/tasks`, { headers: { authorization: 'Bearer other' } })
    const otherTasks = (await otherResponse.json() as any).items
    assert.equal(otherTasks.length, 1)
    assert.equal(otherTasks[0].submission_url, '')
    await service.upsert(1, [{ ...assignment, source: 'chaoxing', course_name: '' }])
    assert.equal((await ctx.database.get('assignment', { remote_id: 'old-id' }))[0].course_name, '高等数学（上）')
  } finally {
    globalThis.fetch = originalFetch
    await new Promise<void>((resolve, reject) => ctx.server._http.close(error => error ? reject(error) : resolve()))
  }
})
