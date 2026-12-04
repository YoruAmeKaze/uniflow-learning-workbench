<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { chatAPI, courseAPI, learningAPI } from '../api'

type AgendaItem = {
  id: string
  title: string
  start: Date
  end: Date
  kind: 'course' | 'personal' | 'plan'
  detail: string
  taskId?: number
}

const tasks = ref<any[]>([])
const courses = ref<any[]>([])
const events = ref<any[]>([])
const currentWeek = ref(1)
const week = ref(1)
const weekStart = ref('')
const selected = ref<number[]>([])
const days = ref(7)
const loading = ref(false)
const loadingAgenda = ref(false)
const sending = ref(false)
const confirming = ref(false)
const message = ref('')
const draft = ref('')
const messages = ref<{ role: 'user' | 'assistant'; content: string }[]>([])
const preview = ref<any>(null)
const savedPlanId = ref<number | null>(null)
const lastPlannedAt = ref<Date | null>(null)
const mobileTab = ref<'chat' | 'plan'>('chat')
const pending = computed(() => tasks.value.filter(item => ['pending', 'in_progress'].includes(item.status) && (!item.due_at || new Date(item.due_at).getTime() > Date.now())))
const rangeText = computed(() => {
  if (!weekStart.value) return ''
  const start = parseDate(weekStart.value)
  const end = new Date(start); end.setDate(end.getDate() + 6)
  return `${start.getMonth() + 1}/${start.getDate()} – ${end.getMonth() + 1}/${end.getDate()}`
})
const weekLabel = computed(() => week.value === currentWeek.value ? `本周 ${rangeText.value}` : `第 ${week.value} 周 ${rangeText.value}`)
const weekDays = computed(() => Array.from({ length: 7 }, (_, index) => {
  const date = parseDate(weekStart.value)
  date.setDate(date.getDate() + index)
  const key = localDateKey(date)
  const dayItems: AgendaItem[] = []
  for (const course of courses.value) {
    if (Number(course.weekday) !== index + 1) continue
    const start = atTime(date, course.start_time)
    const end = atTime(date, course.end_time)
    if (end > start) dayItems.push({ id: `course-${course.id}`, title: course.name, start, end, kind: 'course', detail: course.location || course.classroom || '' })
  }
  for (const event of events.value) {
    const start = new Date(event.start_at)
    const end = new Date(event.end_at)
    if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || localDateKey(start) !== key) continue
    dayItems.push({ id: `event-${event.id}`, title: event.title, start, end, kind: 'personal', detail: event.location || '' })
  }
  for (const session of preview.value?.sessions ?? []) {
    const start = new Date(session.start_at)
    const end = new Date(session.end_at)
    if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || localDateKey(start) !== key) continue
    const task = tasks.value.find(item => item.id === session.task_id)
    dayItems.push({ id: `plan-${session.task_id}-${start.getTime()}`, title: task?.title || `任务 #${session.task_id}`, start, end, kind: 'plan', detail: 'AI 学习安排', taskId: session.task_id })
  }
  dayItems.sort((a, b) => a.start.getTime() - b.start.getTime())
  const conflicts = dayItems.flatMap((item, i) => dayItems.slice(i + 1).filter(other => item.start < other.end && item.end > other.start).map(other => ({ first: item, second: other })))
  return { key, date, label: `${date.getMonth() + 1}/${date.getDate()}`, weekday: ['周一', '周二', '周三', '周四', '周五', '周六', '周日'][index], isToday: key === localDateKey(new Date()), items: dayItems, conflicts }
}))
const totalSessions = computed(() => weekDays.value.reduce((sum, day) => sum + day.items.length, 0))
const plannedTasks = computed(() => new Set((preview.value?.sessions ?? []).map((item: any) => item.task_id)).size)
const totalMinutes = computed(() => (preview.value?.sessions ?? []).reduce((sum: number, item: any) => sum + Math.max(0, Math.round((new Date(item.end_at).getTime() - new Date(item.start_at).getTime()) / 60000)), 0))
const totalDuration = computed(() => totalMinutes.value ? `${Math.floor(totalMinutes.value / 60)}小时${totalMinutes.value % 60 ? `${totalMinutes.value % 60}分` : ''}` : '—')
const conflictList = computed(() => weekDays.value.flatMap(day => day.conflicts.map(conflict => ({ ...conflict, date: day.date, key: `${day.key}-${conflict.first.id}-${conflict.second.id}` }))))
const lastInserted = computed(() => {
  const latest = [...(preview.value?.sessions ?? [])].map((item: any) => new Date(item.start_at)).filter(date => Number.isFinite(date.getTime())).sort((a, b) => b.getTime() - a.getTime())[0]
  return latest ? latest.toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—'
})
const formatTime = (date: Date) => date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
const formatDateTime = (date: Date) => date.toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
function parseDate(value: string) { const [year, month, day] = value.split('-').map(Number); return new Date(year || new Date().getFullYear(), (month || 1) - 1, day || 1) }
function localDateKey(date: Date) { return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}` }
function atTime(date: Date, value: string) { const [hour, minute] = value.split(':').map(Number); const result = new Date(date); result.setHours(hour || 0, minute || 0, 0, 0); return result }
function kindLabel(kind: AgendaItem['kind']) { return kind === 'course' ? '教务' : kind === 'personal' ? '个人' : '学习' }
function statusLabel(item: AgendaItem) { const now = Date.now(); return item.end.getTime() <= now ? '已过' : item.start.getTime() <= now ? '进行中' : '未开始' }
function startOfWeek(date = new Date()) { const result = new Date(date); result.setHours(0, 0, 0, 0); result.setDate(result.getDate() - ((result.getDay() + 6) % 7)); return result }
async function loadTasks() {
  try { tasks.value = (await learningAPI.tasks()).data.items ?? [] }
  catch (error: any) { message.value = error?.response?.data?.message || '加载任务失败，请检查后端服务' }
}
async function loadAgenda(targetWeek?: number) {
  loadingAgenda.value = true
  try {
    const today = await courseAPI.week()
    currentWeek.value = today.data.currentWeek ?? 1
    week.value = targetWeek ?? today.data.week ?? currentWeek.value
    const monday = startOfWeek()
    monday.setDate(monday.getDate() + (week.value - currentWeek.value) * 7)
    const currentStart = today.data.weekStart ? parseDate(today.data.weekStart) : startOfWeek()
    weekStart.value = localDateKey(new Date(currentStart.getFullYear(), currentStart.getMonth(), currentStart.getDate() + (week.value - currentWeek.value) * 7))
    const [courseResult, scheduleResult] = await Promise.all([courseAPI.week(week.value), learningAPI.schedule()])
    courses.value = courseResult.data.items ?? []
    events.value = scheduleResult.data.items ?? []
  } catch (error: any) {
    message.value = error?.response?.data?.message || '加载课程与日程失败，请检查后端服务'
  } finally { loadingAgenda.value = false }
}
async function load() { await Promise.all([loadTasks(), loadAgenda()]) }
async function stepWeek(delta: number) { const target = week.value + delta; if (target >= 1) await loadAgenda(target) }
async function generate() {
  if (loading.value || !selected.value.length) return
  loading.value = true; message.value = ''; preview.value = null; savedPlanId.value = null
  try {
    const start = parseDate(weekStart.value)
    preview.value = (await learningAPI.previewPlan({ task_ids: selected.value, days: days.value, from: start.toISOString() })).data
    lastPlannedAt.value = new Date()
    mobileTab.value = 'plan'
  } catch (error: any) { message.value = error?.response?.data?.message || '生成计划失败，请稍后重试' }
  finally { loading.value = false }
}
async function confirm() {
  if (!preview.value?.sessions?.length || confirming.value) return
  confirming.value = true; message.value = ''
  try {
    if (savedPlanId.value === null) savedPlanId.value = (await learningAPI.createPlan(preview.value)).data.id
    await learningAPI.confirmPlan(savedPlanId.value!)
    message.value = '计划已确认，学习时段已加入日程。'
    preview.value = null; savedPlanId.value = null
    await loadAgenda(week.value)
  } catch (error: any) { message.value = error?.response?.data?.message || '确认计划失败，请重试' }
  finally { confirming.value = false }
}
async function send() {
  const text = draft.value.trim()
  if (!text || sending.value) return
  draft.value = ''; messages.value.push({ role: 'user', content: text }); sending.value = true
  try { messages.value.push({ role: 'assistant', content: (await chatAPI.send(text)).data.reply }) }
  catch (error: any) { messages.value.push({ role: 'assistant', content: error?.response?.data?.message || '对话暂时不可用，请稍后重试。' }) }
  finally { sending.value = false }
}
onMounted(load)
</script>

<template>
  <div class="plan-page">
    <header class="page-head"><div><h1>AI 学习规划</h1><p>说一句需求就能生成计划；AI 只在你课程和已有日程之外的空档里安排，没确认的时段用虚线标出</p></div><div class="head-right"><span v-if="lastPlannedAt">上次规划 {{ lastPlannedAt.toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) }}</span><button class="outline" :disabled="loading || !selected.length" @click="generate">✧ {{ preview ? '重新规划' : '开始规划' }}</button></div></header>
    <p v-if="message" class="notice" role="status">{{ message }}</p>
    <div class="mobile-tabs"><button :class="{ active: mobileTab === 'chat' }" @click="mobileTab = 'chat'">对话</button><button :class="{ active: mobileTab === 'plan' }" @click="mobileTab = 'plan'">本周空档<span v-if="totalSessions"> · {{ totalSessions }}</span></button></div>
    <div class="plan-wrap" :class="`show-${mobileTab}`">
      <section class="chat-pane"><header class="chat-head"><span class="avatar">✧</span><div><strong>规划助手</strong><small>{{ new Date().toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) }} · 还没开始</small></div><button type="button" aria-label="重新规划" @click="preview = null; savedPlanId = null">◷</button><button type="button" aria-label="新建对话" @click="messages = []; draft = ''">＋</button></header><div class="messages"><div class="bubble assistant">你好，我是规划助手。下面这些是我排计划时会用到的依据：<div class="basis"><span>第 {{ week }} 周课表 {{ courses.length }} 门</span><span>未完成任务 {{ pending.length }} 项</span><span>可用时间 工作日 19:00 后</span></div><div class="quick-prompts"><button @click="draft = '安排这周的学习'; send()">安排这周的学习</button><button @click="draft = '安排即将截止的任务'; send()">安排即将截止的</button><button @click="draft = '今晚学 2 小时'; send()">今晚学 2 小时</button></div></div><div v-for="(item, index) in messages" :key="index" class="bubble" :class="item.role">{{ item.content }}</div><div v-if="sending" class="bubble assistant">正在回复…</div></div><form class="composer" @submit.prevent="send"><textarea v-model="draft" rows="2" placeholder="例如：帮我安排这周的学习" aria-label="输入消息" @keydown.enter.exact.prevent="send" /><button class="send-button" :disabled="sending || !draft.trim()">➜</button></form><div class="chat-footer"><span>☷ 选择待办任务</span><span>◷ 安排即将截止的</span></div></section>
      <section class="result-pane"><header class="agenda-head"><div><span class="calendar-icon">▦</span><strong>本周空档</strong></div><div class="week-switch"><button aria-label="上一周" :disabled="loadingAgenda || week <= 1" @click="stepWeek(-1)">‹</button><span>{{ weekLabel }}</span><button aria-label="下一周" :disabled="loadingAgenda" @click="stepWeek(1)">⌄</button><button v-if="week !== currentWeek" @click="loadAgenda(currentWeek)">回本周</button></div></header><div class="agenda-summary"><div><span class="summary-icon green">▦</span><span>范围<strong>{{ rangeText }}</strong></span></div><div><span class="summary-icon blue">☷</span><span>涉及任务<strong>{{ plannedTasks }} 项</strong></span></div><div><span class="summary-icon amber">◷</span><span>计划时长<strong>{{ preview ? totalDuration : '—' }}</strong></span></div><div><span class="summary-icon orange">✓</span><span>最后排入<strong>{{ preview ? lastInserted : '—' }}</strong></span></div></div>
        <div v-if="conflictList.length" class="conflict-banner"><strong>⚠ {{ conflictList.length }} 处时间重叠：</strong><span>{{ formatDateTime(conflictList[0].date) }}–{{ formatTime(conflictList[0].first.end) }}「{{ conflictList[0].first.title }}」与「{{ conflictList[0].second.title }}」重叠</span><router-link to="/schedule">怎么处理</router-link></div>
        <div class="agenda-scroll"><p v-if="loadingAgenda" class="empty">正在加载课程与日程…</p><p v-else-if="!weekStart" class="empty">尚未配置学期周次，无法显示周计划</p><p v-else-if="!totalSessions" class="empty">本周还没有课程或计划安排</p><section v-for="day in weekDays" :key="day.key" class="day-group"><header class="day-title"><span>⌄</span><strong :class="{ today: day.isToday }">{{ day.label }} {{ day.weekday }}</strong><em v-if="day.isToday">今天</em><span class="day-count">{{ day.items.length }} 项</span></header><article v-for="item in day.items" :key="item.id" class="agenda-item" :class="[`kind-${item.kind}`, { 'is-past': item.end.getTime() <= Date.now(), 'is-current': item.start.getTime() <= Date.now() && item.end.getTime() > Date.now(), proposed: item.kind === 'plan' && !savedPlanId }]" :data-status="statusLabel(item)"><span class="item-time">{{ formatTime(item.start) }}–{{ formatTime(item.end) }}</span><span class="item-name">{{ item.title }} <small v-if="item.detail">{{ item.detail }}</small></span><span class="item-kind">{{ kindLabel(item.kind) }}</span></article></section></div>
        <footer class="agenda-footer"><span>{{ preview ? '说一句需求，或者先挑任务' : '课程、日程与已确认安排' }}</span><div v-if="preview" class="footer-actions"><button class="outline" :disabled="loading" @click="generate">重排</button><button class="primary" :disabled="confirming || !preview.sessions.length" @click="confirm">{{ confirming ? '确认中…' : '确认计划' }}</button></div></footer>
      </section>
    </div>
  </div>
</template>

<style scoped>
.plan-page{height:calc(100vh - 60px);min-height:620px;display:flex;flex-direction:column;max-width:1800px;margin:auto;padding:20px 32px 18px;box-sizing:border-box;color:var(--text);background-color:#f8faf9;background-image:radial-gradient(#d6e2dc .8px,transparent .8px);background-size:24px 24px}.page-head{display:flex;align-items:center;justify-content:space-between;gap:20px;margin-bottom:16px}.page-head h1{font-size:24px;margin:0 0 5px}.page-head p{font-size:13px;color:var(--text-secondary);margin:0}.head-right{display:flex;align-items:center;gap:12px;white-space:nowrap;color:var(--text-secondary);font-size:12px}.outline{padding:8px 12px;border:1px solid var(--border-strong);border-radius:7px;background:var(--surface);color:var(--text);text-decoration:none;font-size:13px;cursor:pointer}.outline:disabled{opacity:.45;cursor:not-allowed}.notice,.warning{padding:10px 12px;border-radius:6px;background:#fff5df;color:#805600;font-size:13px}.plan-wrap{flex:1;min-height:0;display:grid;grid-template-columns:minmax(350px,.57fr) minmax(0,1fr);gap:16px}.chat-pane,.result-pane{display:flex;flex-direction:column;min-width:0;min-height:0;background:rgba(255,255,255,.96);border:1px solid #dfe8e3;border-radius:14px;overflow:hidden}.chat-head,.agenda-head{height:66px;flex:none;padding:12px 20px;box-sizing:border-box;border-bottom:1px solid #e8eeeb;display:flex;align-items:center;gap:12px}.chat-head strong,.chat-head small{display:block}.chat-head small{font-size:12px;color:var(--text-secondary)}.chat-head>button{border:0;background:none;color:var(--text-secondary);font-size:20px;cursor:pointer}.chat-head>button:first-of-type{margin-left:auto}.avatar{display:grid;place-items:center;width:38px;height:38px;border-radius:10px;background:#087b65;color:white;font-size:20px}.messages{flex:1;min-height:0;overflow:auto;padding:18px 20px}.bubble{max-width:95%;padding:13px 15px;background:#f2f5f4;border-radius:11px;font-size:13px;line-height:1.6;white-space:pre-wrap;margin-bottom:12px;overflow-wrap:anywhere}.bubble.user{margin-left:auto;background:#e5f3ee}.basis{display:flex;gap:6px;flex-wrap:wrap;margin-top:9px}.basis span{padding:4px 8px;background:#fff;border:1px solid #dfe7e3;border-radius:5px;color:#466458;font-size:11px}.quick-prompts{display:flex;gap:6px;flex-wrap:wrap;margin-top:10px}.quick-prompts button,.chat-footer span{padding:6px 10px;border:1px solid #b7dfd0;border-radius:18px;background:#fff;color:#168568;font-size:11px;cursor:pointer}.composer{display:flex;gap:8px;padding:12px 16px;border:1px solid var(--border);border-radius:10px;margin:0 14px}.composer textarea{flex:1;min-width:0;resize:vertical;border:0;outline:0;font:inherit;background:transparent;color:var(--text)}.send-button{align-self:flex-end;width:34px;height:34px;border:0;border-radius:9px;background:#14896e;color:#fff;font-size:20px;cursor:pointer}.send-button:disabled{background:#cdd5d1}.chat-footer{display:flex;gap:8px;padding:10px 15px 14px}.chat-footer span{display:inline-flex;align-items:center;gap:4px;color:var(--text-secondary);border-color:#e0e7e3}.agenda-head{justify-content:space-between}.agenda-head>div:first-child{display:flex;align-items:center;gap:10px}.agenda-head strong{font-size:17px;font-weight:600}.calendar-icon{color:#008b72;font-size:21px}.week-switch{display:flex;align-items:center;gap:8px;font-size:13px}.week-switch button{border:0;background:transparent;color:var(--text-secondary);cursor:pointer;font-size:18px}.week-switch button:disabled{opacity:.35}.agenda-summary{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));padding:14px 18px;border-bottom:1px solid #e8eeeb}.agenda-summary>div{display:flex;align-items:center;gap:10px;min-width:0;padding:0 12px;border-right:1px solid #e0e7e3}.agenda-summary>div:first-child{padding-left:0}.agenda-summary>div:last-child{border:0}.agenda-summary>div>span:last-child{font-size:11px;color:var(--text-secondary)}.agenda-summary strong{display:block;color:var(--text);font-size:15px;font-weight:600;white-space:nowrap}.summary-icon{display:grid;place-items:center;width:36px;height:36px;flex:none;border-radius:10px}.summary-icon.green{background:#e9f6f1;color:#00876d}.summary-icon.blue{background:#eaf0f7;color:#456b91}.summary-icon.amber{background:#f8f2e7;color:#9e782e}.summary-icon.orange{background:#fff0e8;color:#bd6a39}.conflict-banner{display:flex;align-items:center;gap:6px;margin:10px 16px 0;padding:12px 14px;border:1px solid #f4c3bf;border-radius:10px;background:#fff0ef;color:#c1352b;font-size:12px}.conflict-banner span{flex:1;min-width:0}.conflict-banner a{color:#c1352b;white-space:nowrap}.agenda-scroll{flex:1;min-height:0;overflow:auto;padding:6px 16px 14px}.day-group{margin-top:9px}.day-title{display:flex;align-items:center;gap:8px;height:30px;font-size:12px;color:var(--text-secondary)}.day-title strong{font-size:13px;font-weight:500;color:var(--text)}.day-title strong.today{color:#00866d}.day-title em{padding:2px 6px;border-radius:4px;background:#e9f6f1;color:#00866d;font-style:normal;font-size:10px}.day-title .day-count{margin-left:auto;color:#94a39b;font-size:11px}.agenda-item{min-height:44px;box-sizing:border-box;display:grid;grid-template-columns:140px minmax(0,1fr) 48px;align-items:center;gap:12px;margin:5px 0;padding:7px 12px;border:1px solid #e4e9e7;border-left:4px solid #087b65;border-radius:8px;background:#f5f7f6;font-size:13px}.agenda-item.kind-personal{border-left-color:#a78a4c}.agenda-item.kind-plan{border-left-color:#315f86;background:#f0f3f5}.agenda-item.proposed{border-style:dashed;background:#f8fbfa}.agenda-item.is-past .item-time,.agenda-item.is-past .item-name{color:#a7b1ac}.agenda-item.is-current{box-shadow:0 0 0 1px #c6e6d8}.item-time{color:#61756b;font-variant-numeric:tabular-nums;white-space:nowrap}.item-name{min-width:0;overflow-wrap:anywhere}.item-name small{margin-left:5px;color:#77857e;font-size:11px}.item-kind{justify-self:end;padding:3px 6px;border-radius:4px;background:#e9f3ef;color:#658276;font-size:10px}.kind-personal .item-kind{background:#f5efe2;color:#907339}.kind-plan .item-kind{background:#e6edf4;color:#456b91}.agenda-footer{flex:none;min-height:48px;display:flex;justify-content:center;align-items:center;gap:14px;padding:8px 16px;border-top:1px solid #e8eeeb;color:#95a29b;font-size:12px}.footer-actions{position:absolute;right:52px;display:flex;gap:8px}.primary{border:0;border-radius:7px;background:#087b65;color:white;padding:9px 15px;cursor:pointer}.primary:disabled{opacity:.5;cursor:not-allowed}.empty{text-align:center;color:var(--text-secondary);font-size:13px;padding:24px}.mobile-tabs{display:none}
@media(max-width:1050px){.plan-page{height:auto;min-height:calc(100vh - 60px);padding:22px 18px 90px}.plan-wrap{grid-template-columns:minmax(300px,.8fr) minmax(0,1.2fr)}.agenda-summary{grid-template-columns:repeat(2,1fr);gap:10px}.agenda-summary>div:nth-child(2){border:0}.agenda-summary>div{padding:0}.agenda-item{grid-template-columns:105px minmax(0,1fr) 42px;gap:7px;padding:7px}.footer-actions{position:static}}
@media(max-width:760px){.plan-page{padding:18px 12px 88px}.page-head{align-items:flex-start}.page-head h1{font-size:20px}.head-right>span{display:none}.mobile-tabs{display:flex;margin-bottom:10px;border-bottom:1px solid var(--border)}.mobile-tabs button{flex:1;padding:10px;border:0;background:none;color:var(--text-secondary)}.mobile-tabs button.active{color:var(--brand);border-bottom:2px solid var(--brand)}.plan-wrap{display:block;min-height:0}.show-chat .result-pane,.show-plan .chat-pane{display:none}.chat-pane{min-height:520px}.result-pane{min-height:70vh}.agenda-summary{padding:12px 10px}.summary-icon{width:30px;height:30px}.agenda-summary strong{font-size:13px}.agenda-scroll{max-height:58vh;padding:5px 9px}.agenda-item{grid-template-columns:90px minmax(0,1fr) 38px;font-size:11px}.item-name small{display:block;margin:2px 0 0}.conflict-banner{align-items:flex-start;flex-wrap:wrap}.conflict-banner span{flex-basis:70%}.agenda-footer{justify-content:space-between}.footer-actions{display:flex}}
</style>
