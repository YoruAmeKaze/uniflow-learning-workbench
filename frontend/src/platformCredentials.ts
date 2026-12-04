export type AssignmentPlatform = 'chaoxing' | 'smartestu'
export type PlatformCredentials = Partial<Record<AssignmentPlatform, { username: string; password: string }>>

function key(userId: number | string) { return `uniflow:assignment-accounts:${userId}` }

export function readPlatformCredentials(userId: number | string): PlatformCredentials {
  try {
    const data = JSON.parse(localStorage.getItem(key(userId)) || '{}')
    const result: PlatformCredentials = {}
    for (const platform of ['chaoxing', 'smartestu'] as const) {
      const account = data?.[platform]
      if (typeof account?.username === 'string' && account.username.trim() && typeof account.password === 'string' && account.password) {
        result[platform] = { username: account.username, password: account.password }
      }
    }
    return result
  } catch { return {} }
}

export function writePlatformCredentials(userId: number | string, credentials: PlatformCredentials) {
  if (Object.keys(credentials).length) localStorage.setItem(key(userId), JSON.stringify(credentials))
  else localStorage.removeItem(key(userId))
}
