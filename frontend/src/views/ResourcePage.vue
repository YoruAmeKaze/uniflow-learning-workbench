<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { resourceAPI } from '../api'

const items = ref<any[]>([])
const categories = ref<any[]>([])
const courses = ref<any[]>([])
const search = ref('')
const course = ref('0')
const category = ref('0')
const sort = ref('newest')
const view = ref<'list' | 'flow'>('list')
const favoritesOnly = ref(false)
const loading = ref(true)
const message = ref('')
const current = ref<any>(null)
const busy = ref<number[]>([])
const filtered = computed(() => {
  const q = search.value.trim().toLowerCase()
  return items.value.filter(item => (!favoritesOnly.value || item.favorite) && (course.value === '0' || String(item.course_id) === course.value) && (category.value === '0' || String(item.category_id) === category.value) && (!q || `${item.title} ${item.original_name} ${item.description || ''} ${courseName(item.course_id)}`.toLowerCase().includes(q))).sort((a, b) => sort.value === 'name' ? a.title.localeCompare(b.title, 'zh-CN') : sort.value === 'size' ? b.size_bytes - a.size_bytes : new Date(b.updated_at || b.created_at || 0).getTime() - new Date(a.updated_at || a.created_at || 0).getTime())
})
const courseTabs = computed(() => courses.value.filter(item => items.value.some(file => file.course_id === item.id)).filter((item, index, list) => list.findIndex(other => other.id === item.id) === index))
const favoriteCount = computed(() => items.value.filter(item => item.favorite).length)
function courseName(id: number | null) { return courses.value.find(item => item.id === id)?.name || '未关联课程' }
function categoryName(id: number | null) { return categories.value.find(item => item.id === id)?.name || '未分类' }
function dateText(value: string | null) { if (!value) return '—'; const date = new Date(value); return Number.isNaN(date.getTime()) ? '—' : date.toLocaleDateString('zh-CN') }
function sizeText(size: number) { return size >= 1048576 ? `${(size / 1048576).toFixed(1)} MB` : `${Math.ceil(size / 1024)} KB` }
function extension(name: string) { return name.includes('.') ? name.split('.').pop()?.toUpperCase() || '文件' : '文件' }
async function load() {
  loading.value = true; message.value = ''
  try {
    const [resources, metadata] = await Promise.all([resourceAPI.list(), resourceAPI.categories()])
    items.value = resources.data.items ?? []; categories.value = metadata.data.items ?? []; courses.value = metadata.data.courses ?? []
    try {
      const links = (await resourceAPI.platformCourses()).data.items ?? []
      for (const link of links) {
        const matches = courses.value.filter(item => item.name === link.name)
        let courseId = matches.length === 1 ? matches[0].id : `platform:${link.url}`
        if (matches.length !== 1) courses.value.push({ id: courseId, name: link.name })
        items.value.push({ id: `link:${link.url}`, title: link.name, original_name: `${link.source}课程链接`, description: link.source, course_id: courseId, category_id: null, size_bytes: 0, url: link.url })
      }
    } catch { message.value = '课程链接加载失败，请稍后刷新页面' }
  } catch (error: any) { message.value = error?.response?.data?.message || '加载资料失败，请稍后重试' }
  finally { loading.value = false }
}
async function favorite(item: any) {
  if (busy.value.includes(item.id)) return
  busy.value.push(item.id)
  try { item.favorite = (await resourceAPI.favorite(item.id)).data.favorite }
  catch (error: any) { message.value = error?.response?.data?.message || '更新收藏失败' }
  finally { busy.value = busy.value.filter(id => id !== item.id) }
}
async function download(item: any) {
  try {
    const token = localStorage.getItem('token')
    const response = await fetch(resourceAPI.downloadUrl(item.id), { headers: token ? { Authorization: `Bearer ${token}` } : {} })
    if (!response.ok) throw new Error('下载失败，请检查登录状态或文件是否存在')
    const url = URL.createObjectURL(await response.blob())
    const link = document.createElement('a'); link.href = url; link.download = item.original_name; link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    message.value = '下载请求已发起'
  } catch (error: any) { message.value = error?.message || '下载失败，请稍后重试' }
}
function reset() { search.value = ''; course.value = '0'; category.value = '0'; favoritesOnly.value = false }
onMounted(load)
</script>

<template>
  <div class="resources">
    <header class="head"><div><h1>学习资料库</h1><p>查找课程资料，收藏常用文件</p></div><button class="outline" @click="favoritesOnly = !favoritesOnly">{{ favoritesOnly ? '查看全部资料' : `只看收藏 ${favoriteCount}` }}</button></header>
    <div class="courses" aria-label="课程筛选"><button :class="{ selected: course === '0' }" @click="course = '0'"><strong>全部资料</strong><small>{{ items.length }} 份 · {{ courseTabs.length }} 门课</small></button><button v-for="item in courseTabs" :key="item.id" :class="{ selected: course === String(item.id) }" @click="course = String(item.id)"><strong>{{ item.name }}</strong><small>{{ items.filter(file => file.course_id === item.id).length }} 份</small></button></div>
    <section class="toolbar"><input v-model="search" type="search" placeholder="搜索文件名、课程、说明" aria-label="搜索资料" /><select v-model="category" aria-label="资料分类"><option value="0">全部分类</option><option v-for="item in categories" :key="item.id" :value="String(item.id)">{{ item.name }}</option></select><select v-model="sort" aria-label="排序"><option value="newest">最近更新</option><option value="name">按名称</option><option value="size">按大小</option></select><span class="count">共 {{ items.length }} 份，筛出 {{ filtered.length }} 份</span><div class="views" aria-label="视图"><button :class="{ active: view === 'list' }" :aria-pressed="view === 'list'" @click="view = 'list'">列表</button><button :class="{ active: view === 'flow' }" :aria-pressed="view === 'flow'" @click="view = 'flow'">卡片</button></div></section>
    <p v-if="message" class="notice" role="status">{{ message }}</p><div v-if="loading" class="empty">正在加载资料…</div><div v-else-if="!filtered.length" class="empty">暂无符合条件的资料 <button class="link" @click="reset">清空筛选</button></div>
    <section v-else class="results" :class="{ flow: view === 'flow' }"><article v-for="item in filtered" :key="item.id" class="resource"><button class="file" @click="current = item"><span class="file-icon">{{ item.url ? '链接' : extension(item.original_name) }}</span><span class="file-info"><strong>{{ item.title }}</strong><small>{{ item.original_name }}</small></span></button><span class="metadata">{{ courseName(item.course_id) }}</span><span class="metadata">{{ item.url ? '课程链接' : categoryName(item.category_id) }}</span><span class="metadata">{{ item.url ? '—' : sizeText(item.size_bytes) }}</span><span class="metadata">{{ dateText(item.updated_at || item.created_at) }}</span><div class="actions"><template v-if="!item.url"><button class="icon" :class="{ active: item.favorite }" :disabled="busy.includes(item.id)" :aria-label="item.favorite ? '取消收藏' : '收藏'" :title="item.favorite ? '取消收藏' : '收藏'" @click="favorite(item)">{{ item.favorite ? '★' : '☆' }}</button><button class="outline" @click="download(item)">下载</button></template><a v-else class="outline" :href="item.url" target="_blank" rel="noopener noreferrer">打开链接</a></div></article></section>
    <div v-if="current" class="mask" @click.self="current = null"><section class="drawer" role="dialog" aria-modal="true" aria-labelledby="resource-title"><header><h2 id="resource-title">资料详情</h2><button aria-label="关闭" @click="current = null">×</button></header><span class="file-icon">{{ current.url ? '链接' : extension(current.original_name) }}</span><h3>{{ current.title }}</h3><dl><dt>课程</dt><dd>{{ courseName(current.course_id) }}</dd><dt>分类</dt><dd>{{ current.url ? '课程链接' : categoryName(current.category_id) }}</dd><template v-if="!current.url"><dt>文件名</dt><dd>{{ current.original_name }}</dd><dt>大小</dt><dd>{{ sizeText(current.size_bytes) }}</dd><dt>更新时间</dt><dd>{{ dateText(current.updated_at || current.created_at) }}</dd></template><dt>说明</dt><dd>{{ current.description || '暂无描述' }}</dd></dl><footer><template v-if="!current.url"><button class="outline" :disabled="busy.includes(current.id)" @click="favorite(current)">{{ current.favorite ? '取消收藏' : '收藏' }}</button><button class="primary" @click="download(current)">下载资料</button></template><a v-else class="primary" :href="current.url" target="_blank" rel="noopener noreferrer">打开链接</a></footer></section></div>
  </div>
</template>
<style scoped>
.resources{max-width:1440px;margin:auto;padding:28px 32px 80px;color:var(--text)}.head{display:flex;justify-content:space-between;align-items:center;gap:16px}.head h1{font-size:23px;margin:0 0 6px}.head p{color:var(--text-secondary);font-size:13px;margin:0}.outline,.primary{border:1px solid var(--border-strong);border-radius:6px;padding:8px 12px;background:var(--surface);color:var(--text);cursor:pointer}.primary{background:var(--brand);color:#fff;border-color:var(--brand)}.courses{display:flex;gap:10px;overflow:auto;margin:22px 0 16px}.courses button{flex:none;text-align:left;min-width:140px;padding:14px 16px;border:1px solid var(--border);border-radius:8px;background:var(--surface);color:var(--text);cursor:pointer}.courses button.selected{background:var(--brand-soft);border-color:var(--brand);color:var(--brand)}.courses strong,.courses small{display:block}.courses small{margin-top:6px;color:var(--text-secondary)}.toolbar{display:flex;align-items:center;gap:8px;padding:12px;background:var(--surface);border:1px solid var(--border);border-radius:8px;margin-bottom:14px}.toolbar input,.toolbar select{min-width:0;border:1px solid var(--border);border-radius:6px;background:var(--surface);color:var(--text);padding:8px}.toolbar input{width:230px}.count{margin-left:auto;color:var(--text-secondary);font-size:12px;white-space:nowrap}.views{display:flex;border:1px solid var(--border);border-radius:6px;overflow:hidden}.views button{border:0;background:var(--surface);color:var(--text-secondary);padding:8px;cursor:pointer}.views button.active{background:var(--brand-soft);color:var(--brand)}.results{background:var(--surface);border:1px solid var(--border);border-radius:8px}.resource{display:grid;grid-template-columns:minmax(200px,1fr) repeat(4,minmax(75px,110px)) auto;align-items:center;gap:12px;padding:14px 16px;border-bottom:1px solid var(--border)}.resource:last-child{border:0}.file{display:flex;align-items:center;gap:10px;min-width:0;text-align:left;border:0;background:none;color:var(--text);cursor:pointer}.file-icon{display:grid;place-items:center;flex:none;width:42px;height:42px;border-radius:6px;background:var(--brand-soft);color:var(--brand);font-size:10px;font-weight:700}.file-info{min-width:0}.file-info strong,.file-info small{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.file-info small{margin-top:5px;color:var(--text-secondary)}.metadata{font-size:12px;color:var(--text-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.actions{display:flex;align-items:center;gap:8px}.icon{border:0;background:none;color:var(--text-secondary);font-size:22px;cursor:pointer}.icon.active{color:#bf8a12}.flow{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:12px;background:none;border:0}.flow .resource{display:flex;align-items:flex-start;flex-wrap:wrap;background:var(--surface);border:1px solid var(--border);border-radius:8px}.flow .file{width:100%}.flow .actions{margin-left:auto}.empty{text-align:center;padding:48px;color:var(--text-secondary)}.link{border:0;background:none;color:var(--brand);cursor:pointer}.notice{padding:10px;color:var(--brand);background:var(--brand-soft);border-radius:6px}.mask{position:fixed;inset:0;z-index:200;background:#0006;display:flex;justify-content:flex-end}.drawer{width:min(480px,100%);height:100%;box-sizing:border-box;overflow:auto;padding:24px;background:var(--surface)}.drawer header{display:flex;align-items:center;justify-content:space-between;margin-bottom:24px}.drawer h2{font-size:18px;margin:0}.drawer header button{border:0;background:none;font-size:24px;cursor:pointer}.drawer h3{overflow-wrap:anywhere}.drawer dl{display:grid;grid-template-columns:80px 1fr;gap:14px;font-size:13px}.drawer dt{color:var(--text-secondary)}.drawer dd{margin:0;overflow-wrap:anywhere}.drawer footer{display:flex;justify-content:flex-end;gap:8px;margin-top:24px}@media(max-width:760px){.resources{padding:20px 16px 90px}.head h1{font-size:20px}.toolbar{flex-wrap:wrap}.toolbar input{width:100%}.count{margin-left:0;flex:1}.resource{display:flex;flex-wrap:wrap;gap:10px}.file{width:100%}.metadata{font-size:11px}.actions{margin-left:auto}.drawer{padding:20px}}
a.outline,a.primary{text-decoration:none;font-size:13px;white-space:nowrap}
</style>
