const crypto = require('crypto')
const express = require('express')
const db = require('../config/mysqlConfig')
const { authenticateToken } = require('../middleware/auth')
const { formatDateTime, toEpochMs } = require('../util/dateTime')

const share = express.Router()
const query = (sql, params) => db.promise().query(sql, params)

function clip(value, max) {
    return typeof value === 'string' ? value.slice(0, max) : ''
}

/** 只保留当前可见对话，去掉流式状态和本地分支 */
function sanitizeMessages(messages) {
    if (!Array.isArray(messages)) return []
    return messages.slice(0, 200).flatMap((item) => {
        if (!item || (item.role !== 'user' && item.role !== 'assistant')) return []
        const content = clip(item.content, 20000)
        if (!content.trim()) return []
        const message = {
            id: clip(item.id, 64) || crypto.randomUUID(),
            role: item.role,
            content,
            createdAt: typeof item.createdAt === 'number' ? item.createdAt : Date.now()
        }
        const reasoning = clip(item.reasoning, 20000).trim()
        if (reasoning) message.reasoning = reasoning
        return [message]
    })
}

function readSnapshot(raw) {
    try {
        const parsed = JSON.parse(raw)
        return {
            title: clip(parsed.title, 80) || '新对话',
            messages: sanitizeMessages(parsed.messages)
        }
    } catch (err) {
        return null
    }
}

// 创建或更新当前用户这条对话的公开链接。同一段对话始终复用同一个链接。
share.post('/share', authenticateToken, async (req, res) => {
    try {
        const conversationId = clip(req.body && req.body.conversationId, 64)
        const title = clip(req.body && req.body.title, 80) || '新对话'
        const messages = sanitizeMessages(req.body && req.body.messages)
        if (!conversationId || messages.length === 0) {
            return res.json({ code: 1, msg: '没有可以分享的内容' })
        }
        const snapshot = JSON.stringify({ title, messages })
        if (snapshot.length > 1500000) {
            return res.json({ code: 1, msg: '对话太长，暂时无法分享' })
        }

        const userId = req.user.id
        const now = Date.now()
        const nowText = formatDateTime(now)
        const [existing] = await query(
            'select id from chat_share where user_id = ? and conversation_id = ?',
            [userId, conversationId]
        )
        if (existing.length > 0) {
            const id = existing[0].id
            await query(
                'update chat_share set title = ?, snapshot = ?, updated_at = ? where id = ?',
                [title, snapshot, nowText, id]
            )
            return res.json({ code: 0, id, updatedAt: now })
        }

        const id = crypto.randomBytes(9).toString('base64url')
        await query(
            'insert into chat_share (id, user_id, conversation_id, title, snapshot, created_at, updated_at) values (?,?,?,?,?,?,?)',
            [id, userId, conversationId, title, snapshot, nowText, nowText]
        )
        return res.json({ code: 0, id, updatedAt: now })
    } catch (err) {
        console.error('创建分享链接失败:', err)
        return res.status(500).json({ code: 4, msg: '分享链接创建失败' })
    }
})

// 公开只读。链接里是创建或更新时的副本，之后的新消息不会自动出现。
share.get('/share/:id', async (req, res) => {
    try {
        const id = clip(req.params.id, 24)
        if (!/^[A-Za-z0-9_-]{8,24}$/.test(id)) {
            return res.json({ code: 1, msg: '链接不存在或已失效' })
        }
        const [rows] = await query(
            'select title, snapshot, updated_at from chat_share where id = ?',
            [id]
        )
        if (rows.length === 0) {
            return res.json({ code: 1, msg: '链接不存在或已失效' })
        }
        const snapshot = readSnapshot(rows[0].snapshot)
        if (!snapshot) {
            return res.json({ code: 1, msg: '链接不存在或已失效' })
        }
        return res.json({
            code: 0,
            title: rows[0].title || snapshot.title,
            messages: snapshot.messages,
            updatedAt: toEpochMs(rows[0].updated_at) || 0
        })
    } catch (err) {
        console.error('读取分享链接失败:', err)
        return res.status(500).json({ code: 4, msg: '分享内容暂时无法打开' })
    }
})

module.exports = share
