# share.ohtoai.top

一个基于 **Cloudflare Workers + R2 + D1** 的 serverless 个人文件发布站。

游客无需登录即可浏览、预览和下载文件；管理员通过 **Cloudflare Access 或管理密码**进入 `/admin`，上传文件并为每个文件夹设置公开、密码或私密可见性。

![文件库首页](docs/home.png)

## 功能

- **游客免登录**：公开文件夹和文件直接浏览、预览、下载。
- **管理端双登录**：支持 Cloudflare Access 与 Worker 自校验的管理密码。密码登录不访问 `cloudflareaccess.com`，国内网络下更稳定；两种方式可以同时写入配置，按需切换。
- **目录级可见性**：
  - 继承：跟随上级文件夹。
  - 公开：所有访客可见。
  - 密码：列表中显示锁标，输入密码后访问。
  - 私密：不出现在公开列表，直接访问返回 404。
- **文件夹密码**：PBKDF2 哈希存储；解锁后签发 12 小时 HttpOnly 授权 Cookie；带 IP 级别的尝试频率限制。
- **分级管理后台**：文件夹树、拖拽上传、新建文件夹、改名、移动到其他文件夹、删除、站点设置。
- **大文件上传**：≤ 16 MiB 单请求直传，更大的文件自动走 R2 multipart 分片上传（进度队列、取消与重试）。
- **在线预览**：图片、视频、音频、PDF、纯文本 / Markdown 源码。
- **Range 下载**：视频和音频可以拖动进度条，支持 `206 Partial Content`。
- **文件自动重名**：同名文件自动变成 `name (1).ext`。
- **下载量统计**：只统计主动点击的完整下载（不含预览、HEAD、Range 分段和管理员下载）；后台显示单个文件下载量和总下载量。
- **站点信息可配置**：站点名称、描述和页脚附加文字在后台修改。
- **明暗主题 / 响应式布局**：桌面与手机均可使用。
- **安全默认值**：R2 桶保持私有，所有文件访问都经过 Worker 鉴权；管理端由 Access JWT 或密码登录 Cookie 校验。

## 设计参考

实现前参考了这些成熟产品的目录与权限模型：

| 产品 | 借鉴点 |
| --- | --- |
| [Cloudreve](https://docs.cloudreve.org/zh/) | 分享 / 密码 / 过期时间的心智模型，清爽的文件浏览体验 |
| [Alist](https://alistgo.com/) | 路径级元信息：密码、隐藏、说明文字的覆盖式设置 |
| [Filebrowser](https://github.com/filebrowser/filebrowser) | 单管理员文件管理后台、分享链接与访问密码 |
| [Davflare](https://github.com/fanchenggang/Davflare) | R2 网盘、分片上传、公开分享页的产品化细节 |
| [FlareDrive-R2](https://github.com/willow-god/FlareDrive-R2) | Workers + R2 + 前端静态资源的部署组合 |

最终采用了 **Alist 式的「路径元信息 + 继承」** 作为可见性模型，并用 **Access 保护管理端** 替代自建账号体系。

![管理后台](docs/admin.png)

## 技术架构

```text
浏览器
  ├─ 公开页面 / 文件预览 / Range 下载
  └─ /admin（Cloudflare Access 保护）
        │
        ▼
Cloudflare Worker（Hono）
  ├─ 管理身份：Access JWT（JWKS）或密码登录 Cookie（HMAC 签名）
  ├─ 可见性 / 密码 / 签名授权 Cookie
  ├─ 统一下载代理（鉴权后才读取 R2）
  ├─ 单文件直传 + R2 multipart 上传
  └─ 管理 API
        │
        ├── D1：文件夹、文件元数据、设置、限流
        └── R2：文件内容（私有桶，对象 key 为 files/<uuid>）
```

- **D1** 保存目录树、文件元数据、可见性、密码哈希和站点配置。
- **R2** 只保存文件内容；对象 key 与用户可见文件名解耦，改名/移动不会复制对象。
- **Workers Static Assets** 提供 React 单页应用；`/api/*` 交给 Worker。
- 下载始终经过 Worker，因此私密/密码目录无法通过公开 R2 URL 绕过。

## 可见性模型

| 设置 | 公开列表 | 直接访问 | 说明 |
| --- | --- | --- | --- |
| 继承 | 跟随父级 | 跟随父级 | 默认值 |
| 公开 | 显示 | 可访问 | 任何访客 |
| 密码 | 显示锁标 | 先解锁 | 目录名可见，内容不可见 |
| 私密 | 隐藏 | 404 | 仅管理员 |

规则：

- 访问一个节点时，会从根目录向下检查所有上级限制。
- 上级是私密或密码时，子目录不能绕过；密码解锁授权只对对应目录及其子树生效。
- 文件没有独立可见性，始终继承所在文件夹。
- 管理员（Access 身份或密码登录）可以访问全部内容，公开页会显示「管理员预览模式」。

## 本地开发

要求 Node.js `^20.19.0` 或 `>= 22.12.0`。

```bash
npm install
# 国内网络下如果安装卡住，可改用：
# npm install --registry=https://registry.npmmirror.com

# 本地环境变量（仓库里的 .dev.vars 已被 gitignore）
cp .dev.vars.example .dev.vars
# 生成 SESSION_SECRET 后填进去；示例文件中已包含 DEV_MODE=true：
openssl rand -base64 32

# 初始化本地 D1
npm run db:migrate:local

# 同时启动 Worker（8797）与 Vite（5173）
npm run dev
```

打开 Vite 打印的地址，管理后台是 `/admin`。

本地默认由 `DEV_MODE=true` 直接进入管理后台。如果想验证密码登录页面，把 `.dev.vars` 中的 `DEV_MODE` 删除或改为 `false`，并设置 `ADMIN_PASSWORD`；此时 `/admin` 会显示密码登录表单。

### 本地管理身份

`wrangler dev` 没有 Cloudflare Access，Worker 只有在以下两个条件同时满足时才会进入开发管理模式：

1. `.dev.vars` 中设置了 `DEV_MODE=true`（`.dev.vars.example` 已包含）；
2. 请求没有 `CF-Ray`（即不经过 Cloudflare 边缘）。

- 生产请求一定带有 `CF-Ray`，且不应配置 `DEV_MODE`，因此不会启用本地绕过。
- 生产环境既没有配置 Access、也没有设置 `ADMIN_PASSWORD` 时，管理 API 会 **fail closed**（503），不会开放匿名管理。
- 密码登录同样只接受 Worker 校验通过的 Cookie；`DEV_MODE` 不会让密码登录绕过校验。
- 不要把 `wrangler dev --remote` 或 `workers.dev` 地址当作生产管理入口。

### 冒烟测试

先启动 Worker（`npm run dev` 或 `npm run dev:api`），再执行：

```bash
npm run smoke
```

脚本会覆盖：

- 创建公开 / 密码 / 私密文件夹
- 公开列表隐藏与锁定状态
- 16 MiB 以下直传和 17 MiB multipart 上传
- 完整下载、HTTP Range（206）、HEAD
- 密码错误、正确解锁、签名 Cookie 授权
- 可选：`SMOKE_ADMIN_PASSWORD` 与 Worker 的 `ADMIN_PASSWORD` 一致时，验证管理密码登录与退出
- 文件对文件夹密码/私密规则的继承
- 私密子目录不计入公开项目数
- 改名、文件/文件夹移动、循环移动拒绝、下载量统计口径、跨站请求拒绝与递归清理

测试数据会自动删除。

### 构建与类型检查

```bash
npm run typecheck
npm run build
```

## 部署到 Cloudflare

### 1. 创建资源

```bash
npx wrangler login
npx wrangler d1 create share-ohtoai-db
npx wrangler r2 bucket create share-ohtoai-files
```

把 D1 创建结果里的 `database_id` 填入 [wrangler.jsonc](wrangler.jsonc)：

```jsonc
"database_id": "替换成你的 D1 database_id"
```

配置文件里已经声明了自定义域名 `share.ohtoai.top`。如果部署到其他域名，请同步修改 `routes[0].pattern` 和 Access 应用域名；如果域名不在当前 Cloudflare 账号中，请在 Dashboard 里手动绑定 Custom Domain 并调整 route。

### 2. 配置 Worker Secrets

```bash
openssl rand -base64 32
npx wrangler secret put SESSION_SECRET

npx wrangler secret put ACCESS_TEAM_DOMAIN
# 例如 your-team.cloudflareaccess.com（也可写完整 https:// 地址）

npx wrangler secret put ACCESS_AUD
# Access 应用的 Application Audience (AUD) Tag

# 可选：管理密码登录（不依赖 Cloudflare Access）
npx wrangler secret put ADMIN_PASSWORD
# 建议使用 12 位以上的强密码
```

`SESSION_SECRET` 用于签名文件夹授权 Cookie、管理登录 Cookie 和上传凭证，至少 16 个字符。更换后，已解锁的访问授权、管理登录和未完成的上传凭证会失效；文件夹密码哈希不受影响。

`ADMIN_PASSWORD` 可选。设置后 `/admin` 会显示密码登录表单，由 Worker 自己校验密码并签发 HttpOnly Cookie，**不需要访问 `cloudflareaccess.com`**。修改 `ADMIN_PASSWORD` 后，旧的密码登录 Cookie 会立即失效。

两种管理登录方式可以同时配置，但要注意 **Cloudflare Access 在边缘先拦截请求**：

- 想用密码登录：不要给 `/admin`、`/api/admin` 创建 Access 应用（已有的话删除或停用）。只保留 `ACCESS_TEAM_DOMAIN` / `ACCESS_AUD` secrets 不会阻止密码登录。
- 想用 Access：按第 3 步配置；此时未登录的浏览器会被 Access 重定向，密码登录表单无法直接打开。
- 想按国内 / 国外网络切换：在 Access 应用启用或停用之间切换即可，无需改代码；密码登录与 Access 配置互不覆盖。

### 3. 配置 Cloudflare Access（可选）

> 只使用 `ADMIN_PASSWORD` 密码登录时，可以跳过本节。启用 Access 后，浏览器必须先通过 `cloudflareaccess.com` 登录，国内网络可能无法打开；这时可以停用该 Access 应用，改走密码登录。

> **不要使用 Workers & Pages → Worker → Access → “Protect this Worker behind Access”**。
> 这个新的一键流程会保护整个 Worker（包括 `/`、`/f/*`、`/v/*` 等公开页面），没有按路径排除的选项，会导致游客也被要求登录。必须使用下面的 **Self-hosted 公共主机名/路径** 应用。

在 **Zero Trust → Access controls → Applications** 新建一个 **Self-hosted** 应用：

1. 域名：`share.ohtoai.top`
2. 路径：**同时添加**
   - `/admin`
   - `/api/admin`
3. 策略：`Allow`，只加入你自己的邮箱 / 邮箱域名。
4. Session duration：例如 24 小时。
5. 保存后复制 **Application Audience (AUD) Tag**，填入 `ACCESS_AUD`。

> 如果当前控制台版本只允许一个路径，可以创建两个 Access 应用，然后把两个 AUD 用逗号分隔填入 `ACCESS_AUD`（Worker 支持多 audience 校验）：`aud-app1,aud-app2`。

Worker 会：

- 优先校验 Access 注入的 `Cf-Access-Jwt-Assertion` 请求头；
- 在只保护了 `/admin` 的情况下，回退校验 `CF_Authorization` Cookie；
- 通过 `https://<team>.cloudflareaccess.com/cdn-cgi/access/certs` 拉取 JWKS，校验 RS256 签名、`iss`、`aud` 和过期时间。

**不要**把 Access 应用覆盖到公开路径（`/`、`/f/*`、`/v/*`、`/api/site`、`/api/folders/*`、`/api/files/*`），否则游客会被要求登录。

项目已设置：

```jsonc
"workers_dev": false,
"preview_urls": false
```

避免通过 `workers.dev` 或 Preview URL 绕过 Access。

### 4. 迁移与部署

```bash
npm run db:migrate:remote
npm run deploy
```

`npm run deploy` 会先构建前端，再执行 `wrangler deploy`。

### 5. R2 生命周期（建议）

在 R2 桶的 Settings → Object lifecycle rules 添加一条：

- **Abort incomplete multipart uploads**，保留 1 天。

这样因取消或断网遗留的分片会被自动清理。R2 桶不需要开启 Public Access，也不需要配置 CORS。

## 管理后台

- **上传**：拖拽文件到页面，或点击「上传文件」。上传目标是当前选中的文件夹。
- **新建文件夹**：可选择继承 / 公开 / 密码 / 私密，密码文件夹创建时即设置密码。
- **文件夹设置**：改名、描述、可见性、更换密码。
- **移动**：文件和文件夹都可以移动到任意其他文件夹，包括根目录；不能把文件夹移动到自身或子文件夹。
- **文件操作**：公开页预览、复制链接、下载、改名/说明、移动、删除。
- **删除文件夹**：递归删除所有子项和 R2 对象，不可恢复。
- **上传队列**：显示进度、取消、失败重试；完成后自动刷新当前文件夹和统计。
- **下载量**：文件列表显示每个文件的累计下载量，侧边栏显示总下载量；管理员自己的下载不计入，下载后或切回后台时会自动刷新。
- **站点设置**：站点名称、描述、页脚文字。

## 数据与限制

- 单个文件上限 **100 GiB**。
- ≤ **16 MiB** 使用单请求直传；更大文件按 8–64 MiB 分片上传（适配 Workers 请求体限制）。
- 同名上传自动加序号；手动改名若冲突会返回 409；移动遇到同名会自动加序号。
- 移动只修改 D1 的 `parent_id`，不复制 R2 对象；文件/文件夹的公开链接（基于 ID）保持不变。
- 下载量只存累计整数，不记录 IP、时间或用户；每次有效下载增加一次 D1 写入，成本可忽略。
- 删除立即生效，没有回收站。
- 文本预览只读取前 512 KiB；Markdown 以源码形式展示。
- 当前搜索是「当前文件夹内」的客户端过滤，没有全局搜索。
- 没有多用户、WebDAV、API Key、缩略图或单文件 ACL。

### 数据库

`migrations/0001_init.sql` 创建：

- `nodes`：文件夹与文件节点、可见性、密码哈希、R2 key、大小、时间。
- `settings`：站点名称 / 描述 / 页脚。
- `rate_limits`：文件夹解锁限流。

`migrations/0002_download_count.sql` 为 `nodes` 增加 `download_count` 累计下载量字段。

### 重置本地数据

本地 D1 和 R2 模拟数据都在 `.wrangler/state` 下（已 gitignore）。清空后重新迁移：

```bash
# 停止 dev server 后
rm -rf .wrangler/state
npm run db:migrate:local
```

## 安全说明

- **R2 桶保持私有**：不使用 r2.dev 公开地址；所有文件读取都在 Worker 内完成后才返回内容。
- **Access 双重校验**：Access 在边缘拦截，Worker 再校验 JWT；生产环境未配置任何管理登录方式时管理 API 返回 503。
- **管理密码**：`ADMIN_PASSWORD` 通过 Worker secret 加密保存；校验使用 SHA-256 固定时间比较；登录限流为每 IP 10 次 / 10 分钟。
- **管理登录 Cookie**：HttpOnly、Secure（HTTPS 下）、SameSite=Lax、HMAC-SHA256 签名、7 天有效，并绑定当前密码指纹；修改 `ADMIN_PASSWORD` 或 `SESSION_SECRET` 后立即失效。
- **私密目录返回 404**：避免暴露存在性；密码目录只暴露目录名和说明。
- **密码存储**：PBKDF2-SHA256（25,000 次）+ 随机盐；解锁限流为每个文件夹每 IP 5 次 / 10 分钟，并叠加 IP 全局 20 次 / 10 分钟。
- **授权 Cookie**：HttpOnly、Secure（HTTPS 下）、SameSite=Lax、HMAC 签名、12 小时有效。
- **本地管理绕过**：必须同时满足 `DEV_MODE=true` 与无 `CF-Ray`，生产环境不受影响。
- **CSRF**：非 GET 请求检查 `Origin` / `Sec-Fetch-Site`；开发环境只放行 localhost 之间的 Vite 代理。
- **XSS / 内容嗅探**：下载强制 `X-Content-Type-Options: nosniff`；HTML、SVG、XML 等类型强制 `attachment`；站点通过 `_headers` 下发 CSP。
- **路径安全**：R2 key 使用 UUID，用户名称只存在 D1，无法构造路径穿越。
- **秘密管理**：`SESSION_SECRET`、`ADMIN_PASSWORD`、Access 配置都通过 `wrangler secret` 设置；`.dev.vars` 已 gitignore。
- **Access 会话过期**：管理页会提示重新验证；上传失败时会提示刷新并重新登录 Access。

## 常用命令

| 命令 | 作用 |
| --- | --- |
| `npm run dev` | Worker + Vite 本地开发 |
| `npm run dev:api` | 只启动 Worker（8797） |
| `npm run dev:web` | 只启动 Vite |
| `npm run db:migrate:local` | 应用本地 D1 迁移 |
| `npm run db:migrate:remote` | 应用远程 D1 迁移 |
| `npm run smoke` | 本地端到端冒烟测试 |
| `npm run typecheck` | 前端与 Worker 类型检查 |
| `npm run build` | 构建前端到 `dist/` |
| `npm run deploy` | 构建并部署 Worker |

## 目录结构

```text
.
├─ worker/
│  ├─ index.ts              # Hono 入口与安全响应头
│  ├─ routes/public.ts      # 公开浏览、解锁、下载、Range
│  ├─ routes/admin.ts       # 管理 API、上传、文件夹设置
│  └─ lib/                  # D1、R2、JWT、密码、限流、签名 Cookie
├─ src/
│  ├─ pages/                # 公开页与管理后台
│  ├─ components/           # 文件卡片、解锁面板、模态框、上传队列
│  ├─ context/              # 站点设置、Toast
│  ├─ lib/                  # API 客户端、格式化、上传客户端
│  └─ styles/               # 设计令牌、公开页、管理后台
├─ shared/types.ts          # 前后端共享类型
├─ migrations/0001_init.sql
├─ scripts/smoke.mjs
├─ wrangler.jsonc
├─ vite.config.ts
└─ docs/                    # README 截图
```

## 常见问题

**管理页显示 503 / `ACCESS_NOT_CONFIGURED`**

没有可用的管理登录方式。二选一：

- 设置 `ADMIN_PASSWORD`（并确保 `SESSION_SECRET` 已配置）；
- 按第 3 步完整设置 `ACCESS_TEAM_DOMAIN` 与 `ACCESS_AUD`。

本地开发需同时设置 `DEV_MODE=true` 且请求无 `CF-Ray` 才会自动放行。

**国内打不开 Cloudflare Access 登录页**

在 Worker 设置 `ADMIN_PASSWORD`，并删除或停用 `/admin`、`/api/admin` 的 Access 应用。`/admin` 会改为 Worker 自己校验密码，不会跳转 `cloudflareaccess.com`。两种方式可以同时保留配置，切换时只需启用或停用 Access 应用。

**设置了 ADMIN_PASSWORD，但管理页还是跳 Access 登录**

确认 `/admin`、`/api/admin` 的 Access 应用已经删除或停用。Access 在 Cloudflare 边缘拦截，早于 Worker 的密码校验；只要应用还在，浏览器就到不了密码登录页。反之，想恢复 Access 时重新启用该应用即可。

**忘记管理密码 / 密码泄露**

重新执行 `wrangler secret put ADMIN_PASSWORD` 设置新密码即可；修改后旧的密码登录 Cookie 会立即失效，重新登录一次即可。

**管理页一直显示「等待 Cloudflare Access 验证」**

- 确认 Access 应用路径包含 `/admin` 和 `/api/admin`。
- 确认你的邮箱在 Allow 策略里。
- 刷新页面，让 Access 重新签发 Cookie。
- 如果刚改过 `ACCESS_AUD`，重新登录一次 / 清掉旧 Cookie。

**上传到一半失败**

- 大文件会分片上传，网络抖动会自动重试 3 次；仍失败可以点「重试」。
- Access 会话过期时，刷新页面重新登录后再上传。
- 检查 R2 桶绑定名称是否为 `BUCKET`。

**自定义域名 404 / 无法访问**

检查 `wrangler.jsonc` 的 `routes` 与 Cloudflare 账号里的 zone 是否一致；必要时在 Dashboard 手动绑定 Custom Domain。

**改了 `SESSION_SECRET` 后文件夹一直要重新输密码**

这是预期行为，旧授权签名失效。重新解锁即可。

## 参考文档

- [Cloudflare Workers Static Assets](https://developers.cloudflare.com/workers/static-assets/)
- [Cloudflare R2](https://developers.cloudflare.com/r2/)
- [Cloudflare D1](https://developers.cloudflare.com/d1/)
- [Cloudflare Access - Validate JWTs](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/)
- [Application paths](https://developers.cloudflare.com/cloudflare-one/access-controls/policies/app-paths/)

前端与 Worker 分别使用 React + Vite、Hono、jose、lucide-react。截图中的内容为本地演示数据。