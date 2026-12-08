// Token 黑名单（退出登录、refresh 轮换后失效的 token）
// key: jti, value: 过期时间戳(ms)
const tokenBlacklist = new Map()

// 按需清理：查黑名单时顺带清理已过期条目
const isTokenBlacklisted = (jti) => {
    const expiresAt = tokenBlacklist.get(jti)
    if (!expiresAt) return false
    if (expiresAt <= Date.now()) {
        tokenBlacklist.delete(jti)
        return false
    }
    return true
}

// 把已解码的 token（payload 含 jti、exp）加入黑名单，直到它自然过期
const revokeToken = (payload) => {
    if (payload && payload.jti && payload.exp) {
        tokenBlacklist.set(payload.jti, payload.exp * 1000)
    }
}

module.exports = { tokenBlacklist, isTokenBlacklisted, revokeToken }
