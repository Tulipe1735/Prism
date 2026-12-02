# DeepSeek V4.1 Flash 与 Prism

核对日期：2026-10-21。以下区分官方模型能力与 Prism 当前实现。Prism 的模型客户端是
`apps/server/src/model.ts`，只支持 OpenAI 兼容的 Chat Completions。

## 模型名称与上下文

官方 API 使用
`deepseek-flash`，当前指向 V4.1-Flash-1017；支持 1M 上下文，最大输出为 384K。这些是服务端上限，不是每次请求应使用的预算。来源：[模型与价格](https://api-docs.deepseek.com/quick_start/pricing/)。

Prism 没有默认模型：用户在工作台填写 Base
URL、模型名与模型密钥。长会话会自动压缩较早的上下文，后续请求发送摘要和近期条目。估算阈值以字符计，独立于模型供应商的上下文窗口。原始条目仍可在工作台查看。[会话压缩](../guide/m1-preview.md#会话压缩与指令文件)

## 思考模式与工具调用

官方默认开启思考，默认 effort 为 `high`，主要档位为
`low`、`high`、`max`；OpenAI 格式的开关是 `thinking: {"type": "enabled"}`，强度是
`reasoning_effort`。在携带 `tools` 的 Chat
Completions 请求中，需要完整回传历史 assistant 消息中的
`reasoning_content`，包括没有调用工具的轮次；缺失会导致 400。思考模式下 `temperature`
不生效。来源：[思考模式](https://api-docs.deepseek.com/guides/thinking_mode/)。

Prism 不发送 `thinking` 或 `reasoning_effort`，因此使用官方默认值。模型客户端把流式
`reasoning_content` 作为独立的 `reasoning`
事件交出；Agent 循环把它记在该轮 assistant 条目的 `reasoning`
上（无论该轮有没有工具调用），重建历史时作为 `reasoning_content`
随该条 assistant 消息回传，因此多轮工具调用不会因缺字段而 400。取消发生在流式输出途中时，已收到的正文与思考内容一起写入会话日志。思考内容属于传输状态：它进入会话日志，但不作为
`SessionEvent`
推送，工作台不展示。测试覆盖请求体格式（`apps/server/test/model.test.ts`）与跨轮回传（`apps/server/test/agent.suite.ts`）；真实 DeepSeek 端点尚未验证。

工具的 JSON Schema 由 `packages/protocol` 中的 zod schema 生成，并加上必填的
`runner`；服务端收到调用后用同一 schema 校验参数。普通工具调用与服务端 `strict`
是不同能力；官方 Chat Completions 的 strict 模式要求 `/beta` 端点和
`strict: true`，且有额外 schema 约束。Prism 未发送该标志。来源：[工具调用](https://api-docs.deepseek.com/guides/tool_calls/)。

## 缓存与指引布局

官方缓存复用相同的消息前缀，命中依赖前缀已持久化，且不保证每次命中。Prism 的系统提示由固定说明与在线 Runner 列表组成；Runner 上线、下线或切换审批模式都会改变这段前缀，之后的第一次请求无法命中缓存。会话条目按时间顺序追加在系统提示之后。来源：[上下文缓存](https://api-docs.deepseek.com/guides/kv_cache/)。

## 视觉输入

`deepseek-flash` 支持图片；Chat
Completions 需要在 user 消息中传递图片内容块，而不是只给本地路径。来源：[视觉输入](https://api-docs.deepseek.com/guides/vision/)。

Prism 的 M1 只发送文本消息，不支持图片附件。
