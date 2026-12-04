<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { courseAPI, learningAPI } from '../api'

const tasks = ref<any[]>([])
const schedule = ref<any[]>([])
const todayCourses = ref<any[]>([])
const plans = ref<any[]>([])
const selectedPlan = ref<any | null>(null)
const preview = ref<any | null>(null)
const loading = ref(true)
const planning = ref(false)
const confirming = ref(false)
const filter = ref('pending')
const message = ref('')
const quickOpen = ref(false)
const quickTitle = ref('')
const quickDue = ref('')
const savingTask = ref(false)

const now = ref(Date.now())
let clock: ReturnType<typeof setInterval> | undefined
function todayMidnight() {
  const d = new Date(now.value); d.setHours(0, 0, 0, 0); return d
}
const todaySchedule = computed(() => {
  const start = todayMidnight().getTime()
  const nextDay = new Date(start); nextDay.setDate(nextDay.getDate() + 1)
  const end = nextDay.getTime()
  const date = new Date(start)
  const dateStr = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
  const courses = todayCourses.value.map((c: any) => ({
    _kind: 'course',
    _start: new Date(`${dateStr}T${c.start_time}`).getTime(),
    _end:   new Date(`${dateStr}T${c.end_time}`).getTime(),
    title: c.name,
    location: c.location || c.classroom || '',
    teacher: c.teacher || '',
    start_time: c.start_time,
    end_time: c.end_time,
  }))
  const events = schedule.value
    .filter((e: any) => { const t = new Date(e.start_at).getTime(); return t >= start && t < end })
    .map((e: any) => ({
      _kind: e.is_fixed ? 'plan' : 'personal',
      _start: new Date(e.start_at).getTime(),
      _end:   new Date(e.end_at).getTime(),
      title: e.title,
      location: '',
      teacher: '',
      start_time: new Date(e.start_at).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false }),
      end_time:   new Date(e.end_at).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false }),
    }))
  return [...courses, ...events].sort((a, b) => a._start - b._start)
})
const unfinishedSchedule = computed(() => todaySchedule.value.filter(e => e._end > now.value).length)
const totalMinutes = computed(() => todaySchedule.value.reduce((sum, e) => sum + Math.round((e._end - e._start) / 60000), 0))
const totalHours = computed(() => {
  const h = Math.floor(totalMinutes.value / 60), m = totalMinutes.value % 60
  return h > 0 ? `共 ${h} 小时${m ? ` ${m} 分` : ''}` : m > 0 ? `共 ${m} 分` : '共 0 分'
})
function scheduleStatus(e: any) {
  if (e._end <= now.value) return 'past'
  if (e._start <= now.value) return 'now'
  return 'future'
}
function scheduleKindLabel(kind: string) {
  return kind === 'course' ? '课程' : kind === 'personal' ? '个人' : '学习'
}
const todayText = computed(() => new Date(now.value).toLocaleDateString('zh-CN', { month: 'long', day: 'numeric', weekday: 'long' }))
async function createTask() {
  if (!quickTitle.value.trim() || savingTask.value) return
  savingTask.value = true
  try {
    await learningAPI.createTask({ title: quickTitle.value.trim(), due_at: quickDue.value ? new Date(quickDue.value).toISOString() : '' })
    quickOpen.value = false
    quickTitle.value = ''
    quickDue.value = ''
    await load()
  } catch (error: any) { message.value = error?.response?.data?.message || '创建任务失败，请稍后重试' }
  finally { savingTask.value = false }
}
const activeTasks = computed(() => tasks.value.filter(t => !t.due_at || new Date(t.due_at).getTime() > Date.now()))
const filteredTasks = computed(() => filter.value === 'all' ? activeTasks.value : activeTasks.value.filter(t => t.status === filter.value))
const stats = computed(() => ({ pending: activeTasks.value.filter(t => t.status !== 'completed').length, completed: activeTasks.value.filter(t => t.status === 'completed').length, due: activeTasks.value.filter(t => t.due_at && new Date(t.due_at) < new Date(Date.now() + 3 * 86400000) && t.status !== 'completed').length, planned: new Set(schedule.value.filter((e: any) => e.task_id).map((e: any) => e.task_id)).size }))

async function load() { loading.value = true; try { const [t, s, p, c] = await Promise.all([learningAPI.tasks(), learningAPI.schedule(), learningAPI.plans(), courseAPI.today()]); tasks.value = t.data.items; schedule.value = s.data.items; plans.value = p.data.items; todayCourses.value = c.data.items ?? [] } catch (error: any) { message.value = error?.response?.data?.message || '加载工作台失败，请检查网络或后端服务' } finally { loading.value = false } }
async function generate(replan?: any) { planning.value = true; message.value = ''; try { const result = await learningAPI.previewPlan(replan ? { replan_id: replan.id } : {}); preview.value = result.data } catch (error: any) { message.value = error?.response?.data?.message || '生成计划失败，请稍后重试' } finally { planning.value = false } }
async function saveAndConfirm() { if (!preview.value) return; confirming.value = true; try { const plan = await learningAPI.createPlan({ ...preview.value, based_on_plan_id: preview.value.based_on_plan_id || null }); await learningAPI.confirmPlan(plan.data.id); message.value = selectedPlan.value ? '重规划版本已确认，日程已更新' : '计划已确认，学习时段已加入日程'; preview.value = null; selectedPlan.value = null; await load() } catch (error: any) { message.value = error?.response?.data?.message || '计划确认失败' } finally { confirming.value = false } }
async function cancelPlan(plan: any) { try { await learningAPI.cancelPlan(plan.id); message.value = '计划已取消'; await load() } catch (error: any) { message.value = error?.response?.data?.message || '取消计划失败' } }
async function replan(plan: any) { selectedPlan.value = plan; await generate(plan); if (preview.value) preview.value.title = `${plan.title}（重规划）` }
async function complete(task: any) { if (task.status === 'completed') return; try { await learningAPI.updateTask(task.id, { status: 'completed' }); task.status = 'completed' } catch (error: any) { message.value = error?.response?.data?.message || '更新任务失败，请稍后重试' } }
onMounted(() => {
  void load()
  clock = setInterval(() => {
    const previousDay = new Date(now.value).toDateString()
    now.value = Date.now()
    if (new Date(now.value).toDateString() !== previousDay) void load()
  }, 1000)
})
onUnmounted(() => { if (clock) clearInterval(clock) })
</script>

<template>
  <div class="workbench">
    <header class="headline"><div><h1>学习工作台</h1><p class="sub">把今天的学习安排清楚</p></div><div class="head-actions"><span>{{ todayText }}</span><button class="primary" @click="quickOpen = true">添加任务</button></div></header>
    <p v-if="message" class="notice success" role="status">{{ message }}</p>
    <section class="stats"><article><span>待完成任务</span><strong>{{ stats.pending }} <small>项</small></strong><span>{{ stats.due }} 项在三日内截止</span></article><article><span>计划中任务</span><strong>{{ stats.planned }} <small>项</small></strong><span>已排入学习日程</span></article><article><span>即将截止</span><strong>{{ stats.due }} <small>项</small></strong><span>三日内截止的任务</span></article></section>
    <div class="grid"><section class="panel panel-tasks"><div class="panel-head"><div><p class="eyebrow">TASKS</p><h2>待办任务</h2><router-link to="/tasks" class="more-link">查看全部 →</router-link></div><select v-model="filter"><option value="all">全部状态</option><option value="pending">待完成</option><option value="completed">已完成</option></select></div><div v-if="loading" class="empty">正在同步任务…</div><div v-else-if="!filteredTasks.length" class="empty">暂无任务，可从下方创建手动任务。</div><div v-for="task in filteredTasks" :key="task.id" class="task"><button class="check" :class="{ done: task.status === 'completed' }" @click="complete(task)" :aria-label="`完成${task.title}`">✓</button><div class="task-body"><strong>{{ task.title }}</strong><span>{{ task.source }} · {{ task.source_type }}<template v-if="task.course_name"> · {{ task.course_name }}</template></span><a v-if="task.submission_url" class="submission-link" :href="task.submission_url" target="_blank" rel="noopener noreferrer">{{ task.source === 'chaoxing' ? (task.submission_fallback ? '打开学习通课程（请自行查找作业）' : task.status === 'completed' || task.pending_review ? '查看学习通作业' : '去学习通提交作业') : task.source === 'yuketang' ? '打开雨课堂' : '打开平台链接' }} ↗</a></div><time v-if="task.due_at">{{ new Date(task.due_at).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' }) }}</time></div></section>
      <section class="panel panel-schedule"><div class="panel-head"><div><p class="eyebrow">SCHEDULE</p><h2>今日日程</h2></div><router-link to="/schedule" class="more-link">查看完整日程 →</router-link></div><div v-if="loading" class="empty">正在加载…</div><div v-else-if="!todaySchedule.length" class="empty">今天没有课程或日程安排</div><ul v-else class="timeline"><li v-for="(e, i) in todaySchedule" :key="i" class="tl-item" :data-status="scheduleStatus(e)"><span class="tl-dot" :data-kind="e._kind"></span><div class="tl-body"><div class="tl-row"><span class="tl-title">{{ e.title }}</span><span class="tl-tag" :data-kind="e._kind">{{ scheduleKindLabel(e._kind) }}</span></div><span class="tl-sub">{{ e.start_time }}–{{ e.end_time }}<template v-if="e.location"> · {{ e.location }}</template><template v-if="e.teacher"> · {{ e.teacher }}</template></span></div></li></ul><div v-if="todaySchedule.length" class="tl-footer"><span>{{ unfinishedSchedule > 0 ? `还有 ${unfinishedSchedule} 项没结束` : '今日日程已全部结束' }}</span><span>{{ totalHours }}</span></div></section></div>
    <section class="ai-bar"><div><h2>AI 学习规划</h2><p>根据任务和时间安排，生成可以确认的学习计划。</p></div><router-link class="primary" to="/plans">开始规划</router-link></section>
    <div v-if="quickOpen" class="dialog-backdrop" @click.self="quickOpen = false"><form class="quick-dialog" @submit.prevent="createTask"><div class="dialog-head"><h2>新建任务</h2><button type="button" class="icon-button" aria-label="关闭" @click="quickOpen = false">×</button></div><label>标题<input v-model="quickTitle" required maxlength="200" placeholder="例如：数据结构实验报告" /></label><label>截止时间<input v-model="quickDue" type="datetime-local" /></label><div class="dialog-actions"><button type="button" class="secondary" @click="quickOpen = false">取消</button><button class="primary" :disabled="savingTask || !quickTitle.trim()">{{ savingTask ? '保存中…' : '创建任务' }}</button></div></form></div>
    <section class="panel plans"><div class="panel-head"><div><p class="eyebrow">PLANS</p><h2>计划历史</h2></div><span class="muted">{{ plans.length }} 个版本</span></div><div v-if="!plans.length" class="empty">生成并确认计划后，历史版本会显示在这里。</div><div v-for="plan in plans.slice(0, 6)" :key="plan.id" class="plan-row"><div class="plan-info"><strong>{{ plan.title }}</strong><span>v{{ plan.version }} · {{ plan.source }} · {{ new Date(plan.created_at).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) }}</span></div><span class="plan-status" :class="plan.status">{{ plan.status === 'confirmed' ? '已确认' : plan.status === 'cancelled' ? '已取消' : plan.status === 'proposed' ? '待确认' : plan.status }}</span><button v-if="plan.status === 'confirmed'" class="secondary" @click="replan(plan)">重规划</button><button v-if="plan.status !== 'cancelled' && plan.status !== 'completed'" class="icon-button" title="取消计划" @click="cancelPlan(plan)">×</button></div></section>
    <section v-if="preview" class="panel preview"><div class="panel-head"><div><p class="eyebrow">PROPOSAL</p><h2>{{ preview.title }}</h2></div><span class="badge" :class="{ warn: preview.infeasible?.length }">{{ preview.infeasible?.length ? '需要调整' : '可行' }}</span></div><div v-if="preview.changes" class="change-summary"><strong>重规划变更：</strong><span>新增 {{ preview.changes.added.length }}，移动 {{ preview.changes.moved.length }}，取消 {{ preview.changes.removed.length }}，保持 {{ preview.changes.unchanged.length }}</span></div><p v-for="item in preview.infeasible" :key="item.task_id" class="notice warning">{{ tasks.find(t => t.id === item.task_id)?.title || '任务' }}：{{ item.reason }}</p><div v-for="item in preview.sessions" :key="`${item.task_id}-${item.start_at}`" class="proposal"><span>{{ new Date(item.start_at).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) }}</span><strong>{{ tasks.find(t => t.id === item.task_id)?.title || `任务 #${item.task_id}` }}<small v-if="item.note === '保留原计划时段'"> · {{ item.locked ? '已锁定，保留原时段' : '已开始或临近，保留原时段' }}</small></strong><small>{{ Math.round((new Date(item.end_at).getTime() - new Date(item.start_at).getTime()) / 60000) }} 分钟</small></div><button class="primary confirm" :disabled="confirming || !preview.sessions.length" @click="saveAndConfirm">{{ confirming ? '确认中…' : '确认并加入日程' }}</button></section>
  </div>
</template>

<style scoped>
.submission-link{display:inline-block;margin-top:4px;color:var(--brand);font-size:12px;text-decoration:none}.submission-link:hover{text-decoration:underline}
.workbench{max-width:1100px;margin:0 auto;padding:36px 28px 80px;color:var(--text)}.headline{display:flex;justify-content:space-between;align-items:end;gap:24px;margin-bottom:28px}.eyebrow{font-size:11px;letter-spacing:.12em;color:var(--brand);font-weight:700;margin:0 0 8px}.headline h1{font-size:32px;margin:0 0 8px}.sub{color:var(--text-secondary);margin:0}.primary{border:0;border-radius:10px;background:var(--brand);color:white;padding:11px 16px;font-weight:650;cursor:pointer}.primary:disabled{opacity:.55}.stats{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin-bottom:16px}.stats article,.panel{background:var(--surface);border:1px solid var(--border);border-radius:12px;box-shadow:var(--shadow-card)}.stats article{padding:16px}.stats strong{display:block;font-size:25px}.stats span{font-size:12px;color:var(--text-tertiary)}.grid{display:grid;grid-template-columns:1.25fr 1fr;gap:16px}.panel{padding:20px}.panel-head{display:flex;align-items:center;justify-content:space-between;margin-bottom:12px}.panel h2{margin:0;font-size:18px}.panel select{border:1px solid var(--border);border-radius:8px;padding:7px;background:var(--surface);color:var(--text)}.task,.event,.proposal{display:flex;align-items:center;gap:12px;padding:12px 0;border-top:1px solid var(--border)}.check{width:24px;height:24px;border:1px solid var(--border-strong);border-radius:7px;background:transparent;color:transparent;cursor:pointer}.check.done{background:var(--success);color:#fff}.task-body{flex:1;min-width:0}.task-body strong{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.task-body span,.event-time,.proposal small{font-size:12px;color:var(--text-tertiary)}.task time{font-size:12px;color:var(--warning);white-space:nowrap}.event{display:grid;grid-template-columns:120px 1fr}.empty{padding:30px 0;text-align:center;color:var(--text-tertiary);font-size:13px}.notice{padding:10px 12px;border-radius:8px;font-size:13px;margin:0 0 14px}.success{background:var(--success-soft);color:var(--success)}.warning{background:var(--warning-soft);color:var(--warning)}.preview{margin-top:16px}.badge{font-size:12px;color:var(--success);background:var(--success-soft);padding:5px 9px;border-radius:999px}.badge.warn{color:var(--warning);background:var(--warning-soft)}.proposal strong{flex:1}.confirm{margin-top:16px}@media(max-width:760px){.workbench{padding:24px 16px 88px}.headline{display:block}.headline h1{font-size:26px}.headline .primary{margin-top:18px;width:100%}.stats{grid-template-columns:repeat(2,1fr)}.grid{grid-template-columns:1fr}.event{grid-template-columns:100px 1fr}}
.plans{margin-top:16px}.plan-row{display:flex;align-items:center;gap:10px;padding:12px 0;border-top:1px solid var(--border)}.plan-info{flex:1;min-width:0}.plan-info strong,.plan-info span{display:block}.plan-info span,.muted{font-size:12px;color:var(--text-tertiary)}.plan-status{font-size:12px;padding:4px 8px;border-radius:999px;background:var(--surface-2)}.plan-status.confirmed{color:var(--success);background:var(--success-soft)}.plan-status.cancelled{color:var(--text-tertiary)}.plan-status.proposed{color:var(--warning);background:var(--warning-soft)}.secondary{border:1px solid var(--border-strong);background:var(--surface);color:var(--text-secondary);border-radius:8px;padding:6px 9px;cursor:pointer}.icon-button{border:0;background:transparent;color:var(--text-tertiary);font-size:20px;cursor:pointer;padding:2px 6px}
.workbench{max-width:1440px;padding:28px 32px 80px}.headline{align-items:center}.headline h1{font-size:23px}.head-actions{display:flex;align-items:center;gap:18px;font-size:13px;color:var(--text-secondary)}.stats{grid-template-columns:repeat(3,1fr)}.stats article,.panel{border-radius:8px;box-shadow:none}.stats article{min-height:110px}.stats article span{display:block}.stats strong{font-size:26px;margin:3px 0}.stats small{font-size:12px;font-weight:400;color:var(--text-secondary)}.grid{grid-template-columns:1.6fr 1fr}.grid .panel{min-height:250px}.eyebrow{letter-spacing:0}.primary{border-radius:6px}.more-link{font-size:13px;color:var(--brand);text-decoration:none}.ai-bar{display:flex;justify-content:space-between;align-items:center;gap:16px;margin-top:16px;padding:20px;background:#e8f3ef;border:1px solid #d4e8df;border-radius:8px}.ai-bar h2{font-size:16px}.ai-bar p{font-size:13px;color:var(--text-secondary);margin-top:4px}.dialog-backdrop{position:fixed;inset:0;z-index:200;background:rgba(0,0,0,.4);display:flex;align-items:center;justify-content:center;padding:16px}.quick-dialog{width:min(100%,480px);background:var(--surface);border-radius:8px;padding:24px;box-shadow:var(--shadow-pop)}.dialog-head,.dialog-actions{display:flex;align-items:center;justify-content:space-between;gap:12px}.dialog-head h2{font-size:18px}.quick-dialog label{display:block;margin-top:18px;font-size:13px;font-weight:600}.quick-dialog input{display:block;width:100%;margin-top:8px;padding:10px;border:1px solid var(--border-strong);border-radius:6px;font:inherit;color:var(--text);background:var(--surface)}.dialog-actions{justify-content:flex-end;margin-top:24px}.timeline{list-style:none;margin:0;padding:0}.tl-item{display:flex;gap:14px;padding:14px 0;border-top:1px solid var(--border)}.tl-dot{width:10px;height:10px;border-radius:50%;flex:none;margin-top:5px}.tl-dot[data-kind="course"]{background:#1a9070}.tl-dot[data-kind="personal"]{background:#9e8c6b}.tl-dot[data-kind="plan"]{background:#1a5490}.tl-item[data-status="past"] .tl-dot{opacity:.4}.tl-item[data-status="now"] .tl-dot{box-shadow:0 0 0 3px color-mix(in srgb,currentColor 20%,transparent)}.tl-body{flex:1;min-width:0}.tl-row{display:flex;align-items:flex-start;justify-content:space-between;gap:8px}.tl-title{font-size:14px;font-weight:600;overflow-wrap:anywhere}.tl-item[data-status="past"] .tl-title{color:var(--text-secondary)}.tl-sub{font-size:12px;color:var(--text-secondary);margin-top:4px;display:block}.tl-tag{flex:none;font-size:11px;padding:2px 8px;border-radius:4px;background:#edf5f2;color:#2a7a60}.tl-tag[data-kind="personal"]{background:#f5f0e8;color:#7a6230}.tl-tag[data-kind="plan"]{background:#eaf0f8;color:#2a4e7a}.tl-footer{display:flex;justify-content:space-between;padding-top:14px;margin-top:4px;border-top:1px solid var(--border);font-size:12px;color:var(--text-secondary)}.panel-schedule{display:flex;flex-direction:column}.panel-tasks .task-body span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}@media(max-width:760px){.workbench{padding:20px 16px 88px}.headline{display:flex}.headline h1{font-size:20px}.head-actions span{display:none}.headline .primary{margin:0;width:auto}.stats{grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}.stats article{padding:10px;min-height:100px}.stats article span{font-size:11px}.stats strong{font-size:22px}.grid{grid-template-columns:1fr}.ai-bar{align-items:flex-start}.ai-bar .primary{white-space:nowrap}}
</style>
