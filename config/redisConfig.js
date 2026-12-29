const { createClient } = require('redis')

const redis = createClient({
    url: process.env.REDIS_URL || 'redis://127.0.0.1:6379'
})

redis.on('error', (err) => {
    console.error('Redis连接错误:', err)
})

const connectRedis = () => {
    if (redis.isOpen) return Promise.resolve(redis)
    return redis.connect()
}

module.exports = { redis, connectRedis }
