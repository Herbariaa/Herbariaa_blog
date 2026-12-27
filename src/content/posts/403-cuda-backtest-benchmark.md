---
title: CUDA 回测 15min→2min：把生产指标拆成可复现的 benchmark
published: 2026-12-27
description: 一次批量资产回测从 15min 到 2min 的生产结果，以及如何用合成负载复现 fused kernel、合并访存和数值对拍；公开仓库在 RTX 3070 上实测了 CPU/CUDA 对比，并与生产结果分开记录。
tags:
  - CUDA
  - 推理加速
  - benchmark
category: 项目复盘
pinned: true
---

一个比较有代表性的生产结果，是“10 万级资产回测从 15min 降到 2min”。这个数字来自公司项目，代码和数据不能公开；但**为什么能快、怎么测、怎么证明没算错**可以公开。我把这部分拆成了一个合成 benchmark：[Herbariaa/ai-prod-bench](https://github.com/Herbariaa/ai-prod-bench)。

> **先说口径**：15min→2min（7.5×）、峰值显存 18GB→9GB、相对误差 <1e-6 是生产环境结果；公开仓库是**同方法的合成负载**，不是公司 workload 的复制品。本文不把生产数字写成公开 benchmark 的实测结果。

## 生产结果与测量口径

生产场景是批量资产估值与策略回测：一批约 10 万个资产，每个资产沿时间轴做路径依赖计算。原始 CPU 版本单批约 15min；迁移到单卡 RTX 4090 24GB 后约 2min，峰值显存从 18GB 降到 9GB，和 CPU 基线的相对误差小于 `1e-6`。

这里的 15/2 = 7.5，所以写“7.5×”比“约 7 倍”更准确。生产口径还要补三件事：CPU 基线型号/核数、是否端到端包含 H2D/D2H、重复几次取中位数。这三点不写清楚，数字的说服力会打折扣；不清楚的话，不要把结论说得比实际更确定。

## 公开 benchmark 的设计

合成负载是 `100,000 assets × 2,520 days × 4 factors`。每个资产的日收益由 4 个因子线性组合得到，然后在同一趟循环里计算：

- 期末价值 `value`；
- 最大回撤 `max_drawdown`；
- 年化波动率 `vol`。

输入布局是 `loadings[K, N]` 和 `factors[T, K]`。线程按资产编号 `i` 映射，warp 内相邻线程读相邻资产，所以 `loadings` 是合并访存；`factors[t, :]` 只有 4 个 float，同一 warp 广播读取。每个线程先把 4 个 loading 装进寄存器，再沿 `T` 循环，不需要把中间结果写回全局内存。

核心循环可以压缩成下面这样：

```cuda
float w[4];
for (int k = 0; k < 4; ++k) w[k] = loadings[k * n_assets + i];

float value = 1.0f, peak = 1.0f, max_dd = 0.0f;
float sum_r = 0.0f, sum_r2 = 0.0f;
for (int t = 0; t < n_days; ++t) {
    float r = 0.0f;
    for (int k = 0; k < 4; ++k) r += w[k] * factors[t * 4 + k];
    value *= (1.0f + r);
    peak = fmaxf(peak, value);
    max_dd = fmaxf(max_dd, (peak - value) / peak);
    sum_r += r;
    sum_r2 += r * r;
}
```

这段代码的优化点不是“用了 CUDA”四个字，而是三件事：**单 kernel 融合**（三个指标共享同一趟 `T` 循环）、**合并访存**（线程沿资产维连续）、**寄存器复用**（4 个 loading 不重复从全局内存读）。CPU 参考实现用同样的 float32 累加顺序，测试里用 `np.allclose` 对拍。

## 公开仓库实际跑出了什么

我当前机器是 Apple M4 Pro，没有 NVIDIA GPU，所以仓库里最早只有 CPU 参考路径：`100,000 × 2,520 × 4` 的单线程 C++ 参考实现，5 次中位数 **257.48ms**；`results/cuda_cpu_full.json` 里 `"cuda": null`。后来协作者 [linox1953](https://github.com/linox1953) 在 RTX 3070 8GB（`sm_86`）上运行了同一套 harness，结果已提交到 `results/cuda_results.json`（PR #5）。

RTX 3070 实测（CUDA 12.8.61，驱动 595.112.07，5 次中位数）：

| CPU 中位 | CUDA 中位 | speedup | max_abs_diff |
| ---: | ---: | ---: | ---: |
| 412.17 ms | 5.905 ms | 69.80× | 4.17e-6 |

这个 **69.80× 是合成负载下单线程 C++ CPU 参考与 CUDA kernel 的对比**，不能当成生产 RTX 4090 的 7.5×：两者的数据量、CPU 基线和 H2D 传输量都不同。仓库同时保留 `results/cuda_cpu_full.json`（M4 Pro，CPU-only）和 `results/cuda_results.json`（RTX 3070）两份记录；复现步骤见 README 与 `docs/RTX3070_RUNBOOK.md`。在 4090 上执行：

```bash
make -C cuda cuda                 # 默认 ARCH=sm_89
python -m prodbench.cuda.benchmark \
  --device cuda --config configs/cuda.json \
  --out results/cuda_results.json
```

输出会包含 CPU 中位数、CUDA 中位数、端到端 speedup、设备名和 `max_abs_diff`。`max_abs_diff` 是正确性门槛：如果它超过容差，速度再快也不能要。

## 为什么生产是 7.5×，公开 benchmark 不承诺同样倍数

生产 workload 的 H2D 数据量、数据复杂度、CPU 基线都和这个合成负载不同。公开 harness 主要隔离的是 fused kernel 与合并访存路径；它没有复制生产规模的主机到设备拷贝，因此不能拿它证明“pinned memory 一定带来 7.5×”。反过来，如果合成负载在 4090 上跑出 12×，也不能直接拿去替换生产数字。

可复现的结论应该分三层写：

| 层级 | 能说什么 | 不能说什么 |
| --- | --- | --- |
| 生产结果 | 同一数据口径下 15min→2min、18GB→9GB、误差 <1e-6 | 公开仓库跑出了同样的数 |
| 合成 benchmark | kernel 路径、正确性对拍、CPU 基线可复现 | 合成 speedup 等于生产 speedup |
| 优化手段 | fused kernel、合并访存、寄存器复用、异步拷贝 | 每个手段单独贡献了多少倍 |

## 几个实现细节问题

**“为什么 GPU 能快 7 倍？”** 先讲瓶颈：CPU 版本是逐资产的长循环，计算密度低；GPU 把资产维并行，warp 内访存连续，三个指标共享一趟循环，少了中间结果落盘。再讲边界：如果数据量太小、H2D 占比太高，GPU 可能反而慢。

**“18GB→9GB 是怎么降的？”** 要说明是否同一 batch、同一吞吐、同一输入规模；如果 batch 变了，显存下降不能直接归因于优化。生产上可能是混合精度、分块归约和 kernel 融合共同作用，公开合成负载没有复现这组显存数字。

**“怎么证明没算错？”** 用同一组输入对拍 CPU/CUDA 的期末价值、最大回撤、波动率，报告最大绝对/相对误差；再检查 `max_abs_diff` 是否随规模稳定。仓库里的 `tests/test_cuda_cpu.py` 先在 CPU 路径上验证了数学实现，GPU 路径的 parity 由 benchmark 输出。

## 仓库与复现

- 源码、配置、测试：[Herbariaa/ai-prod-bench](https://github.com/Herbariaa/ai-prod-bench)
- 方法说明：[docs/methodology.md](https://github.com/Herbariaa/ai-prod-bench/blob/master/docs/methodology.md)
- CUDA 目录：[cuda/README.md](https://github.com/Herbariaa/ai-prod-bench/blob/master/cuda/README.md)
- 相关文章：[TensorRT FP16 延迟减半，AUC 只降 0.001](/posts/404-tensorrt-fp16-accuracy-regression/)、[RAG Recall@5 0.72→0.86](/posts/405-rag-recall-evaluation/)

小结：生产数字是结果，公开 benchmark 是方法；两者分开记录，便于核对测量口径。
