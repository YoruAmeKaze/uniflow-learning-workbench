import path from 'node:path'
import { spawn, type ChildProcess } from 'node:child_process'
import { HttpError } from '../utils/http'
import { readYuketangDeadlines } from './yuketangDeadlines'

interface Collection {
  records: { canonicalKey: string; payload: { title: string; courseName: string } }[]
  failures: unknown[]
}

export function canReadYuketang(studentId: string) {
  const owner = process.env.UNIFLOW_YUKETANG_OWNER_STUDENT_ID?.trim()
  return Boolean(owner && studentId === owner)
}

let active = false
let ownerUserId: number | null = null
let loginProcess: ChildProcess | null = null
let loginState: 'idle' | 'pending' | 'ready' | 'failed' = 'idle'

function campusMemoryPath() {
  return path.resolve(process.env.UNIFLOW_CAMPUS_MEMORY_DIR?.trim() || path.join(__dirname, '../../../../campusMemory'))
}

export function yuketangStatus(studentId: string) {
  const enabled = canReadYuketang(studentId)
  return { enabled, login: enabled ? loginState : 'idle' }
}

export function startYuketangLogin(userId: number, studentId: string) {
  if (!canReadYuketang(studentId)) throw new HttpError(403, '当前账户未启用雨课堂，请联系本机管理员配置')
  if (active) throw new HttpError(409, '雨课堂正在读取，请稍后重试')
  if (ownerUserId !== null && ownerUserId !== userId) throw new HttpError(409, '此本机雨课堂会话已绑定其他 UniFlow 账号')
  if (loginState === 'pending') throw new HttpError(409, '雨课堂登录窗口已打开，请先完成登录')
  const project = campusMemoryPath()
  const script = path.join(project, 'scripts', 'login.js')
  ownerUserId = userId
  loginState = 'pending'
  try {
    loginProcess = spawn(process.execPath, [script, 'yuketang'], { cwd: project, detached: true, stdio: 'ignore', windowsHide: false })
    loginProcess.once('error', () => { loginState = 'failed'; loginProcess = null })
    loginProcess.once('exit', code => { loginState = code === 0 ? 'ready' : 'failed'; loginProcess = null })
    loginProcess.unref()
  } catch {
    loginState = 'failed'
    throw new HttpError(503, '无法启动雨课堂登录窗口，请检查本机浏览器和 CampusMemory 环境')
  }
  return { login: loginState }
}

export async function readYuketangHistory(studentId: string) {
  if (!canReadYuketang(studentId)) throw new HttpError(403, '当前账户未启用雨课堂')
  if (loginState === 'pending') throw new HttpError(409, '雨课堂正在登录，请完成后重试')
  if (active) throw new HttpError(409, '雨课堂正在刷新，请稍后重试')

  const project = path.resolve(process.env.UNIFLOW_CAMPUS_MEMORY_DIR?.trim() || path.join(__dirname, '../../../../campusMemory'))
  let fetchYuketang: () => Promise<Collection>
  try {
    const collector = require(path.join(project, 'src', 'yuketang-source.js'))
    if (typeof collector.fetchYuketang !== 'function') throw new Error('Invalid collector')
    fetchYuketang = collector.fetchYuketang
  } catch {
    throw new HttpError(503, '无法加载 CampusMemory 雨课堂采集器，请检查项目路径和依赖安装')
  }

  active = true
  try {
    const result = await fetchYuketang()
    loginState = 'ready'
    const { records, failures } = result
    if (!records.length && failures.length) throw new HttpError(502, '雨课堂课程读取未完成，请稍后重试')
    let deadlines = new Map<string, string>()
    let deadlineIncomplete = 0
    if (records.length) {
      try {
        const { openProfile } = require(path.join(project, 'src', 'browser-profile.js'))
        const context = await openProfile('yuketang', true)
        try {
          const page = await context.newPage()
          const response = await page.goto('https://changjiang.yuketang.cn/v2/web/index', { waitUntil: 'domcontentloaded', timeout: 30000 })
          if (!response?.ok() || new URL(page.url()).origin !== 'https://changjiang.yuketang.cn') throw new Error('AUTH')
          await page.locator('#tab-student').waitFor({ state: 'visible', timeout: 20000 })
          const result = await readYuketangDeadlines(records.map(record => record.canonicalKey), (requestPath) => page.evaluate(async (url: string) => {
            const result = await fetch(url, { credentials: 'same-origin', redirect: 'error', signal: AbortSignal.timeout(20000) })
            if (!result.ok) throw new Error('HTTP_ERROR')
            return result.json()
          }, requestPath))
          deadlines = result.deadlines
          deadlineIncomplete = result.incomplete
        } finally { await context.close() }
      } catch { deadlineIncomplete = 1 }
    }
    return {
      items: records.map(({ canonicalKey, payload }) => ({
        id: canonicalKey, title: payload.title, course_name: payload.courseName,
        due_at: deadlines.get(canonicalKey) ?? null, submission_status: null,
      })),
      incomplete_courses: failures.length,
      deadline_incomplete_courses: deadlineIncomplete,
    }
  } catch (error) {
    if (error instanceof HttpError) throw error
    if (error instanceof Error && /^(YUKETANG_AUTH_REQUIRED|SESSION_RESTORE_FAILED)/.test(error.message)) {
      loginState = 'failed'
      throw new HttpError(409, '请在个人中心重新登录雨课堂，再刷新')
    }
    throw new HttpError(502, '雨课堂读取失败，请检查本机浏览器、登录状态和网络后重试')
  } finally {
    active = false
  }
}
