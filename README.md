# 小美画布2.0

小美画布2.0 是一款在电脑上运行的 AI 电商视觉工作台。做一套商品图时，可以先整理参考图和卖点，再把生图、修图和成品放在同一个画布项目里，方便下次接着做。

## 核心功能

- **节点画布**　把参考图、提示词、生图和图像处理连起来。一个项目可以建多张画布，适合分别做主图、详情页和不同 SKU。
- **商品分析和电商工作台**　整理商品资料，把分析结果带入画布，再生成主图、详情页或批量制作 SKU 图。
- **修图和视频**　支持图层编辑、抠图和局部重绘。视频工作台可以按素材组批量提交生成任务。
- **素材、提示词和历史记录**　集中管理本地素材和常用提示词，从历史记录里找回生成结果和参数。
- **ComfyUI 和模型接入**　可以连接 ComfyUI 运行工作流，也可以在 API 设置里配置兼容 OpenAI 接口的服务和模型。API 密钥保存在操作系统凭据库中。

## 下载安装

登录有仓库权限的 GitHub 账号，根据系统选择安装包。[下载最新版](https://github.com/jkjk-8614/xiaomei-canvas-2/releases/latest)

- **Windows x64**　下载 `.exe`，双击安装。
- **macOS（Apple 芯片）**　下载 `.zip`，解压后打开 `.app`。

首次使用在线生图或对话功能时，先到 **API 设置** 配置对应的服务和模型。

## 从源码运行

开发者和 AI 助手请先读 [AGENTS.md](AGENTS.md)，再从[项目导航](docs/README.md)按功能查找代码、规格和测试。工具没有自动加载规则时，可直接发送这句话：

> 请先完整阅读根目录 AGENTS.md，再按 docs/README.md 定位相关文件。保留工作区已有改动，完成后列出改动和实际验证结果。

项目使用 React、TypeScript、React Flow、Rust 和 Tauri。准备好 Node.js、Rust 和 Tauri 的构建环境后，在项目根目录运行：

```powershell
npm.cmd ci
npm.cmd run tauri dev
```

Windows 上也可以双击项目目录里的 `启动小美画布.vbs`。安装好依赖后，首次启动会显示构建进度，成功后打开程序。再次双击会唤回已打开的本地画布窗口。源码有改动时，请保存工作并关闭画布，再双击脚本，程序会自动构建并打开新版。

## 版权与许可

小美画布2.0 的业务代码采用专有许可。[软件许可证](https://github.com/jkjk-8614/xiaomei-canvas-2/blob/master/LICENSE) · [第三方依赖声明](https://github.com/jkjk-8614/xiaomei-canvas-2/blob/master/THIRD-PARTY-NOTICES.md) · [独立开发规范](https://github.com/jkjk-8614/xiaomei-canvas-2/blob/master/docs/clean-room.md)
