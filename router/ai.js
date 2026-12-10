const express = require('express');
const ai = express.Router();
const axios = require('axios')
const OpenAI = require('openai')
const { authenticateToken } = require('../middleware/auth')
const { toolDefinitions, webSearchTool, executeTool } = require('../util/aiTools')

// 工具调用最多循环 3 轮，最后一轮不再下发工具，强制模型基于已有结果回答，避免无限调用
const MAX_TOOL_ROUNDS = 3

// DeepSeek 上游异常 → 前端可直接展示的提示。
// 注意：上游 401 表示服务端 API Key 无效，不是用户 token 失效，
// 所以不能把 HTTP 401 透给前端，否则会被当成登录过期直接踢回登录页
const deepseekErrorMessage = (error) => {
    const status = Number(error && error.status)
    if (status === 401) return 'AI 服务认证失败，请联系管理员'
    if (status === 402) return 'AI 服务余额不足，请联系管理员'
    if (status === 429) return 'AI 服务请求过于频繁，请稍后再试'
    return 'AI 服务暂时不可用，请稍后再试'
}

// 统一 SSE 响应头：no-transform + X-Accel-Buffering 关闭反向代理缓冲，
// 否则 nginx 等会攒满缓冲区才下发，前端看起来就像“一次性输出”
const startSSE = (res) => {
    if (res.headersSent || res.destroyed) return
    res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no'
    })
    res.flushHeaders()
}

// 客户端断开后继续写会抛错，这里统一兜底
const writeSSEError = (res, message) => {
    if (res.writableEnded || res.destroyed) return
    res.write(`data: ${JSON.stringify({ message })}\n\n`)
}

// 单轮流式请求：把上游分片原样转发给前端，同时收集本轮正文和工具调用。
// 前端消费正文、思考和联网搜索事件；函数工具的分片只在服务端拼接
const streamChatRound = async (openai, params, res, controller) => {
    const gptStream = await openai.chat.completions.create(params, { signal: controller.signal })
    startSSE(res)
    const toolCalls = new Map()
    let assistantContent = ''
    let reasoningContent = ''
    let finishReason = ''
    let serverToolCalls = null
    for await (const chunk of gptStream) {
        if (res.writableEnded || res.destroyed) {
            return { aborted: true, toolCalls: [], assistantContent, reasoningContent, serverToolCalls }
        }
        res.write(`data: ${JSON.stringify(chunk)}\n\n`)
        const choice = chunk.choices && chunk.choices[0]
        if (!choice) continue
        const delta = choice.delta || {}
        if (typeof delta.content === 'string') assistantContent += delta.content
        if (typeof delta.reasoning_content === 'string') reasoningContent += delta.reasoning_content
        // 联网搜索由上游执行。续写函数工具时要把本轮 server_tool_calls 原样带回。
        const calls = delta.server_tool_calls || (choice.message && choice.message.server_tool_calls)
        if (Array.isArray(calls)) serverToolCalls = calls
        // tool_calls 是增量分片：id/name 只在首片出现，arguments 会分多片拼接
        if (Array.isArray(delta.tool_calls)) {
            for (const part of delta.tool_calls) {
                const index = Number.isInteger(part.index) ? part.index : 0
                const item = toolCalls.get(index) || {
                    id: '',
                    type: 'function',
                    function: { name: '', arguments: '' }
                }
                if (part.id) item.id = part.id
                if (part.type) item.type = part.type
                if (part.function) {
                    if (part.function.name) item.function.name += part.function.name
                    if (part.function.arguments) item.function.arguments += part.function.arguments
                }
                toolCalls.set(index, item)
            }
        }
        if (choice.finish_reason) finishReason = choice.finish_reason
    }
    return {
        assistantContent,
        reasoningContent,
        toolCalls: [...toolCalls.values()],
        serverToolCalls,
        finishReason,
        aborted: controller.signal.aborted
    }
}

// 历史轮次不能带回 reasoning_content，否则思考模式的下一问会被上游拒绝。
// 同一次请求里的工具续写会在循环中重新附上本轮思考内容。
const latestUserQuestion = (messages) => {
    if (!Array.isArray(messages)) return ''
    for (let index = messages.length - 1; index >= 0; index -= 1) {
        const item = messages[index]
        if (item && item.role === 'user' && typeof item.content === 'string' && item.content.trim()) {
            return item.content.trim().slice(0, 128)
        }
    }
    return ''
}

const stripReasoning = (messages) => {
    if (!Array.isArray(messages)) return []
    return messages.map((item) => {
        if (!item || typeof item !== 'object' || !Object.prototype.hasOwnProperty.call(item, 'reasoning_content')) {
            return item
        }
        const rest = { ...item }
        delete rest.reasoning_content
        return rest
    })
}

// 会话标题：上游的 title 参数与客户端工具在关闭思考时不能同时出现，
// 因此单独发一条低成本请求（max_tokens=1）生成标题，不影响主回答流
const requestSessionTitle = async (openai, messages, model, signal) => {
    if (!Array.isArray(messages)) return ''
    const firstUser = messages.find(
        item => item && item.role === 'user' && typeof item.content === 'string'
    )
    const content = firstUser ? firstUser.content.trim().slice(0, 4000) : ''
    if (!content) return ''

    const result = await openai.chat.completions.create({
        model,
        messages: [{ role: 'user', content }],
        stream: false,
        max_tokens: 1,
        thinking: { type: 'disabled' },
        title: { enabled: true }
    }, { signal, timeout: 5000 })

    const message = result.choices && result.choices[0] && result.choices[0].message
    const sessionTitle = message && message.title
    return typeof sessionTitle === 'string' ? sessionTitle.trim() : ''
}

// deepseek大模型 SSE 流式对话
// 必须登录后调用：该接口使用服务端 API Key，未鉴权时任何人都可无限消耗额度
ai.post('/deepseekMoudle', authenticateToken, async (req, res) => {
    const { text, moduleId, thinking, title, webSearch } = req.body || {}
    if (!Array.isArray(text) || text.length === 0 || !moduleId) {
        return res.status(400).json({ code: 1, msg: '对话参数不完整' })
    }
    if (!process.env.DEEPSEEK_APIKEY) {
        return res.status(500).json({ code: 5, msg: 'AI 服务未配置，请联系管理员' })
    }

    const openai = new OpenAI({
        baseURL: 'https://api.deepseek.com',
        apiKey: process.env.DEEPSEEK_APIKEY
    });

    // 用户点击停止或关闭页面时中止上游请求，避免继续消耗额度
    const controller = new AbortController()
    res.on('close', () => {
        if (!res.writableEnded) controller.abort()
    })

    // 仅首次对话生成标题；失败或超时都静默跳过，前端沿用原逻辑。
    // 标题生成与正文并行，完成后立即推送，避免拖慢正常回复的结束
    const titleTask = title === true
        ? requestSessionTitle(openai, text, moduleId, controller.signal)
            .then(sessionTitle => {
                if (sessionTitle && !res.writableEnded && !res.destroyed) {
                    res.write(`data: ${JSON.stringify({ title: sessionTitle })}\n\n`)
                }
                return sessionTitle
            })
            .catch(() => '')
        : null

    try {
        // 工具调用闭环：模型可能先调用工具，拿到结果后再继续生成，最多循环 MAX_TOOL_ROUNDS 轮
        let messages = stripReasoning(text)
        const hints = []
        if (thinking === true) {
            hints.push('请用中文进行思考，推理过程只写在思考里，不要写进最终回答。')
        }
        if (webSearch === true) {
            hints.push('用户已开启联网搜索。需要事实、新闻、数据或你不确定的信息时，先搜索互联网，再根据检索结果回答，并引用资料来源。')
        }
        if (hints.length) {
            messages = [{ role: 'system', content: hints.join('\n') }].concat(messages)
        }
        let rounds = 0
        while (true) {
            const allowTools = rounds < MAX_TOOL_ROUNDS
            const params = {
                messages,
                model: moduleId,
                stream: true
            };
            // 日期/天气工具写了「必须先调用」。深度思考开着时模型会跳过推理直接调工具，
            // 思考面板就是空的；和联网搜索一起开时，也会打断上游的深度搜索。
            // 关闭思考且未联网时才附带这两个函数。联网搜索不能用 tool_choice 点名强制。
            if (allowTools) {
                const tools = thinking === true || webSearch === true ? [] : toolDefinitions.slice()
                if (webSearch === true) tools.push(webSearchTool)
                if (tools.length) {
                    params.tools = tools
                    params.tool_choice = 'auto'
                }
            }
            // 思考模式由前端「贤者沉思」开关通过 thinking 显式控制：
            // disabled 时模型不输出 reasoning_content，普通模式可以立即开始回答；
            // 不传该参数时保持模型默认行为，兼容旧版客户端
            if (typeof thinking === 'boolean') {
                params.thinking = { type: thinking ? 'enabled' : 'disabled' };
            }
            rounds += 1

            const round = await streamChatRound(openai, params, res, controller)
            if (round.aborted || res.writableEnded || res.destroyed) return
            if (!allowTools || round.finishReason !== 'tool_calls' || round.toolCalls.length === 0) break

            // 先把带 tool_calls 的 assistant 消息回填，再逐个执行工具并回填 tool 消息，
            // 下一轮模型据此生成最终回答。
            // 思考模式下，这一轮的 reasoning_content 必须原样带回，否则上游会直接 400。
            const assistantMessage = {
                role: 'assistant',
                content: round.assistantContent || null,
                tool_calls: round.toolCalls
            }
            if (thinking === true) {
                assistantMessage.reasoning_content = round.reasoningContent || ''
            }
            if (Array.isArray(round.serverToolCalls) && round.serverToolCalls.length) {
                assistantMessage.server_tool_calls = round.serverToolCalls
            }
            messages = messages.concat(assistantMessage)
            for (const call of round.toolCalls) {
                const result = await executeTool(
                    call.function && call.function.name,
                    call.function && call.function.arguments,
                    { signal: controller.signal, oriQuestion: latestUserQuestion(messages) }
                )
                messages = messages.concat({
                    role: 'tool',
                    tool_call_id: call.id,
                    content: JSON.stringify(result)
                })
            }
        }

        // 短回答可能在标题生成完成前就结束，最多再等 1.5 秒兜底；
        // 正常长度的回答里标题早已推送，不会增加等待
        if (titleTask) {
            await Promise.race([
                titleTask,
                new Promise(resolve => setTimeout(resolve, 1500))
            ])
        }
    } catch (error) {
        // 客户端主动中止（点停止/关闭页面）不算异常
        if (controller.signal.aborted) return
        console.error('DeepSeek 流式对话失败:', (error && error.status) || '', (error && error.message) || error)
        // 无论失败发生在流开始前还是中途，都保证客户端收到一条可展示的错误事件，
        // 否则前端只会看到空白回答（流正常结束但没有内容）
        startSSE(res)
        writeSSEError(res, deepseekErrorMessage(error))
    } finally {
        if (!res.writableEnded && !res.destroyed) res.end()
    }
})

// DeepSeek 语音合成：把回答文本转成 WAV 音频流，供前端「朗读」播放
// 必须登录后调用：该接口消耗服务端 API Key 额度，不能匿名开放
ai.post('/tts', authenticateToken, async (req, res) => {
    if (!process.env.DEEPSEEK_APIKEY) {
        return res.status(500).json({ code: 5, msg: 'AI 服务未配置，请联系管理员' })
    }
    const content = typeof (req.body && req.body.text) === 'string' ? req.body.text.trim() : ''
    if (!content) {
        return res.status(400).json({ code: 1, msg: '朗读内容不能为空' })
    }
    // 上游单次最多 10000 字符，超长由前端分段请求
    if (content.length > 10000) {
        return res.status(400).json({ code: 1, msg: '朗读内容过长，请分段朗读' })
    }

    // 前端朗读需要边合成边播放，PCM 便于 Web Audio 逐块解码；其他客户端仍默认拿 wav
    const format = req.body && req.body.format === 'pcm' ? 'pcm' : 'wav'

    // 用户停止朗读或关闭页面时中止上游请求，避免继续消耗额度
    const controller = new AbortController()
    res.on('close', () => {
        if (!res.writableEnded) controller.abort()
    })

    try {
        const upstream = await axios.post('https://api.deepseek.com/v1/tools/tts', {
            text: content,
            format
        }, {
            headers: {
                Authorization: `Bearer ${process.env.DEEPSEEK_APIKEY}`,
                'Content-Type': 'application/json'
            },
            responseType: 'stream',
            timeout: 60000,
            signal: controller.signal,
            // 上游错误返回 JSON，这里自行判断状态码，避免异常日志吞掉具体原因
            validateStatus: () => true
        })

        if (upstream.status !== 200) {
            upstream.data.destroy()
            const message = upstream.status === 402 ? '语音合成余额不足，请联系管理员' : '语音合成失败，请稍后再试'
            return res.status(502).json({ code: 1, msg: message })
        }

        // 直接透传音频流，避免整段音频先落内存；浏览器原生支持 wav 播放
        res.setHeader('Content-Type', upstream.headers['content-type'] || 'audio/wav')
        res.setHeader('Cache-Control', 'no-store')
        res.setHeader('X-Accel-Buffering', 'no')
        if (upstream.headers['content-length']) {
            res.setHeader('Content-Length', upstream.headers['content-length'])
        }
        upstream.data.pipe(res)
        upstream.data.on('error', () => {
            if (!res.writableEnded && !res.destroyed) res.end()
        })
    } catch (error) {
        if (controller.signal.aborted) return
        console.error('语音合成失败:', (error && error.status) || '', (error && error.message) || error)
        if (!res.headersSent) {
            return res.status(500).json({ code: 1, msg: '语音合成失败，请稍后再试' })
        }
        if (!res.writableEnded && !res.destroyed) res.end()
    }
})

module.exports = ai
