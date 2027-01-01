function pad(value) {
    return String(value).padStart(2, '0')
}

/** 库里的时间统一写成 YYYY-MM-DD HH:mm:ss，按服务器本地时区 */
function formatDateTime(value) {
    const ms = toEpochMs(value)
    const date = new Date(ms == null ? Date.now() : ms)
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

function toEpochMs(value) {
    if (value == null || value === '') return null
    if (value instanceof Date) {
        const time = value.getTime()
        return Number.isFinite(time) ? time : null
    }
    if (typeof value === 'number' && Number.isFinite(value)) {
        if (value <= 0) return value === 0 ? 0 : null
        return value < 1e12 ? Math.floor(value * 1000) : Math.floor(value)
    }
    const text = String(value).trim()
    if (!text) return null
    if (/^\d+$/.test(text)) {
        const num = Number(text)
        if (!Number.isFinite(num) || num < 0) return null
        if (num === 0) return 0
        return num < 1e12 ? num * 1000 : num
    }
    const match = text.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/)
    if (!match) return null
    const time = new Date(
        Number(match[1]),
        Number(match[2]) - 1,
        Number(match[3]),
        Number(match[4]),
        Number(match[5]),
        Number(match[6])
    ).getTime()
    return Number.isFinite(time) ? time : null
}

module.exports = {
    formatDateTime,
    toEpochMs
}
