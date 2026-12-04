import { safeChaoxingUrl } from './assignmentCrawler'

const physicsClassroomId = '26780041'

export function yuketangCourseLinks(assignments: { source: string; remote_id: string; course_name: string }[]) {
  const courses = new Map([[physicsClassroomId, '大学物理']])
  for (const item of assignments) {
    if (item.source !== 'yuketang' || !item.course_name?.trim()) continue
    const classroomId = /^yuketang:classroom:(\d+):activity:\d+$/.exec(item.remote_id)?.[1]
    if (classroomId && !courses.has(classroomId)) courses.set(classroomId, item.course_name.trim())
  }
  return [...courses].map(([classroomId, name]) => {
    const url = new URL(`/v2/web/studentLog/${classroomId}`, 'https://changjiang.yuketang.cn')
    url.search = new URLSearchParams({ university_id: '0', platform_id: '3', classroom_id: classroomId, content_url: '' }).toString()
    return { name, source: '雨课堂', url: url.href }
  })
}

function chaoxingUrl(value = '') {
  const link = safeChaoxingUrl(value)
  if (!link) return null
  const url = new URL(link)
  return url.protocol === 'https:' ? url : null
}

function courseIdentifiers(url: URL) {
  const get = (...keys: string[]) => keys.map(key => url.searchParams.get(key)).find(Boolean) || ''
  const courseid = get('courseId', 'courseid')
  const clazzid = get('classId', 'clazzid', 'clazzId')
  const cpi = get('cpi')
  return [courseid, clazzid, cpi].every(value => /^\d+$/.test(value)) ? { courseid, clazzid, cpi } : null
}

export function platformCourseLinks(assignments: { source: string; course_name: string; submission_url: string; course_url?: string }[]) {
  const links = new Map<string, { name: string; source: string; url: string; modern: boolean }>()
  for (const item of assignments) {
    const name = item.course_name?.trim()
    if (item.source !== 'chaoxing' || !name) continue
    const courseUrl = chaoxingUrl(item.course_url)
    const modern = courseUrl?.pathname === '/mooc2/work/list' ? courseUrl : null
    const submission = chaoxingUrl(item.submission_url)
    const submissionIds = submission && courseIdentifiers(submission)
    const ids = (courseUrl && courseIdentifiers(courseUrl)) || submissionIds
    const modernIds = modern && courseIdentifiers(modern)
    if (!ids) continue
    const key = `${ids.courseid}:${ids.clazzid}`
    if (links.has(key) && (!modernIds || links.get(key)?.modern)) continue
    const fallback = new URL('https://mooc1.chaoxing.com/visit/stucoursemiddle')
    fallback.search = new URLSearchParams({ ...ids, vc: '1' }).toString()
    links.set(key, { name, source: '学习通', url: modern && modernIds ? modern.href : fallback.href, modern: Boolean(modernIds) })
  }
  return [...links.values()].sort((a, b) => a.name.localeCompare(b.name, 'zh-CN')).map(({ name, source, url }) => ({ name, source, url }))
}
