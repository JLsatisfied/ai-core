const { Sequelize } = require('sequelize')

const sequelize = new Sequelize(
    process.env.DB_DATABASE,
    process.env.DB_USER,
    process.env.DB_PASSWORD,
    {
        host: process.env.DB_HOST,
        dialect: 'mysql',
        logging: false,
        timezone: '+08:00',
        dialectOptions: {
            // 与原先 mysql2 的 dateStrings 一致，datetime 按 YYYY-MM-DD HH:mm:ss 读出
            dateStrings: true,
            typeCast(field, next) {
                if (field.type === 'DATETIME' || field.type === 'TIMESTAMP' || field.type === 'DATE') {
                    return field.string()
                }
                return next()
            }
        },
        pool: {
            max: 10,
            min: 0,
            acquire: 5000,
            idle: 10000
        },
        define: {
            freezeTableName: true,
            timestamps: false
        }
    }
)

module.exports = sequelize
