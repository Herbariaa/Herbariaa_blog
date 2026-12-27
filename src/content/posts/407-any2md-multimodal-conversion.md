---
title: Any2MD：把 Word、PDF、图片、音频、视频统一转成 Markdown
published: 2026-12-27
description: 原 Word2MD 升级为 Any2MD：保留 DOCX 结构转换，新增 PDF/图片 OCR、音频转写、视频抽帧 OCR，并提供本地安装包。
tags:
  - 项目复盘
  - 文档解析
  - OCR
  - 语音转写
category: 项目复盘
---

Any2MD 是原 Word2MD 的升级版：输入从 `.docx` 扩展到 PDF、图片、音频和视频，输出统一为结构化 Markdown。在线版可以直接用，也可以下载本地安装包，让 OCR 和语音转写都在自己的设备上运行。

- 在线：https://word2md-online.onrender.com
- 源码：https://github.com/Herbariaa/any2md
- 本地安装包：https://github.com/Herbariaa/any2md/releases/latest

## 支持的五类输入

| 类型 | 处理方式 | 输出 |
| --- | --- | --- |
| DOCX | OOXML 结构解析：标题、段落、列表、GFM 表格、行内格式、超链接、图片位置 | 保留结构的 Markdown |
| PDF | PyMuPDF 先提取文本层；文本过少的页面渲染为图片后走 RapidOCR | 按页组织的 Markdown |
| 图片 | RapidOCR 识别文字 | 图片文字 Markdown |
| 音频 | faster-whisper 转写 | 全文 + 带时间戳片段 |
| 视频 | ffmpeg 抽帧 OCR + 提取音轨转写 | 语音转写 + 按时间戳排列的画面文字 |

## 为什么这样设计

- **DOCX 保留原结构**：沿用 Word2MD v3 的解析器，按 `document.element.body` 顺序输出段落与表格，列表通过 `w:numPr` 与样式识别。
- **PDF 不盲目 OCR**：先尝试文本层，只有文本过少的扫描页才渲染成图片做 OCR，既快又省算力。
- **OCR / ASR 懒加载**：依赖没安装时服务仍能启动，`/health` 会报告 `capabilities`；上传不支持格式时返回明确错误，而不是整个服务挂掉。
- **音频解码用 ffmpeg**：把音频解码成 16k 单声道 float32 再交给 faster-whisper，避免 PyAV 版本差异导致的解码错误。
- **本地安装包**：`any2md-local-<version>.zip` 内含 `install.sh` / `install.ps1` 与 `run.sh` / `run.ps1`，安装后可用 `any2md convert` 或 `any2md serve`。模型与文件都在本机处理。

## 本地使用

```bash
# macOS / Linux：解压安装包后
./install.sh
./run.sh

# 或者直接用命令行
any2md convert report.pdf -o report.md
any2md convert meeting.mp3 --language zh --whisper-model small
any2md convert clip.mp4 --frame-interval 5 --max-frames 12
```

音频与视频需要系统安装 `ffmpeg`；首次转写会下载 faster-whisper 模型。在线版默认支持 DOCX / PDF / 图片，音视频建议使用本地安装包。

## 验证与限制

- 本机实测通过：真实图片 OCR、数字 PDF、扫描 PDF OCR、faster-whisper 音频转写、视频抽帧 OCR + 转写；测试 23 个通过。
- 在线服务已部署 v0.4.0，`/health` 显示 `pdf: true`、`ocr: true`；在线实例未安装 faster-whisper 与 ffmpeg，因此 `asr: false`。
- 已知限制：PDF 复杂表格/双栏/公式不保证还原；OCR 精度依赖图片质量；视频固定间隔抽帧，不识别镜头切换；长视频受 `max_frames` 限制。
