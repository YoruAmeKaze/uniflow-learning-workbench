import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readYuketangDeadlines } from './yuketangDeadlines'

test('reads exact deadline timestamps across pages and keeps unknown dates unknown', async () => {
  const ids = ['yuketang:classroom:123:activity:1', 'yuketang:classroom:123:activity:2', 'yuketang:classroom:123:activity:3']
  const result = await readYuketangDeadlines(ids, async path => {
    const page = new URL(path, 'https://example.test').searchParams.get('page')
    return page === '0'
      ? { errcode: 0, data: { activities: [{ id: 1, deadline: 1795428900000 }, { id: 2, deadline: 0 }], has_more: true } }
      : { errcode: 0, data: { activities: [{ id: 3, deadline: null }], has_more: false } }
  })
  assert.equal(result.deadlines.get(ids[0]), '2026-11-23T10:15:00.000Z')
  assert.equal(result.deadlines.has(ids[1]), false)
  assert.equal(result.deadlines.has(ids[2]), false)
  assert.equal(result.incomplete, 0)
})

test('reports partial failures and never requests malformed classroom ids', async () => {
  const ids = ['yuketang:classroom:123:activity:1', 'yuketang:classroom:456:activity:2', 'yuketang:classroom:../secret:activity:3']
  const requested: string[] = []
  const result = await readYuketangDeadlines(ids, async path => {
    requested.push(path)
    if (path.includes('/456?')) throw new Error('network')
    return { errcode: 0, data: { activities: [{ id: 1, deadline: 1795428900000 }], has_more: false } }
  })
  assert.equal(result.incomplete, 1)
  assert.equal(result.deadlines.size, 1)
  assert.equal(requested.length, 2)
})

test('detects repeated pagination', async () => {
  const result = await readYuketangDeadlines(['yuketang:classroom:123:activity:1'], async () => ({ errcode: 0, data: { activities: [{ id: 1, deadline: 1795428900000 }], has_more: true } }))
  assert.equal(result.incomplete, 1)
})
