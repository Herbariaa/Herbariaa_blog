# Herbaria's Blog

Personal technical blog of **Chenglin Du ([Herbariaa](https://github.com/Herbariaa))** — a full-stack AI engineer working on LLM applications (RAG / Agents) and algorithm engineering.

- Live site: **https://herbaria.blog**
- About: https://herbaria.blog/about/
- GitHub: https://github.com/Herbariaa

## Featured posts

- [补齐 vLLM / QLoRA / Spring Boot 网关：三个仓库的当前进度与边界](https://herbaria.blog/posts/408-vllm-qlora-gateway-progress/)
- [Any2MD：把 Word、PDF、图片、音频、视频统一转成 Markdown](https://herbaria.blog/posts/407-any2md-multimodal-conversion/)
- [四个开源项目的设计取舍、指标口径与边界](https://herbaria.blog/posts/406-project-design-notes/)
- [CUDA 回测 15min→2min：把生产指标拆成可复现的 benchmark](https://herbaria.blog/posts/403-cuda-backtest-benchmark/)
- [TensorRT FP16 延迟减半，AUC 只降 0.001：精度回归怎么做](https://herbaria.blog/posts/404-tensorrt-fp16-accuracy-regression/)
- [RAG Recall@5 0.72→0.86：200 条评测集、重排收益与失败分析](https://herbaria.blog/posts/405-rag-recall-evaluation/)
- [从零做一个可评测的中文 RAG：分块、RRF 融合与重排的真实收益](https://herbaria.blog/posts/400-docrag-rag-evaluation/)
- [同一道带约束的优化题，我用 Python 和 C++ 各写了一遍](https://herbaria.blog/posts/401-invest-opt-engine-python-cpp/)
- [给工具调用型 Agent 加五道闸：审批、预算、重试、脱敏与审计](https://herbaria.blog/posts/402-agent-guard-tool-calling/)

## What is in the blog

- **项目复盘** — design decisions, measured results and known limits behind [docrag](https://github.com/Herbariaa/docrag), [invest-opt-engine](https://github.com/Herbariaa/invest-opt-engine), [agent-guard](https://github.com/Herbariaa/agent-guard) and [ai-prod-bench](https://github.com/Herbariaa/ai-prod-bench).
- **工程笔记** — study notes on Linux, Python, databases, PyTorch, LLM serving and agent frameworks.

Public benchmark numbers include reproduction commands; production reference numbers from company projects are labelled separately from synthetic results, and synthetic demo data is labelled as such.

## 关于笔记时间

部分学习笔记的 `published` 时间按本地 Obsidian 笔记库的写作/整理时间填写；2026-12 对旧笔记的标题、标签、分类和日期做过一次统一整理，并补充了新的学习笔记。项目复盘与 benchmark 文章按实际发布时间记录。

## Stack

Astro 7 · Firefly theme (MIT) · Pagefind search · Mermaid / KaTeX · RSS + sitemap · Cloudflare Workers

## Local development

```bash
pnpm install
pnpm dev      # local dev server
pnpm build    # production build into dist/
```

## License

Blog content © 2026 Chenglin Du. The theme and third-party dependencies keep their own licenses; see [LICENSE](LICENSE) and dependency metadata for details.
