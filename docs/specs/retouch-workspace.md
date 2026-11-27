# PS 修图工作区（PhotoCraft 集成版）

规格来源：运行中的旧版「PS 修图」黑盒实拍界面与官方开源项目 `storytold/photocraft`（MIT OR Apache-2.0）。

## 1. 架构与开源合规
- 静态集成从 GitHub 官方 Releases（`storytold/photocraft` `v0.23.1`）获取的 `photocraft-web` 静态 WASM 应用包至 `public/photocraft/`（保留 `LICENSE-MIT`、`LICENSE-APACHE`、`NOTICE`、`ATTRIBUTION.md`，并在仓库根目录 `THIRD-PARTY-NOTICES.md` 登记）。
- 纯本地离线运行，零外部后端依赖，自动选择 WebGPU / WebGL2 / CPU 渲染器。
- 不得从旧仓库拷贝任何文件或桥接脚本，同源桥接脚本与宿主页面完全在 `D:\小美画布2.0` 内独立编写。

## 2. 页面布局（与旧版 1:1 对齐）
- **顶部极简白色工具条**（高度 `52px`，左右贴齐，底细分割线）：
  - 左侧提示文案：`保存当前文档为 PNG。未打开智能画布时会新建画布。`
  - 右侧主按钮：纯黑底白字圆角按钮 `保存到画布`（操作中显示 `保存中…`）。
- **下方主编辑区**：全屏铺满加载同源 `/photocraft/index.html` 的 `<iframe>`，完整提供 PhotoCraft 简体中文界面（菜单栏、工具选项栏、左侧 PS 全工具栏、中央文档/欢迎画布、右侧颜色/属性/图层停靠面板、真实 PSD/PSB/PNG/JPEG/WebP 读写与拖放打开）。

## 3. 画布双向桥接
- **从画布发送到 PS 修图**：
  - 画布图片节点点击「PS 修图」或菜单进入时，携带本地图片路径（`requestedRetouchImage`）。
  - 宿主读取本地图片二进制并通过 `postMessage` 发送给同源 PhotoCraft iframe；待 PhotoCraft WASM 启动就绪后，由轻量桥接脚本构造 `File` / `DataTransfer` 合成 `drop` 事件派发至 `#photocraft_canvas`，直接在 PhotoCraft 中无损打开该图片文档。
- **从 PS 修图「保存到画布」**：
  - 桥接脚本监听 PhotoCraft 的导出/保存动作（`URL.createObjectURL(Blob)` 与 `<a download>`），一旦用户导出 PNG 或点击顶部「保存到画布」按钮触发快速导出 PNG，自动捕获最新 PNG 二进制并回传宿主；
  - 若当前无可自动导出的画布快照（如尚未打开任何文档），给出清晰提示（引导先新建/打开文档，或在 PhotoCraft 内点击 `文件 → 导出 → 快速导出为 PNG` 直接无缝回传画布）；
  - 捕获 PNG 后弹出「保存到画布」原生模态框（默认定位到当前打开的智能画布，未打开画布时默认「新建画布」），调用 `api.saveRetouchToCanvas` 写入本地资产库并作为新图片节点打开目标画布。
- **中文默认语言**：在同源宿主加载时保证 `navigator.languages` 优先包含 `zh-CN`，使 PhotoCraft 默认展示完整简体中文菜单与面板。
