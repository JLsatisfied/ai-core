'use strict'

const tableOptions = {
    charset: 'utf8mb4',
    collate: 'utf8mb4_0900_ai_ci',
    engine: 'InnoDB'
}

async function existingTables(queryInterface) {
    const tables = await queryInterface.showAllTables()
    return new Set(tables.map((table) => (typeof table === 'string' ? table : table.tableName)))
}

/** @type {import('sequelize-cli').Migration} */
module.exports = {
    async up(queryInterface, Sequelize) {
        const tables = await existingTables(queryInterface)

        // 现有库已经有这些表，重复执行时只补缺失的表，不覆盖数据
        if (!tables.has('users')) {
            await queryInterface.createTable('users', {
                id: { type: Sequelize.INTEGER, allowNull: false, autoIncrement: true, primaryKey: true },
                username: { type: Sequelize.STRING(64), allowNull: false },
                password: { type: Sequelize.STRING(255), allowNull: false },
                nickname: { type: Sequelize.STRING(32), allowNull: false },
                email: { type: Sequelize.STRING(255), allowNull: false },
                img_url: { type: Sequelize.TEXT('medium'), allowNull: true },
                ip: { type: Sequelize.STRING(128), allowNull: true },
                appid: { type: Sequelize.CHAR(36), allowNull: false },
                password_reset_hash: { type: Sequelize.CHAR(64), allowNull: true },
                password_reset_expires: { type: Sequelize.DATE, allowNull: true },
                token_version: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
                created_at: { type: Sequelize.DATE, allowNull: false }
            }, tableOptions)
            await queryInterface.addIndex('users', ['username'], { unique: true, name: 'uk_users_username' })
            await queryInterface.addIndex('users', ['email'], { unique: true, name: 'uk_users_email' })
            await queryInterface.addIndex('users', ['appid'], { unique: true, name: 'appid_index' })
            await queryInterface.addIndex('users', ['password_reset_hash'], { name: 'idx_password_reset_hash' })
        }

        if (!tables.has('conversation')) {
            await queryInterface.createTable('conversation', {
                id: { type: Sequelize.STRING(64), allowNull: false, primaryKey: true },
                user_id: { type: Sequelize.INTEGER, allowNull: false, primaryKey: true },
                title: { type: Sequelize.STRING(80), allowNull: false },
                pinned_at: { type: Sequelize.TINYINT, allowNull: false, defaultValue: 0 },
                active_leaf_id: { type: Sequelize.STRING(64), allowNull: false, defaultValue: '' },
                created_at: { type: Sequelize.DATE, allowNull: false },
                updated_at: { type: Sequelize.DATE, allowNull: false }
            }, tableOptions)
            await queryInterface.addIndex('conversation', ['user_id', 'updated_at'], { name: 'idx_conversation_updated' })
        }

        if (!tables.has('conversation_content')) {
            await queryInterface.createTable('conversation_content', {
                id: { type: Sequelize.STRING(64), allowNull: false, primaryKey: true },
                user_id: { type: Sequelize.INTEGER, allowNull: false, primaryKey: true },
                conversation_id: { type: Sequelize.STRING(64), allowNull: false, primaryKey: true },
                parent_id: { type: Sequelize.STRING(64), allowNull: true },
                role: { type: Sequelize.STRING(16), allowNull: false },
                content: { type: Sequelize.TEXT('long'), allowNull: false },
                thinking_content: { type: Sequelize.TEXT('long'), allowNull: false },
                inserted_at: { type: Sequelize.DATE, allowNull: false },
                sources: { type: Sequelize.TEXT('long'), allowNull: true },
                citations: { type: Sequelize.TEXT('long'), allowNull: true }
            }, tableOptions)
            await queryInterface.addIndex('conversation_content', ['user_id', 'conversation_id', 'parent_id'], {
                name: 'idx_content_parent'
            })
        }

        if (!tables.has('chat_share')) {
            await queryInterface.createTable('chat_share', {
                id: { type: Sequelize.STRING(24), allowNull: false, primaryKey: true },
                user_id: { type: Sequelize.INTEGER, allowNull: false },
                conversation_id: { type: Sequelize.STRING(64), allowNull: false },
                title: { type: Sequelize.STRING(80), allowNull: false },
                snapshot: { type: Sequelize.TEXT('long'), allowNull: false },
                created_at: { type: Sequelize.DATE, allowNull: false },
                updated_at: { type: Sequelize.DATE, allowNull: false }
            }, tableOptions)
            await queryInterface.addIndex('chat_share', ['user_id', 'conversation_id'], {
                unique: true,
                name: 'uk_share_owner'
            })
        }
    },

    async down(queryInterface) {
        await queryInterface.dropTable('chat_share')
        await queryInterface.dropTable('conversation_content')
        await queryInterface.dropTable('conversation')
        await queryInterface.dropTable('users')
    }
}
