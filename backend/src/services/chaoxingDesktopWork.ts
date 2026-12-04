import * as cheerio from 'cheerio'

const origin = 'https://mooc1.chaoxing.com'

export function parseDesktopWork(html: string, listUrl: string) {
  const $ = cheerio.load(html)
  const list = new URL(listUrl)
  if (list.origin !== origin || !/^\/(?:mooc-ans\/)?work\/getAllWork$/.test(list.pathname)) return []
  const scripts = $('script:not([src])').map((_, el) => $(el).text()).get()
  const handler = scripts.find(text => text.includes('".inspectTask"') && text.includes('/work/isExpire'))
  const template = handler?.match(/"\/work\/doHomeWorkNew\?courseId="[\s\S]*?\+\s*workRelationAnswerId\s*\+\s*"(&isdisplaytable=[^"\r\n]+&standardEnc=)"/)?.[1]
  const parameters = template ? new URLSearchParams(template) : null
  const courseId = list.searchParams.get('courseId') ?? ''
  const classId = list.searchParams.get('classId') ?? ''
  const cpi = list.searchParams.get('cpi') ?? ''
  if (![courseId, classId, cpi].every(value => /^\d+$/.test(value))) return []

  return $('li').toArray().flatMap(card => {
    const actions = $(card).find('a.inspectTask')
    const button = actions.filter((_, el) => $(el).text().trim() === '做作业').first()
    const workId = button.attr('data') ?? ''
    const workAnswerId = button.attr('data2') ?? ''
    const title = actions.filter((_, el) => $(el).text().trim() !== '做作业' && $(el).attr('data') === workId).first().text().trim()
    if (!title || !/^\d+$/.test(workId)) return []
    const fallback = new URL(list)
    fallback.searchParams.set('sw', title)
    const check = new URL('/mooc-ans/work/isExpire', origin)
    check.search = new URLSearchParams({ courseId, classId, cpi, workRelationId: workId }).toString()
    const target = new URL('/mooc-ans/work/doHomeWorkNew', origin)
    const eligible = button.attr('data3') === '0' && /^\d+$/.test(workAnswerId) && parameters?.get('cpi') === cpi &&
      ['enc', 'openc'].every(key => /^[a-f\d]{16,128}$/i.test(parameters.get(key) ?? ''))
    if (eligible && parameters) {
      target.search = new URLSearchParams({ courseId, classId, workId, workAnswerId, ...Object.fromEntries(parameters) }).toString()
    }
    return [{ title, text: $(card).text().replace(/\s+/g, ' '), workId, fallback: fallback.href, check: check.href, target: eligible ? target.href : '' }]
  })
}

export async function resolveDesktopWork(entry: ReturnType<typeof parseDesktopWork>[number], request: (url: string, init?: RequestInit) => Promise<Response>, referer: string) {
  if (!entry.target) return entry.fallback
  try {
    const response = await request(entry.check, { headers: { Referer: referer }, redirect: 'error', signal: AbortSignal.timeout(5000) })
    if (!response.ok) return entry.fallback
    const data = await response.json() as { status?: string | number; standardEnc?: string }
    if (String(data.status) !== '0' || !/^[a-f\d]{16,128}$/i.test(data.standardEnc ?? '')) return entry.fallback
    const target = new URL(entry.target)
    target.searchParams.set('standardEnc', data.standardEnc!)
    return target.href
  } catch {
    return entry.fallback
  }
}
