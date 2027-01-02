const express = require('express');
const fs = require('fs');
const path = require('path');
const auth = express.Router();
const bcrypt = require('bcryptjs')
const jwt = require('jsonwebtoken');
const svgCaptcha = require('svg-captcha');
const forge = require('node-forge')
const { Op, fn, col, where } = require('sequelize')
const { sequelize, User } = require('../models')
const { formatDateTime, toEpochMs } = require('../util/dateTime')
const resend = require('../config/resendConfig')
const validateFields = require('../middleware/validator')
const crypto = require('crypto')
const {
    authenticateToken,
    generateAppId,
    signAccessToken,
    signRefreshToken,
    verifyRefreshToken,
    getRefreshToken,
    setRefreshCookie,
    clearRefreshCookie,
    buildSessionPayload,
    REFRESH_TTL,
    FREE_LOGIN_REFRESH_TTL
} = require('../middleware/auth')
const { revokeToken } = require('../util/blacklist')
const {
    toPublicUser,
    readUserCache,
    writeUserCache,
    clearUserCache
} = require('../util/userCache')
const {
    TOLERANCE,
    createSliderChallenge,
    challengeAlive,
    passAlive
} = require('../util/sliderCaptcha')
const {
    saveCaptcha,
    readCaptcha,
    clearCaptcha,
    saveSlider,
    takeSlider,
    saveSliderPassed,
    takeSliderPassed,
    clearSliderPassed,
    sliderRefreshLimited
} = require('../util/verifyStore')

const salt = bcrypt.genSaltSync(10);

// 同一网络只允许注册一个账号。本地要重复注册时改为 false。
const REGISTER_IP_LIMIT = false;

// 生成RSA密钥对
const keypair = forge.pki.rsa.generateKeyPair({ bits: 2048, e: 0x10001 });
const publicKey = forge.pki.publicKeyToPem(keypair.publicKey);
const privateKey = forge.pki.privateKeyToPem(keypair.privateKey);

const decryptData = (encryptedData) => {
    try {
        const { pki, util } = forge;
        const privateKeyObj = pki.privateKeyFromPem(privateKey);
        const decodedData = forge.util.decode64(encryptedData);
        const decryptedData = privateKeyObj.decrypt(decodedData, 'RSA-OAEP');
        return util.decodeUtf8(decryptedData);
    } catch (err) {
        return ''
    }
};

const dbError = (res, err) => {
    console.error('数据库错误:', err)
    return res.status(500).json({ code: 4, msg: '服务暂时不可用，请稍后重试' })
}

// 同一账号 60 分钟内最多申请 3 次重置，按账号计数，不使用可伪造的转发头
const resetLimitMap = new Map()
const RESET_LIMIT_MS = 60 * 60 * 1000
const RESET_TTL_MS = 30 * 60 * 1000
const RESET_SENT_MSG = '重置链接已发送，请查收邮箱'

const resetKey = (username) => String(username || '').trim().toLowerCase()

const resetTooOften = (username) => {
    const key = resetKey(username)
    if (!key) return false
    const now = Date.now()
    const record = resetLimitMap.get(key)
    if (record && now - record.start < RESET_LIMIT_MS && record.count >= 3) return true
    if (!record || now - record.start >= RESET_LIMIT_MS) {
        resetLimitMap.set(key, { start: now, count: 0 })
    }
    return false
}

const countReset = (username) => {
    const record = resetLimitMap.get(resetKey(username))
    if (record) record.count += 1
}

const passwordTooWeak = (password) => {
    if (!password || /[\u4e00-\u9fa5]/.test(password)) return true
    let strength = 0
    if (password.length >= 8) strength += 1
    if (/[a-z]/.test(password)) strength += 1
    if (/[A-Z]/.test(password)) strength += 1
    if (/[0-9]/.test(password)) strength += 1
    if (/[^a-zA-Z0-9]/.test(password)) strength += 1
    return strength < 3
}

const appOrigin = (req) => {
    const origin = req.get('origin') || ''
    if (/^https:\/\/(www\.)?wlzjai\.cn$/.test(origin)) return origin
    if (origin === 'http://localhost:5174') return origin
    return 'https://www.wlzjai.cn'
}

auth.get('/publicKey', (req, res) => {
    res.json({ code: 0, msg: '成功', key: publicKey });
})

const sendResetMail = async (email, link) => {
    const safeLink = String(link).replace(/&/g, '&amp;').replace(/"/g, '&quot;')
    try {
        const { error } = await resend.emails.send({
            from: '未来智匠 <noreply@wlzjai.cn>',
            to: email,
            subject: '【未来智匠】重置密码',
            attachments: [{
                filename: 'brand-mark.png',
                content: fs.readFileSync(path.join(__dirname, '../assets/brand-mark.png')).toString('base64'),
                contentType: 'image/png',
                contentId: 'brand-mark'
            }],
            html: `<div style="margin:0;padding:40px 16px;background:#f7f8fc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC','Hiragino Sans GB','Microsoft YaHei',sans-serif">
  <table width="480" align="center" cellpadding="0" cellspacing="0" style="width:100%;max-width:480px;background:#ffffff;border:1px solid #e8eaf2;border-radius:16px;border-collapse:separate">
    <tr>
      <td style="padding:32px 36px 0">
        <table cellpadding="0" cellspacing="0" align="center">
          <tr>
            <td width="36" height="36" align="center" valign="middle">
              <img src="cid:brand-mark" width="36" height="36" alt="" style="display:block;width:36px;height:36px;border:0;outline:none;" />
            </td>
            <td style="padding-left:12px">
              <div style="font-size:15px;line-height:1.2;font-weight:600;color:#1f2333;letter-spacing:0.02em">未来智匠</div>
              <div style="margin-top:3px;font-size:10px;line-height:1.2;letter-spacing:0.16em;text-transform:uppercase;color:#6e7588">Wise Forge</div>
            </td>
          </tr>
        </table>
      </td>
    </tr>
    <tr>
      <td style="padding:28px 36px 0;text-align:center">
        <p style="margin:0 0 8px;font-size:18px;line-height:1.4;font-weight:600;color:#1f2333">重置密码</p>
        <p style="margin:0;font-size:14px;line-height:1.7;color:#5b6072">你申请了重置密码。请在 30 分钟内设置新密码，在此之前原来的密码仍然有效。</p>
      </td>
    </tr>
    <tr>
      <td style="padding:22px 36px 0;text-align:center">
        <a href="${safeLink}" style="display:inline-block;background:#4f6ef7;color:#ffffff;text-decoration:none;font-size:14px;font-weight:600;line-height:44px;padding:0 28px;border-radius:12px;">设置新密码</a>
      </td>
    </tr>
    <tr>
      <td style="padding:16px 36px 0;text-align:center">
        <p style="margin:0;font-size:12px;line-height:1.7;color:#6e7588">如果不是你本人操作，请忽略这封邮件，你的密码不会改变。</p>
        <p style="margin:12px 0 0;font-size:12px;line-height:1.7;color:#6e7588;word-break:break-all;">${safeLink}</p>
      </td>
    </tr>
    <tr>
      <td style="padding:28px 36px 24px;text-align:center">
        <div style="height:1px;background:#e8eaf2;margin-bottom:16px"></div>
        <span style="font-size:11px;letter-spacing:0.08em;color:#6e7588">未来智匠 · Wise Forge</span>
      </td>
    </tr>
  </table>
</div>`
        })
        if (error) {
            console.error('邮件发送失败:', error)
            return false
        }
        return true
    } catch (err) {
        console.error('邮件发送失败:', err)
        return false
    }
}

// 修改密码
auth.post('/changePassword', async (req, res) => {
    try {
        const { user, password, newPassword } = req.body;
        const decryptUser = decryptData(user)
        const decryptPassword = decryptData(password)
        const decryptNewPassword = decryptData(newPassword)

        const account = await User.findOne({
            where: { username: decryptUser },
            attributes: ['id', 'password']
        })
        if (!account) {
            return res.json({ code: 1, msg: '账号不存在' })
        }

        const isMatch = bcrypt.compareSync(decryptPassword, account.password);
        if (!isMatch) {
            return res.json({ code: 2, msg: '当前密码不正确' })
        }

        await sequelize.transaction(async (transaction) => {
            await User.update({
                password: bcrypt.hashSync(decryptNewPassword, salt),
                password_reset_hash: null,
                password_reset_expires: null
            }, { where: { id: account.id }, transaction })
            await User.increment('token_version', { by: 1, where: { id: account.id }, transaction })
        })
        return res.json({ code: 0, msg: '密码修改成功' })
    } catch (err) {
        return dbError(res, err)
    }
})

// 申请重置：校验验证码后发链接。账号是否存在用同一句回复，避免被人探出。
auth.post('/resetPassword', async (req, res) => {
    try {
        const user = String((req.body && req.body.user) || '').trim()
        const email = String((req.body && req.body.email) || '').trim()
        const captcha = String((req.body && req.body.captcha) || '')
        if (!user || !email) {
            return res.json({ code: 7, msg: '请填写账号和邮箱' })
        }
        const savedCaptcha = await readCaptcha(req.verifyId)
        if (!savedCaptcha || captcha.toLowerCase() !== savedCaptcha) {
            return res.json({ code: 3, msg: '验证码不正确' })
        }
        await clearCaptcha(req.verifyId)
        if (resetTooOften(user)) {
            return res.json({ code: 4, msg: '操作过于频繁，请 1 小时后再试' })
        }

        const row = await User.findOne({
            where: { username: user },
            attributes: ['id', 'email']
        })
        const emailMatches = row && String(row.email || '').trim().toLowerCase() === email.toLowerCase()
        if (!emailMatches) {
            countReset(user)
            return res.json({ code: 0, msg: RESET_SENT_MSG })
        }

        const token = crypto.randomBytes(32).toString('base64url')
        const hash = crypto.createHash('sha256').update(token).digest('hex')
        const expires = Date.now() + RESET_TTL_MS
        const link = `${appOrigin(req)}/reset-password?token=${encodeURIComponent(token)}`
        await User.update({
            password_reset_hash: hash,
            password_reset_expires: formatDateTime(expires)
        }, { where: { id: row.id } })
        const sent = await sendResetMail(email, link)
        if (!sent) {
            await User.update({
                password_reset_hash: null,
                password_reset_expires: null
            }, { where: { id: row.id } })
            return res.status(500).json({ code: 4, msg: '邮件发送失败，请稍后重试' })
        }
        countReset(user)
        return res.json({ code: 0, msg: RESET_SENT_MSG })
    } catch (err) {
        return dbError(res, err)
    }
})

// 打开邮件链接后设置新密码，成功后旧登录态失效
auth.post('/confirmReset', async (req, res) => {
    try {
        const token = String((req.body && req.body.token) || '')
        const password = String((req.body && req.body.password) || '')
        if (!token || !password) {
            return res.json({ code: 7, msg: '请填写新密码' })
        }
        if (passwordTooWeak(password)) {
            return res.json({ code: 4, msg: '密码强度不足：长度不少于 8 位，且需包含大小写字母、数字或特殊字符中的至少两种' })
        }
        const hash = crypto.createHash('sha256').update(token).digest('hex')
        const row = await User.findOne({
            where: { password_reset_hash: hash },
            attributes: ['id', 'password_reset_expires']
        })
        if (!row || (toEpochMs(row.password_reset_expires) || 0) < Date.now()) {
            return res.json({ code: 1, msg: '链接已失效，请重新申请重置' })
        }
        await sequelize.transaction(async (transaction) => {
            await User.update({
                password: bcrypt.hashSync(password, salt),
                password_reset_hash: null,
                password_reset_expires: null
            }, { where: { id: row.id }, transaction })
            await User.increment('token_version', { by: 1, where: { id: row.id }, transaction })
        })
        return res.json({ code: 0, msg: '密码已更新，请使用新密码登录' })
    } catch (err) {
        return dbError(res, err)
    }
})

// 用户注册
auth.post('/register', async (req, res) => {
    try {
        let { name, user, email, password, img_url, captcha } = req.body;
        const ip = req.headers['x-forwarded-for'] || req.ip || req.socket.remoteAddress;

        user = String(user || '').trim()
        name = String(name || '').trim()
        email = String(email || '').trim()
        if (!user || !name || !email) {
            return res.json({ code: 7, msg: '请完整填写注册信息' })
        }
        if (user.length > 64 || name.length > 32 || email.length > 255) {
            return res.json({ code: 4, msg: '账号、昵称或邮箱超出长度限制' })
        }
        if (/[\u4e00-\u9fa5]/.test(user) || /[\u4e00-\u9fa5]/.test(password)) {
            return res.json({ code: 4, msg: '账号和密码不能使用中文' })
        }

        // 密码强度校验：长度>=8 + 小写 + 大写 + 数字 + 特殊字符，至少满足3项
        {
            let strength = 0
            if (password.length >= 8) strength++
            if (/[a-z]/.test(password)) strength++
            if (/[A-Z]/.test(password)) strength++
            if (/[0-9]/.test(password)) strength++
            if (/[^a-zA-Z0-9]/.test(password)) strength++
            if (strength < 3) {
                return res.json({ code: 4, msg: '密码强度不足：长度不少于 8 位，且需包含大小写字母、数字或特殊字符中的至少两种' })
            }
        }

        if (REGISTER_IP_LIMIT) {
            const ipAccount = await User.findOne({ where: { ip }, attributes: ['id'] })
            if (ipAccount) {
                return res.json({ code: 2, msg: '当前网络已注册过账号，同一网络仅可注册一个账号' })
            }
        }

        const existingUser = await User.findOne({ where: { username: user }, attributes: ['id'] })
        if (existingUser) {
            return res.json({ code: 1, msg: '该账号已被注册' })
        }

        const existingEmail = await User.findOne({ where: { email }, attributes: ['id'] })
        if (existingEmail) {
            return res.json({ code: 1, msg: '该邮箱已被注册' })
        }

        const savedCaptcha = await readCaptcha(req.verifyId)
        if (savedCaptcha !== captcha.toLowerCase()) {
            return res.json({ code: 3, msg: '验证码不正确' })
        }

        await User.create({
            username: user,
            password: bcrypt.hashSync(password, salt),
            nickname: name,
            email,
            img_url: img_url || null,
            ip,
            appid: generateAppId(),
            created_at: formatDateTime(Date.now())
        })
        await clearCaptcha(req.verifyId)
        return res.json({ code: 0, msg: '注册成功' })
    } catch (err) {
        if (err && err.name === 'SequelizeUniqueConstraintError') {
            const fields = err.fields || {}
            const paths = (err.errors || []).map((item) => item.path)
            const message = String((err.parent && err.parent.sqlMessage) || err.message || '')
            if (fields.uk_users_email || paths.includes('email') || message.includes('uk_users_email')) {
                return res.json({ code: 1, msg: '该邮箱已被注册' })
            }
            if (fields.uk_users_username || paths.includes('username') || message.includes('uk_users_username')) {
                return res.json({ code: 1, msg: '该账号已被注册' })
            }
        }
        return dbError(res, err)
    }
})

// 用户登录
auth.post('/login', validateFields(['user', 'password']), async (req, res) => {
    try {
        const { user, password, freeLogin } = req.body;
        const decryptUser = decryptData(user)
        const decryptPassword = decryptData(password)

        if (!decryptUser || !decryptPassword) {
            return res.json({ code: 4, msg: '请刷新页面后重试' })
        }

        // 滑块通过只对下一次登录有效，避免同一校验标识反复提交
        const sliderPassedAt = await takeSliderPassed(req.verifyId)
        if (!passAlive(sliderPassedAt)) {
            return res.json({ code: 3, msg: '请先完成滑块验证' })
        }

        // 账号按大小写精确匹配，邮箱仍走库的默认校对规则
        const account = await User.findOne({
            where: {
                [Op.or]: [
                    where(fn('BINARY', col('username')), decryptUser),
                    { email: decryptUser }
                ]
            },
            attributes: ['id', 'username', 'password', 'token_version']
        })
        const passwordMatches = account && bcrypt.compareSync(decryptPassword, account.password)
        if (!passwordMatches) {
            return res.json({ code: 1, msg: '账号或密码不正确' })
        }

        try {
            const userRow = account
            const accessToken = signAccessToken(userRow)
            const refreshToken = signRefreshToken(
                userRow,
                freeLogin ? FREE_LOGIN_REFRESH_TTL : REFRESH_TTL
            )
            // refresh token 交给 HttpOnly Cookie；access token 返回给前端
            setRefreshCookie(res, refreshToken)
            res.json(buildSessionPayload(accessToken, refreshToken, '登录成功'))
        } catch (tokenErr) {
            console.error('token生成失败:', tokenErr)
            return res.status(500).json({ code: 5, msg: '服务暂时不可用，请稍后重试' })
        }
    } catch (err) {
        return dbError(res, err)
    }
})

// 刷新 access token：refresh token 从 HttpOnly Cookie 读取，轮换后旧的立即失效
auth.post('/refresh', async (req, res) => {
    let payload
    try {
        const refreshToken = getRefreshToken(req)
        if (!refreshToken) throw new Error('missing refresh token')
        payload = await verifyRefreshToken(refreshToken)
    } catch (err) {
        const tokenInvalid = !err
            || err.name === 'JsonWebTokenError'
            || err.name === 'TokenExpiredError'
            || err.message === 'invalid token type'
            || err.message === 'token revoked'
            || err.message === 'missing refresh token'
        if (tokenInvalid) {
            clearRefreshCookie(res)
            return res.status(401).json({ code: 6, msg: '登录状态已失效，请重新登录' })
        }
        console.error('刷新登录状态失败:', err)
        return res.status(500).json({ code: 5, msg: '服务暂时不可用，请稍后重试' })
    }

    try {
        const userRow = await User.findOne({
            where: { id: payload.id },
            attributes: ['id', 'username', 'token_version']
        })
        if (!userRow) {
            clearRefreshCookie(res)
            return res.status(401).json({ code: 6, msg: '登录状态已失效，请重新登录' })
        }

        if ((Number(payload.tv) || 0) !== (Number(userRow.token_version) || 0)) {
            clearRefreshCookie(res)
            return res.status(401).json({ code: 6, msg: '登录状态已失效，请重新登录' })
        }
        // 轮换：旧 refresh token 立即作废，防止被窃取后重复使用
        await revokeToken(payload)
        // 保持原 refresh token 的绝对过期时间，避免无限续期
        const remainingSeconds = payload.exp
            ? Math.max(60, payload.exp - Math.floor(Date.now() / 1000))
            : REFRESH_TTL
        const accessToken = signAccessToken(userRow)
        const refreshToken = signRefreshToken(userRow, remainingSeconds)
        setRefreshCookie(res, refreshToken)
        return res.json(buildSessionPayload(accessToken, refreshToken, '刷新成功'))
    } catch (err) {
        return dbError(res, err)
    }
})

// 退出登录（access / refresh token 都加入黑名单，并清掉 Cookie）
auth.post('/logout', async (req, res) => {
    try {
        const authHeader = req.headers['authorization']
        const accessToken = authHeader && authHeader.split(' ')[1]
        if (accessToken) await revokeToken(jwt.decode(accessToken))

        const refreshToken = getRefreshToken(req)
        if (refreshToken) await revokeToken(jwt.decode(refreshToken))

        clearRefreshCookie(res)
        res.json({ code: 0, msg: '已退出登录' })
    } catch (err) {
        console.error('退出登录失败:', err)
        clearRefreshCookie(res)
        res.status(500).json({ code: 5, msg: '服务暂时不可用，请稍后重试' })
    }
})

const AVATAR_MAX_CHARS = 3 * 1024 * 1024
const AVATAR_DATA_URL = /^data:image\/(png|jpeg|jpg);base64,/i

// 修改昵称和头像。用户名只读，这里不接收也不改 username
auth.post('/updateUser', authenticateToken, async (req, res) => {
    try {
        if (!req.user) {
            return res.status(401).json({ code: 4, msg: '登录状态已失效，请重新登录' })
        }
        const nickname = String(req.body && req.body.nickname || '').trim()
        const imgUrl = req.body && req.body.img_url == null ? '' : String(req.body.img_url)
        if (!nickname) {
            return res.json({ code: 7, msg: '昵称不能为空' })
        }
        if (nickname.length > 32) {
            return res.json({ code: 4, msg: '昵称不能超过 32 个字符' })
        }
        if (imgUrl) {
            if (AVATAR_DATA_URL.test(imgUrl)) {
                if (imgUrl.length > AVATAR_MAX_CHARS) {
                    return res.json({ code: 4, msg: '头像格式不正确或图片过大' })
                }
            } else {
                const current = await User.findOne({
                    where: { id: req.user.id },
                    attributes: ['img_url']
                })
                if (!current || current.img_url !== imgUrl) {
                    return res.json({ code: 4, msg: '头像格式不正确或图片过大' })
                }
            }
        }
        await User.update({
            nickname,
            img_url: imgUrl || null
        }, { where: { id: req.user.id } })
        // 资料已写入，清掉旧缓存；下次 getUser 再查库回写
        await clearUserCache(req.user.id)
        res.json({
            code: 0,
            msg: '资料已保存'
        })
    } catch (err) {
        return dbError(res, err)
    }
})

// 获取用户信息
auth.get('/getUser', authenticateToken, async (req, res) => {
    try {
        if (!req.user) {
            return res.status(401).json({ code: 4, msg: '登录状态已失效，请重新登录' })
        }
        const cached = await readUserCache(req.user.id)
        if (cached) {
            return res.json({
                code: 0,
                msg: '成功',
                users: cached
            })
        }
        const row = await User.findOne({
            where: { username: req.user.name, id: req.user.id },
            attributes: ['id', 'nickname', 'username', 'img_url', 'appid']
        })
        if (!row) {
            return res.status(401).json({ code: 4, msg: '登录状态已失效，请重新登录' })
        }
        const user = toPublicUser(row)
        await writeUserCache(user)
        res.json({
            code: 0,
            msg: '成功',
            users: user
        })
    } catch (err) {
        return dbError(res, err)
    }
})

// 登录滑块：答案只留在 Redis，前端只拿到拼图
auth.get('/getSliderCaptcha', async (req, res) => {
    try {
        if (await sliderRefreshLimited(req)) {
            return res.json({ code: 4, msg: '操作过于频繁，请稍后再试' })
        }
        const challenge = createSliderChallenge()
        await saveSlider(req.verifyId, { x: challenge.x, expiresAt: challenge.expiresAt })
        await clearSliderPassed(req.verifyId)
        res.json({
            code: 0,
            bg: challenge.bg,
            piece: challenge.piece,
            y: challenge.y,
            width: challenge.width,
            height: challenge.height,
            pieceWidth: challenge.pieceWidth,
            pieceHeight: challenge.pieceHeight
        })
    } catch (err) {
        console.error('滑块验证码写入失败:', err)
        res.json({ code: 5, msg: '服务暂时不可用，请稍后重试' })
    }
})

auth.post('/verifySliderCaptcha', async (req, res) => {
    try {
        const challenge = await takeSlider(req.verifyId)
        const offset = Number(req.body && req.body.x)
        const duration = Number(req.body && req.body.duration)
        if (!challengeAlive(challenge) || !Number.isFinite(offset)) {
            await clearSliderPassed(req.verifyId)
            return res.json({ code: 1, msg: '滑块验证已失效，请重试' })
        }
        if (!Number.isFinite(duration) || duration < 280 || duration > 20000) {
            await clearSliderPassed(req.verifyId)
            return res.json({ code: 1, msg: '滑块验证失败，请重试' })
        }
        if (Math.abs(offset - challenge.x) > TOLERANCE) {
            await clearSliderPassed(req.verifyId)
            return res.json({ code: 1, msg: '滑块验证失败，请重试' })
        }
        await saveSliderPassed(req.verifyId)
        res.json({ code: 0, msg: '验证通过' })
    } catch (err) {
        console.error('滑块验证失败:', err)
        res.json({ code: 5, msg: '服务暂时不可用，请稍后重试' })
    }
})

// 验证码生成
auth.get('/captcha', async (req, res) => {
    try {
        const captcha = svgCaptcha.create({
            size: 6,
            ignoreChars: '0o1i',
            noise: 2,
            color: true,
            background: '#cc9966'
        });
        await saveCaptcha(req.verifyId, captcha.text.toLowerCase())
        res.json({ code: 0, imgData: captcha.data });
    } catch (err) {
        console.error('验证码写入失败:', err)
        res.json({ code: 5, msg: '服务暂时不可用，请稍后重试' })
    }
});

module.exports = auth
