# 小美画布开发导航

先读 [AGENTS.md](../AGENTS.md) 的版权隔离、画布交互和构建要求。只在当前仓库内查找实现。开发环境与问题流程见 [CONTRIBUTING.md](../CONTRIBUTING.md)。

## 从任务找到代码

前端从 `src/main.tsx` 进入 `src/App.tsx`。遇到跨端问题，先在 `src/api.ts` 找到调用名，对照 `src/types.ts`、`src/store.ts`，再到 `src-tauri/src/lib.rs` 查命令注册和对应处理函数。下表路径分别相对于列头所示目录。

| 任务 | 前端 · `src/` | 后端 · `src-tauri/src/` | 测试示例 · `tests/` |
| --- | --- | --- | --- |
| 画布连线与执行 | views/canvas/stage/useCanvasConnections.ts、views/canvas/stage/useNodeExecution.ts、views/canvas/workflow/canvasUpstreamRun.ts | canvas/canvases.rs、canvas/canvas_nodes.rs | canvas-upstream-run.test.mjs |
| 多画布缓存与拖动 | views/canvas/stage/nodeSelectors.ts、views/canvas/stage/useNodeDrag.ts、views/canvas/stage/useGalleryDrag.ts | canvas/canvases.rs | canvas-stage.test.mjs |
| 节点复制与拖动 | views/canvas/graph/canvasGraph.ts | canvas/canvases.rs | canvas-alt-drag.test.mjs |
| 画布助手 | views/canvas/assistant/canvasMcpTools.ts | canvas/canvas_mcp.rs、canvas/canvas_mcp.mjs | canvas-mcp.test.mjs |
| 批量排版 | views/canvas/batch/batchTypography.ts | canvas/canvas_fonts.rs | canvas-local-fonts.test.mjs |
| 图片预览 | views/canvas/images/canvasImagePreview.ts、canvasPreviewLoader.ts | library/assets.rs | canvas-image-preview.test.mjs |
| 工作流导入 | views/canvas/workflow/canvasWorkflowImport.ts、views/settings/ProjectImport.tsx | canvas/canvas_workflow_zip.rs、library/project_import.rs | canvas-workflow-import.test.mjs |
| 生图与模型选择 | views/generate/GenerateView.tsx、providerCapabilities.ts | platforms/providers.rs、generation/tasks.rs、generation/image_client.rs | provider-models.test.mjs |
| 网页平台 | views/providers/WebProviders.tsx | platforms/web_provider.rs、platforms/google_flow.rs | web-providers-ui.test.mjs |
| 资产与存储 | views/assets/AssetsView.tsx、views/assets/MediaStorageSettings.tsx | library/assets.rs、library/media_storage.rs、db.rs | asset-collection.test.mjs |
| 提示词库 | views/prompts/PromptsView.tsx | library/prompts.rs | prompt-selection.test.mjs |
| 商品分析与评价 | views/commerce/CommerceView.tsx、views/commerce/commerceFeedbackUtils.ts | commerce/commerce_browser.rs、commerce/commerce_jd_feedback.js | commerce-jd-reviews.test.mjs |
| 电商详情页 | views/ecommerce/EcommerceWorkbenchView.tsx、views/ecommerce/detailPlanner.ts | commerce/ecommerce.rs | detail-planner.test.mjs |
| 分镜与视频 | views/canvas/video/CanvasStoryboard.tsx、views/canvas/video/useVideoSubmission.ts | canvas/canvas_storyboard.rs、video_workbench.rs | canvas-storyboard.test.mjs |
| ComfyUI 接入 | views/comfy/ComfyView.tsx、views/comfy/comfyStartup.ts | comfy/comfy_manager.rs、comfy/comfy_workflows.rs | comfy-startup.test.mjs |
| 应用更新 | updateDownload.ts | updates.rs | update-download.test.mjs |

例如，排查生图下拉框混入对话模型时，先看[平台模型拉取](specs/provider-model-discovery.md)，再查 `providerCapabilities.ts` 和调用它的视图，最后运行模型筛选测试。

## 模块边界

前端页面在 [src/views](../src/views/)。`commerce/` 负责商品浏览与分析，`ecommerce/` 负责电商策划和出图。`generate/`、`retouch/`、`deepseek/` 和 `comfy/` 是独立工作台。`video/` 提供参考帧、素材来源和下载进度逻辑。`assets/`、`history/`、`prompts/` 分别管理素材、历史和提示词。`settings/` 放设置页，`providers/` 放平台专用控件，`shared/` 放跨页面复用的逻辑。

画布从 [CanvasWorkspace.tsx](../src/views/canvas/CanvasWorkspace.tsx) 和 [CanvasView.tsx](../src/views/canvas/CanvasView.tsx) 进入。工作区、视口、导航和工具栏留在 `views/canvas/`。改节点时先定位下列子目录。

| 子目录 | 负责内容 |
| --- | --- |
| [stage](../src/views/canvas/stage/) | 画布实例的交互、任务提交、结果映射和节点操作 |
| [graph](../src/views/canvas/graph/) | 节点数据、端口、连线、分组、复制、撤销 |
| [workflow](../src/views/canvas/workflow/) | 导入、执行顺序、上游等待、执行器注册和 Comfy 节点 |
| [media](../src/views/canvas/media/) | 上传、文件预览、素材库与排序 |
| [images](../src/views/canvas/images/) | 图片预览、裁切、压缩、扩图、分层和局部编辑 |
| [paint](../src/views/canvas/paint/) | 生图参数、提示词、参考图、复刻和进度 |
| [batch](../src/views/canvas/batch/) | 批量任务、循环、字体、排版和总览 |
| [video](../src/views/canvas/video/) | 视频节点、分析和智能分镜 |
| [chat](../src/views/canvas/chat/) | 画布对话、Bot、技能和提示词面板 |
| [assistant](../src/views/canvas/assistant/) | Codex 界面和 MCP 工具 |

Rust 从 [lib.rs](../src-tauri/src/lib.rs) 注册命令。画布、对话、工作流、商品、生图、资源、平台分别由 `canvas/`、`chat/`、`comfy/`、`commerce/`、`generation/`、`library/`、`platforms/` 的 `mod.rs` 声明。现有调用仍可使用 `crate::tasks` 等路径，在 `lib.rs` 的 `use` 列表查实际归属。浏览器、更新和视频任务（`video_workbench`）沿用同名 `.rs` 文件与子目录。数据库、网络、错误处理和公共命令在后端根目录。

## 画布调用链

[CanvasView](../src/views/canvas/CanvasView.tsx) 管理打开的项目、当前项目和关闭时的保存等待。每张画布在独立的 ReactFlowProvider 下渲染 [CanvasStage](../src/views/canvas/CanvasStage.tsx)。排查多个项目互相影响时，先区分单张画布的状态和所有编辑器共享的保存队列。

| 要改的行为 | 从哪里读起 |
| --- | --- |
| 节点、连线、撤销与面板 | [useStageGraph](../src/views/canvas/stage/useStageGraph.ts) 和 [useStagePanels](../src/views/canvas/stage/useStagePanels.ts) |
| 草稿、保存和恢复 | [useStageDocument](../src/views/canvas/stage/useStageDocument.ts) 管理写入与关闭时的等待。[serialization](../src/views/canvas/graph/serialization.ts) 处理画布数据读写 |
| 操作、可见节点与新增菜单 | [useStageActions](../src/views/canvas/stage/useStageActions.ts)、[useStageDisplay](../src/views/canvas/stage/useStageDisplay.ts)、[useStageCatalog](../src/views/canvas/stage/useStageCatalog.ts) |
| 拖动、选区和快捷键 | [指针状态](../src/views/canvas/stage/usePointerState.ts)、[拖放](../src/views/canvas/stage/useStageDrag.ts)、[手势](../src/views/canvas/stage/useStageGestures.ts)、[键盘操作](../src/views/canvas/stage/useStageShortcuts.ts) |
| 分组和复制 | [canvasGraph](../src/views/canvas/graph/canvasGraph.ts) 保留对外导出。具体行为见 [分组布局](../src/views/canvas/graph/groupLayout.ts)、[分组连线](../src/views/canvas/graph/groupEdges.ts) 和 [节点复制](../src/views/canvas/graph/copyNodes.ts) |
| 分镜和视频 | [分镜模型](../src/views/canvas/video/canvasStoryboardModel.ts) 汇总 [分镜数据处理](../src/views/canvas/video/storyboard/)。[分镜控件](../src/views/canvas/video/useStoryboardControls.tsx) 和 [视频提交](../src/views/canvas/video/useVideoSubmission.ts) 分开维护 |

## 工作台与后端

- 素材库按 [筛选](../src/views/assets/useAssetFilters.ts)、[文件操作](../src/views/assets/useAssetActions.ts) 和 [分析](../src/views/assets/useAssetAnalysis.ts) 查找。后端预览、扫描和目录管理在 [library/assets](../src-tauri/src/library/assets/)。
- [电商工作台](../src/views/ecommerce/EcommerceWorkbenchView.tsx) 组合输入、模型和预设。[生成任务](../src/views/ecommerce/useEcommerceGeneration.ts) 和 [发送到画布](../src/views/ecommerce/useSendToCanvas.ts) 分别处理。商品浏览器注入的脚本在 [scripts.rs](../src-tauri/src/commerce/commerce_browser/scripts.rs)。
- [分层工作区](../src/views/retouch/LayerWorkspace.tsx) 复用在嵌入模式与全屏模式中。[舞台交互](../src/views/retouch/LayerWorkspaceStage.tsx)、[编辑与保存历史](../src/views/retouch/useLayerWorkspaceState.ts)、[图层操作](../src/views/retouch/useLayerOperations.ts) 分开维护。后端处理流程见 [canvas_layers](../src-tauri/src/canvas/canvas_layers/)。
- [画布视频节点](../src/views/canvas/video/useVideoSubmission.ts) 提交任务，[历史记录](../src/views/history/useHistoryActions.ts) 管理已有任务。后端提交、轮询和下载在 [video_workbench](../src-tauri/src/video_workbench/)。生图的重试和文件输出在 [image_client](../src-tauri/src/generation/image_client/)。

样式入口沿用组件原来的 CSS 文件名，按顺序引入同目录下 styles 中的样式。调整顺序前要检查主题覆盖、窄窗口和焦点样式。画布拆分模块后也要检查 [Vite 打包分组](../vite.config.ts)。

## 从具体问题开始排查

- **画布没有按顺序运行**　先找 [上游输入](../src/views/canvas/stage/useUpstreamInputs.ts)，再看 [是否需要重跑](../src/views/canvas/workflow/canvasUpstreamRun.ts) 和 [提交与取消](../src/views/canvas/stage/useNodeExecution.ts)。批量执行另看 [useBatchExecution](../src/views/canvas/stage/useBatchExecution.ts)。任务已完成但卡片未刷新时，检查 [结果映射](../src/views/canvas/stage/useCanvasResults.ts)。
- **节点显示或操作异常**　[节点目录](../src/views/canvas/graph/nodeCatalog.tsx) 定义可选项，[节点类型](../src/views/canvas/graph/nodeTypes.ts) 定义数据，[CanvasStage](../src/views/canvas/CanvasStage.tsx) 组装单张画布的状态和回调。[高级节点](../src/views/canvas/graph/CanvasAdvancedNodes.tsx) 分派到 [图像操作](../src/views/canvas/graph/ImageOperation.tsx)、[批量工具](../src/views/canvas/batch/BatchTool.tsx) 等组件。共享交互参数见 [stageTypes](../src/views/canvas/stage/stageTypes.ts)。
- **找页面局部组件**　素材页的 [侧栏](../src/views/assets/AssetSidebar.tsx)、[批量操作](../src/views/assets/AssetBatchActions.tsx) 和 [详情](../src/views/assets/AssetDetails.tsx) 各自维护。设置页从 [平台表单](../src/views/settings/ProviderForm.tsx) 进入 [模型列表](../src/views/settings/DiscoveredModelCatalog.tsx)。电商页按 [主图表单](../src/views/ecommerce/MainImageForm.tsx)、[详情选项](../src/views/ecommerce/DetailOptions.tsx) 和 [结果区](../src/views/ecommerce/EcommerceResults.tsx) 查找。
- **请求到了后端**　[commands.rs](../src-tauri/src/commands.rs) 保留共享状态和后台工作线程，具体 IPC 实现在 [commands/](../src-tauri/src/commands/)。[image_client/](../src-tauri/src/generation/image_client/) 按模型发现、平台协议和响应解析拆分。[canvas_nodes/](../src-tauri/src/canvas/canvas_nodes/) 包含融合、网格、扩图、局部编辑、时间线与视频。[commerce_browser/](../src-tauri/src/commerce/commerce_browser/) 负责商品反馈、素材导出和网页信息提取。
- **只改样式**　[CanvasEditor.css](../src/views/canvas/CanvasEditor.css) 等样式入口保留原引入顺序。根据其中的 `@import` 找到 [画布样式](../src/views/canvas/styles/CanvasEditor/)、[批量样式](../src/views/canvas/batch/styles/CanvasBatchNode/) 或 [素材与历史样式](../src/views/assets/styles/AssetHubPanels/)。调整顺序时检查同一选择器的覆盖关系。

## 文件归位

- 页面、配套样式和专用逻辑放在同一功能目录，沿用同功能前缀。跨页面组件放在 `src/components/`。新增 Rust 模块沿用相邻模块的 snake_case 命名，单元测试放在模块内。
- 移动文件时检查懒加载、样式、测试夹具和解析钩子、Rust 的 `include_str!` 与 `include_bytes!`。改画布目录或组件名前缀时，对照 [Vite 配置](../vite.config.ts) 核对构建输出中的三个画布分包。
- Node 回归测试用 `tests/<feature>.test.mjs`，配套数据或脚本沿用同名前缀。脚本放在 `scripts/`，自动化工作流放在 `.github/workflows/`。
- 新规格用 `docs/specs/<feature>.md`，在下方对应分组补链接。注明输入、输出、异常、验收方式。规划、观察和历史验收记录不能证明当前实现已通过测试。
- `node_modules/`、`dist/`、`src-tauri/target/` 是依赖或构建产物。`ComfyUI/` 是独立引擎。日常检索和代码交接跳过这些目录。不要把本地凭据、个人配置和用户数据打包交给其他工具。

## 按功能查规格

- **画布与工作流**　[小美画布项目工作区](specs/canvas-workspace.md) · [画布节点](specs/canvas-nodes.md) · [多机位九宫格](specs/multi-angle-grid.md) · [画布整理排列](specs/canvas-arrangement.md) · [画布顶栏五面板、协作与画布 Bot 规格](specs/canvas-toolbar-panels.md) · [画布工作流跨版本导入](specs/canvas-workflow-import.md) · [上传节点的文档预览](specs/canvas-document-preview.md) · [画布内的 Codex 对话](specs/canvas-codex-mcp.md) · [画布节点验收记录](specs/canvas-node-verification.md)
- **图片与修图**　[画布图片压缩](specs/canvas-image-compression.md) · [画布图片扩图](specs/canvas-image-expand.md) · [图片 AI 分层](specs/canvas-image-layers.md) · [智能改图局部填充](specs/canvas-smart-edit-fill.md) · [详情页长图切片](specs/canvas-long-slices.md) · [画布重打光](specs/canvas-relighting.md) · [画布人像精修工作台](specs/canvas-portrait-retouch.md) · [PS 修图工作区（PhotoCraft 集成版）](specs/retouch-workspace.md)
- **视频与分镜**　[视频创作八页规格与自有 API 接入设计](specs/video-creation-workflows.md) · [视频节点操作](specs/canvas-video-interaction.md) · [逐帧拉片节点](specs/canvas-video-breakdown.md) · [智能分镜工坊](specs/canvas-storyboard.md) · [LibTV 视频节点设置观察记录](specs/libtv-video-node.md)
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
node --test --test-concurrency=3 "tests/*.test.mjs"
git diff --check
```

切换电脑或交给远程助手前，核对 `git status --short` 中的修改和 `??` 文件。仅提供分支名或提交号会遗漏本地未提交内容。交接时写明任务目标、已改文件、已验证结果和剩余问题。
