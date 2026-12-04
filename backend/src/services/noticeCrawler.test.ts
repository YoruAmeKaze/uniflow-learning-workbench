import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Context } from 'cordis'
import Database from '@cordisjs/plugin-database'
import MemoryDriver from '@cordisjs/plugin-database-memory'
import { apply as models } from '../models'
import { NoticeCrawlerService, SYSTEM_USER_STUDENT_ID } from './noticeCrawler'

const html = (href: string) => `<div class="title"><h3 class="wl">通知公告</h3></div><ul class="h2li"><li><a href="${href}"><h3>测试通知</h3><div class="date"><span>16</span><p>2026-11</p></div></a></li></ul>`

test('notice links are resolved safely and error pages are not treated as articles', () => {
  const crawler = new NoticeCrawlerService({} as Context)
  assert.equal(crawler.parseList(html('//jw.cqupt.edu.cn/info/1.htm'))[0].source, 'http://jw.cqupt.edu.cn/info/1.htm')
  assert.equal(crawler.parseList(html('../info/1.htm'))[0].source, 'http://jw.cqupt.edu.cn/info/1.htm')
  assert.equal(crawler.parseList(html('javascript:alert(1)')).length, 0)
  assert.equal(crawler.parseDetail('<html><body>Access denied</body></html>'), '')
  assert.equal(crawler.parseDetail('<div class="v_news_content"><p>通知正文</p><script>bad</script></div>'), '通知正文')
})

test('notice sync retries missing content, clears old embedding, and avoids duplicates', async () => {
  const ctx = new Context()
  await ctx.plugin(Database)
  await ctx.plugin(MemoryDriver, {})
  await ctx.plugin(models)
  const system = await ctx.database.create('user', { student_id: SYSTEM_USER_STUDENT_ID, username: 'system', hashed_password: '' } as any)
  const row = await ctx.database.create('notification', { user_id: system.id, title: '测试通知', source: 'http://jwc.cqupt.edu.cn/info/1.htm', content: '', embedding: '[1]' } as any)
  const indexed: number[] = []
  ctx.provide('knowledge', { scheduleIndex: (id: number) => indexed.push(id) } as any)
  const crawler = new NoticeCrawlerService(ctx)
  crawler.fetchHome = async () => html('/info/1.htm')
  let calls = 0
  crawler.fetchDetail = async () => { calls++; return '通知正文' }
  const first = await crawler.sync()
  const saved = (await ctx.database.get('notification', { id: row.id }))[0]
  assert.equal(first.added, 0)
  assert.equal(first.skipped, 1)
  assert.equal(saved.content, '通知正文')
  assert.equal(saved.source, 'http://jw.cqupt.edu.cn/info/1.htm')
  assert.equal(saved.source_url, 'http://jw.cqupt.edu.cn/info/1.htm')
  assert.equal(saved.embedding, null)
  assert.deepEqual(indexed, [row.id])
  await crawler.sync()
  assert.equal(calls, 1)
  assert.equal((await ctx.database.get('notification', { user_id: system.id })).length, 1)
})
