const jwt = require('jsonwebtoken')
const crypto = require('crypto')
const { User } = require('../models')
const { isTokenBlacklisted } = require('../util/blacklist')

// access token 和 refresh token 用不同密钥（未单独配置时回退到 JWT_SECRET，靠 typ 区分用途）
const ACCESS_SECRET = process.env.JWT_ACCESS_SECRET || process.env.JWT_SECRET
const REFRESH_SECRET = process.env.JWT_REFRESH_SECRET || process.env.JWT_SECRET

const ACCESS_TTL = process.env.ACCESS_TOKEN_EXPIRES || '15m'
const REFRESH_TTL = process.env.REFRESH_TOKEN_EXPIRES || '7d'
// 「30 天自动登录」：免登录时 refresh token 有效期拉长
const FREE_LOGIN_REFRESH_TTL = process.env.FREE_LOGIN_REFRESH_EXPIRES || '30d'

const REFRESH_COOKIE = 'wf_refresh'
// 跨站部署（前后端不同域名且无 HTTPS，Cookie 无法跨站发送）时可打开，
// 把 refresh token 一并放到响应体，由前端自行保存并通过 body 回传。
const REFRESH_TOKEN_IN_BODY = process.env.REFRESH_TOKEN_IN_BODY === 'true'
const ACCESS_TYPE = 'access'
const REFRESH_TYPE = 'refresh'
const INVALID_TOKEN_MESSAGE = 'token无效或已过期，请重新登录'
const REVOKED_TOKEN_MESSAGE = 'token已失效，请重新登录'

const buildPayload = (user, type) => ({
    id: user.id,
    name: user.username,
    typ: type,
    tv: Number(user.token_version) || 0,
    jti: crypto.randomUUID()
})

/** 签发短期 access token，业务接口只用它 */
const signAccessToken = (user) =>
    jwt.sign(buildPayload(user, ACCESS_TYPE), ACCESS_SECRET, { expiresIn: ACCESS_TTL })

/** 签发长期 refresh token，只用来调用 /refresh */
const signRefreshToken = (user, ttl = REFRESH_TTL) =>
    jwt.sign(buildPayload(user, REFRESH_TYPE), REFRESH_SECRET, { expiresIn: ttl })

/** 不校验签名，只取过期时间（用于设置 cookie 有效期） */
const decodeExpMs = (token) => {
    const decoded = jwt.decode(token)
    return decoded && decoded.exp ? decoded.exp * 1000 : 0
}

/**
 * 校验 refresh token：签名、类型、黑名单。
 * 校验失败直接抛错，由调用方统一返回 401。
 */
const verifyRefreshToken = async (token) => {
    const payload = jwt.verify(token, REFRESH_SECRET)
    if (payload.typ !== REFRESH_TYPE) throw new Error('invalid token type')
    if (payload.jti && await isTokenBlacklisted(payload.jti)) throw new Error('token revoked')
    return payload
}

// 验证 access token 是否过期和正确（含黑名单检查）
const authenticateToken = async (req, res, next) => {
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1];
    if (!token) return res.status(401).json({ code: 6, msg: INVALID_TOKEN_MESSAGE });

    let user
    try {
        user = jwt.verify(token, ACCESS_SECRET)
    } catch (err) {
        return res.status(401).json({ code: 6, msg: INVALID_TOKEN_MESSAGE })
    }

    // refresh token 不能当 access token 使用
    if (user.typ === REFRESH_TYPE) {
        return res.status(401).json({ code: 6, msg: INVALID_TOKEN_MESSAGE })
    }

    try {
        if (user.jti && await isTokenBlacklisted(user.jti)) {
            return res.status(401).json({ code: 6, msg: REVOKED_TOKEN_MESSAGE })
        }
        const account = await User.findOne({
            where: { id: user.id },
            attributes: ['token_version']
        })
        const current = account ? Number(account.token_version) || 0 : null
        if (current === null || current !== (Number(user.tv) || 0)) {
            return res.status(401).json({ code: 6, msg: REVOKED_TOKEN_MESSAGE })
        }
        req.user = user
        next()
    } catch (err) {
        return res.status(500).json({ code: 5, msg: '服务暂时不可用，请稍后重试' })
    }
}

/** 从 HttpOnly Cookie 或请求体读取 refresh token（浏览器走 Cookie，其它客户端可走 body） */
const getRefreshToken = (req) => {
    const cookieHeader = req.headers.cookie || ''
    const entry = cookieHeader
        .split(';')
        .map(item => item.trim())
        .find(item => item.startsWith(`${REFRESH_COOKIE}=`))
    if (entry) {
        try {
            return decodeURIComponent(entry.slice(REFRESH_COOKIE.length + 1))
        } catch (err) {
            return null
        }
    }
    return req.body && req.body.refreshToken ? String(req.body.refreshToken) : null
}

const refreshCookieOptions = (maxAge) => ({
    httpOnly: true,
    // 跨站部署（前后端不同域名）且走 HTTPS 时设置 COOKIE_SAME_SITE=none + COOKIE_SECURE=true
    sameSite: process.env.COOKIE_SAME_SITE || 'lax',
    secure: process.env.COOKIE_SECURE === 'true',
    path: '/aicg',
    maxAge
})

const setRefreshCookie = (res, token) => {
    const maxAge = Math.max(0, decodeExpMs(token) - Date.now())
    res.cookie(REFRESH_COOKIE, token, refreshCookieOptions(maxAge))
}

const clearRefreshCookie = (res) => {
    res.clearCookie(REFRESH_COOKIE, {
        httpOnly: true,
        sameSite: process.env.COOKIE_SAME_SITE || 'lax',
        secure: process.env.COOKIE_SECURE === 'true',
        path: '/aicg'
    })
}

/** 构造登录 / 刷新响应体（默认只返回 access token，refresh token 走 Cookie） */
const buildSessionPayload = (accessToken, refreshToken, msg) => {
    const body = {
        code: 0,
        msg,
        token: accessToken,
        expiresAt: decodeExpMs(accessToken),
        refreshExpiresAt: decodeExpMs(refreshToken)
    }
    if (REFRESH_TOKEN_IN_BODY) body.refreshToken = refreshToken
    return body
}

const generateAppId = () => {
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function(c) {
        const r = Math.random() * 16 | 0;
        const v = c === 'x' ? r : (r & 0x3 | 0x8);
        return v.toString(16);
    });
}

module.exports = {
    authenticateToken,
    generateAppId,
    signAccessToken,
    signRefreshToken,
    verifyRefreshToken,
    getRefreshToken,
    setRefreshCookie,
    clearRefreshCookie,
    buildSessionPayload,
    decodeExpMs,
    REFRESH_TTL,
    FREE_LOGIN_REFRESH_TTL
}
