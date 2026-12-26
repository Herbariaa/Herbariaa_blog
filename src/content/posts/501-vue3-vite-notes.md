---
title: "Vue 3 + Vite 笔记：组合式 API、路由与工程化"
published: 2026-09-28
description: "Vue 3 前端开发笔记：组合式 API、组件通信、Vue Router、状态管理、Vite 配置、TypeScript 与 Tailwind CSS、接口封装和构建部署。"
tags:
  - "Vue3"
  - "Vite"
  - "TypeScript"
  - "Vue Router"
  - "Tailwind CSS"
category: "前端与全栈"
---

Vue 3 的组合式 API 让逻辑可以按功能组织，配合 Vite 开发体验和构建速度都比较好。这篇笔记以中后台和管理平台常见需求为主。

## 组合式 API

- `ref` 定义基本类型或需要整体替换的响应式值，模板中自动解包；`reactive` 定义对象。
- `computed` 用于派生状态，带缓存；`watch` / `watchEffect` 用于副作用，注意清理定时器和事件监听。
- 组件通信：父传子用 props，子传父用 emit；跨层级用 `provide` / `inject`；复杂共享状态用 Pinia。

```vue
<script setup lang="ts">
import { computed, ref } from 'vue';

const props = defineProps<{ items: number[]; max: number }>();
const emit = defineEmits<{ (e: 'select', value: number): void }>();

const selected = ref<number | null>(null);
const total = computed(() => props.items.reduce((a, b) => a + b, 0));
</script>

<template>
  <p>总计：{{ total }}</p>
  <button v-for="item in items" :key="item" @click="emit('select', item)">
    {{ item }}
  </button>
</template>
```

## 路由与状态管理

- 使用 Vue Router 4，路由懒加载：`component: () => import('./views/AboutView.vue')`；`meta` 存标题、权限等。
- 权限控制可以在全局前置守卫里检查登录态和角色；按钮级权限用自定义指令或 `v-if`。
- Pinia 按业务域拆 store，避免一个巨大 store；异步请求放在 action 中，并处理 loading / error 状态。
- 请求封装统一 baseURL、超时、鉴权和错误提示；接口类型用 TypeScript 定义，减少前后端字段不一致。

## Vite 工程化

- 环境变量以 `VITE_` 开头，通过 `import.meta.env` 读取；不同环境使用 `.env.development` / `.env.production`。
- 配置路径别名、代理和构建输出目录；构建产物带 hash，便于 CDN 长期缓存。
- Tailwind CSS 等样式方案通过 Vite 插件接入；组件样式尽量局部化，避免全局污染。
- 大依赖按需加载或拆包，使用 `rollup-plugin-visualizer` 分析体积；图片做压缩和懒加载。
- 类型检查用 `vue-tsc --noEmit`，并放入 CI；提交前跑格式化和 lint。

## 构建与部署

- 静态资源部署到 CDN 或对象存储，Nginx 配置 history 路由回退到 `index.html`。
- 环境相关的 API 地址通过环境变量注入，不在代码中写死。
- 发布前做冒烟测试：登录、核心页面、接口异常、移动端布局。

MilitAI 平台的前端就是 Vue 3 + Vite + TypeScript + Tailwind CSS 的静态站点，源码和本地开发命令见 [MilitAI](https://github.com/Herbariaa/MilitAI)。
