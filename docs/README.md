# 小美画布开发导航

先读 [AGENTS.md](../AGENTS.md) 的版权隔离、画布交互和构建要求。只在当前仓库内查找实现。开发环境与问题流程见 [CONTRIBUTING.md](../CONTRIBUTING.md)。

## 从任务找到代码

前端从 `src/main.tsx` 进入 `src/App.tsx`。遇到跨端问题，先在 `src/api.ts` 找到调用名，对照 `src/types.ts`、`src/store.ts`，再到 `src-tauri/src/lib.rs` 查命令注册和对应处理函数。下表路径分别相对于列头所示目录。

| 任务 | 前端 · `src/` | 后端 · `src-tauri/src/` | 测试示例 · `tests/` |
| --- | --- | --- | --- |
| 画布连线与执行 | views/CanvasView.tsx、views/canvasUpstreamRun.ts | canvases.rs、canvas_nodes.rs | canvas-upstream-run.test.mjs |
| 生图与模型选择 | views/GenerateView.tsx、providerCapabilities.ts | providers.rs、tasks.rs、image_client.rs | provider-models.test.mjs |
| 网页平台 | views/WebProviders.tsx | web_provider.rs、google_flow.rs | web-providers-ui.test.mjs |
| 资产与存储 | views/AssetsView.tsx、views/MediaStorageSettings.tsx | assets.rs、media_storage.rs、db.rs | asset-collection.test.mjs |
| 提示词库 | views/PromptsView.tsx | prompts.rs | prompt-selection.test.mjs |
| 电商详情页 | views/EcommerceWorkbenchView.tsx、views/detailPlanner.ts | ecommerce.rs | detail-planner.test.mjs |
| 分镜与视频 | views/CanvasStoryboard.tsx、views/VideoWorkbenchView.tsx | canvas_storyboard.rs、video_workbench.rs | canvas-storyboard.test.mjs |
| ComfyUI 接入 | views/ComfyView.tsx、views/comfyStartup.ts | comfy_manager.rs、comfy_workflows.rs | comfy-startup.test.mjs |
| 应用更新 | updateDownload.ts | updates.rs | update-download.test.mjs |

例如，排查生图下拉框混入对话模型时，先看[平台模型拉取](specs/provider-model-discovery.md)，再查 `providerCapabilities.ts` 和调用它的视图，最后运行模型筛选测试。

## 文件归位

- 页面与配套逻辑放在 `src/views/`，沿用同功能前缀。跨页面组件放在 `src/components/`。新增 Rust 模块沿用相邻模块的 snake_case 命名，单元测试放在模块内。
- Node 回归测试用 `tests/<feature>.test.mjs`，配套数据或脚本沿用同名前缀。脚本放在 `scripts/`，自动化工作流放在 `.github/workflows/`。
- 新规格用 `docs/specs/<feature>.md`，在下方对应分组补链接。注明输入、输出、异常、验收方式。规划、观察和历史验收记录不能证明当前实现已通过测试。
- `node_modules/`、`dist/`、`src-tauri/target/` 是依赖或构建产物。`ComfyUI/` 是独立引擎。日常检索和代码交接跳过这些目录。不要把本地凭据、个人配置和用户数据打包交给其他工具。

## 按功能查规格

- **画布与工作流**　[小美画布项目工作区](specs/canvas-workspace.md) · [画布节点](specs/canvas-nodes.md) · [画布顶栏五面板、协作与画布 Bot 规格](specs/canvas-toolbar-panels.md) · [画布工作流跨版本导入](specs/canvas-workflow-import.md) · [上传节点的文档预览](specs/canvas-document-preview.md) · [画布内的 Codex 对话](specs/canvas-codex-mcp.md) · [画布节点验收记录](specs/canvas-node-verification.md)
- **图片与修图**　[画布图片压缩](specs/canvas-image-compression.md) · [画布图片扩图](specs/canvas-image-expand.md) · [图片 AI 分层](specs/canvas-image-layers.md) · [智能改图局部填充](specs/canvas-smart-edit-fill.md) · [详情页长图切片](specs/canvas-long-slices.md) · [PS 修图工作区（PhotoCraft 集成版）](specs/retouch-workspace.md)
- **视频与分镜**　[视频工作台](specs/video-workbench.md) · [视频节点操作](specs/canvas-video-interaction.md) · [智能分镜节点](specs/canvas-storyboard.md) · [LibTV 视频节点设置观察记录](specs/libtv-video-node.md)
- **商品与电商**　[商品分析工作区规格](specs/commerce-browser.md) · [电商工作台](specs/ecommerce-workbench.md) · [一键详情页](specs/ecommerce-detail-planning.md) · [详情页自定义策划](specs/custom-detail-plan.md) · [咔作「一键详情」运行逻辑](specs/kawork-detail-flow.md) · [3D 软装实验室（规划/扩展模块规格）](specs/product-3d.md)
- **平台与对话**　[API 与 CLI 设置](specs/api-cli-settings.md) · [平台模型拉取](specs/provider-model-discovery.md) · [小美画布网页模型](specs/web-providers.md) · [Flow 内置窗口](specs/google-flow.md) · [DeepSeek 对话工作台规格（Harness 对齐版）](specs/deepseek-workbench.md) · [ComfyUI 工作流库与设置](specs/comfy-workflows.md)
- **数据与迁移**　[资产管理与资产管理设置](specs/asset-directory.md) · [历史记录与历史记录管理](specs/history-management.md) · [本机提示词库迁移](specs/prompt-library-import.md) · [旧版项目数据迁移](specs/classic-project-data.md)
- **桌面与更新**　[桌面页面布局](specs/desktop-layout.md) · [全局设置](specs/appearance-settings.md) · [Windows 应用内更新](specs/app-updates.md) · [旧版界面与操作核对表](specs/frontend-parity.md) · [前端对齐与端到端验证记录](specs/frontend-parity-verification.md)

[独立开发规范](clean-room.md) · [隔离审查记录](clean-room-review.md) · [早期 MVP 规格](mvp-spec.md) · [路线图](roadmap.md)

## 验证与交接

在仓库根目录使用 Node.js 24 和 Rust stable。首次安装和启动见 [README](../README.md)，完整检查见 [CONTRIBUTING](../CONTRIBUTING.md)。功能移植须按 AGENTS.md 顺序完成四项检查。以下命令可单独定位问题。

```powershell
git status --short
node --test tests/project-docs.test.mjs
node --test tests/provider-models.test.mjs
node --test tests/canvas-upstream-run.test.mjs
git diff --check
```

切换电脑或交给远程助手前，核对 `git status --short` 中的修改和 `??` 文件。仅提供分支名或提交号会遗漏本地未提交内容。交接时写明任务目标、已改文件、已验证结果和剩余问题。
