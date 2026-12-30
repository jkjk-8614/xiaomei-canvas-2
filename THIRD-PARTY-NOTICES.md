# 第三方开源软件声明 (Third-Party Open Source Notices)

小美画布 (Xiaomei Canvas Next) 在构建与运行过程中使用了下列宽松许可证（MIT / Apache-2.0 / BSD / Public Domain）下的第三方开源组件。这些组件的著作权归各自原作者所有，并按其原始许可证条款授权使用。

---

## 可选外部视频工具

用户可自行选择从 [Gyan 的 GitHub 发布页](https://github.com/GyanD/codexffmpeg/releases/tag/9.1) 或 [gyan.dev](https://www.gyan.dev/ffmpeg/builds/) 下载 FFmpeg 9.1 Essentials。小美画布通过独立命令行进程调用 ffmpeg.exe 和 ffprobe.exe，不链接其库，安装包不包含这些程序。[FFmpeg 项目及许可说明](https://ffmpeg.org/legal.html)

## 可选本地深度估计模型

Depth Anything V2 Small（Depth Anything 作者，onnx-community 转换），Apache License 2.0。首次使用本地深度视频功能时下载原始 ONNX 权重，未修改模型，权重不随安装包分发。[模型与版本](https://huggingface.co/onnx-community/depth-anything-v2-small/tree/4472b7362082ad9968fee890ca0f1e5aca36b93d) · [许可文本](https://www.apache.org/licenses/LICENSE-2.0)

## 可选本地人像关键点模型

MediaPipe Face Landmarker（478 点人脸网格）与 MediaPipe Pose Landmarker Lite（33 点人体姿态），Google LLC，Apache License 2.0。首次使用画布「人像精修」及「身材塑形」时按需下载原始 `.task` 模型包至本机缓存目录，未修改模型，权重不随安装包分发。[MediaPipe Solutions](https://github.com/google-ai-edge/mediapipe) · [许可文本](https://www.apache.org/licenses/LICENSE-2.0)

## 一、前端依赖 (Frontend Dependencies)

| 组件名称 | 许可证 | 版权声明 / 上游地址 |
| --- | --- | --- |
| `react` / `react-dom` | MIT | Copyright (c) Meta Platforms, Inc. and affiliates. (https://github.com/facebook/react) |
| `@xyflow/react` (React Flow) | MIT | Copyright (c) 2019-present webkid GmbH (https://github.com/xyflow/xyflow) |
| `zustand` | MIT | Copyright (c) 2019 Paul Henschel (https://github.com/pmndrs/zustand) |
| `@tauri-apps/api` / `@tauri-apps/cli` | Apache-2.0 OR MIT | Copyright (c) 2019 - present, The Tauri Programme within The Commons Conservancy (https://github.com/tauri-apps/tauri) |
| `@mediapipe/tasks-vision` | Apache-2.0 | Copyright (c) Google LLC (https://github.com/google-ai-edge/mediapipe) — 同源离线 WASM 运行时位于 `public/mediapipe/wasm/` |
| `PhotoCraft` (`photocraft-web` v0.23.1) | MIT OR Apache-2.0 | Copyright (c) ArtCraft / storytold contributors (https://github.com/storytold/photocraft) — 完整许可证与归属声明见 `public/photocraft/LICENSE-MIT`、`LICENSE-APACHE`、`NOTICE`、`ATTRIBUTION.md` |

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
| `image` | Apache-2.0 OR MIT | The image-rs Developers (https://github.com/image-rs/image) |
| `png` | MIT OR Apache-2.0 | The image-rs Developers (https://github.com/image-rs/image-png) |
| `libwebp-sys` | MIT | XianYou, Kornel Lesiński and contributors (https://github.com/NoXF/libwebp-sys) |
| libwebp（由 `libwebp-sys` 随附） | BSD-3-Clause | Copyright (c) 2010, Google Inc. (https://chromium.googlesource.com/webm/libwebp/) |
| `vtracer` | MIT OR Apache-2.0 | Chris Tsang and contributors (https://github.com/visioncortex/vtracer) |
| `visioncortex`（`vtracer` 依赖） | MIT OR Apache-2.0 | Vision Cortex contributors (https://github.com/visioncortex/visioncortex) |
| `ag-psd` | MIT | Vasyanator and contributors (https://github.com/Vasyanator/ag-psd-rs) |
| `zip` | MIT | zip-rs contributors (https://github.com/zip-rs/zip2) |
| `quick-xml` | MIT | Johann Tuffe and contributors (https://github.com/tafia/quick-xml) |
| `calamine` | MIT | Johann Tuffe and contributors (https://github.com/tafia/calamine) |
| `lopdf` | MIT | Copyright (c) 2016 Junfeng Liu (https://github.com/J-F-Liu/lopdf) |
| `windows` / `windows-sys` / `windows-core` | MIT OR Apache-2.0 | Microsoft Corporation (https://github.com/microsoft/windows-rs) |
| `winreg` | MIT | Igor Shaula and contributors (https://github.com/gentoo90/winreg-rs) |
| `webview2-com` | MIT | Copyright (c) Microsoft Corporation / wry contributors (https://github.com/wravery/webview2-rs) |
| `dunce` | CC0-1.0 OR MIT-0 OR Apache-2.0 | Kornel Lesiński and contributors (https://gitlab.com/kornelski/dunce) |
| `ort` / `ort-sys` | Apache-2.0 OR MIT | pyke.io and contributors (https://github.com/pykeio/ort) |
| ONNX Runtime | MIT | Copyright (c) Microsoft Corporation (https://github.com/microsoft/onnxruntime) |
| `sha2` | Apache-2.0 OR MIT | RustCrypto Contributors (https://github.com/RustCrypto/hashes) |
| `md-5` | Apache-2.0 OR MIT | RustCrypto Contributors (https://github.com/RustCrypto/hashes) |
| `chrono` | MIT OR Apache-2.0 | Chrono contributors (https://github.com/chronotope/chrono) |
| `ring` | Apache-2.0 AND ISC | Brian Smith and contributors (https://github.com/briansmith/ring) |
| U²-NetP 模型 | Apache-2.0 | Xuebin Qin et al. (https://github.com/xuebinqin/U-2-Net), ONNX 发布来自 rembg (https://github.com/danielgatis/rembg/releases/tag/v0.0.0) |
| `log` | Apache-2.0 OR MIT | Copyright (c) The Rust Project Developers (https://github.com/rust-lang/log) |

### libwebp 许可证

```text
Copyright (c) 2010, Google Inc. All rights reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are
met:

  * Redistributions of source code must retain the above copyright
    notice, this list of conditions and the following disclaimer.

  * Redistributions in binary form must reproduce the above copyright
    notice, this list of conditions and the following disclaimer in
    the documentation and/or other materials provided with the
    distribution.

  * Neither the name of Google nor the names of its contributors may
    be used to endorse or promote products derived from this software
    without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS
"AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT
LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR
A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT
HOLDER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL,
SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT
LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE,
DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY
THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
(INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```

参见 [libwebp 的附加专利授权](https://chromium.googlesource.com/webm/libwebp/+/refs/heads/main/PATENTS)。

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

---

## 五、开发与构建依赖 (Development & Build Dependencies)

以下组件仅用于开发、构建、类型检查与代码检查，不随应用分发。

| 组件名称 | 许可证 | 版权声明 / 上游地址 |
| --- | --- | --- |
| `typescript` | Apache-2.0 | Copyright (c) Microsoft Corporation (https://github.com/microsoft/TypeScript) |
| `vite` | MIT | Copyright (c) 2019-present, VoidZero Inc. and Vite contributors (https://github.com/vitejs/vite) |
| `@vitejs/plugin-react` | MIT | Copyright (c) 2019-present, Yuxi (Evan) You and Vite contributors (https://github.com/vitejs/vite-plugin-react) |
| `oxlint` | MIT | Copyright (c) 2024-present VoidZero Inc. & Contributors; Copyright (c) 2023 Boshen (https://github.com/oxc-project/oxc) |
| `@types/node` | MIT | Copyright (c) Microsoft Corporation (https://github.com/DefinitelyTyped/DefinitelyTyped) |
| `@types/react` | MIT | Copyright (c) Microsoft Corporation (https://github.com/DefinitelyTyped/DefinitelyTyped) |
| `@types/react-dom` | MIT | Copyright (c) Microsoft Corporation (https://github.com/DefinitelyTyped/DefinitelyTyped) |

---

## 六、待确认的依赖（未在白名单内，尚未获批准）

以下组件的许可证为 MPL-2.0 或 CDLA-Permissive-2.0，不在 `AGENTS.md` 规定的宽松许可证白名单（MIT / Apache-2.0 / BSD / ISC 等）内。它们不是 GPL/AGPL，但在获得明确批准前，请勿新增或扩大使用范围。

| 组件 | 版本 | 许可证 | 引入路径 |
| --- | --- | --- | --- |
| `lightningcss` (npm) | 1.33.0 | MPL-2.0 | Vite 的 CSS 构建工具，仅构建时使用 |
| `cssparser` (crate) | 0.37.0 / 0.38.0 | MPL-2.0 | Tauri/WebView 传递依赖 |
| `cssparser-macros` (crate) | 0.7.1 | MPL-2.0 | `cssparser` 传递依赖 |
| `selectors` (crate) | 0.38.0 / 0.41.0 | MPL-2.0 | `cssparser` 传递依赖 |
| `dtoa-short` (crate) | 0.3.5 | MPL-2.0 | `cssparser` 传递依赖 |
| `option-ext` (crate) | 0.2.0 | MPL-2.0 | 目录路径相关的传递依赖 |
| `webpki-roots` (crate) | 1.0.12 | CDLA-Permissive-2.0 | TLS 根证书数据，`reqwest` 传递依赖 |

处理方式待定：批准保留（需补充上述许可证全文与版权声明），或替换依赖。

## Browser tests (development only)

- [playwright-core 1.66.0](https://github.com/microsoft/playwright) — Microsoft Corporation, Apache-2.0. See node_modules/playwright-core/LICENSE, NOTICE and ThirdPartyNotices.txt.

## Codex icon — Lobe Icons (https://github.com/lobehub/lobe-icons)

MIT License

Copyright (c) 2023 LobeHub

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
