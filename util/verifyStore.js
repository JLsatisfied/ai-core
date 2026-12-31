const crypto = require('crypto')
const { redis } = require('../config/redisConfig')

const COOKIE_NAME = 'wf_verify'
const CAPTCHA_TTL = 5 * 60
const SLIDER_TTL = 2 * 60
const PASS_TTL = 2 * 60
const SLIDER_REFRESH_TTL = 60
const SLIDER_REFRESH_LIMIT = 15
const SLIDER_REFRESH_IP_LIMIT = 40

const storeKey = (id, name) => `verify:${id}:${name}`

const readCookie = (req, name) => {
    const cookieHeader = req.headers.cookie || ''
    const entry = cookieHeader
        .split(';')
        .map(item => item.trim())
        .find(item => item.startsWith(`${name}=`))
    if (!entry) return ''
    try {
        return decodeURIComponent(entry.slice(name.length + 1))
    } catch (err) {
        return ''
    }
}

const attachVerifyId = (req, res, next) => {
    const current = readCookie(req, COOKIE_NAME)
    const valid = typeof current === 'string' && /^[a-f0-9]{32}$/.test(current)
    const id = valid ? current : crypto.randomBytes(16).toString('hex')
    if (!valid) {
        res.cookie(COOKIE_NAME, id, {
            httpOnly: true,
            sameSite: process.env.COOKIE_SAME_SITE || 'lax',
            secure: process.env.COOKIE_SECURE === 'true',
            path: '/'
        })
    }
    req.verifyId = id
    next()
}

const saveCaptcha = (id, text) => redis.set(storeKey(id, 'captcha'), text, { EX: CAPTCHA_TTL })

const readCaptcha = (id) => redis.get(storeKey(id, 'captcha'))

const clearCaptcha = (id) => redis.del(storeKey(id, 'captcha'))

const saveSlider = (id, challenge) =>
    redis.set(storeKey(id, 'slider'), JSON.stringify(challenge), { EX: SLIDER_TTL })

const takeSlider = async (id) => {
    const raw = await redis.getDel(storeKey(id, 'slider'))
    if (!raw) return null
    try {
        return JSON.parse(raw)
    } catch (err) {
        return null
    }
}

const saveSliderPassed = (id) =>
    redis.set(storeKey(id, 'sliderPassed'), String(Date.now()), { EX: PASS_TTL })

const takeSliderPassed = async (id) => {
    const raw = await redis.getDel(storeKey(id, 'sliderPassed'))
    const passedAt = Number(raw)
    return Number.isFinite(passedAt) ? passedAt : 0
}

const clearSliderPassed = (id) => redis.del(storeKey(id, 'sliderPassed'))

const hitLimit = async (key, limit) => {
    await redis.set(key, '0', { NX: true, EX: SLIDER_REFRESH_TTL })
    const count = await redis.incr(key)
    return count > limit
}

const clientIp = (req) => String(req.ip || (req.socket && req.socket.remoteAddress) || 'unknown')

// 同一校验标识 1 分钟最多刷新 15 次；同一 IP 放宽到 40 次，挡住换 Cookie 连刷
const sliderRefreshLimited = async (req) => {
    const byId = await hitLimit(storeKey(req.verifyId, 'sliderRefresh'), SLIDER_REFRESH_LIMIT)
    const byIp = await hitLimit(`verify:ip:${clientIp(req)}:sliderRefresh`, SLIDER_REFRESH_IP_LIMIT)
    return byId || byIp
}

module.exports = {
    attachVerifyId,
    saveCaptcha,
    readCaptcha,
    clearCaptcha,
    saveSlider,
    takeSlider,
    saveSliderPassed,
    takeSliderPassed,
    clearSliderPassed,
    sliderRefreshLimited
}
