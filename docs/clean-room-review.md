# 干净室规格独立复核记录

- **复核人**：独立复核会话，未打开旧版源码（未读取 `D:\小美画布`、`D:\小美画布-经典画布迁移`、上游 `Infinite-Canvas` 及其任何文件）
- **复核日期**：2026-11-14
- **复核范围**：
  - `AGENTS.md`、`docs/clean-room.md`（仅作为检查依据）
  - `docs/mvp-spec.md`
  - `docs/roadmap.md`
  - `docs/specs/` 下 13 份：`api-cli-settings.md`、`appearance-settings.md`、`asset-directory.md`、`canvas-workspace.md`、`comfy-workflows.md`、`commerce-browser.md`、`deepseek-workbench.md`、`desktop-layout.md`、`frontend-parity.md`、`frontend-parity-verification.md`、`product-3d.md`、`provider-model-discovery.md`、`retouch-workspace.md`
- **检查方法**：逐份通读；对全部文档做关键词扫描（旧版路径、`static/`、`main.py`、`tools/`、`workflows/`、`.css`、`.js`、`.html`、接口路径、"逐行""照搬""1:1""复刻""源码""函数""类名""选择器""PhotoCraft" 等）。

## 一、逐文件结论

| 文件 | 结论 | 问题摘要（行号为文件内行号） |
| --- | --- | --- |
| `docs/mvp-spec.md` | 需修改 | L4 只有"不引用旧版实现"，缺少"规格来源"说明（截图、用户口述或公开文档）。L15–17 生图缺少空提示词、未选平台或模型等输入校验与报错文案；"支持取消，支持失败后重试"未说明取消后的状态与重试入口。L22–24 导入失败的报错未写。L38 把"存放在 SQLite 中"写成规格，属于实现层约束，应注明理由。L49 "暂不做"列出"ComfyUI 连接"，与 `comfy-workflows.md` 已有完整规格冲突，需对齐。 |
| `docs/roadmap.md` | 需修改 | L7–9 的导航清单不含"3D 软装"，而 `product-3d.md` L5 称全局导航含"3D 软装"，需对齐。L16 写出 `/v1/chat/completions` 与 `image_url` 字段名，属于接口实现细节，建议改为行为描述并在"接口依据"中附公开文档链接。L5 "第一批"与 `mvp-spec.md` L3 的范围（生图、素材库、设置、提示词库、历史）不一致，需说明两者关系。 |
| `docs/specs/api-cli-settings.md` | 需修改 | L8 "测试连接"只写了动作，没有成功或失败的结果与提示。L6 的 `agy` 为 CLI 命令名，建议在接口依据中注明其公开来源。L3 的来源说明清楚，本项不影响结论。 |
| `docs/specs/appearance-settings.md` | 需修改 | 全文缺少"规格来源"声明。L6 下拉框的字体和字号选项未列出。L9 "保存失败时提示用户"未写提示形式与文案。 |
| `docs/specs/asset-directory.md` | 需修改 | 全文缺少"规格来源"声明。L3 保存成功或失败的提示未写。L5 "分页浏览"未说明每页数量。L7 "目录为空时显示空素材列表，前提是素材库此前也为空"条件含糊，需改写成明确的状态表。 |
| `docs/specs/canvas-workspace.md` | 通过 | L3 来源说明清楚，约 1426 × 862 为黑盒布局参考。L7 "删除其他项目"暗示默认项目不可删除，建议写明。L16、L31 已覆盖导入与保存失败。仅需细化，不影响结论。 |
| `docs/specs/commerce-browser.md` | 通过 | L3 来源说明清楚。L5、L7 覆盖打开、后退、前进、重载和失败保留地址。L7 "独立权限范围"属于实现侧表述，建议改为用户可见结果（如登录状态是否保留）。 |
| `docs/specs/comfy-workflows.md` | 需修改 | L5 出现 `nodes`、`links` 字段名，L6 出现 `LoadImage` 节点类名。二者是公开格式的标识，应放入"接口依据"并注明来源，正文改为行为描述。缺少导入失败与服务未配置时的报错文案。 |
| `docs/specs/deepseek-workbench.md` | 需修改 | L31 "继续：与重试相同"语义不清，两个按钮行为一致，需说明区别或合并。L19 删除会话未说明是否二次确认。L39 附件格式与数量上限未写。L51 超时的提示文案未写。 |
| `docs/specs/desktop-layout.md` | 通过 | L3 记录了参考尺寸 1600 × 900、1920 × 1008，L5–L13 为可见布局、控件位置和颜色描述，属于允许的黑盒依据。未出现 CSS 选择器或类名。 |
| `docs/specs/frontend-parity.md` | 通过 | L3 来源说明清楚。表格区分"操作结果"与"待复测条件"，符合黑盒对比方式。L18 八行门禁仍待定，已如实标注。 |
| `docs/specs/frontend-parity-verification.md` | 需修改 | 这是验证记录，不是规格。L6、L10 出现 SQLite 表内容、Rust 单元测试、模拟 Tauri 接口等实现层描述，应与规格分开或加以标注。其中"已验证"的实测结论本复核无法核实。L16–17 的待验证项仍需保留。 |
| `docs/specs/product-3d.md` | 需修改 | L5 将"3D 软装"列为全局导航项，与 `roadmap.md` L7–9 的导航清单不一致，需对齐。L6 六视图输出的文件格式未写。L3 来源说明清楚，L5–L8 的行为描述基本完整。 |
| `docs/specs/provider-model-discovery.md` | 需修改 | 全文缺少"规格来源"声明。L3 直接写出 `/v1/models`、`/models` 接口路径，应移入"接口依据"并注明公开文档。L7 "显示反馈"未写具体文案。L11 的公开文档链接可保留。 |
| `docs/specs/retouch-workspace.md` | 需修改 | L3 "参考旧版内嵌 PhotoCraft 的可见界面"中的 PhotoCraft 是旧版内部组件名，应改为"旧版可见界面"。L3 没有明确的规格来源声明。L5 裁剪、旋转、亮度对比度的参数范围未写。L7 缺少打开失败与保存失败的提示文案。 |

**统计**：通过 4 份（`frontend-parity.md`、`desktop-layout.md`、`commerce-browser.md`、`canvas-workspace.md`）；需修改 11 份；不通过 0 份。

## 二、各项检查结果

1. **只描述用户可见行为**：大部分规格以输入、操作、结果和状态描述，符合要求。`provider-model-discovery.md`、`roadmap.md`、`comfy-workflows.md` 有个别接口路径或字段名，已列入修改清单。
2. **旧版函数名、类名、CSS 选择器、文件路径、代码片段、提示词正文、JSON 工作流、词典文本**：关键词扫描未发现旧版文件路径（`static/`、`main.py`、`tools/`、`workflows/`）、CSS 选择器、代码片段、提示词正文、词典文本。发现两类需处理的内容：`retouch-workspace.md` L3 的 PhotoCraft 内部组件名；`comfy-workflows.md` L5–L6 的 JSON 字段名和节点类名。
3. **"逐行""照搬""1:1 复刻源码"等表述**：全文未出现。`clean-room.md` 中的"逐行翻译"均为禁止性条款，不构成违规。尺寸、布局、颜色等黑盒依据已在 `desktop-layout.md`、`canvas-workspace.md`、`frontend-parity.md` 中记录。
4. **规格来源说明**：`frontend-parity.md`、`canvas-workspace.md`、`commerce-browser.md`、`desktop-layout.md`、`deepseek-workbench.md`、`product-3d.md`、`api-cli-settings.md` 有明确来源。`asset-directory.md`、`appearance-settings.md`、`provider-model-discovery.md`、`mvp-spec.md` 缺少来源声明。`retouch-workspace.md` 来源不明确。`roadmap.md` 以"用户界面截图与产品可见行为"说明来源，可接受。
5. **输入、输出、报错要素**：多数规格已覆盖。缺口集中在 `mvp-spec.md`（生图与导入的报错）、`asset-directory.md`、`appearance-settings.md`、`retouch-workspace.md`、`deepseek-workbench.md`（超时与附件）。

## 三、总体结论与修改清单

**总体结论**：规格整体符合干净室要求。没有文件包含旧版源码、旧版路径或可复制的正文内容，也未发现"逐行翻译"或"照搬"的倾向，因此无"不通过"项。但有 11 份文件需要修改后才能视为通过。在完成修改前，不建议进入实现。

**建议修改清单**（由规格作者修改，本复核未改动任何规格文件）：

1. `retouch-workspace.md` L3：将"旧版内嵌 PhotoCraft"改为"旧版可见界面"，补充明确的规格来源声明，并补全打开、保存失败的提示文案。
2. `provider-model-discovery.md` L3：将接口路径移入"接口依据"，并补充规格来源声明。L7 的"反馈"写出具体文案。
3. `product-3d.md` L5 与 `roadmap.md` L7–9：统一全局导航清单。L6 补充六视图输出格式。
4. `frontend-parity-verification.md`：把实现层描述（SQLite、Rust 测试、模拟 Tauri）与验证结论分开标注，并注明哪些结论未被独立复核。
5. `deepseek-workbench.md` L31：说明"继续"与"重试"的区别。L19 说明删除是否需要确认。L39 补充附件限制。L51 补充超时文案。
6. `comfy-workflows.md` L5–L6：将 JSON 字段名与节点类名移入"接口依据"，并补充导入失败与服务未配置的提示。
7. `asset-directory.md`：补充规格来源声明，写出保存的成功与失败提示。L7 改写为明确的状态表，L5 写明分页大小。
8. `appearance-settings.md`：补充规格来源声明，列出字体和字号选项，写出保存失败的提示形式。
9. `api-cli-settings.md` L8：写出测试连接的成功与失败结果。L6 为 CLI 命令名补充公开来源。
10. `mvp-spec.md`：补充规格来源声明与生图、导入的报错要素。L38 注明 SQLite 的理由。L49 与 `comfy-workflows.md` 的范围对齐。
11. `roadmap.md` L16：将接口名改为行为描述。L5 与 `mvp-spec.md` L3 的范围关系写明。

## 四、无法验证的项

以下事项本复核无法完成，需由有权限的人员另行处理：

- **与旧版的黑盒对比**：本复核按要求未打开旧版路径，因此无法核对规格是否与旧版行为一致。`frontend-parity.md` 的"待复测"项，以及 `frontend-parity-verification.md` 中的实测结论，均需由有权限的人员对照旧版输出完成。
- **八行相同片段扫描**：`AGENTS.md` 与 `clean-room.md` 要求对 `Infinite-Canvas` 做连续 8 行扫描，需访问上游仓库，本复核无法执行。`frontend-parity.md` L18 与 `frontend-parity-verification.md` L17 也标注为待定。
- **实现层的测试结果**：`cargo test`、`npm run build` 等门禁的结果，以及 Windows 原生应用的实测记录，本复核未运行，也未核实。
- **真实站点、ComfyUI、CLI 与在线模型的联调**：这些需要外部环境，不在本复核范围内。
