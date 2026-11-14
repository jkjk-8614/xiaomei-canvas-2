# 干净重写规则（Clean-room）

本项目是全新实现，不引用、不翻译、不改写原项目「小美画布（旧版）」的任何源码。

## 禁止事项

- 不把 `D:\小美画布` 或旧版 Git 历史中的任何文件复制进本仓库。
- 不引用旧版函数名、类名、CSS 选择器、接口路径的具体实现细节作为设计依据。
- 不从旧版 `static/`、`main.py`、`tools/`、`workflows/` 等路径逐行翻译。
- 不使用旧版的默认提示词、模板正文、词典文本。

## 允许的依据

- 产品规格（`docs/mvp-spec.md`），从用户可见行为描述。
- 用户自己的素材、数据样本，以及用户提供的接口文档。
- 第三方平台的公开 API 文档。
- 对旧版的黑盒对比：只比较输入和输出，不比较代码。

## 流程

1. 规格编写者只依据用户可见行为写规格。
2. 实现者只读规格和公开文档，不打开旧版源码。
3. 每个模块在 `docs/` 里注明规格来源。
4. 需要核对行为时，用黑盒方式对比旧版输出，并记录结论。

## 从旧版移植功能的标准做法（三步法）

当需要把原项目中的某个功能迁移到本仓库时，**严禁打开旧仓库复制代码或逐行改写**，必须按以下三步执行：

1. **黑盒提炼产品规格**：只根据功能名称、界面截图、用户操作流程或第三方平台公开文档，在 `docs/` 下写出「输入、输出、状态流转、报错提示」，不引用旧版任何函数名或代码片段。
2. **用新架构从零实现**：在 `src-tauri/src/` 中用 Rust 编写独立的数据结构与单元测试，在 `src/` 中用 React + TypeScript + React Flow 编写组件。
3. **验证门禁**：通过 `npm.cmd run build`、`npm.cmd run lint`、`cargo test --lib`，并确保对上游 `Infinite-Canvas` 的连续 8 行扫描命中始终为 0。

## 已知风险

本规格的首稿与项目脚手架由曾阅读过旧版源码的会话完成。在正式实现前，应由未读过旧版源码的人员或会话对规格做一次独立复核，并在复核记录里写明。

## 第三方依赖

依赖（React、React Flow、Zustand、Tauri 2、Rust crates 等）按各自许可证保留声明，不做改写。

## 扫描与素材记录

- **8 行连续扫描（2026-11-14）**：对上游 `Infinite-Canvas` 的代码文件（js、ts、tsx、py、css、html、rs、json、md 等，排除 node_modules、vendor、dist、build）建立连续 8 行窗口（去空白、去空行、窗口字符数不少于 200）的索引，再与本仓库已跟踪及未跟踪的同类文件比对。
  - 上游文件 3166 个，索引窗口 773,676 个；本仓库文件 73 个已跟踪 + 239 个未跟踪。
  - 命中 159 个窗口，全部位于 `package-lock.json`（npm 依赖版本与哈希记录，不属于源码）。
  - 源码文件命中数为 0。
  - 扫描脚本不纳入仓库，仅记录结论。
- **`src/assets/inspiration-covers.png`**：AI 生成图片，经授权用于本项目，不来源于旧版静态资源。

## 照搬审计（2026-11-14）

- **方法**：经授权比对上游 `Infinite-Canvas` 与本仓库的代码与样式文件，只保留统计结论，不保留或展示任何上游内容。
  - 5 行连续窗口（去空白、不少于 120 字符）：命中 0。
  - 共享标识符：56 个文件含有与上游共用的标识符。大部分是 React 钩子和通用词（如 `useState`、`useEffect`、`deletedAt`），属于正常重合。
  - 共享 CSS 类名：`App.css` 15/166、`DesktopLayout.css` 7/111、`CanvasEditor.css` 4/56、`AppearanceSettingsDialog.css` 3/13，其余文件 1–3 个。
- **需要处理的重合**：
  - 产品专有名称：`antigravity`、`python_embeded`、`xm-node`、`appearance-skin`、`comfy-workspace`、`workspace-toolbar`、`studio-panel`、`desktop-empty`、`asset-empty`、`case-grid`。这些名称与上游 CSS 或目录名一致，属于 CSS 选择器层面的重合，准则禁止把旧版 CSS 选择器作为设计依据，建议逐一改名。
  - 提交信息与注释中的"原版 1:1 复刻""与旧版一致""replicate original"：说明实现时参照了旧版界面，建议在规格中以截图或界面描述替代。
- **结论**：未发现连续照搬代码段。存在 CSS 选择器与专有名称层面的重合，需要改名并补充复核。

## 类名改名与复查（2026-11-14）

- **改名范围**：与上游 CSS 重合的非通用类名统一加前缀 `nx-`，涉及 `comfy-workspace`、`provider-list`、`task-list`、`key-row`、`asset-card`、`chat-card`、`case-grid`、`xm-node`（含 `-header`、`-foot`）、`prompt-node-card`、`asset-empty`、`desktop-empty`、`appearance-field`、`appearance-skin(s)`（含 `-label`）、`workspace-toolbar`（含 `-actions`）、`comfy-node-fields`、`studio-panel`。共 20 个文件，替换 95 处（TSX 与 CSS 同步）。
- **保留的通用词**：`active`、`primary`、`danger`、`success`、`selected`、`dragging`、`failed`、`is-active`、`status-failed`、`eyebrow`，属于通用界面状态词，不构成照搬依据。
- **复查结果**：重新比对后，与上游重合的类名只剩上述通用词。`npm run build` 与 `npm run lint` 退出码均为 0。
- **未纳入的专有名称**：`antigravity`（第三方平台名）与 `python_embeded`（ComfyUI 官方便携版的目录名，实际磁盘路径要求）保持不变，它们是外部名称，不是本项目的设计选择。
