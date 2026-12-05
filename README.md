# 高校智能学习工作台

基于 Vue 3、TypeScript、Vite、Cordis 和 Minato 的高校学习管理系统。项目以原 UniFlow 的课程、作业、待办、通知和文件解析能力为基础，首期打通统一任务、AI 候选计划、学生确认和学习日程。

## 核心链路

```text
课程 / 平台作业 / 手动任务 / 文件导入
                    ↓
                统一任务
                    ↓
              AI 候选学习计划
                    ↓
                学生确认或修改
                    ↓
                学习日程
                    ↓
                辅助重规划
```

## 页面

- `/`：重定向到学习工作台
- `/learning`：学习工作台总览、近期学习日程和计划历史
- `/plans`：AI 学习规划、候选计划确认、计划历史和取消
- `/schedule`：学习日程
- `/tasks`：统一任务列表
- `/courses`：课程和周课表
- `/notifications`：校园通知
- `/resources`：学习资料搜索、分类、收藏和下载
- `/admin/resources`：管理员资料上传、分类和删除
- `/profile`：个人中心

通知、聊天、待办和作业的部分能力仍由后端路由/API 提供；它们目前没有单独的前端页面路由。


## 技术结构

```text
backend/src/
├── models/       task、study_plan、study_session、schedule_event 等数据模型
├── routes/       auth、task、plan、course、assignment、todo、notification、chat、upload
├── services/     DeepSeek Agent、Planner、课程爬虫、通知同步、文件解析、RAG
├── skills/       单日安排、本周计划、截止优先级
└── smoke.ts      内存数据库端到端冒烟测试

frontend/src/
├── views/        学习工作台、任务、计划、课程、作业、通知、聊天和个人中心
├── api/          Axios API 封装
└── router/       登录守卫和页面路由
```

## 环境要求

- Node.js 22.12+
- MySQL 8.x，或项目内置开发数据库
- DeepSeek API Key

## 启动

```powershell
Copy-Item .env.example .env
cd backend
npm install
npm run start:dev
```

另开终端启动前端：

```powershell
cd frontend
npm install
npm run dev -- --host 127.0.0.1
```

浏览器访问 `http://127.0.0.1:5173/`，后端健康检查为 `http://127.0.0.1:8000/health`。

## DeepSeek API

对话 Agent 使用 DeepSeek 的 OpenAI 兼容接口：

```env
DEEPSEEK_API_KEY=你的 DeepSeek API Key
LLM_BASE_URL=https://api.deepseek.com
LLM_MODEL=deepseek-chat
```

`LLM_BASE_URL` 可用于本地代理或测试网关。RAG 向量服务与对话模型分离，由 `EMBEDDING_*` 变量单独配置。

## 主要接口

```text
GET  /api/tasks
POST /api/tasks
PUT  /api/tasks/:task_id
POST /api/tasks/:task_id/complete
POST /api/plans/preview
POST /api/plans
GET  /api/plans
GET  /api/plans/:id
POST /api/plans/:id/confirm
POST /api/plans/:id/cancel
POST /api/plans/:id/replan
PUT  /api/plans/:id/sessions/:sessionId/lock
GET  /api/learning/schedule
GET  /api/courses
GET  /api/courses/today
GET  /api/courses/week
GET  /api/assignments
GET  /api/todos
POST /api/chat
POST /api/chat/upload
GET  /api/resources
GET  /api/resources/categories
GET  /api/resources/:id/download
POST /api/resources/:id/favorite
POST /api/resources                 # 管理员 multipart 上传
DELETE /api/resources/:id           # 管理员删除
```

服务端负责任务归属、计划时间段、课程冲突、截止时间和确认幂等校验；模型输出不能直接写入正式日程。

## 安全配置

生产环境必须设置至少 32 个字符的随机 `SECRET_KEY`，并配置前端来源白名单：

```env
SECRET_KEY=随机生成的长密钥
CORS_ORIGINS=http://127.0.0.1:5173,http://localhost:5173
```

上传接口限制文件类型和大小。个人中心可按当前 UniFlow 用户保存学习通、数你最灵账号；暂存于当前浏览器的 localStorage，账号密码为明文，清除浏览器数据后丢失，也不会自动跨设备同步。相同浏览器环境中的脚本或设备使用者可能读取，请勿在公共设备保存，可随时在个人中心删除。

任务页刷新作业时，有已保存账号则刷新已配置平台；没有账号则提示选择平台并输入，临时输入不会自动保存。后端仅在刷新请求期间使用凭据，不将其写入数据库、日志或模型提示词。学习通明确返回“待批阅”时，任务按已完成计数，显示为“待批阅”，可通过“显示已完成 / 待批阅任务”查看。未手动修改的任务随采集状态同步；已手动修改的任务保留编辑，但平台已确认的待批阅仍按已完成处理。

## 雨课堂试卷记录

雨课堂入口使用同一台机器上的 CampusMemory 本地登录状态，只供单用户本机部署使用。先在 `.env` 中设置 `UNIFLOW_YUKETANG_OWNER_STUDENT_ID` 为允许读取的 UniFlow 学号；若 CampusMemory 不在项目同级目录，还需设置 `UNIFLOW_CAMPUS_MEMORY_DIR` 为其绝对路径。安装 CampusMemory 依赖并重启 UniFlow 后端后，在个人中心的作业平台账号区域点击“登录雨课堂”，在本机打开的浏览器完成登录，再点击“检查登录状态”。获准用户可在任务页使用“刷新作业”同时读取雨课堂和已配置的其他平台。雨课堂记录只在当前页面展示，离开页面后需重新刷新。后端重启后状态显示未确认，可直接读取试卷验证已有会话，或重新登录。

此入口只读展示学习日志中的试卷，包含历史练习和测试。平台提供截止时间时按北京时间显示，缺失时显示未知。提交状态仍为未知，记录不写入任务或提醒。课程读取失败时会提示结果不完整。采集器使用本机浏览器配置，不能作为多用户部署的身份隔离方案；登录 Cookie 可能明文存储在本机，请保护相应目录。

## 验证

```powershell
npm --prefix backend run typecheck
npm --prefix backend run test:planner
npm --prefix backend run smoke
npm --prefix frontend run build
```

阶段目标见 [高校智能学习工作台开发交接文档.md](高校智能学习工作台开发交接文档.md)；当前实现变更见 [CHANGELOG.md](CHANGELOG.md)。
