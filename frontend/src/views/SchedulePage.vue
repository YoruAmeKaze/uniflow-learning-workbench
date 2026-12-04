<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { courseAPI, learningAPI } from '../api'

const loading = ref(false)
const message = ref('')
const week = ref(1)
const currentWeek = ref(1)
const weekStart = ref('')
const courses = ref<any[]>([])
const events = ref<any[]>([])
const showWeekend = ref(true)
const selected = ref<any>(null)
const courseFormOpen = ref(false)
const courseSaving = ref(false)
const courseForm = ref({ name: '', teacher: '', location: '', weekday: 1, start_week: 1, end_week: 18, start_time: '08:00', end_time: '09:40' })
async function saveCourse() {
  const form = courseForm.value
  if (courseSaving.value || !form.name.trim()) return
  if (form.end_week < form.start_week || form.end_time <= form.start_time) { message.value = '请检查课程周次和上课时间'; return }
  courseSaving.value = true
  message.value = ''
  try {
    await courseAPI.create({ ...form, name: form.name.trim() })
    courseFormOpen.value = false
    courseForm.value = { name: '', teacher: '', location: '', weekday: 1, start_week: 1, end_week: 18, start_time: '08:00', end_time: '09:40' }
    await load(week.value)
  } catch (error: any) { message.value = error?.response?.data?.message || '添加课程失败' }
  finally { courseSaving.value = false }
}
async function importCourses() {
  if (courseSaving.value || !window.confirm('导入课表会替换当前账户的全部课程，确定继续吗？')) return
  courseSaving.value = true
  message.value = ''
  try {
    const result = await courseAPI.import()
    await load(week.value)
    message.value = `已导入 ${result.data.imported} 门课程`
  } catch (error: any) { message.value = error?.response?.data?.message || '导入课表失败' }
  finally { courseSaving.value = false }
}
async function deleteCourse(course: any) {
  if (courseSaving.value || !window.confirm(`确定删除课程“${course.name}”吗？`)) return
  courseSaving.value = true
  try { await courseAPI.delete(course.id); selected.value = null; await load(week.value) }
  catch (error: any) { message.value = error?.response?.data?.message || '删除课程失败' }
  finally { courseSaving.value = false }
}
const eventFormOpen = ref(false)
const eventId = ref<number | null>(null)
const saving = ref(false)
const eventForm = ref({ title: '', start_at: '', end_at: '', is_fixed: true })
function localInput(value: Date) { return new Date(value.getTime() - value.getTimezoneOffset() * 60000).toISOString().slice(0, 16) }
function openEvent(event?: any) {
  message.value = ''
  eventId.value = event?.id ?? null
  const start = event?.start_at ? new Date(event.start_at) : new Date()
  const end = event?.end_at ? new Date(event.end_at) : new Date(start.getTime() + 60 * 60000)
  eventForm.value = { title: event?.title ?? '', start_at: localInput(start), end_at: localInput(end), is_fixed: event?.is_fixed ?? true }
  selected.value = null
  eventFormOpen.value = true
}
async function saveEvent() {
  if (saving.value || !eventForm.value.title.trim()) return
  const start = new Date(eventForm.value.start_at), end = new Date(eventForm.value.end_at)
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || end <= start) { message.value = '结束时间必须晚于开始时间'; return }
  saving.value = true
  try {
    const data = { ...eventForm.value, title: eventForm.value.title.trim(), start_at: start.toISOString(), end_at: end.toISOString() }
    if (eventId.value === null) await learningAPI.createEvent(data)
    else await learningAPI.updateEvent(eventId.value, data)
    eventFormOpen.value = false
    await load(week.value)
  } catch (error: any) { message.value = error?.response?.data?.message || '保存日程失败' }
  finally { saving.value = false }
}
async function deleteEvent(event: any) {
  if (!window.confirm(`确定删除日程“${event.title}”吗？`)) return
  try { await learningAPI.deleteEvent(event.id); selected.value = null; await load(week.value) }
  catch (error: any) { message.value = error?.response?.data?.message || '删除日程失败' }
}
const hours = Array.from({ length: 17 }, (_, i) => i + 7)
const dayLabels = ['周一', '周二', '周三', '周四', '周五', '周六', '周日']
const rowHeight = 60
const days = computed(() => {
  if (!weekStart.value) return []
  const [year, month, day] = weekStart.value.split('-').map(Number)
  return dayLabels.slice(0, showWeekend.value ? 7 : 5).map((label, index) => {
    const date = new Date(year!, month! - 1, day! + index)
    const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
    return { label, date, key, weekday: index + 1, today: date.toDateString() === new Date().toDateString() }
  })
})
const range = computed(() => {
  if (!weekStart.value) return ''
  const [year, month, day] = weekStart.value.split('-').map(Number)
  const end = new Date(year!, month! - 1, day! + 6)
  return `${month}月${day}日 – ${end.getMonth() + 1}月${end.getDate()}日`
})
function minutes(text: string) { const [h, m] = text.split(':').map(Number); return (h || 0) * 60 + (m || 0) }
function style(start: number, end: number) {
  const clippedStart = Math.max(7 * 60, start)
  const clippedEnd = Math.min(24 * 60, end)
  return { top: `${clippedStart - 7 * 60}px`, height: `${Math.max(20, clippedEnd - clippedStart)}px` }
}
function blocks(day: { key: string; weekday: number }) {
  const courseBlocks = courses.value.filter(c => c.weekday === day.weekday).map(c => ({ id: `c-${c.id}`, kind: 'course', title: c.name, detail: c.location || c.classroom || '', time: `${c.start_time}–${c.end_time}`, start: minutes(c.start_time), end: minutes(c.end_time), raw: c }))
  const [year, month, date] = day.key.split('-').map(Number)
  const dayStart = new Date(year!, month! - 1, date!)
  const dayEnd = new Date(year!, month! - 1, date! + 1)
  const eventBlocks = events.value.filter(e => { const start = new Date(e.start_at), end = new Date(e.end_at); return Number.isFinite(start.getTime()) && Number.isFinite(end.getTime()) && start < dayEnd && end > dayStart }).map(e => {
    const startDate = new Date(e.start_at), endDate = new Date(e.end_at)
    return { id: `e-${e.id}`, kind: 'event', title: e.title || '学习时段', detail: e.description || '', time: `${startDate.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}–${endDate.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}`, start: startDate < dayStart ? 0 : startDate.getHours() * 60 + startDate.getMinutes(), end: endDate >= dayEnd ? 24 * 60 : endDate.getHours() * 60 + endDate.getMinutes(), raw: e }
  })
  const entries = [...courseBlocks, ...eventBlocks].filter(b => b.start < 24 * 60 && b.end > 7 * 60).sort((a, b) => a.start - b.start || a.end - b.end)
  const lanes: number[] = []
  const placed = entries.map(entry => {
    let lane = lanes.findIndex(end => end <= entry.start)
    if (lane === -1) { lane = lanes.length; lanes.push(entry.end) } else lanes[lane] = entry.end
    return { ...entry, lane }
  })
  return placed.map(entry => ({ ...entry, laneCount: lanes.length }))
}
const conflicts = computed(() => days.value.flatMap(day => {
  const entries = blocks(day)
  return entries.flatMap((entry, index) => entries.slice(index + 1)
    .filter(other => entry.start < other.end && other.start < entry.end)
    .map(other => ({ day: day.key, first: entry.title, second: other.title })))
}))
async function load(target?: number) {
  loading.value = true
  message.value = ''
  try {
    const [courseResult, scheduleResult] = await Promise.all([courseAPI.week(target), learningAPI.schedule()])
    week.value = courseResult.data.week ?? 1
    currentWeek.value = courseResult.data.currentWeek ?? 1
    weekStart.value = courseResult.data.weekStart ?? ''
    courses.value = courseResult.data.items ?? []
    events.value = scheduleResult.data.items ?? []
    if (!weekStart.value) message.value = '未设置学期开始日期，无法显示周日程'
  } catch (error: any) { message.value = error?.response?.data?.message || '加载日程失败，请检查后端服务' }
  finally { loading.value = false }
}
onMounted(() => load())
</script>

<template>
  <div class="schedule-page">
    <header class="page-head"><div><h1>日程</h1><p>按周查看课程与已确认的学习时段</p></div><div class="week-nav"><button :disabled="loading || week <= 1" aria-label="上一周" @click="load(week - 1)">‹</button><div><strong>第 {{ week }} 周</strong><span>{{ range }}</span></div><button :disabled="loading" aria-label="下一周" @click="load(week + 1)">›</button><button class="today-button" :disabled="loading" @click="load(currentWeek)">回到本周</button></div></header>
    <p v-if="message" class="notice" role="status">{{ message }}</p>
    <div v-if="conflicts.length" class="conflict-notice" role="status">当前显示日期有 {{ conflicts.length }} 处时间冲突：{{ conflicts[0]?.day }}「{{ conflicts[0]?.first }}」与「{{ conflicts[0]?.second }}」重叠</div>
    <section class="calendar" aria-label="周日程">
      <div class="toolbar"><label><input v-model="showWeekend" type="checkbox" /> 显示周末</label><div><button type="button" :disabled="courseSaving" @click="importCourses">导入课表</button><button type="button" @click="message = ''; courseFormOpen = true">＋ 添加课程</button><button type="button" @click="openEvent()">＋ 添加日程</button></div></div>
      <p v-if="loading" class="empty">正在加载日程…</p>
      <p v-else-if="!days.length" class="empty">暂无可显示的日程</p>
      <div v-else class="calendar-scroll"><div class="calendar-inner" :style="{ '--day-count': days.length }"><div class="calendar-head"><span>时间</span><div v-for="day in days" :key="day.key" :class="{ today: day.today }">{{ day.label }} <strong>{{ day.date.getMonth() + 1 }}/{{ day.date.getDate() }}</strong></div></div><div class="calendar-body"><div class="times"><span v-for="hour in hours" :key="hour" :style="{ top: `${(hour - 7) * rowHeight}px` }">{{ String(hour).padStart(2, '0') }}:00</span></div><div v-for="day in days" :key="day.key" class="day-column" :class="{ today: day.today }"><button v-for="block in blocks(day)" :key="block.id" class="block" :class="block.kind" :style="{ ...style(block.start, block.end), left: `calc(${100 * block.lane / block.laneCount}% + 2px)`, width: `calc(${100 / block.laneCount}% - 4px)` }" @click="selected = block"><strong>{{ block.title }}</strong><span>{{ block.time }}</span><span v-if="block.detail">{{ block.detail }}</span></button></div></div></div></div>
      <div class="legend"><span><i class="course-dot"></i>课程</span><span><i class="event-dot"></i>学习时段</span><span>个人日程</span></div>
    </section>
    <div v-if="selected" class="mask" @click.self="selected = null"><div class="dialog" role="dialog" aria-modal="true" aria-labelledby="event-title"><div class="dialog-head"><h2 id="event-title">{{ selected.title }}</h2><button aria-label="关闭" @click="selected = null">×</button></div><p>{{ selected.kind === 'course' ? '课程' : '学习时段' }}</p><p>{{ selected.time }}</p><p v-if="selected.detail">{{ selected.detail }}</p><p v-if="selected.raw.teacher">教师：{{ selected.raw.teacher }}</p><button v-if="selected.kind === 'course'" type="button" :disabled="courseSaving" @click="deleteCourse(selected.raw)">删除课程</button><div v-if="selected.raw.source === 'user'" class="dialog-actions"><button type="button" @click="openEvent(selected.raw)">编辑</button><button type="button" @click="deleteEvent(selected.raw)">删除</button></div></div></div>
    <div v-if="courseFormOpen" class="mask" @click.self="courseFormOpen = false"><form class="dialog event-form" @submit.prevent="saveCourse"><div class="dialog-head"><h2>添加课程</h2><button type="button" aria-label="关闭" @click="courseFormOpen = false">×</button></div><label>课程名称<input v-model="courseForm.name" required maxlength="200" /></label><label>教师<input v-model="courseForm.teacher" /></label><label>地点<input v-model="courseForm.location" /></label><label>星期<select v-model.number="courseForm.weekday"><option v-for="(day, index) in dayLabels" :key="day" :value="index + 1">{{ day }}</option></select></label><div class="form-row"><label>开始周<input v-model.number="courseForm.start_week" type="number" min="1" required /></label><label>结束周<input v-model.number="courseForm.end_week" type="number" min="1" required /></label></div><div class="form-row"><label>开始时间<input v-model="courseForm.start_time" type="time" required /></label><label>结束时间<input v-model="courseForm.end_time" type="time" required /></label></div><p v-if="message" role="alert" class="form-error">{{ message }}</p><div class="dialog-actions"><button type="button" @click="courseFormOpen = false">取消</button><button type="submit" :disabled="courseSaving">{{ courseSaving ? '保存中…' : '保存' }}</button></div></form></div>
    <div v-if="eventFormOpen" class="mask" @click.self="eventFormOpen = false"><form class="dialog event-form" @submit.prevent="saveEvent"><div class="dialog-head"><h2>{{ eventId === null ? '添加日程' : '编辑日程' }}</h2><button type="button" aria-label="关闭" @click="eventFormOpen = false">×</button></div><label>标题<input v-model="eventForm.title" required maxlength="200" /></label><label>开始时间<input v-model="eventForm.start_at" required type="datetime-local" /></label><label>结束时间<input v-model="eventForm.end_at" required type="datetime-local" /></label><label class="fixed-label"><input v-model="eventForm.is_fixed" type="checkbox" /> 固定日程</label><p v-if="message" role="alert" class="form-error">{{ message }}</p><div class="dialog-actions"><button type="button" @click="eventFormOpen = false">取消</button><button type="submit" :disabled="saving">{{ saving ? '保存中…' : '保存' }}</button></div></form></div>
  </div>
</template>

<style scoped>
.schedule-page{max-width:1440px;margin:auto;padding:28px 32px 80px;color:var(--text)}.page-head{display:flex;justify-content:space-between;align-items:center;gap:20px;margin-bottom:22px}.page-head h1{font-size:23px;margin:0 0 6px}.page-head p{font-size:13px;color:var(--text-secondary);margin:0}.week-nav{display:flex;align-items:center;gap:8px}.week-nav div{text-align:center;min-width:125px}.week-nav strong,.week-nav span{display:block}.week-nav span{font-size:12px;color:var(--text-secondary);margin-top:4px}.week-nav button{border:0;background:transparent;color:var(--text);font-size:22px;cursor:pointer;padding:5px 10px}.week-nav button:disabled{opacity:.4}.week-nav .today-button{font-size:13px;border:1px solid var(--border);border-radius:6px;padding:8px 12px}.calendar{background:var(--surface);border:1px solid var(--border);border-radius:8px;overflow:hidden}.toolbar{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:14px 18px;font-size:13px}.toolbar input{accent-color:var(--brand)}.toolbar div{display:flex;align-items:center;gap:16px}.toolbar a,.dialog a{color:var(--brand);text-decoration:none}.toolbar button{border:1px solid var(--border);border-radius:6px;padding:8px 12px;background:#f4f6f5;color:var(--text-secondary)}.calendar-scroll{overflow:auto;max-height:720px}.calendar-inner{min-width:700px}.calendar-head,.calendar-body{display:grid;grid-template-columns:60px repeat(var(--day-count),minmax(0,1fr))}.calendar-head{position:sticky;top:0;z-index:2;background:var(--surface);border-top:1px solid var(--border);border-bottom:1px solid var(--border);text-align:center;color:var(--text-secondary);font-size:12px}.calendar-head>div,.calendar-head>span{padding:12px 2px}.calendar-head strong{display:block;color:var(--text);margin-top:4px}.calendar-head .today strong{color:var(--brand)}.calendar-body{height:1020px}.times,.day-column{position:relative}.times span{position:absolute;right:8px;transform:translateY(-50%);color:var(--text-secondary);font-size:11px}.times span:first-child{transform:none}.day-column{border-left:1px solid var(--border);background:repeating-linear-gradient(to bottom,transparent 0,transparent 59px,var(--border) 59px,var(--border) 60px)}.day-column.today{background-color:#f4faf7}.block{position:absolute;left:3px;right:3px;width:calc(100% - 6px);overflow:hidden;border:1px solid #afd1c6;border-radius:5px;padding:5px;text-align:left;color:#175b4a;background:#e3f3ed;cursor:pointer;font-size:11px}.block.event{border-color:#c6cae7;color:#454d87;background:#eef0fb}.block strong,.block span{display:block;overflow:hidden;text-overflow:ellipsis}.block span{margin-top:3px}.legend{display:flex;gap:20px;flex-wrap:wrap;padding:13px 18px;color:var(--text-secondary);font-size:12px}.legend i{display:inline-block;width:8px;height:8px;border-radius:50%;margin-right:5px;background:#33866d}.legend .event-dot{background:#717cbe}.notice{color:#a15e00;font-size:13px}.empty{text-align:center;padding:60px;color:var(--text-secondary)}.mask{position:fixed;inset:0;z-index:200;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(0,0,0,.4)}.dialog{width:min(100%,420px);padding:24px;border-radius:8px;background:var(--surface)}.dialog-head{display:flex;align-items:center;justify-content:space-between}.dialog h2{font-size:18px;margin:0}.dialog-head button{border:0;background:none;font-size:24px;cursor:pointer}.dialog p{font-size:13px;color:var(--text-secondary)}@media(max-width:760px){.schedule-page{padding:20px 16px 90px}.page-head{align-items:flex-start;flex-direction:column}.page-head h1{font-size:20px}.week-nav{width:100%;justify-content:space-between}.calendar-inner{min-width:0}.calendar-head,.calendar-body{grid-template-columns:42px repeat(var(--day-count),minmax(0,1fr))}.calendar-head{font-size:10px}.times span{font-size:9px;right:3px}.block{padding:3px;font-size:10px}.block span{display:none}.toolbar{padding:12px}.legend{gap:10px}}
.event-form label{display:block;margin-top:16px;font-size:13px;color:var(--text)}.event-form label>input:not([type=checkbox]){display:block;width:100%;box-sizing:border-box;margin-top:7px;padding:9px;border:1px solid var(--border-strong);border-radius:6px;background:var(--surface);color:var(--text);font:inherit}.event-form .fixed-label{display:flex;align-items:center;gap:7px}.dialog-actions{display:flex;justify-content:flex-end;gap:10px;margin-top:20px}.dialog-actions button{padding:8px 14px;border:1px solid var(--border-strong);border-radius:6px;background:var(--surface);color:var(--text);cursor:pointer}.dialog-actions button:last-child{border-color:var(--brand);background:var(--brand);color:#fff}
.conflict-notice{margin-bottom:16px;padding:14px 16px;border:1px solid #f1c6c4;border-radius:8px;background:#fff2f1;color:#b42318;font-size:13px}.block.course{background:#006b56;border-color:#005a49;color:#fff}.block.event{background:#f0f2f4;border-color:#dce1e5;border-left:4px solid #285b7c;color:#263b4b}.toolbar button{background:#007d66;border-color:#007d66;color:#fff;cursor:pointer}.calendar-head .today{background:#edf8f4;border-top:2px solid #007d66}
.event-form select{display:block;width:100%;margin-top:7px;padding:9px;border:1px solid var(--border-strong);border-radius:6px;background:var(--surface);color:var(--text);font:inherit}.form-row{display:grid;grid-template-columns:1fr 1fr;gap:12px}.event-form{max-height:90vh;overflow:auto}.toolbar div{flex-wrap:wrap;justify-content:flex-end}.toolbar button:disabled{opacity:.55;cursor:not-allowed}
</style>
