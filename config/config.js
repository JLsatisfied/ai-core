const dotenv = require('dotenv')

dotenv.config({ path: `.env.${process.env.NODE_ENV || 'development'}` })

const shared = {
    username: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_DATABASE,
    host: process.env.DB_HOST,
    dialect: 'mysql',
    timezone: '+08:00',
    logging: false,
    define: {
        freezeTableName: true,
        timestamps: false,
        charset: 'utf8mb4',
        collate: 'utf8mb4_0900_ai_ci'
    }
}

module.exports = {
    development: shared,
    test: shared,
    production: shared
}
