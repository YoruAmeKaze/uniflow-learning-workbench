import { Context } from 'cordis'
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import crypto from 'node:crypto'
import z from 'schemastery'
import { HttpError, formatDateTime, parseBody, requireAdmin, requireUser, route, send } from '../utils/http'
import { config } from '../config'
import { platformCourseLinks, yuketangCourseLinks } from '../services/platformCourseLinks'
import { canReadYuketang } from '../services/yuketang'

const RESOURCE_DIR = path.resolve(__dirname, '../../data/resources')
const ALLOWED = new Set(['application/pdf', 'text/plain', 'text/markdown', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'])
const EXTENSIONS = new Set(['.pdf', '.txt', '.md', '.docx'])
function serialize(row: any, favorite = false) { return { ...row, created_at: formatDateTime(row.created_at), updated_at: formatDateTime(row.updated_at), favorite } }
function safeName(name: string) { return path.basename(name).replace(/[^\w.\-\u4e00-\u9fff]/g, '_') }

export function apply(ctx: Context) {
  ctx.server.get('/api/resources/platform-courses', route(async (req, res) => { const user = await requireUser(ctx, req); const assignments = await ctx.database.get('assignment', { user_id: user.id }); send(res, { items: [...platformCourseLinks(assignments), ...(canReadYuketang(user.student_id) ? yuketangCourseLinks(assignments) : [])] }) }))
  ctx.server.get('/api/resources/categories', route(async (req, res) => { const user = await requireUser(ctx, req); const rows = await ctx.database.get('resource_category', { }); const courses = await ctx.database.get('course', { user_id: user.id }); send(res, { items: rows, courses }) }))
  ctx.server.get('/api/resources', route(async (req, res) => { const user = await requireUser(ctx, req); const q = (req.query.get('search') || '').trim().toLowerCase(); const courseId = Number(req.query.get('course_id') || 0); const categoryId = Number(req.query.get('category_id') || 0); const rows = await ctx.database.get('resource', {}); const favorites = await ctx.database.get('resource_favorite', { user_id: user.id }); const favoriteIds = new Set(favorites.map((item: any) => item.resource_id)); const items = rows.filter((item: any) => (!q || `${item.title} ${item.description} ${item.original_name}`.toLowerCase().includes(q)) && (!courseId || item.course_id === courseId) && (!categoryId || item.category_id === categoryId)).sort((a: any, b: any) => Number(new Date(b.created_at)) - Number(new Date(a.created_at))); send(res, { items: items.map((item: any) => serialize(item, favoriteIds.has(item.id))) }) }))
  ctx.server.get('/api/resources/:id', route<{ id: string }>(async (req, res) => { const user = await requireUser(ctx, req); const id = Number(req.params.id); const row = (await ctx.database.get('resource', { id }))[0]; if (!row) throw new HttpError(404, '资料不存在'); const favorite = (await ctx.database.get('resource_favorite', { resource_id: id, user_id: user.id })).length > 0; send(res, serialize(row, favorite)) }))
  ctx.server.get('/api/resources/:id/download', route<{ id: string }>(async (req, res) => { await requireUser(ctx, req); const id = Number(req.params.id); const row = (await ctx.database.get('resource', { id }))[0]; if (!row) throw new HttpError(404, '资料不存在'); const buffer = await readFile(path.join(RESOURCE_DIR, row.storage_key)).catch(() => null); if (!buffer) throw new HttpError(404, '资料文件不存在'); res.headers.set('Content-Type', row.mime_type); res.headers.set('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(row.original_name)}`); ;(res as any).body = buffer }))
  ctx.server.post('/api/resources/:id/favorite', route<{ id: string }>(async (req, res) => { const user = await requireUser(ctx, req); const id = Number(req.params.id); if (!(await ctx.database.get('resource', { id })).length) throw new HttpError(404, '资料不存在'); const existing = await ctx.database.get('resource_favorite', { resource_id: id, user_id: user.id }); if (existing.length) await ctx.database.remove('resource_favorite', { id: existing[0].id }); else await ctx.database.create('resource_favorite', { resource_id: id, user_id: user.id, created_at: new Date() }); send(res, { favorite: !existing.length }) }))
  ctx.server.post('/api/resources/categories', route(async (req, res) => { const admin = await requireAdmin(ctx, req); const body = await parseBody<any>(req, z.object({ name: z.string().max(100).required(), course_id: z.number().default(0) })); const name = body.name.trim(); if (!name) throw new HttpError(400, '分类名称不能为空'); const row = await ctx.database.create('resource_category', { name, course_id: body.course_id || null, created_at: new Date() }); send(res, row, 201) }))
  ctx.server.post('/api/resources', route(async (req, res) => {
    const admin = await requireAdmin(ctx, req); const form = await req.formData(); const file = form.get('file')
    if (!(file instanceof File)) throw new HttpError(400, '缺少资料文件')
    const title = String(form.get('title') || file.name).trim(); const description = String(form.get('description') || '')
    const courseId = Number(form.get('course_id') || 0) || null; const categoryId = Number(form.get('category_id') || 0) || null; const extension = path.extname(file.name).toLowerCase()
    if (!title) throw new HttpError(400, '资料标题不能为空')
    if (!EXTENSIONS.has(extension) || (file.type && !ALLOWED.has(file.type))) throw new HttpError(415, '仅支持 PDF、TXT、Markdown 或 DOCX')
    const maxBytes = config.upload.maxMb * 1024 * 1024; if (file.size > maxBytes) throw new HttpError(413, `文件过大，最大支持 ${config.upload.maxMb}MB`)
    if (courseId && !(await ctx.database.get('course', { id: courseId, user_id: admin.id })).length) throw new HttpError(400, '关联课程不存在或不属于当前管理员')
    if (categoryId && !(await ctx.database.get('resource_category', { id: categoryId })).length) throw new HttpError(400, '资料分类不存在')
    const buffer = Buffer.from(await file.arrayBuffer())
    if (extension === '.pdf' && buffer.subarray(0, 5).toString() !== '%PDF-') throw new HttpError(415, 'PDF 文件头校验失败')
    if (extension === '.docx' && !(buffer[0] === 0x50 && buffer[1] === 0x4b && buffer[2] === 0x03 && buffer[3] === 0x04)) throw new HttpError(415, 'DOCX 文件头校验失败')
    if (['.txt', '.md'].includes(extension) && buffer.subarray(0, Math.min(buffer.length, 4096)).includes(0)) throw new HttpError(415, '文本文件内容无效')
    await mkdir(RESOURCE_DIR, { recursive: true }); const storageKey = `${crypto.randomUUID()}${extension}`; await writeFile(path.join(RESOURCE_DIR, storageKey), buffer)
    const row = await ctx.database.create('resource', { course_id: courseId, category_id: categoryId, uploader_id: admin.id, title, description, original_name: safeName(file.name), storage_key: storageKey, mime_type: file.type || 'application/octet-stream', size_bytes: file.size, created_at: new Date(), updated_at: new Date() })
    send(res, serialize(row), 201)
  }))
  ctx.server.delete('/api/resources/:id', route<{ id: string }>(async (req, res) => { await requireAdmin(ctx, req); const id = Number(req.params.id); const row = (await ctx.database.get('resource', { id }))[0]; if (!row) throw new HttpError(404, '资料不存在'); await unlink(path.join(RESOURCE_DIR, row.storage_key)).catch(() => undefined); await ctx.database.remove('resource_favorite', { resource_id: id }); await ctx.database.remove('resource', { id }); send(res, { ok: true }) }))
}
apply.inject = ['server', 'database', 'auth']
