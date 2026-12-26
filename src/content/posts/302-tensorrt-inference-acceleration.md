---
title: "TensorRT 推理加速笔记：ONNX 导出、FP16 与精度验证"
published: 2026-10-25
description: "TensorRT 推理优化笔记：ONNX 导出注意事项、FP16/BF16/INT8、层融合与 kernel 自动调优、动态 shape 与 profile、延迟测试与精度回归。"
tags:
  - "TensorRT"
  - "ONNX"
  - "FP16"
  - "推理加速"
  - "CUDA"
category: "推理加速与部署"
---

TensorRT 通过图优化、层融合、精度选择和 kernel 自动调优来降低推理延迟、提高吞吐。实际落地时，构建引擎只是第一步，输入输出对齐、精度验证和端到端计时同样重要。

## 基本流程

```text
PyTorch 模型
  → 导出 ONNX（固定或动态 shape）
  → TensorRT 构建引擎（parser / builder / config）
  → 序列化保存 .engine / .plan
  → Runtime 加载，分配显存，执行推理
```

- 导出 ONNX 时先 `model.eval()`，去掉训练相关节点；注意 opset 版本与算子支持情况。
- 动态维度（batch、序列长度）要设置 `dynamic_axes`，并在 TensorRT 里配置 optimization profile 的 min/opt/max shape。
- 常见导出坑：自定义算子、控制流、动态 shape 的 reshape、NMS 等后处理；必要时把后处理放在引擎外，或改写为 TensorRT 支持的算子。
- 构建引擎与 GPU 型号、TensorRT 版本强相关，最好在目标机器上构建或使用兼容性配置；引擎文件不要跨架构复用。

## 精度选择

- **FP32**：基准，显存和带宽占用最高。
- **FP16 / BF16**：多数 GPU 上可获得接近 2 倍的吞吐提升，显存减半；一般作为首选尝试，需验证数值精度。
- **INT8**：需要校准集或量化感知训练；校准数据要覆盖真实输入分布，精度风险比 FP16 大。

```python
config = builder.create_builder_config()
config.set_flag(trt.BuilderFlag.FP16)
config.set_memory_pool_limit(trt.MemoryPoolType.WORKSPACE, 1 << 30)
profile = builder.create_optimization_profile()
profile.set_shape("input", (1, 64), (32, 64), (128, 64))
config.add_optimization_profile(profile)
engine = builder.build_serialized_network(network, config)
```

## 推理执行要点

- 使用 `enqueueV3`（新版本 API）提交推理，绑定输入输出显存地址；配合 CUDA stream 和 pinned memory 做异步拷贝。
- 预热若干次再计时，避免第一次包含引擎初始化、内存分配和 kernel 加载。
- 输入输出 layout 要一致：PyTorch 的 NCHW 与 TensorRT 默认 layout 可能不同，必要时调整或使用 `--memPoolSize`、`--tacticSources` 等参数排查。
- 批量推理时，batch 越大吞吐通常越高，但延迟也会增加；按业务 SLA 选择 batch 和动态 shape 范围。
- 用 `trtexec` 可以快速验证模型构建和基准性能，但生产服务仍需在真实请求模式下压测。

## 精度与性能验证

以一个 64 维特征输入的风险评分 MLP 为例（batch=32）：

| 指标 | FP32 / 原始 | TensorRT FP16 |
| --- | ---: | ---: |
| 单批推理延迟 | 约 8.5 ms | 约 4.2 ms |
| 批量吞吐 | 基线 | 约 2.0× |
| 测试集 AUC | 0.892 | 0.891 |

AUC 绝对下降 0.001（相对约 0.11%），在可接受范围内。上线前应使用同一测试集对比输出均值、方差、关键分位数和业务指标，而不只是看单个样本的误差。

## 常见坑

1. 导出 ONNX 后没有对比输出，输入顺序或归一化方式不一致。
2. 只测 GPU kernel 时间，不把数据拷贝、前后处理算进去。
3. FP16 对某些小数值或累加敏感，出现精度下降但没有回归测试。
4. 动态 shape 的 profile 范围设得太窄，线上出现越界或重新构建。
5. 忽略冷启动：第一个请求加载引擎可能需要数秒，要预热或使用就绪探针。
