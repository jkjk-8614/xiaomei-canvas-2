# 小美画布问题管理

[提交反馈](https://github.com/jkjk-8614/xiaomei-canvas-2/issues/new/choose) · [待确认](https://github.com/jkjk-8614/xiaomei-canvas-2/issues?q=is%3Aissue+is%3Aopen+label%3A待确认) · [版本计划](https://github.com/jkjk-8614/xiaomei-canvas-2/milestones)

先查重。已有问题请补充版本、复现条件或使用场景。报告故障和功能建议分别使用对应表单，维护任务可用空白 Issue。请勿上传密钥、客户素材或未经脱敏的日志。

## 分派与排期

1. 新反馈自动标记「待确认」。维护者检查是否能复现、是否重复、验收条件是否明确。信息不足时保留标签并说明还缺什么。
2. 确认后移除「待确认」，选一个优先级。重复项链接到原问题，标记 duplicate 并关闭。
3. 确定版本后加入对应里程碑，开始处理时设置负责人。尚未排期的需求可保留在问题列表。
4. PR 写明关联编号和验证结果。合并即完成的使用 `Closes #编号`，需要安装包复验的使用 `Refs #编号`，复验后记录平台、版本和结果再关闭。
5. 发版前检查未关闭项。阻断问题解决后再发布，其余项明确延期原因并调整里程碑。发布后记录下载链接并关闭对应里程碑。

| 优先级 | 判断依据 |
| --- | --- |
| P0 | 数据丢失、普遍无法启动等阻断问题，立即处理 |
| P1 | 核心工作无法完成且没有可行替代方案 |
| P2 | 有替代方案的故障或常规功能改进 |
| P3 | 轻微体验问题或低频需求 |

## 代码检查

推送到 master 或向 master 提交 PR 时，GitHub Actions 在 Windows 上使用 Node.js 24 和 Rust stable 检查。可在 [代码检查](https://github.com/jkjk-8614/xiaomei-canvas-2/actions/workflows/ci.yml) 手动重跑。检查不会发布安装包。

在干净检出中复现检查：

```powershell
npm.cmd ci
npm.cmd run build
npm.cmd run lint
cargo +stable test --locked --lib --manifest-path src-tauri/Cargo.toml
cargo +stable check --locked --manifest-path src-tauri/Cargo.toml
```

代码改动遵守仓库的 [开发约定](AGENTS.md) 和 [许可证](LICENSE)。新增依赖需核对许可并同步更新 THIRD-PARTY-NOTICES.md。
