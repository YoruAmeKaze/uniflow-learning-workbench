/**
 * 作业爬虫服务：重写自 campusPilot-old/app/crawlers/
 * 支持：数你最灵（smartestu.cn）、学习通（chaoxing）
 */
import { Context } from 'cordis'
import * as cheerio from 'cheerio'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { chromium } from 'playwright-core'
import { config } from '../config'
import { parseDesktopWork, resolveDesktopWork } from './chaoxingDesktopWork'

export interface ParsedAssignment {
  source: 'smartestu' | 'chaoxing' | 'cqupt-lms' | 'yuketang'
  remote_id: string
  title: string
  course_name: string
  description: string
  submission_url?: string
  course_url?: string
  due_time: Date | null
  is_completed: boolean
}

// ─── 数你最灵 ───────────────────────────────────────────────────────────────

const SMARTESTU_BASE = 'https://smartestu.cn'
const CQUpt_LMS_URL = 'http://lms.tc.cqupt.edu.cn/user/index#/'

function findChrome(): string {
  const candidates = [
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  ]
  const executable = candidates.find(existsSync)
  if (!executable) throw new Error('未找到 Chrome/Edge，请先安装浏览器')
  return executable
}

/**
 * 打开本机浏览器完成统一认证后抓取学校 LMS。
 * 不接收账号密码；登录态保存在本机浏览器用户目录中。
 */
export async function fetchFromCquptLms(): Promise<ParsedAssignment[]> {
  const userDataDir = path.resolve(process.env.LOCALAPPDATA ?? path.resolve(process.cwd(), '.data'), 'uniflow-lms-browser')
  const context = await chromium.launchPersistentContext(userDataDir, {
    executablePath: findChrome(),
    headless: false,
    args: ['--start-maximized'],
    viewport: null,
  })
  const page = context.pages()[0] ?? await context.newPage()
  const jsonBodies: unknown[] = []
  page.on('response', async (response) => {
    const contentType = response.headers()['content-type'] ?? ''
    if (!contentType.includes('json')) return
    try { jsonBodies.push(await response.json()) } catch { /* non-json response */ }
  })

  try {
    await page.goto(CQUpt_LMS_URL, { waitUntil: 'domcontentloaded', timeout: 30_000 })
    // 给用户完成统一身份认证、验证码和二次验证的时间；认证后尽快继续。
    // LMS 登录成功后通常会离开认证域并加载用户首页。
    for (let i = 0; i < 60; i++) {
      const url = page.url()
      const passwordFields = await page.locator('input[type="password"]').count().catch(() => 0)
      const loginForm = await page.locator('form').filter({ has: page.locator('input[type="password"]') }).count().catch(() => 0)
      if (url.includes('lms.tc.cqupt.edu.cn') && passwordFields === 0 && loginForm === 0) break
      await page.waitForTimeout(2_000)
    }
    await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => {})

    const html = await page.content()
    const parsed = parseLmsAssignments(html, jsonBodies)
    if (!parsed.length) throw new Error('已打开学校 LMS，但未找到作业数据；请确认登录后已进入作业页面')
    return parsed
  } finally {
    await context.close()
  }
}

function parseLmsAssignments(html: string, jsonBodies: unknown[]): ParsedAssignment[] {
  const results: ParsedAssignment[] = []
  const seen = new Set<string>()
  const add = (item: Partial<ParsedAssignment>) => {
    const title = String(item.title ?? '').trim()
    const due = item.due_time instanceof Date ? item.due_time : item.due_time ? new Date(item.due_time) : null
    if (!title || title.length < 2 || /^\d{4}[-/]\d{1,2}[-/]\d{1,2}/.test(title) || !due || Number.isNaN(due.getTime())) return
    const remoteId = md5(`cqupt-lms_${title}_${due.toISOString()}`)
    if (seen.has(remoteId)) return
    seen.add(remoteId)
    results.push({ source: 'cqupt-lms', remote_id: remoteId, title: title.slice(0, 200), course_name: String(item.course_name ?? ''), description: String(item.description ?? ''), due_time: due, is_completed: Boolean(item.is_completed) })
  }

  const walk = (value: unknown, courseName = ''): void => {
    if (Array.isArray(value)) return value.forEach((entry) => walk(entry, courseName))
    if (!value || typeof value !== 'object') return
    const record = value as Record<string, unknown>
    const title = record.title ?? record.name ?? record.assignmentName ?? record.homeworkName
    const due = record.dueTime ?? record.deadline ?? record.endTime ?? record.deadlineTime ?? record.end_at
    if (typeof title === 'string' && due) add({ title, course_name: String(record.courseName ?? record.course_name ?? courseName), due_time: new Date(String(due)), description: String(record.description ?? ''), is_completed: Boolean(record.completed ?? record.isCompleted) })
    Object.values(record).forEach((entry) => walk(entry, typeof title === 'string' && !due ? title : courseName))
  }
  jsonBodies.forEach((body) => walk(body))

  const $ = cheerio.load(html)
  $('script,style').remove()
  $('tr').each((_, row) => {
    const cells = $(row).find('td,th').map((__, cell) => $(cell).text().replace(/\s+/g, ' ').trim()).get().filter(Boolean)
    const dates = cells.join(' ').match(/\d{4}[-/]\d{1,2}[-/]\d{1,2}(?:\s+\d{1,2}:\d{2})?/g) ?? []
    if (!dates.length) return
    const title = $(row).find('a,h1,h2,h3,h4,h5').first().text().replace(/\s+/g, ' ').trim() || cells.find((cell) => !/\d{4}[-/]\d{1,2}/.test(cell))
    add({ title, due_time: new Date(dates[dates.length - 1].replace(/\//g, '-')), course_name: '' })
  })
  return results
}

interface SmartestuCreds {
  student_id: string
  password: string
}

/** 登录并抓取数你最灵作业 */
async function fetchFromSmartestu(creds: SmartestuCreds): Promise<ParsedAssignment[]> {
  const { student_id, password } = creds
  const school_code = config.smartestu.school_code
  const schoolUserId = school_code && !student_id.includes('-')
    ? `${school_code}-${student_id}`
    : student_id

  // 1. 登录
  const loginResp = await fetch(`${SMARTESTU_BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ schoolUserId, password }),
    signal: AbortSignal.timeout(20_000),
  })
  if (!loginResp.ok) throw new Error(`数你最灵登录失败 HTTP ${loginResp.status}`)

  const loginData = await loginResp.json() as any
  const token = loginData.token ?? loginData.access_token
  if (!token) throw new Error(`数你最灵登录失败：${loginData.message ?? '无 token'}`)

  // 2. 获取作业
  const hwResp = await fetch(`${SMARTESTU_BASE}/api/homework/student/mark/queryHomeworks`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ studentId: schoolUserId }),
    signal: AbortSignal.timeout(20_000),
  })
  if (!hwResp.ok) throw new Error(`获取作业失败 HTTP ${hwResp.status}`)

  const hwData = await hwResp.json() as any
  if (hwData.code !== 200) throw new Error(`作业接口错误：${hwData.msg}`)

  const courses = hwData.data?.courseHomeworkDTOList ?? []
  const results: ParsedAssignment[] = []

  for (const course of courses) {
    const courseName = course.courseName ?? '未知课程'
    for (const item of (course.studentCourseHomeworkDTOList ?? [])) {
      const title = item.name ?? item.title ?? item.homeworkName ?? ''
      if (!title) continue

      let dueTime: Date | null = null
      const dueStr = item.endTime ?? item.dueTime ?? item.deadline ?? ''
      if (dueStr) {
        try { dueTime = new Date(dueStr) } catch { /* ignore */ }
      }

      const submissionStatus = item.submission_status ?? ''
      const isCompleted = submissionStatus === 'submitted' || submissionStatus === 'completed'
        || (typeof item.score === 'number' && item.score > 0)
        || item.status === 1 || item.status === 2

      results.push({
        source: 'smartestu',
        remote_id: String(item.id ?? item.homeworkId ?? ''),
        title: title.slice(0, 200),
        course_name: courseName.slice(0, 200),
        description: item.description ?? '',
        due_time: dueTime,
        is_completed: isCompleted,
      })
    }
  }

  return results
}

// ─── 学习通（超星）────────────────────────────────────────────────────────

const CX_HOST = 'https://mooc1.chaoxing.com'
const CX_GLOBAL_WORK = 'https://mooc1-api.chaoxing.com/work/stu-work'
const CX_WORK_STATUS = /^(未交|未提交|未完成|待批阅|待互评|已提交|已批阅|已互评|已完成)$/
const cxCourseKey = (name: string) => name.trim().replace(/^《|》$/g, '')
const cxWorkKey = (item: ParsedAssignment) => `${cxCourseKey(item.course_name)}\u0000${item.title}`
const CX_PASSPORT = 'https://passport2.chaoxing.com'
const CX_AES_KEY = 'u2oh6Vu^HWe4_AES'

interface ChaoxingCreds {
  username: string
  password: string
}

/** AES-CBC 加密（Web Crypto API） */
async function aesCbcEncrypt(plaintext: string, keyStr: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(keyStr),
    { name: 'AES-CBC' },
    false,
    ['encrypt'],
  )
  const iv = new TextEncoder().encode(keyStr) // CBC IV = key 作为 IV（与 Python 版一致）
  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-CBC', iv },
    key,
    new TextEncoder().encode(plaintext),
  )
  return Buffer.from(encrypted).toString('base64')
}

function md5(text: string): string {
  return createHash('md5').update(text).digest('hex').slice(0, 16)
}

/**
 * Node 的 fetch 不会维护 Cookie。学习通的登录态依赖 passport 域发放的
 * Cookie，因此需要在每次响应后收集 Set-Cookie，并将其带入后续请求。
 */
function createChaoxingSession() {
  const cookies = new Map<string, string>()
  const baseHeaders = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36',
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
  }

  return async (input: string, init: RequestInit = {}): Promise<Response> => {
    const headers = new Headers(baseHeaders)
    new Headers(init.headers).forEach((value, key) => headers.set(key, value))
    if (cookies.size) headers.set('Cookie', [...cookies].map(([name, value]) => `${name}=${value}`).join('; '))

    const response = await fetch(input, { ...init, headers })
    for (const setCookie of response.headers.getSetCookie()) {
      const [pair] = setCookie.split(';', 1)
      const separator = pair.indexOf('=')
      if (separator > 0) cookies.set(pair.slice(0, separator).trim(), pair.slice(separator + 1).trim())
    }
    return response
  }
}

interface ChaoxingCourse {
  courseid: string
  clazzid: string
  cpi: string
  name: string
}

export function parseChaoxingCourses(html: string): ChaoxingCourse[] {
  const $ = cheerio.load(html)
  const courses = new Map<string, ChaoxingCourse>()
  const cleanName = (value: string) => {
    const name = value.replace(/\s+/g, ' ').trim()
    return /^(进入课程|课程封面|查看课程|课程详情|学习|封面)$/.test(name) ? '' : name
  }
  $('a[href*="stucoursemiddle"]').each((_, el) => {
    const link = $(el)
    let url: URL
    try {
      url = new URL(link.attr('href') ?? '', CX_HOST)
    } catch {
      return
    }
    const qs = url.searchParams
    const courseid = qs.get('courseid') ?? qs.get('courseId') ?? ''
    if (!courseid) return
    const card = link.closest('li, .course, .course-item, .courseItem, .course-list-item')
    const title = card.find('.course-name, .courseName, .course_name, h3, h2, .name').first()
    const nestedTitle = link.find('[title], img[alt]').first()
    const candidates = [
      title.attr('title'), title.find('[title]').first().attr('title'),
      link.attr('title'), nestedTitle.attr('title'), nestedTitle.attr('alt'), title.text(), link.text(),
    ].map(value => cleanName(value ?? '')).filter(Boolean)
    const name = candidates.find(value => !/(?:…|\.{2,}|⋯)$/.test(value)) ?? candidates[0] ?? ''
    const course = { courseid, clazzid: qs.get('clazzid') ?? qs.get('clazzId') ?? '', cpi: qs.get('cpi') ?? '', name }
    const key = `${course.courseid}:${course.clazzid}:${course.cpi}`
    const old = courses.get(key)
    if (!old || (!old.name && name) || (/(?:…|\.{2,}|⋯)$/.test(old.name) && name && !/(?:…|\.{2,}|⋯)$/.test(name))) courses.set(key, course)
  })
  return [...courses.values()]
}

/** 抓取学习通作业 */
async function fetchFromChaoxing(creds: ChaoxingCreds): Promise<ParsedAssignment[]> {
  if (!config.chaoxing.enabled) {
    throw new Error('学习通爬虫已禁用：请将 CHAOXING_ENABLED 设为 true')
  }

  const { username, password } = creds
  const encPhone = await aesCbcEncrypt(username, CX_AES_KEY)
  const encPwd = await aesCbcEncrypt(password, CX_AES_KEY)
  const request = createChaoxingSession()

  // 1. 登录
  const loginResp = await request(`${CX_PASSPORT}/fanyalogin`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      uname: encPhone,
      password: encPwd,
      fid: '-1',
      refer: CX_HOST,
      t: 'true',
      forbidotherlogin: 'false',
      validate: '',
    }),
    redirect: 'follow',
    signal: AbortSignal.timeout(30_000),
  })
  if (!loginResp.ok) throw new Error(`学习通登录失败 HTTP ${loginResp.status}`)

  const loginData = await loginResp.json() as any
  if (!loginData.status) throw new Error(`学习通登录失败：${loginData.msg2 ?? '验证未通过'}`)

  // 2. 获取课程列表
  const coursesResp = await request(`${CX_HOST}/visit/courses`, {
    signal: AbortSignal.timeout(20_000),
  })
  if (!coursesResp.ok) throw new Error(`学习通课程列表获取失败 HTTP ${coursesResp.status}`)
  const coursesHtml = await coursesResp.text()
  if (coursesResp.url.includes('passport2.chaoxing.com') || /登录/.test(coursesHtml.slice(0, 1_000))) {
    throw new Error('学习通登录态无效，课程列表被重定向至登录页')
  }
  const courses = parseChaoxingCourses(coursesHtml)

  const results: ParsedAssignment[] = []

  // 3. 每门课获取作业
  for (const c of courses.slice(0, 20)) { // 最多 20 门课，避免太慢
    try {
      const assignments = await fetchChaoxingCourseWork(c, coursesResp.url ?? CX_HOST, request)
      results.push(...assignments)
    } catch {
      // 单门课失败不影响整体
    }
  }

  try {
    const response = await request(CX_GLOBAL_WORK, { signal: AbortSignal.timeout(15_000) })
    if (response.ok) {
      const globalItems = parseChaoxingList(await response.text(), '', response.url || CX_GLOBAL_WORK, 'global')
      for (const item of globalItems) {
        const existing = results.filter(row => cxWorkKey(row) === cxWorkKey(item))
        const match = existing.length === 1 ? existing[0] : undefined
        if (match && isModernChaoxingWorkLink(match.submission_url)) continue
        const entry = item.submission_url ?? ''
        item.submission_url = ''
        if (entry) {
          try {
            const detail = await request(entry, { signal: AbortSignal.timeout(8_000) })
            if (detail.ok) {
              const html = await detail.text()
              item.submission_url = parseChaoxingPhoneEntry(html, detail.url, item.is_completed)
              if (item.submission_url) {
                const $ = cheerio.load(html)
                $('script, style').remove()
                item.due_time = parseChaoxingDeadline($('body').text()) ?? item.due_time
              }
            }
          } catch { /* 单条详情失败仍保留作业 */ }
        }
        if (match) {
          match.submission_url = preferChaoxingWorkLink(match.submission_url, item.submission_url)
          match.due_time = item.due_time ?? match.due_time
        } else if (!existing.length) results.push(item)
      }
    }
  } catch { /* 全局列表不可用时仍保留课程列表结果 */ }

  return results
}

async function fetchChaoxingCourseWork(
  course: { courseid: string; clazzid: string; cpi: string; name: string },
  referer: string,
  request: (input: string, init?: RequestInit) => Promise<Response>,
): Promise<ParsedAssignment[]> {
  // 先访问课程中间页获取 enc 参数
  const courseEntry = `${CX_HOST}/visit/stucoursemiddle?${new URLSearchParams({ courseid: course.courseid, clazzid: course.clazzid, vc: '1', cpi: course.cpi })}`
  const midResp = await request(
    courseEntry,
    {
      headers: { Referer: referer, 'User-Agent': 'Mozilla/5.0' },
      redirect: 'follow',
      signal: AbortSignal.timeout(15_000),
    },
  )
  const midUrl = midResp.url || CX_HOST
  const midHtml = await midResp.text()
  let modern: ParsedAssignment[] = []
  let modernCourseUrl = ''
  const listUrl = chaoxingCourseListUrl(midHtml, midUrl, course)
  if (listUrl) {
    try {
      const response = await request(listUrl, {
        headers: { Referer: midUrl }, signal: AbortSignal.timeout(15_000),
      })
      if (response.ok) {
        const html = await response.text()
        const base = response.url || listUrl
        modern = parseChaoxingList(html, course.name, base, 'course')
        if (!modern.length) modern = parseChaoxingWorkPage(html, course.name, base).filter(item => isModernChaoxingWorkLink(item.submission_url))
        if (modern.length) {
          modernCourseUrl = listUrl
          for (const item of modern) item.course_url = modernCourseUrl
        }
      }
    } catch { /* 保留旧版作业列表回退 */ }
  }

  const qs = new URL(midUrl).searchParams
  const $ = cheerio.load(midHtml)
  const legacyLink = $('[data*="getAllWork"]').first().attr('data') ?? ''
  const legacyParams = new URL(legacyLink, CX_HOST).searchParams
  const enc = qs.get('enc') || legacyParams.get('enc')
  if (!enc) return modern

  const params = new URLSearchParams({
    classId: course.clazzid, courseId: course.courseid, isdisplaytable: '2', mooc: '1', ut: 's',
    enc, cpi: course.cpi, openc: qs.get('openc') || legacyParams.get('openc') || '',
  })
  try {
    const legacyUrl = /^\/(?:mooc-ans\/)?work\/getAllWork$/.test(new URL(legacyLink, CX_HOST).pathname) && legacyLink
      && new URL(legacyLink, CX_HOST).origin === CX_HOST ? new URL(legacyLink, CX_HOST).href : `${CX_HOST}/work/getAllWork?${params}`
    const response = await request(legacyUrl, {
      headers: { Referer: midUrl, 'User-Agent': 'Mozilla/5.0' },
      signal: AbortSignal.timeout(15_000),
    })
    if (!response.ok) return modern
    const html = await response.text()
    const pageUrl = response.url || legacyUrl
    const legacy = parseChaoxingWorkPage(html, course.name, pageUrl)
    const desktop = parseDesktopWork(html, pageUrl)
    for (const entry of desktop) {
      const due = parseChaoxingDeadline(entry.text)
      const candidates = legacy.filter(row => row.title === entry.title)
      if (desktop.filter(row => row.title === entry.title).length !== 1 || candidates.length > 1) continue
      const row = candidates[0]
      const link = await resolveDesktopWork(entry, request, pageUrl)
      if (row) {
        row.submission_url = preferChaoxingWorkLink(link, row.submission_url)
        row.due_time = due ?? row.due_time
      } else {
        legacy.push({ source: 'chaoxing', remote_id: md5(`desktop:${course.courseid}:${course.clazzid}:${entry.workId}`), title: entry.title,
          course_name: course.name, description: '状态: 待做', submission_url: link, due_time: due, is_completed: false })
      }
    }
    const uniqueTitles = new Set(modern.filter(item => modern.filter(row => row.title === item.title).length === 1).map(item => item.title))
    for (const item of modern) {
      const old = uniqueTitles.has(item.title) ? legacy.filter(row => row.title === item.title) : []
      if (old.length !== 1) continue
      item.due_time ??= old[0].due_time
      item.submission_url = preferChaoxingWorkLink(item.submission_url, old[0].submission_url)
      legacy.splice(legacy.indexOf(old[0]), 1)
    }
    for (const item of legacy) item.course_url = modernCourseUrl || courseEntry
    return [...modern, ...legacy]
  } catch {
    return modern
  }
}

export function chaoxingCourseListUrl(html: string, base: string, course: ChaoxingCourse): string {
  const $ = cheerio.load(html)
  const value = $('[data-url], a[href]').map((_, el) => [$(el).attr('data-url') ?? '', $(el).attr('href') ?? '']).get()
    .map(url => safeChaoxingUrl(url, base))
    .find(url => url && new URL(url).pathname === '/mooc2/work/list')
  if (!value) return ''
  const url = new URL(value)
  const field = (id: string) => $(`input[id="${id}"]`).first().attr('value') ?? ''
  const fields = {
    courseId: field('courseid') || course.courseid, classId: field('clazzid') || course.clazzid,
    cpi: field('cpi') || course.cpi, ut: 's', t: field('t'), stuenc: field('enc'), enc: field('workEnc'),
  }
  for (const [key, val] of Object.entries(fields)) {
    if (!url.searchParams.has(key) && val) url.searchParams.set(key, val)
    if (!url.searchParams.get(key)) return ''
  }
  return url.href
}

const CX_TIME_OFFSET = 8 * 60 * 60 * 1000
const CX_DATE = String.raw`(?:(\d{4})[-/])?(\d{1,2})[-/](\d{1,2})(?:\s+(\d{1,2}):(\d{2}))?(?![\d:/-])`
const CX_DEADLINE = new RegExp(String.raw`截止时间\s*[:：]?\s*${CX_DATE}`)
const CX_ANSWER_END = new RegExp(String.raw`作答时间\s*[:：]?\s*${CX_DATE}\s*[至到]\s*${CX_DATE}`)

export function parseChaoxingDeadline(text: string, now = new Date()): Date | null {
  const match = CX_DEADLINE.exec(text) ?? CX_ANSWER_END.exec(text)
  if (!match) {
    const remaining = /剩余\s*(?:(\d+)\s*天)?\s*(?:(\d+)\s*小时)?\s*(?:(\d+)\s*分钟)?/.exec(text)
    if (!remaining || !remaining.slice(1).some(Boolean)) return null
    const [, days = '0', hours = '0', minutes = '0'] = remaining
    const total = Number(days) * 1440 + Number(hours) * 60 + Number(minutes)
    return Number.isSafeInteger(total) && total <= 366 * 1440
      ? new Date(Math.round(now.getTime() / 60_000 + total) * 60_000)
      : null
  }
  const [explicitYear, monthText, dayText, hourText, minuteText] = match.slice(-5)
  const [month, day, hour, minute] = [monthText, dayText, hourText ?? '23', minuteText ?? '59'].map(Number)
  const year = new Date(now.getTime() + CX_TIME_OFFSET).getUTCFullYear()
  const years = explicitYear ? [Number(explicitYear)] : [year - 1, year, year + 1]
  const candidates = years.flatMap(y => {
    const local = new Date(Date.UTC(y, month - 1, day, hour, minute))
    if (local.getUTCFullYear() !== y || local.getUTCMonth() !== month - 1 || local.getUTCDate() !== day
      || local.getUTCHours() !== hour || local.getUTCMinutes() !== minute) return []
    return [local.getTime() - CX_TIME_OFFSET]
  })
  candidates.sort((a, b) => Math.abs(a - now.getTime()) - Math.abs(b - now.getTime()) || b - a)
  return candidates.length ? new Date(candidates[0]) : null
}

export function parseChaoxingList(html: string, courseName: string, base: string, mode: 'course' | 'global', now = new Date()): ParsedAssignment[] {
  const $ = cheerio.load(html)
  const path = mode === 'course'
    ? /^\/(?:mooc-ans\/)?mooc2\/work\/(?:task|dowork)$/
    : /^\/mooc-ans\/android\/mtaskmsgspecial$/
  const results: ParsedAssignment[] = []
  $('li[data]').each((_, el) => {
    const row = $(el)
    const link = safeChaoxingUrl(row.attr('data') ?? '', base)
    if (!link) return
    const url = new URL(link)
    if (!path.test(url.pathname)) return
    const title = row.find('p.overHidden2, p').first().text().trim()
    const status = row.find('p.status, span.status, span').map((__, span) => $(span).text().trim()).get()
      .find(text => CX_WORK_STATUS.test(text)) ?? ''
    if (!title || !status) return
    const course = mode === 'course' ? courseName : row.find('span').map((__, span) => $(span).text().trim()).get()
      .find(text => /^《.+》$/.test(text)) ?? ''
    const id = url.searchParams.get(mode === 'course' ? 'workId' : 'taskrefId')
    if (!id || !course) return
    const classId = url.searchParams.get('classId') || url.searchParams.get('clazzId') || ''
    const courseId = url.searchParams.get('courseId') || ''
    results.push({
      source: 'chaoxing', remote_id: md5(`${mode}:${courseId}:${classId}:${id}`), title,
      course_name: cxCourseKey(course), description: `状态: ${status}`, submission_url: link,
      due_time: parseChaoxingDeadline(row.find('.time, .fr').first().text() || row.text(), now), is_completed: !/^未/.test(status),
    })
  })
  return results
}

export function parseChaoxingPhoneEntry(html: string, base: string, isCompleted: boolean): string {
  const detail = safeChaoxingUrl(base)
  if (!detail || new URL(detail).pathname !== '/mooc-ans/work/phone/task-work') return ''
  const $ = cheerio.load(html)
  const hasStart = $('button, input[type="button"]').toArray().some(el => {
    const button = $(el)
    return (button.attr('value') ?? button.text()).trim() === '开始答题'
      && /^jump\(\);?$/.test(button.attr('onclick')?.trim() ?? '')
      && button.attr('disabled') === undefined && button.attr('hidden') === undefined
      && !/display\s*:\s*none/i.test(button.attr('style') ?? '')
  })
  if (isCompleted || !hasStart) return detail
  const scripts = $('script:not([src])').map((_, el) => $(el).text()).get().join('\n')
  const jump = /function\s+jump\s*\(\s*\)\s*\{([\s\S]*?)^\s*\}/m.exec(scripts)?.[1] ?? ''
  const prefix = /\b_CP_\s*=\s*['"](\/mooc-ans)['"]/.exec(scripts)?.[1]
  const path = /\blocation\.origin\s*\+\s*_CP_\s*\+\s*(['"])(\/work\/phone\/doHomeWork\?[^'"\r\n]+)\1/.exec(jump)?.[2]
  if (!prefix || !path) return detail
  const optional = /\bios_focus_problem\s*=\s*['"](keyboardDisplayRequiresUserAction=[01])['"]/.exec(scripts)?.[1]
  const suffix = optional && /\+\s*['"]&['"]\s*\+\s*ios_focus_problem\b/.test(jump) ? `&${optional}` : ''
  return safeChaoxingUrl(`${prefix}${path}${suffix}`, detail) || detail
}

export function safeChaoxingUrl(value: string, base = CX_HOST): string {
  try {
    const url = new URL(value, base)
    const host = url.hostname.toLowerCase()
    if (!value || !['http:', 'https:'].includes(url.protocol) || (host !== 'chaoxing.com' && !host.endsWith('.chaoxing.com')) || url.username || url.password) return ''
    return url.href
  } catch { return '' }
}

function isModernChaoxingWorkLink(value?: string): boolean {
  const link = safeChaoxingUrl(value || '')
  return Boolean(link && /^\/(?:mooc-ans\/)?mooc2\/work\/(?:task|dowork)\/?$/i.test(new URL(link).pathname))
}

export function preferChaoxingWorkLink(preferred?: string, fallback?: string): string {
  const first = safeChaoxingUrl(preferred || '')
  const second = safeChaoxingUrl(fallback || '')
  return chaoxingWorkLinkRank(second) > chaoxingWorkLinkRank(first) ? second : first
}

function chaoxingWorkLinkRank(link: string): number {
  if (!link) return 0
  if (isModernChaoxingWorkLink(link)) return 5
  const path = new URL(link).pathname
  if (/^\/(?:mooc-ans\/)?work\/doHomeWork(?:New)?\/?$/i.test(path)) return 4
  if (isChaoxingCourseEntry(link)) return 2
  if (isChaoxingMobileEntry(path)) return 1
  return 3
}

function isChaoxingMobileEntry(path: string): boolean {
  return /^\/(?:mooc-ans\/)?(?:work\/phone\/|android\/mtaskmsgspecial)/i.test(path)
}

export function isChaoxingCourseEntry(link: string): boolean {
  const safe = safeChaoxingUrl(link)
  return Boolean(safe && /^\/(?:visit\/(?:courses|stucoursemiddle)|(?:mooc-ans\/)?(?:work\/getAllWork|mooc2\/work\/list))\/?$/i.test(new URL(safe).pathname))
}

export function assignmentIdentity(item: { source: string; remote_id?: string; title: string; submission_url?: string; course_url?: string }): string {
  const title = item.title.trim().replace(/\s+/g, ' ')
  if (item.source === 'chaoxing') {
    for (const value of [item.course_url, item.submission_url]) {
      try {
        const url = new URL(safeChaoxingUrl(value || ''))
        const courseId = url.searchParams.get('courseId') || url.searchParams.get('courseid') || ''
        if (/^\d+$/.test(courseId)) return `chaoxing:${courseId}:${title}`
      } catch { /* try the next known link */ }
    }
  }
  if (item.source === 'yuketang') {
    const classroom = /^yuketang:classroom:(\d+):activity:\d+$/.exec(item.remote_id || '')?.[1]
    if (classroom) return `yuketang:${classroom}:${title}`
  }
  return `${item.source}:work:${item.remote_id || ''}`
}

export function chaoxingBrowserEntry(value: string, courseUrl = ''): string {
  const link = preferChaoxingWorkLink(value, isChaoxingCourseEntry(courseUrl) ? courseUrl : '')
  if (!link) return ''
  return isChaoxingMobileEntry(new URL(link).pathname)
    ? `${CX_HOST}/visit/courses` : link
}

export function parseChaoxingWorkPage(html: string, courseName: string, baseUrl = CX_HOST): ParsedAssignment[] {
  const $ = cheerio.load(html)
  $('script, style').remove()
  const results: ParsedAssignment[] = []
  const ignoredTitlePattern = /我的作业|待批作业|^首页$|^作业$|^考试$|课堂作业|抽人的信息|抽签|抽人|点名|课堂活动|签到|抢答|投票|问卷/
  const dateOnlyPattern = /^\d{4}[-/]\d{1,2}[-/]\d{1,2}(?:\s+\d{1,2}:\d{2})?$/
  const statusOnlyPattern = /^(查看|做作业|重做|未提交|已提交|待批阅|已批阅|已完成|\d+(?:\.\d+)?分)$/
  const isTitleCandidate = (text: string) => Boolean(text) && !dateOnlyPattern.test(text)
    && !statusOnlyPattern.test(text) && !text.includes('开始时间') && !text.includes('截止时间')
  const submissionLink = (target: ReturnType<typeof $>, title: string) => {
    let selected = ''
    for (const el of target.toArray()) {
      const data = ($(el).attr('data') ?? '').trim()
      const url = safeChaoxingUrl(data, baseUrl)
      if (url && chaoxingWorkLinkRank(url) >= 4) selected = preferChaoxingWorkLink(selected, url)
    }
    const links = target.find('a[href]').toArray()
    const ranked = links.filter(el => {
      const text = $(el).text().replace(/\s+/g, ' ').trim()
      return text === title || /^(做作业|去提交|提交作业|查看作业|重做)$/.test(text)
    })
    for (const el of ranked) {
      const href = ($(el).attr('href') ?? '').trim()
      if (!href || href.startsWith('#')) continue
      selected = preferChaoxingWorkLink(selected, safeChaoxingUrl(href, baseUrl))
    }
    return selected
  }

  const parseDate = (value: string): Date | null => {
    const match = /(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:\s+(\d{1,2}):(\d{2}))?/.exec(value)
    if (!match) return null
    const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), Number(match[4] ?? 23), Number(match[5] ?? 59))
    return Number.isNaN(date.getTime()) ? null : date
  }

  // 每条作业记录通常是“标题行 + 时间/状态行”。按 tr 读取可避免页面其它
  // 课堂活动、抽签/人员信息插入后破坏全局文本索引。
  $('tr').each((_, row) => {
    const cells = $(row).find('td,th').map((__, cell) => $(cell).text().replace(/\s+/g, ' ').trim()).get().filter(Boolean)
    if (!cells.some((cell) => cell.includes('开始时间')) || !cells.some((cell) => cell.includes('截止时间'))) return

    const findTitle = (target: ReturnType<typeof $>): string =>
      target.find('a').map((__, link) => $(link).text().replace(/\s+/g, ' ').trim()).get()
        .find(isTitleCandidate)
      || target.find('td,th').map((__, cell) => $(cell).clone().children().remove().end().text().replace(/\s+/g, ' ').trim()).get()
        .find(isTitleCandidate)
      || ''
    const titleRow = findTitle($(row)) ? $(row) : $(row).prevAll('tr').slice(0, 2).filter((_, previous) => Boolean(findTitle($(previous)))).first()
    const title = findTitle(titleRow)
    if (!title || title.length < 2 || title.length > 200 || dateOnlyPattern.test(title)
      || statusOnlyPattern.test(title) || ignoredTitlePattern.test(title)) return

    const dueIndex = cells.findIndex((cell) => cell.includes('截止时间'))
    const rowText = cells.join(' ')
    // 不能直接解析整个单元格：同一个单元格可能先出现“开始时间”，会误取开始日期。
    const dueMatch = /截止时间\s*[：:]?\s*(\d{4}[-/]\d{1,2}[-/]\d{1,2}(?:\s+\d{1,2}:\d{2})?)/.exec(rowText)
    const dueTime = parseDate(dueMatch?.[1] ?? '') || parseDate(cells[dueIndex + 1] ?? '')
    if (!dueTime) return

    const statusText = cells.find((cell) => /已提交|已完成|已批阅|待批阅|未提交|未完成/.test(cell)) ?? ''
    const isCompleted = ['已提交', '已完成', '已批阅', '待批阅'].some((status) => statusText.includes(status))
    const dueTimeStr = dueTime.toISOString()

    results.push({
      source: 'chaoxing',
      remote_id: md5(`${courseName}_${title}_${dueTimeStr}`),
      title,
      course_name: courseName,
      description: statusText ? `状态: ${statusText}` : '',
      submission_url: preferChaoxingWorkLink(submissionLink($(row), title), submissionLink(titleRow, title)),
      due_time: dueTime,
      is_completed: isCompleted,
    })
  })

  // 新版学习通部分课程不再以 table 展示作业。仅当表格解析没有结果时，
  // 再按作业卡片/列表项解析，避免同一条作业被重复写入。
  if (!results.length) {
    $('[class*="work"], li').each((_, card) => {
      const text = $(card).text().replace(/\s+/g, ' ').trim()
      const dueMatch = /截止时间\s*[：:]?\s*(\d{4}[-/]\d{1,2}[-/]\d{1,2}(?:\s+\d{1,2}:\d{2})?)/.exec(text)
      const dueTime = parseDate(dueMatch?.[1] ?? '')
      if (!dueTime) return

      const title = $(card).find('h1,h2,h3,h4,h5,.title,.workname,p,a').map((__, el) =>
        $(el).attr('title')?.trim() || $(el).text().replace(/\s+/g, ' ').trim(),
      ).get().find(isTitleCandidate) ?? ''
      if (!title || title.length < 2 || title.length > 200 || ignoredTitlePattern.test(title)) return

      const statusText = /(?:状态\s*[：:]?\s*)?(已提交|已完成|已批阅|待批阅|未提交|未完成)/.exec(text)?.[1] ?? ''
      results.push({
        source: 'chaoxing',
        remote_id: md5(`${courseName}_${title}_${dueTime.toISOString()}`),
        title,
        course_name: courseName,
        description: statusText ? `状态: ${statusText}` : '',
        submission_url: submissionLink($(card), title),
        due_time: dueTime,
        is_completed: ['已提交', '已完成', '已批阅', '待批阅'].includes(statusText),
      })
    })
  }

  return results
}

// ─── 对外接口 ─────────────────────────────────────────────────────────────

const assignmentWrites = new Map<number, Promise<number>>()

export class AssignmentCrawlerService {
  constructor(private ctx: Context) {}

  /**
   * 抓取并写入作业：按 source 去重，已完成的作业不重复写入。
   * 返回本次新增的作业数量。
   */
  async crawlAndUpsert(
    userId: number,
    smartestuId?: string,
    smartestuPwd?: string,
    chaoxingUsername?: string,
    chaoxingPassword?: string,
  ): Promise<{ imported: number; errors: string[]; succeeded: number }> {
    const assignments: ParsedAssignment[] = []
    const errors: string[] = []
    let succeeded = 0

    // 数你最灵
    if (smartestuId && smartestuPwd) {
      try {
        const items = await fetchFromSmartestu({ student_id: smartestuId, password: smartestuPwd })
        assignments.push(...items)
        succeeded++
      } catch (e) {
        const message = `数你最灵抓取失败：${e instanceof Error ? e.message : String(e)}`
        errors.push(message)
        this.ctx.logger('crawler').warn(message)
      }
    }

    // 学习通
    if (chaoxingUsername && chaoxingPassword) {
      try {
        const items = await fetchFromChaoxing({ username: chaoxingUsername, password: chaoxingPassword })
        this.ctx.logger('crawler').info(`学习通解析到 ${items.length} 条作业`)
        assignments.push(...items)
        succeeded++
      } catch (e) {
        const message = `学习通抓取失败：${e instanceof Error ? e.message : String(e)}`
        errors.push(message)
        this.ctx.logger('crawler').warn(message)
      }
    }

    return { imported: await this.upsert(userId, assignments), errors, succeeded }
  }

  async upsert(userId: number, assignments: ParsedAssignment[]): Promise<number> {
    const previous = assignmentWrites.get(userId) ?? Promise.resolve(0)
    const current = previous.catch(() => 0).then(() => this.writeAssignments(userId, assignments))
    assignmentWrites.set(userId, current)
    try {
      return await current
    } finally {
      if (assignmentWrites.get(userId) === current) assignmentWrites.delete(userId)
    }
  }

  private async writeAssignments(userId: number, assignments: ParsedAssignment[]): Promise<number> {
    let upserted = 0
    const unique = new Map<string, ParsedAssignment>()
    for (const record of assignments) {
      const validRecord = record.due_time && !Number.isFinite(record.due_time.getTime()) ? { ...record, due_time: null } : record
      const assignment = validRecord.remote_id ? validRecord : {
        ...validRecord,
        remote_id: `fallback:${md5(JSON.stringify([validRecord.course_name, validRecord.title, validRecord.due_time]))}`,
      }
      const key = assignmentIdentity(assignment)
      const current = unique.get(key)
      if (!current) unique.set(key, assignment)
      else {
        const selected = !current.course_name && assignment.course_name ? assignment : current
        unique.set(key, assignment.source === 'chaoxing' ? {
          ...selected,
          submission_url: preferChaoxingWorkLink(assignment.submission_url, current.submission_url),
          course_url: assignment.course_url || current.course_url,
        } : selected)
      }
    }

    const stored = await this.ctx.database.get('assignment', { user_id: userId }, { sort: { id: 'asc' } })

    for (const a of unique.values()) {
      const identityMatches = stored.filter(row => assignmentIdentity(row) === assignmentIdentity(a))
      const exactMatches = stored.filter(row => row.source === a.source && (row.remote_id === a.remote_id || row.refreshed_remote_id === a.remote_id))
      const deadline = a.due_time?.getTime()
      const sameTitle = exactMatches.length || !a.course_name.trim() || deadline === undefined ? [] :
        await this.ctx.database.get('assignment', { user_id: userId, source: a.source, title: a.title }, { sort: { id: 'asc' } })
      const courseIdentity = assignmentIdentity(a).split(':', 2)[1]
      const sameDeadline = sameTitle.filter(row => {
        const previousIdentity = assignmentIdentity(row).split(':', 2)[1]
        return (courseIdentity === 'work' || previousIdentity === 'work' || courseIdentity === previousIdentity)
          && row.due_time && new Date(row.due_time).getTime() === deadline
      })
      const fieldMatch = sameDeadline.find(row => row.course_name?.trim() === a.course_name.trim())
      const truncatedPrefix = (name: string) => /^(.*?)(?:…+|\.{2,}|⋯+)$/.exec(name.trim())?.[1]?.trim() || ''
      const incomingPrefix = truncatedPrefix(a.course_name)
      const prefixMatches = sameDeadline.filter(row => {
        const stored = row.course_name?.trim() || ''
        const prefix = truncatedPrefix(stored)
        return (prefix.length >= 4 && !incomingPrefix && a.course_name.trim().startsWith(prefix)) ||
          (incomingPrefix.length >= 4 && !prefix && stored.startsWith(incomingPrefix))
      })
      const legacyMatches = sameDeadline.filter(row => !row.course_name && !row.refreshed_remote_id)
      const existing = exactMatches[0] || identityMatches[0] || fieldMatch || (prefixMatches.length === 1 ? prefixMatches[0] : null) || (legacyMatches.length === 1 ? legacyMatches[0] : null)
      if (existing) {
        const updated = {
          ...(!exactMatches.some(row => row.id === existing.id) ? { refreshed_remote_id: a.remote_id } : {}),
          is_completed: a.is_completed,
          due_time: a.due_time ?? existing.due_time,
          title: a.title,
          course_name: incomingPrefix && existing.course_name?.trim() && !truncatedPrefix(existing.course_name) ? existing.course_name : a.course_name.trim() || existing.course_name,
          submission_url: a.source === 'chaoxing' ? preferChaoxingWorkLink(a.submission_url, existing.submission_url) : a.submission_url || existing.submission_url || '',
          course_url: a.course_url && /\/mooc2\/work\/list\?/.test(a.course_url) ? a.course_url : existing.course_url || a.course_url || '',
          description: a.description,
        }
        await this.ctx.database.set('assignment', { id: existing.id, user_id: userId }, updated)
        Object.assign(existing, updated)
      } else {
        const deadline = a.due_time?.getTime()
        if (deadline !== undefined && Number.isFinite(deadline) && deadline <= Date.now()) continue
        stored.push(await this.ctx.database.create('assignment', { user_id: userId, source: a.source, remote_id: a.remote_id, title: a.title, course_name: a.course_name, description: a.description, submission_url: a.submission_url || '', course_url: a.course_url || '', due_time: deadline !== undefined && Number.isFinite(deadline) ? a.due_time : null, is_completed: a.is_completed }))
        upserted++
      }
    }
    return upserted
  }
}

export function apply(ctx: Context) {
  ctx.provide('assignmentCrawler', new AssignmentCrawlerService(ctx))
}

apply.inject = ['database'] as const
