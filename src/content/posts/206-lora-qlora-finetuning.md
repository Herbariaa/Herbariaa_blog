---
title: "LoRA 与 QLoRA 微调笔记：原理、配置与常见问题"
published: 2026-08-12
description: "参数高效微调笔记：LoRA 的低秩分解、秩与缩放系数、QLoRA 的 4bit 量化与显存估算、训练超参数、数据构造、合并部署和评测方法。"
tags:
  - "LoRA"
  - "QLoRA"
  - "PEFT"
  - "微调"
  - "PyTorch"
category: "LLM 应用与 Agent"
---

全量微调需要更新模型所有参数，显存和存储成本都很高。LoRA / QLoRA 通过冻结基座、只训练少量参数，让单卡微调中小规模模型变得可行。

## LoRA

对线性层权重 $W_0 \in \mathbb{R}^{d \times k}$，LoRA 引入低秩增量：

$$
W = W_0 + \Delta W = W_0 + \frac{\alpha}{r} B A
$$

其中 $A \in \mathbb{R}^{r \times k}$、$B \in \mathbb{R}^{d \times r}$，$r \ll \min(d,k)$。训练时冻结 $W_0$，只更新 $A$、$B$；初始化通常让 $B=0$，保证训练开始时模型输出不变。

- `r`（秩）：常见 8、16、32、64；任务越复杂、数据越多，可以适当增大。
- `lora_alpha`：缩放系数，常设为 `r` 或 `2r`；实际缩放为 `alpha / r`。
- `target_modules`：通常作用于注意力的 q/k/v/o 投影和前馈层；只加在 q/v 上参数更少，效果因模型而异。
- `dropout`：0.05–0.1，小数据上防止过拟合。
- 训练完成后可以把增量合并回基座权重，推理时不再有额外延迟；也可以保留适配器热插拔。

```python
from peft import LoraConfig, get_peft_model

config = LoraConfig(
    r=16,
    lora_alpha=32,
    lora_dropout=0.05,
    target_modules=["q_proj", "k_proj", "v_proj", "o_proj"],
    task_type="CAUSAL_LM",
)
model = get_peft_model(base_model, config)
model.print_trainable_parameters()
```

## QLoRA

QLoRA 在 LoRA 的基础上进一步压缩显存：

1. 基座权重用 4bit NormalFloat（NF4）存储；
2. 使用双重量化（double quantization）降低量化常数占用的显存；
3. 使用分页优化器（paged optimizers）在显存峰值时把优化器状态换出到 CPU。

训练时基座保持 4bit，LoRA 适配器以较高精度训练，计算时按需反量化。相比全量微调，QLoRA 的显存占用大幅下降，但训练速度会慢一些，且量化会带来少量精度损失。

## 训练配置

- 学习率通常比全量微调大（如 1e-4 到 3e-4），配合 cosine 调度和 warmup。
- 使用 `gradient_checkpointing` 降低激活显存，代价是训练变慢。
- 通过 `per_device_train_batch_size` × `gradient_accumulation_steps` 控制有效 batch。
- `max_seq_length` 根据数据长度设置，过长会显著增加显存；截断时要保证答案和关键上下文不被切掉。
- 数据格式要统一：指令、输入、输出字段清晰，使用模型对应的 chat template；训练前抽样检查 token 化结果。

## 数据构造

- 指令数据覆盖真实任务类型：问答、抽取、分类、改写、拒答等。
- 答案要可核对，避免把模型幻觉固化成训练标签；可以用规则或人工抽检清洗。
- 小样本任务可以先做数据增强，但要保留一部分原始验证集。
- 训练集 / 验证集按来源或时间划分，避免同源样本泄漏导致验证指标虚高。

## 评测与部署

- 对比基座模型、LoRA、QLoRA 在同一评测集上的准确率、格式合法率和拒答率。
- 观察是否过拟合：训练 loss 下降但验证集变差，或输出变得模板化、重复。
- 合并后的模型可以直接用 vLLM / TensorRT-LLM 部署；保留未合并的适配器便于继续迭代。
- 记录基座版本、数据版本、超参数和随机种子，保证实验可复现。

## 常见问题

1. 只训练几十条样本就期待明显提升，数据质量和多样性往往比数量更关键。
2. `target_modules` 名称与模型结构不匹配，实际没有挂上适配器；训练前检查可训练参数数量。
3. 没有使用 chat template，训练和推理的提示格式不一致，导致效果异常。
4. 验证集和训练集同源，指标很好但线上表现差。
5. 学习率过大导致 loss 震荡或模型输出崩溃；先从小学习率开始试跑。
