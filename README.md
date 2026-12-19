# 电研工作台

面向电力系统科研人员的单用户私有工作台。项目、论文成果、参考文献、专利、成长计划、任务和晋升证据使用同一个 SQLite 数据库，并支持私有附件、BibTeX 文献导入及完整备份。

## 功能

- 行动优先的科研总览：逾期、近期节点、项目风险、科研管线与晋升缺口。
- 项目、论文成果、参考文献、专利和成长记录的完整增删改查、筛选、归档与详情页。
- 跨模块任务、里程碑、附件和研究成果关联。
- 科研探索树：围绕论文题目构建可递归分叉的探索树（`/explore`），记录并行步骤、实验方案、测试结论与可行性评级，支持大图预览、跨分支关联与导出大纲。
- 科研过程链：研究问题 → 假设 → 实验 → Run → Finding → Artifact，并可与项目、论文、专利互相关联。
- 统一版本历史：记录和任务更新前自动保存 Revision，区分网页用户与 MCP/AI 修改。
- 晋升指标按评审周期日期过滤，并支持显式证据关联。
- 可配置晋升周期、自动计数指标、必达项和加权完成度。
- 独立文献库：BibTeX 预览、重复识别、跳过或合并导入，不与个人论文成果混计。
- 单管理员安全会话、登录限速、CSRF/来源校验和强制初始密码修改。
- 版本化 ZIP 备份，包含数据、附件、清单与 SHA-256 校验值。

## 本地开发

需要 Node.js 22。

```powershell
Copy-Item .env.example .env.local
```

将 `.env.local` 中的路径改为本机路径，例如：

```dotenv
DATABASE_PATH=./data/workbench.db
UPLOAD_DIR=./data/uploads
EXPORT_DIR=./data/exports
ADMIN_EMAIL=you@example.com
ADMIN_INITIAL_PASSWORD=至少十二位的随机初始密码
COOKIE_SECURE=false
TRUSTED_ORIGIN=http://localhost:3000
```

随后运行：

```powershell
npm install
npm run dev
```

首次访问前，应用会自动执行版本化迁移，并使用环境变量创建唯一管理员。首次登录后应立即在“系统设置”中修改密码，然后从环境文件删除 `ADMIN_INITIAL_PASSWORD`。

## Docker 部署

1. 复制 `.env.example` 为 `.env`，设置真实邮箱、随机初始密码及公网 `TRUSTED_ORIGIN`。
2. 保持容器内数据路径为 `/data/...`。
3. 构建并启动：

```bash
docker compose up -d --build
docker compose ps
curl http://127.0.0.1:3100/api/health
```

服务仅监听 VPS 的 `127.0.0.1:3100`。请使用现有 Nginx 或 Caddy 将独立子域名反向代理到该端口，并启用 HTTPS。

## Nginx 示例

```nginx
server {
    listen 443 ssl http2;
    server_name research.example.com;

    client_max_body_size 110m;
    proxy_read_timeout 120s;

    location / {
        proxy_pass http://127.0.0.1:3100;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto https;
    }
}
```

## Caddy 示例

```caddy
research.example.com {
    request_body {
        max_size 110MB
    }
    reverse_proxy 127.0.0.1:3100
}
```

## 备份与恢复

- 在“系统设置 → 数据备份”下载完整 ZIP。
- ZIP 内含 `data.json`、`manifest.json` 和 `attachments/`，清单记录每个文件的 SHA-256。
- 网页恢复只允许在业务表为空的新实例中执行。迁移到新服务器时，先启动空实例并创建管理员，再上传备份。
- `data/` 是唯一必须持久化的目录；仍建议在 VPS 层面对该目录做定期快照。

## 升级

1. 先从网页下载完整备份，并对 `data/` 创建服务器快照。
2. 拉取新版本并执行 `docker compose up -d --build`。
3. 应用首次连接数据库时按顺序应用未执行的迁移。
4. 检查 `/api/health`、登录、首页统计和附件下载。

已执行的 `drizzle/*.sql` 文件不可修改；表结构变化必须追加新的迁移。

## 验证

```bash
npm run typecheck
npm test
npm run build
```

示例数据不会自动写入。如需在非生产环境测试：

```bash
ALLOW_SAMPLE_DATA=true npm run db:seed
```

所有示例记录均带有“示例”字样，不代表真实科研成果。

## 数据模型说明

- “论文成果”仅用于记录本人参与的论文产出及投稿/发表状态。
- “文献库”用于管理外部参考文献、阅读状态、摘要与笔记；BibTeX 默认导入到这里。
- 从旧版本升级时不会自动移动既有 `papers` 数据，因为程序无法可靠判断历史记录属于个人成果还是外部文献；如旧库曾把参考文献导入“论文管理”，升级后应人工复核并迁移这些记录。

## Remote MCP

Research Workbench exposes a remote MCP endpoint at `/mcp` for trusted AI clients such as Codex.

Research Workbench supports two authentication paths on the same `/mcp` endpoint:

- **Codex / trusted local clients**: static `MCP_ACCESS_TOKEN`.
- **ChatGPT Web**: OAuth 2.1 Authorization Code + PKCE (S256), with rotating refresh tokens.

Set both the static token and the public HTTPS origin:

```dotenv
MCP_ACCESS_TOKEN=use-a-random-secret-with-at-least-32-characters
MCP_PUBLIC_ORIGIN=https://research.example.com
```

`MCP_PUBLIC_ORIGIN` must be the public HTTPS origin only (no path). If omitted, the server falls back to `TRUSTED_ORIGIN`.

OAuth discovery endpoints:

```text
GET /.well-known/oauth-protected-resource
GET /.well-known/oauth-authorization-server
GET /oauth/authorize
POST /oauth/token
```

The OAuth implementation supports ChatGPT Client ID Metadata Documents (CIMD), RFC 9207 issuer identification, PKCE S256, the MCP `resource` parameter, 1-hour access tokens, and rotating 30-day refresh tokens. OAuth token hashes are stored in SQLite and are intentionally excluded from Workbench ZIP backups.

Static-token clients continue to send:

```http
Authorization: Bearer <MCP_ACCESS_TOKEN>
```

MCP 3.1 exposes Research OS workflow tools while keeping the earlier record/task tools backward compatible:

**Read / context**
- `search_workspace` — search records, tasks, Inbox items and weekly reviews.
- `search_records` — backward-compatible alias of `search_workspace`.
- `list_records` (supports `archived` filter) / `get_record` / `get_dashboard`
- `get_focus` — today's overdue/active work, next-seven-day tasks, Inbox and stale projects.
- `list_tasks` (supports `archived` filter) / `list_inbox`
- `get_weekly_review` — current weekly review summary and saved notes.
- `get_research_context` — one project's full Question → Hypothesis → Experiment → Run → Finding → Artifact context plus tasks and linked outputs.
- `list_topics` / `get_topic_tree` / `get_step_context` — read paper exploration topics, tree topologies (compact overview by default), and full step ancestry/sibling/rejected-lesson context.
- `lookup_literature` — look up paper metadata by DOI (Crossref) or arXiv ID with library duplicate checks.
- `list_promotions` — inspect promotion cycles, metric progress, required gaps, and auto/manual evidence links.

**Write / workflow**
- `capture_item` — quick capture to Inbox, task, Research Question, Finding or Literature.
- `process_inbox_item` — organize an Inbox item into the formal workflow.
- `save_weekly_review` — create/update the current or specified weekly review.
- `create_record` / `update_record` / `archive_record`
- `create_task` / `update_task` / `archive_task`
- `link_records` / `link_promotion_evidence`
- `create_topic` / `update_topic` / `archive_topic` / `add_child_steps` / `update_step` / `record_step_result` — create paper exploration topics, spawn parallel child steps, and write back test results with feasibility ratings.
- `upload_attachment` — upload a base64 / data-URI image, PDF, CSV, or archive to a step, topic, record, or task (size capped by `MCP_MAX_UPLOAD_MB`, default `15` MB).

**Delete** (requires `workbench.delete`, independent of `workbench.write`; marked with `destructiveHint: true` for client confirmation and recorded as `MCP 删除...` in activity logs; static `MCP_ACCESS_TOKEN` grants `workbench.read`, `workbench.write`, and `workbench.delete`)
- `delete_record` — permanently delete one research record and cascade-clean its child tasks, attachments, links, tags, revisions, and search index.
- `delete_topic` / `delete_step` — permanently delete a paper exploration topic or a step (optionally cascading its subtree).
- `delete_task` / `delete_link` / `delete_inbox_item` / `delete_attachment` / `delete_weekly_review` / `delete_promotion_evidence`
- `bulk_delete_records` / `bulk_delete_tasks` — atomically delete up to 100 records or tasks.

**Bulk**

- `bulk_create_records` / `bulk_update_records` / `bulk_delete_records`
- `bulk_create_tasks` / `bulk_update_tasks` / `bulk_delete_tasks`
- `preview_bulk_operation` / `execute_bulk_operation` (requires `workbench.write` for `create_records`, `update_records`, `create_tasks`, `update_tasks`, and `workbench.delete` for `delete_records`, `delete_tasks`)

Backup restore, password management, and system administration operations remain intentionally not exposed.

### Codex

On the computer running Codex, store the same token in an environment variable instead of writing the secret directly into Codex configuration.

PowerShell:

```powershell
$env:RESEARCH_WORKBENCH_MCP_TOKEN="your-secret-token"
codex mcp add research-workbench --url https://research.example.com/mcp
codex mcp list
```

Then add the bearer-token environment variable to `~/.codex/config.toml`:

```toml
[mcp_servers.research_workbench]
url = "https://research.example.com/mcp"
bearer_token_env_var = "RESEARCH_WORKBENCH_MCP_TOKEN"
```

Keep `/mcp` behind the same HTTPS reverse proxy as the main application. No inbound port needs to be opened on the computer running Codex.

### ChatGPT Web

After deploying the OAuth-enabled version, create a custom MCP app in ChatGPT developer mode:

1. Open **Settings / Workspace Settings → Apps → Create**.
2. Set the MCP endpoint to `https://research.example.com/mcp`.
3. Choose **OAuth** authentication.
4. Click **Scan Tools**.
5. ChatGPT opens the Workbench login page. Sign in with the existing Workbench administrator account.
6. Review the requested `workbench.read` / `workbench.write` / `workbench.delete` permissions and click **允许连接** (existing ChatGPT OAuth connections need to re-authorize to obtain `workbench.delete`).
7. After the OAuth redirect finishes, wait for tool scanning to complete and create/enable the app.

The server validates ChatGPT's CIMD metadata and callback URI. With issuer identification enabled, ChatGPT can use the stable client ID `https://chatgpt.com/oauth/client.json` and stable callback `https://chatgpt.com/connector_platform_oauth_redirect`.

The MCP also exposes `get_profile`, marked as the authenticated OpenAI profile tool, so ChatGPT can consistently label this connected Workbench account.



## 科研过程数据模型

```text
Project
├─ Research Question
├─ Hypothesis
├─ Experiment
│  └─ Experiment Run
├─ Finding
└─ Artifact
```

- **Research Question**：需要回答的科学/工程问题及成功判据。
- **Hypothesis**：可被验证或否定的机理判断与预测。
- **Experiment**：实验设计、平台、变量与方法。
- **Experiment Run**：一次具体运行，保存参数、结果摘要和误差。
- **Finding**：从分析或实验中得到的、可复用的结论。
- **Artifact**：MATLAB、PSCAD、数据集、图、文档、GitHub 仓库或外部文件路径。对于大文件，优先使用路径/仓库/URL 引用，而不是全部上传进容器。

备份 schema v4 会包含科研过程、论文探索树（`research_topics` / `research_steps`）、版本历史、晋升证据、Inbox 与周复盘数据。恢复逻辑仍兼容旧的 v1/v2/v3 完整备份。


## GHCR 镜像发布与 1Panel 部署

仓库包含 `.github/workflows/publish-ghcr.yml`。每次 `main` 分支更新后，GitHub Actions 会自动构建并发布 Docker 镜像：

```text
ghcr.io/qianxuzoz/research-workbench:latest
ghcr.io/qianxuzoz/research-workbench:main
ghcr.io/qianxuzoz/research-workbench:sha-<commit>
```

推送 `v1.2.3` 这类 Git tag 时，还会生成：

```text
ghcr.io/qianxuzoz/research-workbench:1.2.3
ghcr.io/qianxuzoz/research-workbench:1.2
```

### 首次发布

第一次成功运行 **Publish GHCR Image** 后，到 GitHub 个人主页的 **Packages** 中打开 `research-workbench` 容器包。

如果希望 1Panel 无需登录 GHCR 就能拉取镜像，请在 Package settings 中把包的可见性设置为 **Public**。如果保持 Private，则需要先在服务器上使用有 `read:packages` 权限的 GitHub Token 执行 `docker login ghcr.io`。

### 1Panel

在 **容器 → 编排 → 创建 → 编辑** 中，可以直接使用仓库里的 `docker-compose.ghcr.yml`，或粘贴：

```yaml
services:
  workbench:
    image: ghcr.io/qianxuzoz/research-workbench:latest
    container_name: research-workbench
    restart: unless-stopped

    ports:
      - "127.0.0.1:3100:3000"

    environment:
      DATABASE_PATH: /data/workbench.db
      UPLOAD_DIR: /data/uploads
      EXPORT_DIR: /data/exports
      ADMIN_EMAIL: researcher@example.com
      ADMIN_INITIAL_PASSWORD: "replace-with-a-long-random-password"
      SESSION_TTL_HOURS: "12"
      APP_TIMEZONE: Asia/Hong_Kong
      MAX_UPLOAD_MB: "100"
      COOKIE_SECURE: "true"
      TRUSTED_ORIGIN: "https://research.example.com"
      MCP_ACCESS_TOKEN: "replace-with-at-least-32-random-characters"
      MCP_PUBLIC_ORIGIN: "https://research.example.com"

    volumes:
      - ./data:/data

    security_opt:
      - no-new-privileges:true
```

把邮箱、初始密码、域名和 MCP Token 改成真实值后创建编排。

如果暂时只通过 `http://服务器IP:3100` 访问，应临时设置：

```yaml
COOKIE_SECURE: "false"
TRUSTED_ORIGIN: "http://服务器IP:3100"
```

### 更新

`main` 发布新镜像后，在服务器执行：

```bash
docker compose -f docker-compose.ghcr.yml pull
docker compose -f docker-compose.ghcr.yml up -d
```

在 1Panel 中也可以对该编排执行“拉取镜像 / 重建”。

`./data:/data` 保存数据库、附件和导出文件，因此重新创建容器不会删除工作台数据。

### 回滚

每次构建都会保留提交标签，例如：

```text
ghcr.io/qianxuzoz/research-workbench:sha-8a0212f
```

需要回滚时，把 Compose 中的 `image:` 从 `:latest` 改成目标 `sha-...` 标签并重新创建容器即可。
