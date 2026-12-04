/**
 * 文件上传解析 API（输入处理步骤① → 步骤②）
 * POST /api/chat/upload：multipart 上传文件（字段名 file，限 PDF/TXT/MD）
 * → 解析为文本 → 意图识别（生成待办 / 存入知识库 / 普通聊天）
 */
import { Context } from 'cordis'
import { HttpError, route, requireUser, send } from '../utils/http'
import { config } from '../config'
import { isSupportedFile, parseFileToText } from '../services/fileParser'
import { describeLlmError } from '../services/agent'

export function apply(ctx: Context) {
  ctx.server.post('/api/chat/upload', route(async (req, res) => {
    const user = await requireUser(ctx, req)

    const form = await req.formData()
    const file = form.get('file')
    if (!(file instanceof File)) {
      throw new HttpError(400, '缺少上传文件（字段名 file）')
    }

    const maxBytes = config.upload.maxMb * 1024 * 1024
    if (file.size > maxBytes) {
      throw new HttpError(413, `文件过大，最大支持 ${config.upload.maxMb}MB`)
    }
    if (!isSupportedFile(file.name)) {
      throw new HttpError(415, '不支持的文件类型，请上传 PDF / TXT / Markdown 文件')
    }
    const expectedMime: Record<string, string[]> = {
      '.pdf': ['application/pdf'],
      '.txt': ['text/plain'],
      '.md': ['text/markdown', 'text/plain'],
    }
    const extension = file.name.slice(file.name.lastIndexOf('.')).toLowerCase()
    if (file.type && !expectedMime[extension]?.includes(file.type)) {
      throw new HttpError(415, '文件扩展名与 MIME 类型不匹配')
    }

    const buffer = Buffer.from(await file.arrayBuffer())
    if (extension === '.pdf' && buffer.subarray(0, 5).toString() !== '%PDF-') throw new HttpError(415, 'PDF 文件头校验失败')
    if (extension === '.txt' || extension === '.md') {
      const textProbe = buffer.subarray(0, Math.min(buffer.length, 4096)).toString('utf8')
      if (textProbe.includes('\u0000')) throw new HttpError(415, '文本文件内容无效')
    }
    let parsed
    let timeout: ReturnType<typeof setTimeout> | undefined
    try {
      parsed = await Promise.race([
        parseFileToText(file.name, buffer),
        new Promise<never>((_, reject) => { timeout = setTimeout(() => reject(new Error('文件解析超时')), 30_000) }),
      ])
    } catch (error) {
      ctx.logger('upload').warn(`文件解析失败: ${String(error)}`)
      throw new HttpError(422, error instanceof Error ? error.message : '文件解析失败')
    } finally {
      if (timeout) clearTimeout(timeout)
    }
    if (!parsed.text.trim()) {
      throw new HttpError(422, '未能从文件中提取到文字内容（扫描版 PDF 暂不支持，请上传文字版 PDF 或 TXT）')
    }
    if (!parsed.text.trim()) {
      throw new HttpError(422, '未能从文件中提取到文字内容（扫描版 PDF 暂不支持，请上传文字版 PDF 或 TXT）')
    }

    // 步骤②：意图识别 + 落库（todo / notification tool）
    try {
      const result = await ctx.agent.processIncoming(
        `【文件名】${parsed.filename}\n【文件内容】\n${parsed.text}`,
        {
          userId: user.id,
          inputKind: 'document',
          tools: ctx.tool.list(),
        },
      )
      send(res, {
        filename: parsed.filename,
        reply: result.reply,
        created_todos: result.createdTodos,
        saved_knowledge: result.savedKnowledge,
        sources: result.sources,
      })
    } catch (error) {
      ctx.logger('upload').warn(`意图识别失败: ${describeLlmError(error)}`)
      throw new HttpError(502, 'AI 服务暂时不可用，请稍后再试')
    }
  }))
}

apply.inject = ['server', 'database', 'auth', 'agent', 'tool']
