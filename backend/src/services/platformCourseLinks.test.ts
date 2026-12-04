import { test } from 'node:test'
import assert from 'node:assert/strict'
import { platformCourseLinks, yuketangCourseLinks } from './platformCourseLinks'

test('prefers modern Chaoxing course links and exposes the configured Yuketang link', () => {
  const modern = 'https://mooc1.chaoxing.com/mooc2/work/list?courseId=12&classId=34&cpi=56'
  const legacy = 'https://mooc1.chaoxing.com/mooc-ans/work/doHomeWorkNew?courseId=12&classId=34&cpi=56'
  const result = platformCourseLinks([{ source: 'chaoxing', course_name: '数学', submission_url: legacy, course_url: modern }])
  assert.equal(result[0].url, modern)
  assert.deepEqual(yuketangCourseLinks([
    { source: 'yuketang', remote_id: 'yuketang:classroom:42:activity:1', course_name: '复变函数' },
    { source: 'yuketang', remote_id: 'yuketang:classroom:42:activity:2', course_name: '复变函数' },
  ]).map(item => [item.name, new URL(item.url).searchParams.get('classroom_id')]), [['大学物理', '26780041'], ['复变函数', '42']])
})

test('falls back to a trusted course entry and deduplicates it', () => {
  const good = { source: 'chaoxing', course_name: '数学', submission_url: 'https://mooc1.chaoxing.com/mooc-ans/mooc2/work/dowork?courseId=12&classId=34&cpi=56&enc=secret' }
  const result = platformCourseLinks([good, good, { ...good, submission_url: 'https://evil.example/?courseId=12&classId=34&cpi=56' }])
  assert.equal(result.length, 1)
  assert.equal(result[0].url, 'https://mooc1.chaoxing.com/visit/stucoursemiddle?courseid=12&clazzid=34&cpi=56&vc=1')
})
