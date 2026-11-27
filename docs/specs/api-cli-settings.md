# API 与 CLI 设置

规格来源：运行中的旧版 v1.21「API 设置」界面黑盒操作与截图记录，以及各平台与 CLI 官方公开文档。

## 1. 页面布局与推荐平台
- 页面左侧显示「平台」列表与「新增平台」按钮，下方为「推荐 API」「联网搜索」和「CLI 设置」入口；右侧展示对应详情。
- **推荐 API 表格**：提供 9 个预置平台（`6789API`、`comfly`、`Google Gemini`、`openrouter`、`千问`、`soon`、`超算互联网`、`amd`、`inferx`），支持按 `全部`、`待配置`、`已配置` 胶囊筛选并显示各组计数。点击「添加平台」自动带入名称与请求地址供用户确认或修改后保存；已配置项显示「管理配置」。

## 2. HTTP 平台配置与多 Key 管理
- 可编辑平台名称、请求地址和按能力分组（图像、聊天、视频、其他）的模型列表，支持[拉取上游模型](provider-model-discovery.md)或手动增删改。
- API Key 仅存储在操作系统凭据库，不写入项目源码或明文日志。每个 HTTP 平台最多保存 20 个 Key，列表显示备注名称、首尾掩码与启用圆点，可随时切换当前 Key 或删除指定 Key（旧版单 Key 升级后自动记为「默认 Key」）。
- **验证连接**：保存地址与 Key 后点击「验证连接」，探测上游模型接口；验证通过时就地显示「请求地址和 API Key 验证通过。」，失败时展示具体错误原因（如鉴权失败、地址不可达、HTTP 状态码或未保存新地址提示「请先保存新地址。」）。

## 3. CLI 设置与联网搜索
- 支持启用三个本机 CLI 能力：
  - **即梦 CLI**：使用本机或 Ubuntu WSL 登录态执行文生图与图生图，结果写入任务历史。
  - **GPT CLI (Codex)**：使用本机登录态执行文本对话与参考图分析。
  - **Antigravity CLI**：使用本机登录态执行文本对话。
- CLI 设置页显示可执行程序与登录态检测结果，提供官方文档链接与登录命令指引；未安装、未登录、超时或上游返回失败时显示可诊断的状态提示。
- **联网搜索（Tavily）**：支持保存与清除 Tavily API Key，以及执行「测试连接」：
  - 成功时提示「连接成功，返回 N 条搜索结果」并可正常在商品分析中勾选联网搜索；
  - 失败时展示明确错误（如「请输入 Tavily API Key」「连接 Tavily 失败，请检查网络后重试」或「Tavily 返回 HTTP <code>，请检查密钥和账户额度」）。

## 4. 接口依据
- CLI 命令与登录参数来源：[OpenAI Codex CLI 文档](https://developers.openai.com/codex/cli/reference)（`codex`）、[Antigravity CLI 文档](https://antigravity.google/docs/cli/headless/)（`agy`）、[即梦 CLI 文档](https://dreamina.capcut.com/tools/dreamina-cli)（`dreamina`）及各 CLI 的 `--help` 公开帮助输出。
- 联网搜索接口来源：[Tavily Search API 文档](https://docs.tavily.com/documentation/api-reference/endpoint/search)。
- 兼容模型协议来源：OpenAI 兼容 REST API 与 Google Gemini OpenAI 兼容端点文档。
