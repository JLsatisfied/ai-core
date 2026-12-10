const express = require('express')
const db = require('../config/mysqlConfig')
const { authenticateToken } = require('../middleware/auth')

const conversation = express.Router()
const query = (sql, params) => db.promise().query(sql, params)

const MAX_CONVERSATIONS = 40
const MAX_NODES = 500
const MAX_TEXT = 200000
const MAX_BODY = 3000000

function clip(value, max) {
    return typeof value === 'string' ? value.slice(0, max) : ''
}

function readTime(value) {
    const time = Number(value)
    if (!Number.isFinite(time) || time < 0) return null
    return Math.floor(time)
}

/** 未置顶时前端传 null。0 不能写进 pinned_at，否则会被排进置顶区 */
function readPinned(value) {
    const time = readTime(value)
    return time > 0 ? time : null
}

function sanitizeSources(value) {
    if (!Array.isArray(value)) return undefined
    const sources = value.slice(0, 20).flatMap((item) => {
        if (!item || typeof item !== 'object') return []
        const url = clip(item.url, 2000)
        if (!url) return []
        const source = { title: clip(item.title, 300), url }
        const siteName = clip(item.siteName, 120)
        const snippet = clip(item.snippet, 500)
        const siteIcon = clip(item.siteIcon, 2000)
        const publishedAt = clip(item.publishedAt, 40)
        if (siteName) source.siteName = siteName
        if (snippet) source.snippet = snippet
        if (siteIcon) source.siteIcon = siteIcon
        if (publishedAt) source.publishedAt = publishedAt
        return [source]
    })
    return sources.length ? sources : undefined
}

function sanitizeCitations(value) {
    if (!Array.isArray(value)) return undefined
    const citations = value.slice(0, 50).flatMap((item) => {
        if (!item || typeof item !== 'object') return []
        const url = clip(item.url, 2000)
        const end = Number(item.end)
        if (!url || !Number.isFinite(end) || end < 0) return []
        return [{ url, end: Math.floor(end) }]
    })
    return citations.length ? citations : undefined
}

function sanitizeMessage(value) {
    if (!value || typeof value !== 'object') return null
    const role = value.role === 'assistant' || value.role === 'user' ? value.role : null
    if (!role) return null
    const status = value.status === 'streaming' || value.status === 'error' || value.status === 'stopped' || value.status === 'done'
        ? value.status
        : 'done'
    const message = {
        id: clip(value.id, 64),
        role,
        content: clip(value.content, MAX_TEXT),
        status,
        createdAt: readTime(value.createdAt) || Date.now()
    }
    if (!message.id) return null
    const reasoning = clip(value.reasoning, MAX_TEXT).trim()
    const error = clip(value.error, 500)
    const sources = sanitizeSources(value.sources)
    const citations = sanitizeCitations(value.citations)
    if (reasoning) message.reasoning = reasoning
    if (error) message.error = error
    if (sources) message.sources = sources
    if (citations) message.citations = citations
    return message
}

/** 收成前端同一套分支树：同一父节点下的用户消息是各个编辑版本 */
function sanitizeBranches(value) {
    const empty = { rootIds: [], activeLeafId: '', nodes: {} }
    if (!value || typeof value !== 'object' || Array.isArray(value) || !value.nodes || typeof value.nodes !== 'object') {
        return empty
    }

    const nodes = {}
    for (const item of Object.values(value.nodes).slice(0, MAX_NODES)) {
        if (!item || typeof item !== 'object') continue
        const message = sanitizeMessage(item.message)
        if (!message) continue
        const id = clip(item.id, 64) || message.id
        message.id = id
        nodes[id] = {
            id,
            parentId: typeof item.parentId === 'string' && item.parentId ? clip(item.parentId, 64) : null,
            message,
            children: Array.isArray(item.children)
                ? item.children.filter((child) => typeof child === 'string').map((child) => clip(child, 64)).slice(0, 40)
                : [],
            selectedChildId: typeof item.selectedChildId === 'string' && item.selectedChildId
                ? clip(item.selectedChildId, 64)
                : null
        }
    }

    Object.values(nodes).forEach((node) => {
        if (node.parentId && !nodes[node.parentId]) node.parentId = null
        node.children = node.children.filter((id) => nodes[id] && nodes[id].parentId === node.id)
        if (node.selectedChildId && !node.children.includes(node.selectedChildId)) {
            node.selectedChildId = node.children[node.children.length - 1] || null
        }
    })

    const rootIds = Array.isArray(value.rootIds)
        ? value.rootIds.filter((id) => typeof id === 'string' && nodes[id] && !nodes[id].parentId).map((id) => clip(id, 64))
        : []
    Object.values(nodes).forEach((node) => {
        if (!node.parentId && !rootIds.includes(node.id)) rootIds.push(node.id)
        if (node.parentId && nodes[node.parentId] && !nodes[node.parentId].children.includes(node.id)) {
            nodes[node.parentId].children.push(node.id)
        }
    })

    const savedLeaf = typeof value.activeLeafId === 'string' ? clip(value.activeLeafId, 64) : ''
    const activeLeafId = savedLeaf && nodes[savedLeaf] ? savedLeaf : (rootIds[rootIds.length - 1] || '')
    return { rootIds, activeLeafId, nodes }
}

function toConversation(row) {
    let branches = { rootIds: [], activeLeafId: '', nodes: {} }
    try {
        branches = sanitizeBranches(JSON.parse(row.branches))
    } catch (err) {
        branches = { rootIds: [], activeLeafId: '', nodes: {} }
    }
    const conversation = {
        id: row.id,
        title: row.title || '新对话',
        createdAt: Number(row.created_at) || 0,
        updatedAt: Number(row.updated_at) || 0,
        branches
    }
    const pinnedAt = Number(row.pinned_at)
    if (Number.isFinite(pinnedAt) && pinnedAt > 0) conversation.pinnedAt = pinnedAt
    return conversation
}

function validId(id) {
    return /^[A-Za-z0-9_-]{8,64}$/.test(id)
}

// 当前用户的对话列表。可见消息由前端按 activeLeafId 从 branches 还原
conversation.get('/conversations', authenticateToken, async (req, res) => {
    try {
        const [rows] = await query(
            `select id, title, pinned_at, created_at, updated_at, branches
             from conversation
             where user_id = ?
             order by pinned_at is null, pinned_at desc, updated_at desc
             limit ?`,
            [req.user.id, MAX_CONVERSATIONS]
        )
        return res.json({ code: 0, data: rows.map(toConversation) })
    } catch (err) {
        console.error('读取对话列表失败:', err)
        return res.status(500).json({ code: 4, msg: '对话读取失败' })
    }
})

// 保存一段对话。id 由前端生成，同一用户重复保存就是更新
conversation.post('/conversations/save', authenticateToken, async (req, res) => {
    try {
        const id = clip(req.body && req.body.id, 64)
        if (!validId(id)) {
            return res.json({ code: 1, msg: '对话不存在' })
        }
        const body = req.body || {}
        const branches = sanitizeBranches(body.branches)
        const snapshot = JSON.stringify(branches)
        if (snapshot.length > MAX_BODY) {
            return res.json({ code: 1, msg: '对话内容过长，无法保存' })
        }

        const now = Date.now()
        const title = clip(body.title, 80) || '新对话'
        const createdAt = readTime(body.createdAt) || now
        const updatedAt = readTime(body.updatedAt) || now
        const pinnedAt = readPinned(body.pinnedAt)
        const userId = req.user.id

        const [countRows] = await query(
            'select count(*) as total from conversation where user_id = ? and id <> ?',
            [userId, id]
        )
        const extra = Math.floor(Number(countRows[0].total) - (MAX_CONVERSATIONS - 1))
        if (Number.isInteger(extra) && extra > 0) {
            await query(
                `delete from conversation
                 where user_id = ? and id <> ?
                 order by pinned_at is null desc, pinned_at asc, updated_at asc
                 limit ${extra}`,
                [userId, id]
            )
        }

        await query(
            `insert into conversation (id, user_id, title, pinned_at, created_at, updated_at, branches)
             values (?, ?, ?, ?, ?, ?, ?) as new_row
             on duplicate key update
                title = new_row.title,
                pinned_at = new_row.pinned_at,
                updated_at = new_row.updated_at,
                branches = new_row.branches`,
            [id, userId, title, pinnedAt, createdAt, updatedAt, snapshot]
        )
        return res.json({ code: 0 })
    } catch (err) {
        console.error('保存对话失败:', err)
        return res.status(500).json({ code: 4, msg: '对话保存失败' })
    }
})

conversation.post('/conversations/delete', authenticateToken, async (req, res) => {
    try {
        const id = clip(req.body && req.body.id, 64)
        if (!validId(id)) {
            return res.json({ code: 0 })
        }
        await query('delete from conversation where user_id = ? and id = ?', [req.user.id, id])
        return res.json({ code: 0 })
    } catch (err) {
        console.error('删除对话失败:', err)
        return res.status(500).json({ code: 4, msg: '对话删除失败' })
    }
})

module.exports = conversation
