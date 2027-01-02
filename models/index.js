const { DataTypes } = require('sequelize')
const sequelize = require('../config/sequelize')

const User = sequelize.define('User', {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    username: { type: DataTypes.STRING(64), allowNull: false },
    password: { type: DataTypes.STRING(255), allowNull: false },
    nickname: { type: DataTypes.STRING(32), allowNull: false },
    email: { type: DataTypes.STRING(255), allowNull: false },
    img_url: { type: DataTypes.TEXT('medium'), allowNull: true },
    ip: { type: DataTypes.STRING(128), allowNull: true },
    appid: { type: DataTypes.CHAR(36), allowNull: false },
    password_reset_hash: { type: DataTypes.CHAR(64), allowNull: true },
    password_reset_expires: { type: DataTypes.DATE, allowNull: true },
    token_version: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    created_at: { type: DataTypes.DATE, allowNull: false }
}, {
    tableName: 'users'
})

const Conversation = sequelize.define('Conversation', {
    id: { type: DataTypes.STRING(64), primaryKey: true },
    user_id: { type: DataTypes.INTEGER, primaryKey: true },
    title: { type: DataTypes.STRING(80), allowNull: false },
    pinned_at: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 0 },
    active_leaf_id: { type: DataTypes.STRING(64), allowNull: false, defaultValue: '' },
    created_at: { type: DataTypes.DATE, allowNull: false },
    updated_at: { type: DataTypes.DATE, allowNull: false }
}, {
    tableName: 'conversation'
})

const ConversationContent = sequelize.define('ConversationContent', {
    id: { type: DataTypes.STRING(64), primaryKey: true },
    user_id: { type: DataTypes.INTEGER, primaryKey: true },
    conversation_id: { type: DataTypes.STRING(64), primaryKey: true },
    parent_id: { type: DataTypes.STRING(64), allowNull: true },
    role: { type: DataTypes.STRING(16), allowNull: false },
    content: { type: DataTypes.TEXT('long'), allowNull: false },
    thinking_content: { type: DataTypes.TEXT('long'), allowNull: false },
    inserted_at: { type: DataTypes.DATE, allowNull: false },
    sources: { type: DataTypes.TEXT('long'), allowNull: true },
    citations: { type: DataTypes.TEXT('long'), allowNull: true }
}, {
    tableName: 'conversation_content'
})

const ChatShare = sequelize.define('ChatShare', {
    id: { type: DataTypes.STRING(24), primaryKey: true },
    user_id: { type: DataTypes.INTEGER, allowNull: false },
    conversation_id: { type: DataTypes.STRING(64), allowNull: false },
    title: { type: DataTypes.STRING(80), allowNull: false },
    snapshot: { type: DataTypes.TEXT('long'), allowNull: false },
    created_at: { type: DataTypes.DATE, allowNull: false },
    updated_at: { type: DataTypes.DATE, allowNull: false }
}, {
    tableName: 'chat_share'
})

module.exports = {
    sequelize,
    User,
    Conversation,
    ConversationContent,
    ChatShare
}
