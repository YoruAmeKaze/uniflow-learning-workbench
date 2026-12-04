<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { assignmentAPI, authAPI, learningAPI } from '../api'
import { readPlatformCredentials } from '../platformCredentials'
import AppIcon from '../components/AppIcon.vue'

const tasks = ref<any[]>([])
const loading = ref(true)
const saving = ref(false)
const message = ref('')
const query = ref('')
const showCompleted = ref(false)
const showOverdue = ref(false)
const filterOpen = ref(false)
const source = ref('all')
const editing = ref<number | null>(null)
const dialog = ref(false)
const syncDialog = ref(false)
const syncing = ref(false)
const checkingAccounts = ref(false)
const syncPlatform = ref<'chaoxing' | 'smartestu'>('chaoxing')
const yuketangEnabled = ref(false)
const yuketangItems = ref<{ id: string; title: string; course_name: string; due_at: string | null }[]>([])
const yuketangMessage = ref('')
const yuketangLoaded = ref(false)
const syncError = ref('')
const credentials = ref({ username: '', password: '' })
function closeSync() {
  if (syncing.value) return
  syncDialog.value = false
  syncError.value = ''
  credentials.value = { username: '', password: '' }
}
async function startRefresh() {
  if (syncing.value || checkingAccounts.value) return
  checkingAccounts.value = true
  message.value = ''
  try {
    const user = await authAPI.me()
    const saved = readPlatformCredentials(user.data.id)
    const availability = await assignmentAPI.yuketangAvailability().catch(() => null)
    yuketangEnabled.value = availability?.data.enabled === true
    if (!availability) yuketangMessage.value = '雨课堂状态检查失败，未尝试刷新。'
    else yuketangMessage.value = ''
    if (!saved.chaoxing && !saved.smartestu && !yuketangEnabled.value) { syncDialog.value = true; return }
    await syncAssignments(saved)
  } catch (error: any) { message.value = error?.response?.data?.message || '读取账号失败，请重新登录' }
  finally { checkingAccounts.value = false }
}
async function syncAssignments(saved?: ReturnType<typeof readPlatformCredentials>) {
  if (syncing.value || (!saved && (!credentials.value.username.trim() || !credentials.value.password))) return
  syncing.value = true
  syncError.value = ''
  message.value = ''
  try {
    const payload = saved ? {
      chaoxing_username: saved.chaoxing?.username, chaoxing_password: saved.chaoxing?.password,
      smartestu_id: saved.smartestu?.username, smartestu_password: saved.smartestu?.password,
    } : syncPlatform.value === 'smartestu'
      ? { smartestu_id: credentials.value.username.trim(), smartestu_password: credentials.value.password }
      : { chaoxing_username: credentials.value.username.trim(), chaoxing_password: credentials.value.password }
    const hasCredentials = Boolean(payload.chaoxing_username || payload.smartestu_id)
    const [platform, rain] = await Promise.allSettled([
      hasCredentials ? assignmentAPI.refresh(payload) : Promise.resolve(null),
      yuketangEnabled.value ? assignmentAPI.yuketangHistory() : Promise.resolve(null),
    ])
    const notes: string[] = []
    if (!yuketangEnabled.value && yuketangMessage.value) notes.push(yuketangMessage.value)
    if (platform.status === 'fulfilled' && platform.value) {
      notes.push(`新增 ${platform.value.data.imported} 条作业`)
      if (platform.value.data.errors?.length) notes.push(...platform.value.data.errors)
    } else if (platform.status === 'rejected') {
      const error = platform.reason
      syncError.value = error?.response?.data?.message || error?.response?.data?.error || '作业平台刷新失败，请检查账号密码或网络'
      if (!syncDialog.value) syncError.value += '，请在个人中心检查账号配置'
      notes.push(syncError.value)
    }
    if (rain.status === 'fulfilled' && rain.value) {
      yuketangItems.value = rain.value.data.items
      yuketangLoaded.value = true
      const warnings = []
      if (rain.value.data.incomplete_courses) warnings.push(`${rain.value.data.incomplete_courses} 门课程读取不完整`)
      if (rain.value.data.deadline_incomplete_courses) warnings.push('部分截止时间读取失败')
      yuketangMessage.value = warnings.join('；')
      notes.push(`雨课堂读取 ${rain.value.data.items.length} 条试卷记录${yuketangMessage.value ? `；${yuketangMessage.value}` : ''}`)
    } else if (rain.status === 'rejected') {
      yuketangItems.value = []
      yuketangLoaded.value = false
      yuketangMessage.value = rain.reason?.response?.data?.message || '雨课堂读取失败，请检查登录状态或网络'
      notes.push(`雨课堂：${yuketangMessage.value}`)
    }
      if ((platform.status === 'fulfilled' && platform.value || rain.status === 'fulfilled' && rain.value) && !await load()) notes.push('任务列表加载失败')
      syncing.value = false
    if (platform.status !== 'rejected') closeSync()
    message.value = notes.join('；')
  } catch (error: any) {
    syncError.value = error?.response?.data?.message || error?.response?.data?.error || '刷新失败，请检查账号密码或网络'
    if (!syncDialog.value) message.value = `${syncError.value}，请在个人中心检查账号配置`
  } finally { syncing.value = false }
}
const taskTypes = [
  { value: 'assignment', label: '作业' },
  { value: 'project', label: '项目' },
  { value: 'review', label: '复习' },
  { value: 'todo', label: '其他' },
]
const form = ref({ title: '', course_name: '', description: '', due_at: '', source_type: 'todo', priority: 3 })
const pending = computed(() => tasks.value.filter(t => t.status !== 'completed'))
const completed = computed(() => tasks.value.filter(t => t.status === 'completed'))
const dueTime = (task: any) => task.due_at ? new Date(task.due_at).getTime() : NaN
const now = ref(Date.now())
const isOverdue = (task: any) => dueTime(task) <= now.value
const dueSoon = computed(() => pending.value.filter(t => !isOverdue(t) && dueTime(t) <= now.value + 3 * 86400000))
const matching = computed(() => tasks.value.filter(task => {
  const text = `${task.title} ${task.course_name || ''}`.toLowerCase()
  return text.includes(query.value.trim().toLowerCase()) && (source.value === 'all' || task.source === source.value)
}))
const overdueCount = computed(() => matching.value.filter(t => t.status !== 'completed' && isOverdue(t)).length)
const visible = computed(() => matching.value.filter(task => {
  if (task.status === 'completed') return showCompleted.value
  return showOverdue.value || !isOverdue(task)
}))
function taskTypeLabel(value: string) {
  return taskTypes.find(type => type.value === value)?.label ?? '其他'
}
function priorityLevel(value: number | null | undefined) {
  const priority = value ?? 3
  return priority >= 4 ? '高' : priority <= 2 ? '低' : '中'
}

async function load() {
  loading.value = true
  try { tasks.value = (await learningAPI.tasks()).data.items ?? []; return true }
  catch (error: any) { message.value = error?.response?.data?.message || '加载任务失败，请检查后端服务'; return false }
  finally { loading.value = false }
}
function openForm(task?: any) {
  editing.value = task?.id ?? null
  const date = task?.due_at ? new Date(task.due_at) : null
  const localDate = date && !Number.isNaN(date.getTime()) ? new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16) : ''
  form.value = {
    title: task?.title ?? '',
    course_name: task?.course_name ?? '',
    description: task?.description ?? '',
    due_at: localDate,
    source_type: task?.source_type || 'todo',
    priority: task?.priority ?? 3,
  }
  dialog.value = true
}
async function save() {
  if (!form.value.title.trim() || saving.value) return
  saving.value = true
  try {
    const data = { ...form.value, title: form.value.title.trim(), due_at: form.value.due_at ? new Date(form.value.due_at).toISOString() : '' }
    if (editing.value === null) await learningAPI.createTask(data)
    else await learningAPI.updateTask(editing.value, data)
    dialog.value = false
    message.value = '任务已保存'
    await load()
  } catch (error: any) { message.value = error?.response?.data?.message || '保存任务失败' }
  finally { saving.value = false }
}
async function setStatus(task: any) {
  try { await learningAPI.updateTask(task.id, { status: task.status === 'completed' ? 'pending' : 'completed' }); await load() }
  catch (error: any) { message.value = error?.response?.data?.message || '更新任务失败' }
}
async function remove(task: any) {
  if (task.source_id) { message.value = '该任务来自同步数据，请在原始待办或作业中处理'; return }
  if (!window.confirm(`确定删除任务“${task.title}”吗？`)) return
  try { await learningAPI.deleteTask(task.id); message.value = '任务已删除'; await load() }
  catch (error: any) { message.value = error?.response?.data?.message || '删除任务失败' }
}
function dateText(value: string, timeZone?: string) { return value ? new Date(value).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZone }) : '未设置' }
let clock: number | undefined
onMounted(() => {
  clock = window.setInterval(() => { now.value = Date.now() }, 30_000)
  void load()
  void assignmentAPI.yuketangAvailability().then(result => { yuketangEnabled.value = result.data.enabled === true }).catch(() => { yuketangEnabled.value = false })
})
onUnmounted(() => window.clearInterval(clock))
</script>

<template>
  <div class="tasks-page">
    <header class="page-head"><div><h1>课程与任务</h1><p>统一查看课程作业和个人学习任务</p></div><div class="head-actions"><button class="secondary sync-button" type="button" :disabled="syncing || checkingAccounts" @click="startRefresh"><AppIcon name="refresh-cw" :size="16" /> 刷新作业</button><button class="primary" @click="openForm()">＋ 新建任务</button></div></header>
    <section class="summary" aria-label="任务概况">
      <div><span>全部任务</span><strong>{{ tasks.length }} <small>项</small></strong></div>
      <div><span>待完成</span><strong>{{ pending.length }} <small>项</small></strong></div>
      <div><span>3 天内到期</span><strong>{{ dueSoon.length }} <small>项</small></strong></div>
      <div><span>已完成</span><strong>{{ completed.length }} <small>项</small></strong></div>
    </section>
    <section class="toolbar" aria-label="任务筛选">
      <input v-model="query" type="search" placeholder="搜索任务或课程" aria-label="搜索任务或课程" />
      <button type="button" class="filter-button" :class="{ active: filterOpen || showCompleted || showOverdue || source !== 'all' }" :aria-expanded="filterOpen" @click="filterOpen = !filterOpen">筛选</button>
      <div v-if="filterOpen" class="filter-popover" role="dialog" aria-label="任务筛选条件">
        <label>来源<select v-model="source"><option value="all">全部来源</option><option value="manual">手动创建</option><option value="yuketang">雨课堂</option><option value="platform">平台同步</option><option value="import">文件导入</option></select></label>
        <label class="check-filter"><input v-model="showCompleted" type="checkbox" /> 显示已完成 / 待批阅任务</label>
        <label v-if="overdueCount" class="check-filter"><input v-model="showOverdue" type="checkbox" /> 显示已逾期任务（{{ overdueCount }}）</label>
      </div>
      <span>共 {{ tasks.length }} 项，筛出 {{ visible.length }} 项</span>
    </section>
    <p v-if="message" class="notice" role="status">{{ message }}</p>
    <section class="task-list" aria-label="任务列表">
      <div class="task-scroll" tabindex="0" role="region" aria-label="任务列表内容">
        <div class="list-head"><span>任务名称</span><span>截止时间</span><span>状态</span><span>操作</span></div>
        <p v-if="loading" class="empty">正在加载任务…</p>
        <p v-else-if="!visible.length" class="empty">暂无符合条件的任务</p>
        <article v-for="task in loading ? [] : visible" :key="task.id" class="task-row">
          <div class="task-title">
            <button class="check" :class="{ done: task.status === 'completed' }" :aria-label="task.status === 'completed' ? '重新设为待完成' : '标记完成'" @click="setStatus(task)" :disabled="task.pending_review">{{ task.status === 'completed' ? '✓' : '' }}</button>
            <div>
              <strong>{{ task.title }}</strong>
              <p>{{ task.course_name || '未关联课程' }} · {{ task.source === 'manual' ? '手动创建' : task.source || '其他来源' }}</p>
              <div class="task-tags"><span>{{ taskTypeLabel(task.source_type) }}</span><span :data-priority="priorityLevel(task.priority)">{{ priorityLevel(task.priority) }}优先级</span></div>
              <a v-if="task.submission_url" class="submission-link" :href="task.submission_url" target="_blank" rel="noopener noreferrer">{{ task.source === 'chaoxing' ? (task.submission_fallback ? '打开学习通课程（请自行查找作业）' : task.status === 'completed' || task.pending_review ? '查看学习通作业' : '去学习通提交作业') : task.source === 'yuketang' ? '打开雨课堂' : '打开平台链接' }} ↗</a>
            </div>
          </div>
          <span class="due">{{ dateText(task.due_at) }}</span>
          <span class="status" :class="{ done: task.status === 'completed', overdue: task.status !== 'completed' && isOverdue(task) }">{{ task.pending_review ? '待批阅' : task.status === 'completed' ? '已完成' : isOverdue(task) ? '已逾期' : '待完成' }}</span>
          <div class="actions"><button @click="openForm(task)">编辑</button><button @click="remove(task)">删除</button></div>
        </article>
      </div>
    </section>
    <section v-if="yuketangLoaded && (source === 'all' || source === 'yuketang')" class="task-list yuketang-records" aria-label="雨课堂试卷记录">
      <h2 class="yuketang-heading">雨课堂试卷记录</h2>
      <p class="yuketang-note">包含历史练习和测试，提交状态未知，不计入待完成任务。{{ yuketangMessage }}</p>
      <div class="task-scroll" role="region" aria-label="雨课堂试卷列表" tabindex="0">
        <article v-for="item in yuketangItems.filter(item => `${item.title} ${item.course_name}`.toLowerCase().includes(query.trim().toLowerCase()))" :key="item.id" class="task-row">
          <div class="task-title"><div><strong>{{ item.title }}</strong><p>{{ item.course_name }} · 雨课堂</p></div></div><span class="due">{{ item.due_at ? dateText(item.due_at, 'Asia/Shanghai') + '（北京时间）' : '截止时间未知' }}</span><span class="status">状态未知</span><span></span>
        </article>
        <p v-if="!yuketangItems.length" class="empty">本次未读取到试卷记录</p>
      </div>
    </section>
    <div v-if="syncDialog" class="mask" @click.self="closeSync"><form class="dialog" @submit.prevent="syncAssignments()"><div class="dialog-head"><h2>刷新平台作业</h2><button type="button" class="close" aria-label="关闭" :disabled="syncing" @click="closeSync">×</button></div><label>作业平台<select v-model="syncPlatform" :disabled="syncing" @change="credentials = { username: '', password: '' }; syncError = ''"><option value="chaoxing">学习通</option><option value="smartestu">数你最灵</option></select></label><label>账号<input v-model="credentials.username" :disabled="syncing" autocomplete="off" required /></label><label>密码<input v-model="credentials.password" :disabled="syncing" type="password" autocomplete="off" required /></label><router-link :to="{ path: '/profile', hash: '#assignment-accounts' }">前往个人中心保存账号</router-link><p v-if="syncError" class="sync-error" role="alert">{{ syncError }}</p><footer><button type="button" class="secondary" :disabled="syncing" @click="closeSync">取消</button><button class="primary" :disabled="syncing || !credentials.username.trim() || !credentials.password">{{ syncing ? '刷新中…' : '开始刷新' }}</button></footer></form></div>
    <div v-if="dialog" class="mask" @click.self="dialog = false"><form class="dialog" @submit.prevent="save"><div class="dialog-head"><h2>{{ editing === null ? '新建任务' : '编辑任务' }}</h2><button type="button" class="close" aria-label="关闭" @click="dialog = false">×</button></div><label>标题<input v-model="form.title" required maxlength="200" placeholder="例如：数据结构实验报告" /></label><label>课程<input v-model="form.course_name" placeholder="不关联课程" /></label><label>截止时间<input v-model="form.due_at" type="datetime-local" /></label><label>类型<select v-model="form.source_type"><option v-if="!taskTypes.some(type => type.value === form.source_type)" :value="form.source_type">其他（{{ form.source_type }}）</option><option v-for="type in taskTypes" :key="type.value" :value="type.value">{{ type.label }}</option></select></label><label>优先级<select v-model.number="form.priority"><option :value="1">低</option><option :value="2">低（2）</option><option :value="3">中</option><option :value="4">高（4）</option><option :value="5">高</option></select></label><label>说明<textarea v-model="form.description" rows="3" /></label><footer><button type="button" class="secondary" @click="dialog = false">取消</button><button class="primary" :disabled="saving || !form.title.trim()">{{ saving ? '保存中…' : '保存任务' }}</button></footer></form></div>
  </div>
</template>

<style scoped>
.yuketang-records{margin-top:16px}.yuketang-heading{font-size:15px;margin:0;padding:14px 18px}.yuketang-note{margin:0;padding:0 18px 12px;color:var(--text-secondary);font-size:13px}
.submission-link{display:inline-block;margin-top:7px;color:var(--brand);font-size:12px;text-decoration:none}.submission-link:hover{text-decoration:underline}
.head-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}.sync-button{display:inline-flex;align-items:center;gap:6px}.sync-error{color:#b42318;font-size:13px}.secondary:disabled{opacity:.6;cursor:not-allowed}@media(max-width:760px){.page-head{flex-wrap:wrap}.head-actions{width:100%}}
.tasks-page{max-width:1440px;margin:auto;padding:28px 32px 80px;color:var(--text)}.page-head{display:flex;align-items:center;justify-content:space-between;gap:16px;margin-bottom:22px}.page-head h1{font-size:23px;margin:0 0 6px}.page-head p{margin:0;color:var(--text-secondary);font-size:13px}.primary,.secondary{border:1px solid var(--brand);border-radius:6px;padding:9px 16px;cursor:pointer}.primary{background:var(--brand);color:#fff}.primary:disabled{opacity:.6}.secondary{background:#fff;color:var(--text)}.summary{display:grid;grid-template-columns:repeat(4,1fr);background:var(--surface);border:1px solid var(--border);border-radius:8px}.summary div{padding:18px 20px;border-right:1px solid var(--border)}.summary div:last-child{border:0}.summary span{display:block;color:var(--text-secondary);font-size:13px}.summary strong{display:block;margin-top:6px;font-size:25px}.summary small{font-weight:400;font-size:12px}.toolbar{display:flex;align-items:center;gap:10px;margin:16px 0;padding:14px;background:var(--surface);border:1px solid var(--border);border-radius:8px}.toolbar input,.toolbar select,.dialog input,.dialog select,.dialog textarea{padding:9px 10px;background:var(--surface);border:1px solid var(--border-strong);border-radius:6px;color:var(--text);font:inherit}.toolbar input{min-width:0;width:240px}.toolbar span{margin-left:auto;color:var(--text-secondary);font-size:12px}.task-list{background:var(--surface);border:1px solid var(--border);border-radius:8px;overflow:hidden}.list-head,.task-row{display:grid;grid-template-columns:minmax(200px,1fr) 150px 100px 110px;align-items:center;gap:12px;padding:14px 18px}.list-head{background:#f7f9f8;color:var(--text-secondary);font-size:12px}.task-row{border-top:1px solid var(--border);font-size:13px}.task-title{display:flex;align-items:center;gap:12px;min-width:0}.task-title strong{overflow-wrap:anywhere}.task-title p{margin:5px 0 0;color:var(--text-secondary);font-size:12px}.check{width:20px;height:20px;flex:none;border:1px solid #aabbb2;border-radius:50%;background:#fff;color:#fff;cursor:pointer}.check.done{background:var(--brand);border-color:var(--brand)}.status{color:#a15e00}.status.done{color:var(--brand)}.actions{display:flex;gap:12px}.actions button,.close{border:0;background:none;color:var(--brand);cursor:pointer}.empty{text-align:center;padding:50px;color:var(--text-secondary)}.notice{padding:10px;color:var(--brand)}.mask{position:fixed;inset:0;z-index:200;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(0,0,0,.4)}.dialog{width:min(100%,520px);max-height:90vh;overflow:auto;padding:24px;border-radius:8px;background:var(--surface)}.dialog-head,.dialog footer{display:flex;justify-content:space-between;align-items:center;gap:10px}.dialog h2{margin:0;font-size:18px}.close{font-size:24px}.dialog label{display:block;margin-top:14px;font-size:13px}.dialog input,.dialog select,.dialog textarea{display:block;width:100%;margin-top:7px;box-sizing:border-box}.dialog footer{justify-content:flex-end;margin-top:20px}@media(max-width:760px){.tasks-page{padding:20px 16px 90px}.page-head h1{font-size:20px}.summary{grid-template-columns:repeat(2,1fr)}.summary div{padding:12px}.summary div:nth-child(2){border-right:0}.summary div:nth-child(-n+2){border-bottom:1px solid var(--border)}.summary strong{font-size:20px}.toolbar{flex-wrap:wrap}.toolbar input{width:100%}.toolbar span{width:100%;margin:0}.list-head{display:none}.task-row{grid-template-columns:1fr auto;gap:8px}.task-title{grid-column:1/-1}.due{color:var(--text-secondary)}.actions{grid-column:2;grid-row:2 / span 2}.status{grid-column:1}}
.task-scroll{max-height:calc(100dvh - 340px);min-height:200px;overflow-y:auto;overscroll-behavior:contain}.list-head{position:sticky;top:0;z-index:1}.toolbar{position:relative}.filter-button{padding:9px 14px;border:1px solid #b7d8c9;border-radius:6px;background:#edf8f2;color:#08734f;font:inherit;font-weight:600;cursor:pointer;white-space:nowrap}.filter-button.active{background:#08734f;border-color:#08734f;color:#fff}.filter-popover{position:absolute;z-index:20;top:calc(100% + 8px);left:250px;width:240px;padding:14px;background:var(--surface);border:1px solid var(--border-strong);border-radius:8px;box-shadow:0 10px 28px rgba(27,55,44,.16)}.filter-popover label{display:block;font-size:13px;color:var(--text);font-weight:500}.filter-popover label+label{margin-top:12px}.filter-popover select{display:block;width:100%;margin-top:7px;box-sizing:border-box}.check-filter{display:flex!important;align-items:center;gap:8px;font-weight:400!important}.check-filter input{accent-color:var(--brand)}.task-tags{display:flex;flex-wrap:wrap;gap:6px;margin-top:6px}.task-tags span{padding:2px 6px;border-radius:4px;background:#edf2f0;color:#365448;font-size:12px}.task-tags span[data-priority="高"]{background:#fff0e8;color:#a43f19}.task-tags span[data-priority="低"]{background:#edf2f7;color:#405e7b}.status.overdue{color:#b42318}@media(max-width:760px){.task-scroll{max-height:55dvh;min-height:180px}.toolbar .filter-toggle{white-space:normal}.page-head{flex-wrap:wrap}}
</style>
