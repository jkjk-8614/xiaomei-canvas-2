# HTTP 平台模型拉取

在「API 设置」选中 HTTP 平台，保存请求地址与 API Key 后，点击「拉取模型」。应用使用平台配置请求 OpenAI 兼容的模型列表接口。域名根地址使用 `/v1/models`，已有路径的地址在该路径后追加 `/models`。

「选择模型」按生图、聊天、视频和其他分组展示候选项，支持按模型 ID 搜索。优先使用上游提供的输出类型，缺少类型时根据模型 ID 推断。已在表单里的模型标为「已添加」。勾选模型并确认后，将模型 ID 去重加入表单，点击「保存」后写入该平台的模型列表。

取消选择、拉取失败或上游返回空列表时，保留表单里的模型。缺少 Key、超时或接口异常时显示反馈。更改已保存的地址或 Key 后，重新拉取对应配置的模型。

平台详情按类型显示模型卡片。每组支持添加、编辑、删除模型，也可以调整模型类型。点击「保存」同时保存模型 ID 和分组。已有模型缺少分组时根据模型 ID 推断。

接口格式见 [OpenAI List models](https://developers.openai.com/api/reference/resources/models/methods/list)、[New API 模型列表](https://docs.newapi.ai/zh/docs/api/ai-model/models/list/listmodels)和 [OpenRouter List models](https://openrouter.ai/docs/api/api-reference/models/get-models)。
