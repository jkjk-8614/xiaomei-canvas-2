# 第三方开源软件声明 (Third-Party Open Source Notices)

小美画布 (Xiaomei Canvas Next) 在构建与运行过程中使用了下列宽松许可证（MIT / Apache-2.0 / BSD / Public Domain）下的第三方开源组件。这些组件的著作权归各自原作者所有，并按其原始许可证条款授权使用。

---

## 一、前端依赖 (Frontend Dependencies)

| 组件名称 | 许可证 | 版权声明 / 上游地址 |
| --- | --- | --- |
| `react` / `react-dom` | MIT | Copyright (c) Meta Platforms, Inc. and affiliates. (https://github.com/facebook/react) |
| `@xyflow/react` (React Flow) | MIT | Copyright (c) 2019-present webkid GmbH (https://github.com/xyflow/xyflow) |
| `zustand` | MIT | Copyright (c) 2019 Paul Henschel (https://github.com/pmndrs/zustand) |
| `@tauri-apps/api` / `@tauri-apps/cli` | Apache-2.0 OR MIT | Copyright (c) 2019 - present, The Tauri Programme within The Commons Conservancy (https://github.com/tauri-apps/tauri) |

---

## 二、Rust 后端依赖 (Rust Crate Dependencies)

| Crate 名称 | 许可证 | 版权声明 / 上游地址 |
| --- | --- | --- |
| `tauri` / `tauri-build` / `tauri-plugin-log` | Apache-2.0 OR MIT | Copyright (c) 2019 - present, The Tauri Programme within The Commons Conservancy (https://github.com/tauri-apps/tauri) |
| `serde` / `serde_json` | Apache-2.0 OR MIT | Copyright (c) Erickson, Tolnay and contributors (https://github.com/serde-rs/serde) |
| `thiserror` | Apache-2.0 OR MIT | Copyright (c) David Tolnay (https://github.com/dtolnay/thiserror) |
| `rusqlite` | MIT | Copyright (c) The rusqlite developers (https://github.com/rusqlite/rusqlite) |
| `SQLite` (bundled via `libsqlite3-sys`) | Public Domain | https://www.sqlite.org/copyright.html |
| `reqwest` | Apache-2.0 OR MIT | Copyright (c) Sean McArthur (https://github.com/seanmonstar/reqwest) |
| `keyring` | Apache-2.0 OR MIT | Copyright (c) WaltherChen, hwchen and contributors (https://github.com/hwchen/keyring-rs) |
| `rfd` (Rusty File Dialogs) | MIT | Copyright (c) PolyMeilex (https://github.com/PolyMeilex/rfd) |
| `uuid` | Apache-2.0 OR MIT | Copyright (c) Ashley Mannix, Dylan DPC, Hunar Roop Kahlon and contributors (https://github.com/uuid-rs/uuid) |
| `base64` | Apache-2.0 OR MIT | Copyright (c) Alice Maz, Marshall Pierce (https://github.com/marshallpierce/rust-base64) |
| `log` | Apache-2.0 OR MIT | Copyright (c) The Rust Project Developers (https://github.com/rust-lang/log) |

---

## 三、MIT License 标准全文

```text
MIT License

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

---

## 四、Apache License 2.0 摘要说明

双许可（`Apache-2.0 OR MIT`）组件在本产品中均选择适用 MIT 许可证条款分发；亦可参阅 Apache License, Version 2.0 标准全文：http://www.apache.org/licenses/LICENSE-2.0
