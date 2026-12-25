# contracts — DooTask 合同台账与回款续签插件

TanStack Start（Vite + Nitro SSR）+ React 19 + Tailwind v4 + SQLite（`better-sqlite3` WAL）单进程全栈插件，协议 v2，挂载路径 `/apps/contracts`。

## 常用命令（均在 `src/` 下执行）

- `npx tsc --noEmit` — 类型检查（`pnpm build` 不做类型检查，改完务必自查）
- `pnpm test` — Vitest 单元测试
- `pnpm build` — 构建客户端与 Nitro SSR 产物（构建后核对 `.output/public/assets/styles-*.css` 与服务端引用哈希一致）
- `pnpm generate-routes` — 增删 `src/src/routes/` 路由文件后重新生成 `routeTree.gen.ts`
- 本地镜像：`bash /home/coder/workspaces/dootask-skills/skills/create-plugin/scripts/build_image.sh . 0.1.0`

## 目录结构

- `config.yml`、`logo.svg`、`README*.md` — 顶层商店元数据
- `0.1.0/` — A 型真实版本目录（`config.yml`、`docker-compose.yml`、`nginx.conf`、`openapi.yaml`、`ai-kb/`、`CHANGELOG*.md`），发版前须先提交
- `src/` — 全栈工程（业务代码在 `src/src/`，别名 `#/`）

## 关键约定与避坑

- **basePath 四处一致**：`vite.config.ts` 的 `base: '/apps/contracts/'`、路由 `basepath: '/apps/contracts'`、`nginx.conf`（`/apps/contracts/assets/` 剥前缀在前，`/apps/contracts/` 不剥在后，设 `client_max_body_size 64m`）、`config.yml` 的 `menu_items.url`。
- **鉴权与主程序调用**：所有接口仅认 `Authorization: Bearer <dta_...>`；服务端 `DooTaskClient.get/post` 路径必须带 `/api/` 前缀（如 `/api/project/lists`），而 `0.1.0/config.yml` 的 `permissions` 不带 `api/` 前缀。
- **权限隔离**：`CONTRACT_ADMINS`（`user_select`）与 DooTask 系统管理员可查看全部合同及修改设置；普通成员仅可查看自己负责、抄送或创建的合同；附件下载走鉴权短时令牌（`POST /api/downloads/sign` → `GET /api/downloads/:token`）。
- **上传安全**：禁用 `.html/.js/.svg/.php/.exe/.sh` 等危险扩展名防 XSS。
- **SQLite 与构建**：连接挂在 `globalThis[Symbol.for('contracts.db.singleton')]`；`styles.css` 首行保留 `@import 'tailwindcss' source('./');`、自定义类放 `@layer components`；保留 `src/.gitignore` 与 `src/.dockerignore`（排除 `node_modules`/`.output`/`.nitro`/`.tanstack`/`dist`）；`Dockerfile` 含原生 `better-sqlite3`，保持 `FROM node:20 AS builder`。
- **UI 对齐宿主**：严格跟随宿主浅/深色主题与宿主语言（中文/繁体→中文，其余→英文），顶栏对齐 `--capsule-top`/`--capsule-height`/`--capsule-inset`，禁止手动语言切换按钮，关键状态变更走原生 `dialog.confirm`。
