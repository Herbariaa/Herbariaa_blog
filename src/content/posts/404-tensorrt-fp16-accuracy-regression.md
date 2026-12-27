---
title: TensorRT FP16 延迟减半，AUC 只降 0.001：精度回归怎么做
published: 2026-12-27
description: 风险评分 MLP 用 TensorRT FP16 把 batch=32 延迟从 8.5ms 降到 4.2ms，AUC 从 0.892 变为 0.891；公开仓库复现 ONNX 导出、FP16 engine 和 AUC 回归协议。
tags:
  - TensorRT
  - FP16
  - 推理加速
category: 项目复盘
pinned: true
---

生产上给风险评分 MLP 做 TensorRT FP16 时，除了延迟，还需要确认**延迟下降后模型的排序能力是否保持**。结果是：batch=32 下单次推理从 8.5ms 降到 4.2ms，同测试集 AUC 从 0.892 变为 0.891。这个 0.001 的绝对下降可以接受，但它必须被测量，而不是被假设。

公开复现放在 [Herbariaa/ai-prod-bench](https://github.com/Herbariaa/ai-prod-bench) 的 `tensorrt/` 目录。与上一篇 CUDA 相同，生产数字来自公司环境；公开仓库使用合成模型复现同一套方法，并已在 RTX 3070 上实测 FP32/FP16。

## 生产结果的口径

| 项目 | 数值 |
| --- | --- |
| 模型 | 64 维输入的风险评分 MLP |
| 精度 | FP32 → FP16 |
| batch | 32 |
| 延迟 | 8.5ms → 4.2ms（约 2.0×） |
| AUC | 0.892 → 0.891（绝对 −0.001） |

这里有两个容易写错的点。第一，8.5/4.2≈2.02，说“约 2 倍”比“延迟下降 50.6%”更直观。第二，AUC 是无阈值指标；生产验收还要看选定阈值下的通过率、坏样本召回、KS 和概率校准。AUC 只降 0.001 不等于“所有阈值下都没问题”，但它是第一道回归门槛。

## 公开 benchmark 做了什么

合成模型是 `64 → 128 → 64 → 1` 的 ReLU MLP，输出经过 Sigmoid。数据是 20,000 条 64 维合成样本，按 8:2 切分，训练集 16,000、测试集 4,000。模型用 sklearn 的 `MLPClassifier` 训练，然后把 `coefs_` 和 `intercepts_` 手工导出成 ONNX 的 `MatMul → Add → Relu → MatMul → Add → Relu → MatMul → Add → Sigmoid`，输入是动态 batch `["batch", 64]`，opset 17。

导出后先用 ONNX Runtime 在 CPU 上对拍：合成模型的 FP32 AUC 是 **0.8908**，ONNX Runtime 与 sklearn 的最大绝对概率差是 **1.19e-7**。这说明“权重到 ONNX 图”这一步没有写错；TensorRT 的精度差异可以在这之后单独归因。

GPU 脚本 `prodbench/tensorrt/benchmark.py` 会做三件事：

1. 用同一个 ONNX 文件分别构建 FP32 和 FP16 engine；
2. 在 `batch=32`、warmup=200、iterations=1000 下，用 CUDA event 记录每次 engine execution 的 P50/P95 延迟和 QPS；
3. 用同一个 4,000 条测试集跑 FP32/FP16 输出，分别计算 AUC，输出 `auc_delta` 和 `latency_speedup`。

```bash
pip install -r requirements-gpu.txt
python -m prodbench.tensorrt.export --config configs/tensorrt.json --out artifacts
python -m prodbench.tensorrt.benchmark \
  --config configs/tensorrt.json --out results/tensorrt_results.json
```

我当前机器没有 NVIDIA GPU，所以仓库里最早 checked-in 的是 `results/tensorrt_export_metrics.json`：只有 ONNX FP32 的 AUC 和对拍误差。后来协作者 [linox1953](https://github.com/linox1953) 在 RTX 3070 8GB（`sm_86`）上运行了 TensorRT 脚本，结果已提交到 `results/tensorrt_results.json`（PR #5，TensorRT 10.13.3.9，PyTorch 2.11.0+cu128）：

| 精度 | AUC | p50 延迟 | p95 延迟 |
| --- | ---: | ---: | ---: |
| FP32 | 0.890829 | 0.02256 ms | 0.02867 ms |
| FP16 | 0.890829 | 0.022528 ms | 0.02992 ms |

`auc_delta` 为 0.0，`latency_speedup` 为 1.0014×。这个合成 MLP 很小（64→128→64→1）、batch=32，耗时主要受 kernel launch 与事件计时开销影响，因此 FP16 几乎没有带来延迟变化；它说明不了更大模型或更大 batch 的情况，也不代表生产 8.5ms→4.2ms 的结果。

## 为什么 FP16 可能掉点

FP16 的尾数位比 FP32 少，矩阵乘、累加和激活都可能引入舍入；TensorRT 还会做层融合和 kernel 选择，不同 GPU/版本下数值路径不完全一样。对风险模型来说，需要关注的不只是 AUC 平均值，还包括：

- 某个分数区间的排序发生变化，导致阈值附近的人群翻转；
- 概率整体偏移，AUC 没变但校准变差；
- 某些子群体（行业、规模、地区）掉点被平均值掩盖。

所以公开 benchmark 只做 AUC 是**最小版本**。生产验收至少再加：同一阈值下的通过率/召回率、KS、概率均值与分桶校准、关键子群体 AUC、以及 FP32/FP16 概率差分的分布。仓库的 `docs/methodology.md` 把这些列为后续扩展，而不是声称已经覆盖。

## 生产与合成的对应关系

| 维度 | 生产结果 | 公开合成 benchmark |
| --- | --- | --- |
| 模型 | 公司风险评分 MLP，64 维输入 | 64→128→64→1 合成 MLP |
| 数据 | 公司测试集 | 20,000 条合成样本，4,000 条测试 |
| 精度 | FP32 → FP16 | FP32 → FP16 |
| 指标 | 8.5ms→4.2ms，AUC 0.892→0.891 | RTX 3070：FP32 p50 0.02256 ms / FP16 p50 0.022528 ms；AUC 均为 0.890829；latency_speedup 1.0014× |
| 能复现什么 | — | ONNX 导出、动态 batch、FP16 engine、CUDA event 计时、AUC 回归协议 |

合成 AUC 0.8908 和生产的 0.892 很接近，但这是巧合，不是调参调出来的“复现”。合成模型只用于验证协议：如果连 ONNX 对拍都过不了，后面比较 TensorRT 的 0.001 就没有意义。

## 常见坑

- **ONNX 动态 batch 没设对**：只导出固定 batch=32，换 batch 就要重建 engine。公开仓库用 optimization profile 覆盖 `1/32/256`。
- **把 engine build 时间算进延迟**：build 是一次性成本，线上延迟看 execution；但冷启动/首次请求仍要单独测。
- **只测平均延迟**：P50 好看不代表 P95 好看；公开脚本同时输出 P50/P95/QPS。
- **不同测试集比 AUC**：必须同测试集、同标签、同预处理；否则 0.001 的变化没有意义。
- **忽略 GPU/版本**：TensorRT 版本、CUDA 版本、GPU 架构都会影响 engine 和数值；结果文件里要记录。

## 小结

**FP16 的收益是延迟，代价是数值路径变化；能不能上，取决于同测试集上的 AUC 和阈值指标是否过线。** 公开仓库把这条回归链路做成了可运行脚本，生产数字则保留为脱敏参考。

- 仓库：[Herbariaa/ai-prod-bench](https://github.com/Herbariaa/ai-prod-bench)
- TensorRT 说明：[tensorrt/README.md](https://github.com/Herbariaa/ai-prod-bench/blob/master/tensorrt/README.md)
- 相关文章：[CUDA 回测 benchmark](/posts/403-cuda-backtest-benchmark/)、[RAG Recall@5 评测](/posts/405-rag-recall-evaluation/)
