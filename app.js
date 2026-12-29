const dotenv = require('dotenv');
dotenv.config({ path: `.env.${process.env.NODE_ENV || 'production'}` });

const express = require('express');
const path = require('path');
const cors = require('cors');
const passport = require('passport');
// const history = require('connect-history-api-fallback');
const { connectRedis } = require('./config/redisConfig');
const { attachVerifyId } = require('./util/verifyStore');

const app = express();

// ==================== 1. 基础中间件 ====================
app.use(cors({
  origin: process.env.CORS_ORIGIN || '*',
  credentials: true
}));
app.use(express.urlencoded({ extended: false }));
// 对话分支树快照可能较大，放宽 JSON 请求体限制
app.use(express.json({ limit: '10mb' }));

// ==================== 2. 验证码状态放 Redis，浏览器用校验 Cookie 对应 ====================
app.use(attachVerifyId);

// ==================== 3. Passport 初始化 ====================
app.use(passport.initialize());
require('./config/passport.js')(passport);

// ==================== 4. API 路由（在 history 之前注册） ====================
app.use('/aicg', require('./router/user'));
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

// ==================== 5. 静态文件（在 history fallback 之前注册） ====================
// app.use('/docs', express.static(path.join(__dirname, 'star')));

// SPA history fallback（仅对主应用生效）
// app.use(history());
// app.use('/', express.static(path.join(__dirname, 'dist')));
// app.use(express.static(path.join(__dirname, 'customerService')));
// app.get('/kefu.html', (req, res) => {
//   res.sendFile(path.join(__dirname, 'customerService', 'index.html'));
// });

// ==================== 6. 全局错误处理 ====================
app.use((err, req, res, next) => {
  console.error('未捕获错误:', err);
  res.status(500).json({ code: 5, msg: '服务器内部错误' });
});

// ==================== 7. 启动服务器 ====================
const port = process.env.PORT || 5002;
connectRedis()
  .then(() => {
    app.listen(port, '0.0.0.0', () => {
      console.log(`服务器启动成功: http://0.0.0.0:${port}`);
    });
  })
  .catch((err) => {
    console.error('Redis连接失败:', err);
    process.exit(1);
  });