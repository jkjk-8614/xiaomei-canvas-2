# API 与 CLI 设置

以旧版 API 设置截图及运行中的界面为行为依据。页面左侧显示已添加的平台、推荐 API、联网搜索和 CLI 入口。右侧显示推荐表格或选中平台的设置。推荐表格可筛选全部、待配置和已配置。选择推荐项会填写名称和地址，用户可修改后保存。

- HTTP 平台可修改名称、请求地址和模型列表，或[拉取上游模型并选择要添加的模型](provider-model-discovery.md)。Key 单独保存在系统凭据库。
- 即梦 CLI 使用当前系统或 Ubuntu WSL 的本机登录状态，支持文生图和图生图，下载结果进入现有任务历史。GPT CLI 使用 Codex 本机登录，支持文本与本地参考图。Antigravity CLI 使用 agy 本机登录，支持文本。两种聊天 CLI 都进入现有对话平台选择器。
- CLI 设置显示可执行程序检测结果，提供安装文档与登录命令。没有安装、缺少登录、超时和上游失败时显示可诊断的状态。
- 联网搜索设置支持保存、清除 Tavily Key 和测试连接。商品分析可逐次选择是否使用搜索，搜索结果与来源加入分析上下文。

接口依据为 [OpenAI CLI 文档](https://developers.openai.com/codex/cli/reference)、[Antigravity CLI 文档](https://antigravity.google/docs/cli/headless/)、[即梦 CLI 文档](https://dreamina.capcut.com/tools/dreamina-cli)及本机 CLI 帮助，以及 [Tavily 搜索文档](https://docs.tavily.com/documentation/api-reference/endpoint/search)。
