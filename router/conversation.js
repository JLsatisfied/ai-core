const express = require('express')
const { Op } = require('sequelize')
const { sequelize, Conversation, ConversationContent } = require('../models')
const { authenticateToken } = require('../middleware/auth')
const { formatDateTime, toEpochMs } = require('../util/dateTime')

const conversation = express.Router()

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

function readPinned(value) {
    return value === true || value === 1 || value === '1' ? 1 : 0
}

function parseJson(raw, fallback) {
    if (raw == null || raw === '') return fallback
    if (typeof raw !== 'string') return raw
    try {
        return JSON.parse(raw)
    } catch (err) {
        return fallback
    }
}

function readRole(value) {
    const role = typeof value === 'string' ? value.trim().toLowerCase() : ''
    return role === 'user' || role === 'assistant' ? role : null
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
    const role = readRole(value.role)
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

function toConversationMeta(row) {
    const conversation = {
        id: row.id,
        title: row.title || '新对话',
        createdAt: toEpochMs(row.created_at) || 0,
        updatedAt: toEpochMs(row.updated_at) || 0
    }
    conversation.pinnedAt = readPinned(row.pinned_at)
    return conversation
}

function orderedNodeIds(nodes, rootIds) {
    const seen = new Set()
    const result = []
    const walk = (id) => {
        if (!id || seen.has(id) || !nodes[id]) return
        seen.add(id)
        result.push(id)
        const children = Array.isArray(nodes[id].children) ? nodes[id].children : []
        children.forEach(walk)
    }
    ;(Array.isArray(rootIds) ? rootIds : []).forEach(walk)
    Object.keys(nodes || {}).forEach(walk)
    return result
}

function pathIds(nodes, leafId) {
    const ids = []
    const seen = new Set()
    let current = leafId && nodes[leafId] ? nodes[leafId] : null
    while (current && !seen.has(current.id)) {
        seen.add(current.id)
        ids.unshift(current.id)
        current = current.parentId ? nodes[current.parentId] : null
    }
    return ids
}

function deepestLeaf(nodes, startId) {
    let current = startId
    const seen = new Set()
    while (current && nodes[current] && !seen.has(current)) {
        seen.add(current)
        const children = nodes[current].children
        if (!children.length) return current
        current = children[children.length - 1]
    }
    return startId
}

function branchesFromMessageRows(activeLeafId, rows) {
    const nodes = {}
    const ordered = Array.isArray(rows) ? rows.slice(0, MAX_NODES) : []
    ordered.forEach((row) => {
        const role = readRole(row.role)
        const id = clip(row.id, 64)
        if (!role || !id) return
        const message = {
            id,
            role,
            content: clip(row.content, MAX_TEXT),
            status: 'done',
            createdAt: toEpochMs(row.inserted_at) || 0
        }
        const reasoning = clip(row.thinking_content, MAX_TEXT).trim()
        const sources = sanitizeSources(parseJson(row.sources, null))
        const citations = sanitizeCitations(parseJson(row.citations, null))
        if (reasoning) message.reasoning = reasoning
        if (sources) message.sources = sources
        if (citations) message.citations = citations
        nodes[id] = {
            id,
            parentId: typeof row.parent_id === 'string' && row.parent_id ? clip(row.parent_id, 64) : null,
            message,
            children: [],
            selectedChildId: null
        }
    })

    const rootIds = []
    ordered.forEach((row) => {
        const node = nodes[row.id]
        if (!node) return
        if (node.parentId && nodes[node.parentId]) {
            if (!nodes[node.parentId].children.includes(node.id)) {
                nodes[node.parentId].children.push(node.id)
            }
        } else {
            node.parentId = null
            if (!rootIds.includes(node.id)) rootIds.push(node.id)
        }
    })

    let leaf = typeof activeLeafId === 'string' && nodes[activeLeafId] ? activeLeafId : ''
    if (!leaf && rootIds.length) leaf = deepestLeaf(nodes, rootIds[rootIds.length - 1])
    const path = pathIds(nodes, leaf)
    for (let index = 0; index < path.length - 1; index += 1) {
        nodes[path[index]].selectedChildId = path[index + 1]
    }
    Object.values(nodes).forEach((node) => {
        if (!node.selectedChildId && node.children.length) {
            node.selectedChildId = node.children[node.children.length - 1]
        }
    })

    return sanitizeBranches({ rootIds, activeLeafId: leaf, nodes })
}

async function writeBranches(transaction, userId, conversationId, branches) {
    await ConversationContent.destroy({
        where: { user_id: userId, conversation_id: conversationId },
        transaction
    })
    const ids = orderedNodeIds(branches.nodes, branches.rootIds)
    if (ids.length) {
        await ConversationContent.bulkCreate(ids.map((id) => {
            const node = branches.nodes[id]
            const message = node.message || {}
            return {
                id,
                user_id: userId,
                conversation_id: conversationId,
                parent_id: node.parentId || null,
                role: readRole(message.role) || 'assistant',
                content: typeof message.content === 'string' ? message.content : '',
                thinking_content: typeof message.reasoning === 'string' ? message.reasoning : '',
                inserted_at: formatDateTime(readTime(message.createdAt) || Date.now()),
                sources: message.sources ? JSON.stringify(message.sources) : null,
                citations: message.citations ? JSON.stringify(message.citations) : null
            }
        }), { transaction })
    }
    await Conversation.update({
        active_leaf_id: branches.activeLeafId || ''
    }, {
        where: { user_id: userId, id: conversationId },
        transaction
    })
}

async function deleteConversationRows(transaction, userId, ids) {
    if (!ids.length) return
    await ConversationContent.destroy({
        where: { user_id: userId, conversation_id: { [Op.in]: ids } },
        transaction
    })
    await Conversation.destroy({
        where: { user_id: userId, id: { [Op.in]: ids } },
        transaction
    })
}

async function readMessageRows(userId, conversationId) {
    return ConversationContent.findAll({
        where: { user_id: userId, conversation_id: conversationId },
        attributes: ['id', 'parent_id', 'role', 'content', 'thinking_content', 'inserted_at', 'sources', 'citations'],
        order: [['inserted_at', 'ASC'], ['id', 'ASC']],
        raw: true
    })
}

function validId(id) {
    return /^[A-Za-z0-9_-]{8,64}$/.test(id)
}

// 当前用户的对话标题列表。正文按会话 id 另查
conversation.get('/conversations', authenticateToken, async (req, res) => {
    try {
        const rows = await Conversation.findAll({
            where: { user_id: req.user.id },
            attributes: ['id', 'title', 'pinned_at', 'created_at', 'updated_at'],
            order: [['pinned_at', 'DESC'], ['updated_at', 'DESC']],
            limit: MAX_CONVERSATIONS,
            raw: true
        })
        return res.json({ code: 0, data: rows.map(toConversationMeta) })
    } catch (err) {
        console.error('读取对话列表失败:', err)
        return res.status(500).json({ code: 4, msg: '对话读取失败' })
    }
})

// 按会话 id 读取正文，不用标题查找
conversation.get('/conversations/detail', authenticateToken, async (req, res) => {
    try {
        const id = clip(req.query && req.query.id, 64)
        if (!validId(id)) {
            return res.json({ code: 1, msg: '对话不存在' })
        }
        const row = await Conversation.findOne({
            where: { user_id: req.user.id, id },
            attributes: ['id', 'title', 'pinned_at', 'active_leaf_id', 'created_at', 'updated_at'],
            raw: true
        })
        if (!row) {
            return res.json({ code: 1, msg: '对话不存在' })
        }
        const messageRows = await readMessageRows(req.user.id, id)
        return res.json({
            code: 0,
            data: {
                ...toConversationMeta(row),
                branches: branchesFromMessageRows(row.active_leaf_id, messageRows)
            }
        })
    } catch (err) {
        console.error('读取对话内容失败:', err)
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

        await sequelize.transaction(async (transaction) => {
            const total = await Conversation.count({
                where: { user_id: userId, id: { [Op.ne]: id } },
                transaction
            })
            const extra = Math.floor(Number(total) - (MAX_CONVERSATIONS - 1))
            if (Number.isInteger(extra) && extra > 0) {
                const oldRows = await Conversation.findAll({
                    where: { user_id: userId, id: { [Op.ne]: id } },
                    attributes: ['id'],
                    order: [['pinned_at', 'ASC'], ['updated_at', 'ASC']],
                    limit: extra,
                    transaction,
                    raw: true
                })
                await deleteConversationRows(transaction, userId, oldRows.map((row) => row.id))
            }

            const existing = await Conversation.findOne({
                where: { user_id: userId, id },
                transaction
            })
            if (existing) {
                await existing.update({
                    title,
                    pinned_at: pinnedAt,
                    active_leaf_id: branches.activeLeafId || '',
                    updated_at: formatDateTime(updatedAt)
                }, { transaction })
            } else {
                await Conversation.create({
                    id,
                    user_id: userId,
                    title,
                    pinned_at: pinnedAt,
                    active_leaf_id: branches.activeLeafId || '',
                    created_at: formatDateTime(createdAt),
                    updated_at: formatDateTime(updatedAt)
                }, { transaction })
            }
            await writeBranches(transaction, userId, id, branches)
        })
        return res.json({ code: 0 })
    } catch (err) {
        console.error('保存对话失败:', err)
        return res.status(500).json({ code: 4, msg: '对话保存失败' })
    }
})

// 只改是否置顶。pinnedAt 为 1 置顶，0 取消置顶
conversation.post('/conversations/pin', authenticateToken, async (req, res) => {
    try {
        const id = clip(req.body && req.body.id, 64)
        if (!validId(id)) {
            return res.json({ code: 1, msg: '对话不存在' })
        }
        const pinnedAt = readPinned(req.body && req.body.pinnedAt)
        const [affected] = await Conversation.update({
            pinned_at: pinnedAt
        }, {
            where: { user_id: req.user.id, id }
        })
        if (!affected) {
            return res.json({ code: 1, msg: '对话不存在' })
        }
        return res.json({ code: 0, msg: pinnedAt ? '置顶成功' : '已取消置顶', pinnedAt })
    } catch (err) {
        console.error('更新对话置顶失败:', err)
        return res.status(500).json({ code: 4, msg: '置顶失败' })
    }
})

conversation.post('/conversations/delete', authenticateToken, async (req, res) => {
    try {
        const id = clip(req.body && req.body.id, 64)
        if (!validId(id)) {
            return res.json({ code: 0 })
        }
        await sequelize.transaction(async (transaction) => {
            await deleteConversationRows(transaction, req.user.id, [id])
        })
        return res.json({ code: 0 })
    } catch (err) {
        console.error('删除对话失败:', err)
        return res.status(500).json({ code: 4, msg: '对话删除失败' })
    }
})

module.exports = conversation
