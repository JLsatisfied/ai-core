const { redis } = require('../config/redisConfig')

// Token 黑名单（退出登录、refresh 轮换后失效的 token）
// Redis key: blacklist:<jti>，TTL 跟 token 剩余有效期一致，过期后自动删除
const blacklistKey = (jti) => `blacklist:${jti}`

const isTokenBlacklisted = async (jti) => {
    if (!jti) return false
    const found = await redis.exists(blacklistKey(jti))
    return found === 1
}

// 把已解码的 token（payload 含 jti、exp）加入黑名单，直到它自然过期
const revokeToken = async (payload) => {
    if (!payload || !payload.jti || !payload.exp) return
    const ttl = payload.exp - Math.floor(Date.now() / 1000)
    if (ttl <= 0) return
    await redis.set(blacklistKey(payload.jti), '1', { EX: ttl })
}

module.exports = { isTokenBlacklisted, revokeToken }
