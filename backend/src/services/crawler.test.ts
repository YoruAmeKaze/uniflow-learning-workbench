import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Context } from 'cordis'
import { JwxtCrawlerService } from './crawler'

const crawler = new JwxtCrawlerService(new Context())

function parseCourse(rowSlots: string, courseSlots: string) {
  const courses = crawler.parseCourses(`<table class="kbtable"><tr><th>${rowSlots}</th><td>
    <div class="kbTd"><span>课程编号</span><span>课程-测试课程</span><span>地点：A101</span>
    <span>1-16周</span><span>测试教师</span><span>${courseSlots}</span></div>
  </td>${'<td></td>'.repeat(6)}</tr></table>`)
  assert.equal(courses.length, 1)
  const { start_slot, end_slot, start_time, end_time } = courses[0]
  return [start_slot, end_slot, start_time, end_time]
}

test('three consecutive periods end at the morning or afternoon three-period boundary', () => {
  assert.deepEqual(parseCourse('1-2节', '3节连上'), [1, 3, '08:00', '11:00'])
  assert.deepEqual(parseCourse('5-6节', '3节连上'), [5, 7, '14:00', '17:00'])
  assert.deepEqual(parseCourse('1-2节', '1-3节'), [1, 3, '08:00', '11:00'])
  assert.deepEqual(parseCourse('5-6节', '5-7节'), [5, 7, '14:00', '17:00'])
})

test('ordinary two-period blocks and four consecutive periods retain their times', () => {
  assert.deepEqual(parseCourse('1-2节', '必修'), [1, 2, '08:00', '09:40'])
  assert.deepEqual(parseCourse('5-6节', '必修'), [5, 6, '14:00', '15:40'])
  assert.deepEqual(parseCourse('1-2节', '4节连上'), [1, 4, '08:00', '11:55'])
  assert.deepEqual(parseCourse('5-6节', '4节连上'), [5, 8, '14:00', '17:55'])
})
