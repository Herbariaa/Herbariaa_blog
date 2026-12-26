# Herbaria's Blog

Personal technical blog of **Chenglin Du ([Herbariaa](https://github.com/Herbariaa))** — a full-stack AI engineer working on LLM applications (RAG / Agents) and algorithm engineering.

- Live site: **https://herbaria.blog**
- About: https://herbaria.blog/about/
- GitHub: https://github.com/Herbariaa

## Featured posts

- [从零做一个可评测的中文 RAG：分块、RRF 融合与重排的真实收益](https://herbaria.blog/posts/400-docrag-rag-evaluation/)
- [同一道带约束的优化题，我用 Python 和 C++ 各写了一遍](https://herbaria.blog/posts/401-invest-opt-engine-python-cpp/)
- [给工具调用型 Agent 加五道闸：审批、预算、重试、脱敏与审计](https://herbaria.blog/posts/402-agent-guard-tool-calling/)

## What is in the blog

- **项目复盘** — design decisions, measured results and known limits behind [docrag](https://github.com/Herbariaa/docrag), [invest-opt-engine](https://github.com/Herbariaa/invest-opt-engine) and [agent-guard](https://github.com/Herbariaa/agent-guard).
- **工程笔记** — study notes on Linux, Python, databases, PyTorch, LLM serving and agent frameworks.

All benchmark numbers are measured locally with reproduction commands in the posts; synthetic demo data is labelled as such.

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
