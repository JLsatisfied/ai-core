const { redis } = require('../config/redisConfig')

const USER_CACHE_TTL = 30 * 60

const userCacheKey = (id) => `user:${id}`

const toPublicUser = (row) => ({
    id: row.id,
    nickname: row.nickname,
    username: row.username,
    img_url: row.img_url,
    appid: row.appid
})

const readUserCache = async (id) => {
    const raw = await redis.get(userCacheKey(id))
    if (!raw) return null
    try {
        return JSON.parse(raw)
    } catch (err) {
        await redis.del(userCacheKey(id))
        return null
    }
}

const writeUserCache = (user) =>
    redis.set(userCacheKey(user.id), JSON.stringify(user), { EX: USER_CACHE_TTL })

const clearUserCache = (id) => redis.del(userCacheKey(id))

module.exports = {
    toPublicUser,
    readUserCache,
    writeUserCache,
    clearUserCache
}
