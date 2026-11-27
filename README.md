# 小美画布 (Xiaomei Canvas Next)

基于 **React 19 + TypeScript + React Flow (`@xyflow/react`) + Rust + Tauri 2** 从零构建的独立桌面端视觉工作台。

## 核心模块

- **节点画布 (`src/views/CanvasView.tsx`)**：可视化串联「提示词节点」、「参考图节点」与「生图执行节点」，画布布局自动持久化到 SQLite。
- **生图工作台 (`src/views/GenerateView.tsx`)**：支持文生图与图生图，后台 FIFO 任务队列执行、取消与失败重试。
- **素材库 (`src/views/AssetsView.tsx`)**：本地图片文件选择器导入、尺寸嗅探、分类筛选与回收站。
- **提示词库 (`src/views/PromptsView.tsx`)**：提示词模板管理、标签过滤与一键套用。
- **历史记录 (`src/views/HistoryView.tsx`)**：按状态筛选、大图灯箱预览与参数一键复用。
- **API 平台设置 (`src/views/SettingsView.tsx`)**：OpenAI 兼容接口管理、`/v1/models` 模型自动拉取，API 密钥存储于操作系统凭据库。

## 开发与启动

日常使用双击 **`启动小美画布.vbs`**，直接打开已构建的程序。首次构建或需要更新程序时，先关闭小美画布，再在项目目录运行以下命令。

```powershell
$env:PATH = "$env:USERPROFILE\.cargo\bin;" + $env:PATH
npm.cmd run tauri build -- --no-bundle
```

开发调试时在项目目录运行以下命令。

```powershell
$env:PATH = "$env:USERPROFILE\.cargo\bin;" + $env:PATH
npm.cmd run tauri dev
```

## 版权与许可

- 本项目业务代码为专有软件，详见 [`LICENSE`](./LICENSE)。
- 第三方开源依赖声明详见 [`THIRD-PARTY-NOTICES.md`](./THIRD-PARTY-NOTICES.md)。
- 干净室（Clean-room）开发规范详见 [`docs/clean-room.md`](./docs/clean-room.md)。
