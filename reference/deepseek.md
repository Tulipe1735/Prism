---
title: DeepSeek 接入笔记
parent: 参考
nav_order: 3
---

# DeepSeek V4.1 Flash 接入笔记
{: .no_toc }

核对日期：2026-10-21。下面区分官方模型能力和 Prism 的实现。Prism 的模型客户端是 `apps/server/src/model.ts`，只支持 OpenAI 兼容的 Chat Completions。

1. TOC
{:toc}

## 模型名称与上下文

官方 API 用 `deepseek-flash`，当前指向 V4.1-Flash-1017；支持 1M 上下文，最大输出 384K。这些是服务端上限，不是每次请求该用的预算。来源：[模型与价格](https://api-docs.deepseek.com/quick_start/pricing/)。

Prism 没有默认模型：用户在工作台填写 Base URL、模型名和模型密钥。长会话会自动压缩较早的上下文，阈值按字符估算，和模型的上下文窗口无关，见[会话与指令文件](../guide/sessions.md)。

## 思考模式与工具调用

官方默认开启思考，默认 effort 为 `high`，主要档位是 `low`、`high`、`max`。OpenAI 格式的开关是 `thinking: {"type": "enabled"}`，强度是 `reasoning_effort`。在带 `tools` 的 Chat Completions 请求里，必须完整回传历史 assistant 消息的 `reasoning_content`，包括没调用工具的轮次，缺了会 400。思考模式下 `temperature` 不生效。来源：[思考模式](https://api-docs.deepseek.com/guides/thinking_mode/)。

Prism 的做法：

- 不发送 `thinking` 或 `reasoning_effort`，用官方默认值。
- 模型客户端把流式 `reasoning_content` 作为独立的 `reasoning` 事件交出。Agent 循环把它记在该轮 assistant 条目的 `reasoning` 上（不管这轮有没有工具调用），重建历史时作为 `reasoning_content` 随这条 assistant 消息回传，所以多轮工具调用不会因缺字段而 400。
- 流式输出途中取消时，已收到的正文和思考内容一起写进会话日志。
- 思考内容进会话日志，但不作为 `SessionEvent` 推送，工作台不显示。
- 测试覆盖请求体格式（`apps/server/test/model.test.ts`）和跨轮回传（`apps/server/test/agent.suite.ts`）。

工具的 JSON Schema 由 `packages/protocol` 里的 zod schema 生成，再加上必填的 `runner`；服务端收到调用后用同一份 schema 校验参数。官方 Chat Completions 的 strict 模式要求 `/beta` 端点和 `strict: true`，且有额外的 schema 约束；Prism 不发送这个标志。来源：[工具调用](https://api-docs.deepseek.com/guides/tool_calls/)。

## 缓存与提示布局

官方缓存复用相同的消息前缀，命中依赖前缀已持久化，且不保证每次命中。Prism 的系统提示由固定说明和在线 Runner 列表组成；Runner 上线、下线或切换审批模式都会改变这段前缀，之后的第一次请求命不中缓存。会话条目按时间顺序追加在系统提示后面。来源：[上下文缓存](https://api-docs.deepseek.com/guides/kv_cache/)。

## 视觉输入

`deepseek-flash` 支持图片；Chat Completions 要在 user 消息里传图片内容块，而不是只给本地路径。来源：[视觉输入](https://api-docs.deepseek.com/guides/vision/)。

Prism 只发送文本消息，不支持图片附件。
