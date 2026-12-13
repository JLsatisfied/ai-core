/*
 Navicat Premium 导出 SQL

 源服务器         : test
 源服务器类型     : MySQL
 源服务器版本     : 80040 (8.0.40)
 源主机           : localhost:3306
 源数据库         : userdb

 目标服务器类型   : MySQL
 目标服务器版本   : 80040 (8.0.40)
 文件编码         : 65001

 日期: 2026/10/22 22:46:59
*/

-- 数据库初始化脚本：可重复执行，已存在的表不会被覆盖
SET NAMES utf8mb4;
SET FOREIGN_KEY_CHECKS = 0;

-- ----------------------------
-- 表结构：users（用户）
-- ----------------------------
CREATE TABLE IF NOT EXISTS `users`  (
  `id` int NOT NULL AUTO_INCREMENT,
  `username` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci NOT NULL,
  `password` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci NOT NULL,
  `nickname` varchar(32) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci NOT NULL,
  `email` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci NOT NULL,
  `img_url` mediumtext CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci NULL,
  `ip` varchar(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci NULL DEFAULT NULL,
  `appid` char(36) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci NOT NULL,
  `password_reset_hash` char(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci NULL DEFAULT NULL,
  `password_reset_expires` bigint NULL DEFAULT NULL,
  `token_version` int NOT NULL DEFAULT 0,
  `created_at` bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`) USING BTREE,
  UNIQUE INDEX `uk_users_username`(`username` ASC) USING BTREE,
  UNIQUE INDEX `uk_users_email`(`email` ASC) USING BTREE,
  UNIQUE INDEX `appid_index`(`appid` ASC) USING BTREE,
  INDEX `idx_password_reset_hash`(`password_reset_hash` ASC) USING BTREE
) ENGINE = InnoDB CHARACTER SET = utf8mb4 COLLATE = utf8mb4_0900_ai_ci ROW_FORMAT = Dynamic;

-- 已存在的 users 表不会被上面的 CREATE 改写。旧库收成这个结构时逐条执行，某条已存在就跳过：
-- ALTER TABLE users DROP COLUMN characterClass;
-- ALTER TABLE users MODIFY username varchar(64) NOT NULL;
-- ALTER TABLE users MODIFY nickname varchar(32) NOT NULL;
-- ALTER TABLE users MODIFY email varchar(255) NOT NULL;
-- ALTER TABLE users MODIFY img_url mediumtext NULL;
-- ALTER TABLE users MODIFY ip varchar(128) NULL;
-- ALTER TABLE users MODIFY appid char(36) NOT NULL;
-- ALTER TABLE users ADD COLUMN password_reset_hash char(64) NULL;
-- ALTER TABLE users ADD COLUMN password_reset_expires bigint NULL;
-- ALTER TABLE users ADD COLUMN token_version int NOT NULL DEFAULT 0;
-- ALTER TABLE users ADD COLUMN created_at bigint NOT NULL DEFAULT 0;
-- ALTER TABLE users ADD UNIQUE INDEX uk_users_username (username);
-- ALTER TABLE users ADD UNIQUE INDEX uk_users_email (email);
-- ALTER TABLE users DROP INDEX idx_users_ip;
-- ALTER TABLE users ADD INDEX idx_password_reset_hash (password_reset_hash);

-- 旧的线性对话和按分类存放的分支树，当前前端不再使用
DROP TABLE IF EXISTS `dialogue`;
DROP TABLE IF EXISTS `dialogue_tree`;

-- ----------------------------
-- 表结构：conversation（一段对话及其全部分支）
-- branches 与前端 ConversationBranches 一致：rootIds、activeLeafId、nodes
-- ----------------------------
CREATE TABLE IF NOT EXISTS `conversation`  (
  `id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci NOT NULL,
  `user_id` int NOT NULL,
  `title` varchar(80) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci NOT NULL,
  `pinned_at` bigint NULL DEFAULT NULL,
  `created_at` bigint NOT NULL,
  `updated_at` bigint NOT NULL,
  `branches` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci NOT NULL,
  PRIMARY KEY (`user_id`, `id`) USING BTREE,
  INDEX `idx_conversation_updated`(`user_id` ASC, `updated_at` ASC) USING BTREE
) ENGINE = InnoDB CHARACTER SET = utf8mb4 COLLATE = utf8mb4_0900_ai_ci ROW_FORMAT = Dynamic;

-- ----------------------------
-- 表结构：chat_share（对话公开分享链接，存当前可见内容的副本）
-- ----------------------------
CREATE TABLE IF NOT EXISTS `chat_share`  (
  `id` varchar(24) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci NOT NULL,
  `user_id` int NOT NULL,
  `conversation_id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci NOT NULL,
  `title` varchar(80) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci NOT NULL,
  `snapshot` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci NOT NULL,
  `created_at` bigint NOT NULL,
  `updated_at` bigint NOT NULL,
  PRIMARY KEY (`id`) USING BTREE,
  UNIQUE INDEX `uk_share_owner`(`user_id` ASC, `conversation_id` ASC) USING BTREE
) ENGINE = InnoDB CHARACTER SET = utf8mb4 COLLATE = utf8mb4_0900_ai_ci ROW_FORMAT = Dynamic;

SET FOREIGN_KEY_CHECKS = 1;
