interface LogResponse {
  errcode?: number
  data?: { activities?: unknown; has_more?: unknown }
}

export async function readYuketangDeadlines(ids: string[], request: (path: string) => Promise<LogResponse>) {
  const classrooms = new Map<string, Set<string>>()
  for (const id of ids) {
    const match = /^yuketang:classroom:(\d+):activity:(\d+)$/.exec(id)
    if (!match) continue
    const activities = classrooms.get(match[1]) ?? new Set<string>()
    activities.add(match[2])
    classrooms.set(match[1], activities)
  }
  const deadlines = new Map<string, string>()
  let incomplete = 0
  for (const [classroom, wanted] of classrooms) {
    try {
      let done = false
      const seen = new Set<string>()
      for (let page = 0; page < 100; page++) {
        const query = new URLSearchParams({ actype: '5', page: String(page), offset: '20', sort: '-1' })
        const response = await request(`/v2/api/web/logs/learn/${classroom}?${query}`)
        if (response.errcode !== 0 || !Array.isArray(response.data?.activities) || typeof response.data?.has_more !== 'boolean') throw new Error('INVALID_LOG')
        for (const item of response.data.activities) {
          if (!item || !Number.isSafeInteger(item.id) || item.id <= 0) throw new Error('INVALID_ACTIVITY')
          const activityId = String(item.id)
          if (seen.has(activityId)) throw new Error('REPEATED_PAGE')
          seen.add(activityId)
          if (!wanted.has(activityId)) continue
          if (typeof item.deadline === 'number' && Number.isSafeInteger(item.deadline) && item.deadline > 0) {
            const date = new Date(item.deadline)
            if (Number.isFinite(date.getTime())) deadlines.set(`yuketang:classroom:${classroom}:activity:${activityId}`, date.toISOString())
          }
        }
        if (!response.data.has_more) { done = true; break }
        if (!response.data.activities.length) throw new Error('EMPTY_PAGE')
      }
      if (!done) throw new Error('PAGE_LIMIT')
    } catch { incomplete++ }
  }
  return { deadlines, incomplete }
}
