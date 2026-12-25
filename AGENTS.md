# 小美画布 2.0 · AI 开发者最高准则

本文件是所有编程助手共用的项目规则。先读完全文，再从[项目导航](docs/README.md)定位功能、规格和验证命令。工具专属入口只负责引导，规则变更统一写在这里。

- 在本仓库根目录工作。先用 `git status --short` 区分已有修改和本次任务，保留未跟踪文件及用户改动。搜索时限定相关源码目录，避免扫描外部引擎和构建产物。
- 不把密钥、客户素材或未脱敏日志写入文档、测试或提交。交接时说明涉及文件、已跑检查、失败原因和未验证项。

> **警告（最高优先级红线）**：本仓库是「小美画布」下一代干净室（Clean-room）独立重制版，技术栈为 **React 19 + TypeScript + React Flow (`@xyflow/react`) + Rust + Tauri 2**，采用专有商业许可证（`LICENSE`）。  
> 任何进入本仓库工作的 AI Agent（Codex / OpenCode / Claude / Cursor）在执行任何任务前，**必须无条件遵守以下版权隔离铁律**。

---

## 一、绝对禁止事项（零容忍红线）

1. **禁止读取或复制旧仓库源码**：
   - 严禁读取、搜索、引用或复制 `D:\小美画布`、`D:\小美画布-经典画布迁移` 或上游 `hero8152/Infinite-Canvas` 中的受限源码文件（包括但不限于旧版 `main.py`、`static/js/canvas.js`、`static/js/smart-canvas.js`、`static/js/api-settings.js`、`static/js/asset-manager.js`、`static/css/**`、`static/*.html`、`tools/**`、`workflows/**`、`static/js/i18n/**`、`static/system-prompts/**`）。
2. **禁止逐行翻译（No Line-by-Line Translation）**：
   - 将旧版 Python / 原生 JS 函数按原分支结构一对一改写为 Rust / TypeScript **在著作权法上仍属于衍生作品**，严禁这样做。
3. **禁止拷入旧版静态资源与数据底稿**：
   - 严禁把旧版的系统提示词 Markdown、ComfyUI 同源工作流 JSON、词典文件、HTML 片段或 CSS 样式表直接复制到本仓库。
4. **禁止引入传染性 GPL/AGPL 依赖进主程序**：
   - 新增 npm 包或 Rust crate 只允许使用 `MIT`、`Apache-2.0`、`BSD`、`ISC` 等宽松协议，并在新增后同步登记到 `THIRD-PARTY-NOTICES.md`。

---

## 二、如何合法、安全地从原项目“移植”功能（标准三步法）

当用户说 **“把原本项目里的某某功能移植过来”** 时，必须按以下 **黑盒规格驱动法（Black-box Spec-Driven Porting）** 执行：

### 第一步：只提炼「用户可见行为规格」，不看旧版怎么写的
向用户确认或通过界面截图/功能描述整理出纯产品规格（写入 `docs/specs/<feature>.md`）：
- **输入是什么**：用户在界面上填了什么字段、点了什么按钮、选了什么文件？
- **输出是什么**：期望生成什么结果、调用哪家公开 API（查阅该平台官方公开文档）、在数据库存什么字段、界面展示什么状态？
- **边界条件是什么**：超时、报错、取消、空输入时提示什么？

### 第二步：用全新的 Rust + React + TypeScript 架构独立设计实现
- **后端（`src-tauri/src/`）**：用 Rust 的 `struct` / `enum` 状态机、`rusqlite` 强类型表结构、`reqwest` 客户端独立编写业务逻辑，并附带 `#[cfg(test)]` 单元测试。
- **前端（`src/`）**：用 React 函数组件、Zustand Store（`src/store.ts`）和 `@xyflow/react` 节点卡片独立组织 UI。

### 第三步：提交前跑四项必检门禁
每次完成功能移植后，依次执行：
```powershell
# 1. 前端类型与打包检查
npm.cmd run build
npm.cmd run lint

# 2. Rust 单元测试与编译检查
$env:PATH = "$env:USERPROFILE\.cargo\bin;" + $env:PATH
cargo test --lib --manifest-path src-tauri/Cargo.toml
cargo check --manifest-path src-tauri/Cargo.toml
```
确保没有任何与旧版连续 8 行相同的代码片段进入仓库。

---

## 三、当前仓库结构速览

- `LICENSE`：专有商业版权声明（All Rights Reserved）。
- `THIRD-PARTY-NOTICES.md`：第三方宽松开源依赖署名清单。
- `docs/clean-room.md`：干净室规则与功能移植指南。
- `docs/mvp-spec.md`：MVP 功能规格说明。
- `src-tauri/src/`：
  - `db.rs`：SQLite 数据库初始化与 Schema 迁移。
  - `platforms/providers.rs` / `platforms/secrets.rs`：API 平台管理与系统凭据库密钥读写。
  - `generation/tasks.rs` / `generation/image_client.rs`：生图任务状态机、后台工作线程与 OpenAI 兼容图片接口。
  - `library/prompts.rs`：提示词模板库。
  - `library/assets.rs`：本地图片素材索引、宽高嗅探与回收站。
  - `commands.rs` / `lib.rs`：Tauri IPC 命令入口。
- `src/`：
  - `views/canvas/CanvasView.tsx`：React Flow 节点画布（提示词节点、参考图节点、生图执行节点）。
  - `views/generate/GenerateView.tsx`：文生图 / 图生图工作台。
  - `views/assets/AssetsView.tsx`：素材库与回收站。
  - `views/prompts/PromptsView.tsx`：提示词模板库。
  - `views/history/HistoryView.tsx`：历史记录与大图预览。
  - `views/settings/SettingsView.tsx`：API 平台与密钥配置。

## 四、架构与画布 UI/交互不变量

1. **多模态模型严格隔离（严禁裸读 `provider.models` / `models[0]`）**：
   - 所有生图入口（节点、工作台、Bot、默认值初始化）必须统一走 `src/providerCapabilities.ts` 的 `canvasImageOptions` / `imageModelsForProvider` 和 `pickDefaultImageModel`（图像编辑走 `canvasImageEditProviders`）；对话/识图走 `canvasChatOptions`；视频走 `canvasVideoProviders` / `videoModelsForProvider`。
   - 纯对话平台自动从生图列表剔除；历史节点误存的跨模态脏模型必须在解析时自动纠偏，绝不强行回塞进下拉选项。
2. **画布上下游自动串联执行**：
   - 触发下游执行节点前，必须检查直连上游未产出或已过期的执行型节点（如智能对话），先自动运行上游拿到最新结果后再提交下游，并在界面展示清晰的等待状态。
3. **画布 UI 克制与 WebView2 交互护栏**：
   - **单一信号原则**：加载/生成进度与节点状态只保留一处核心清晰表达，不叠加多套重复进度条、阶段文案和底栏徽标；取消、重命名、删除等次要操作通过悬停渐进显露；长文本输入默认收起预览、点击展开大编辑框。
   - **原生下拉与联动语义**：WebView2/Chromium 下的 `<select>` 不叠加 `appearance: none` + `background-image` 双箭头陷阱，统一用柔和 `:focus-visible` 替代原生粗黑轮廓；联动筛选（如来源 + 目录）的首项文案必须随一级来源动态同步。
   - **自定义指针拖拽三件套**：① 跟手缩略图浮层必须做视口边界钳位防裁切；② 拖拽激活时必须屏蔽同次 `click` 事件，防止列表/收藏库拖入画布重复插图；③ 画布节点拖到侧边栏保存后，原节点必须复位回拖拽前坐标；合集类容器支持直接左键拖出子图为独立节点。

## 五、发版收尾

本地编译并启动 `src-tauri\target\release\app.exe` 统一使用 `npm.cmd run build:local` 或双击启动脚本。脚本会在构建前备份，待新窗口连续响应约 5 秒后只保留一个上一版本。不要另外创建 `app.before-*`、`app.running-*` 或 `app.exe.prev`。正式安装包仍按发版流程构建。

在 `D:\更新\小美画布2.0-发布工作区` 下创建发版所需的临时 Git 工作树。正式发布并验证下载入口后，核对目录路径和未提交内容，用 `git worktree remove` 删除本次打包和验收工作树。确认目录里的未跟踪内容均为本次生成的临时产物后，可加 `--force` 一并清理。发布工作区为空时，删除该目录。
