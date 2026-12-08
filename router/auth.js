const express = require('express');
const auth = express.Router();
const bcrypt = require('bcryptjs')
const jwt = require('jsonwebtoken');
const svgCaptcha = require('svg-captcha');
const forge = require('node-forge')
const db = require('../config/mysqlConfig')
const resend = require('../config/resendConfig')
const validateFields = require('../middleware/validator')
const { generatePassword } = require('../util/tool')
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

const salt = bcrypt.genSaltSync(10);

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

const query = (sql, params) => db.promise().query(sql, params)

const dbError = (res, err) => {
    console.error('数据库错误:', err)
    return res.status(500).json({ code: 4, msg: '服务暂时不可用，请稍后重试' })
}

// 密码重置频率限制：同一IP 60分钟内最多3次
const rateLimitMap = new Map()
const checkRateLimit = (req, res, next) => {
    const ip = req.headers['x-forwarded-for'] || req.ip || req.socket.remoteAddress
    const now = Date.now()
    const record = rateLimitMap.get(ip)
    if (record && now - record.start < 60 * 60 * 1000 && record.count >= 3) {
        return res.json({ code: 4, msg: '操作过于频繁，请 1 小时后再试' })
    }
    if (!record || now - record.start >= 60 * 60 * 1000) {
        rateLimitMap.set(ip, { start: now, count: 0 })
    }
    next()
}

auth.get('/publicKey', (req, res) => {
    res.json({ code: 0, msg: '成功', key: publicKey });
})

const sendMail = async (user, email) => {
    const numbers = generatePassword()
    try {
        const { error } = await resend.emails.send({
            from: '未来智匠 <noreply@resend.dev>',
            to: email,
            subject: '【未来智匠】密码重置',
            html: `<div style="background:#f5f6f8;padding:40px 0;font-family:-apple-system,'Segoe UI',Arial,sans-serif">
  <table width="480" align="center" style="background:#ffffff;border:1px solid #e4e7ec;border-radius:12px;border-collapse:separate">
    <tr>
      <td style="padding:32px 36px 0;text-align:center">
        <div style="font-size:20px;color:#111827;font-weight:600">未来智匠 Wise Forge</div>
        <div style="height:1px;background:#e4e7ec;margin:18px 0"></div>
      </td>
    </tr>
    <tr>
      <td style="padding:24px 36px">
        <p style="color:#374151;font-size:14px;margin:0 0 20px;text-align:center">你申请了重置密码。</p>
        <p style="color:#374151;font-size:14px;margin:0 0 24px;text-align:center">请使用下面的临时密码登录：</p>
        <div style="background:#f9fafb;border:1px solid #2563eb;border-radius:8px;padding:22px 0;text-align:center">
          <span style="font-family:'Courier New',monospace;font-size:28px;color:#1d4ed8;letter-spacing:6px">${numbers}</span>
        </div>
        <p style="color:#6b7280;font-size:12px;margin:16px 0 0;text-align:center">登录后请尽快修改密码。如果不是你本人操作，请忽略这封邮件。</p>
      </td>
    </tr>
    <tr>
      <td style="padding:20px 36px 28px;text-align:center">
        <div style="height:1px;background:#e4e7ec;margin-bottom:16px"></div>
        <span style="color:#9ca3af;font-size:11px">— 未来智匠 Wise Forge —</span>
      </td>
    </tr>
  </table>
</div>`
        })
        if (error) {
            console.error('邮件发送失败:', error)
            return { code: 4, msg: '邮件发送失败，请稍后重试', status: 500 }
        }
        await query('update users set password = ? where username = ?', [bcrypt.hashSync(numbers, salt), user])
        return { code: 0, msg: '密码重置成功，请前往邮箱查看', status: 200 }
    } catch (err) {
        console.error('邮件发送失败:', err)
        return { code: 4, msg: '邮件发送失败，请稍后重试', status: 500 }
    }
}

// 修改密码
auth.post('/changePassword', async (req, res) => {
    try {
        const { user, password, newPassword } = req.body;
        const decryptUser = decryptData(user)
        const decryptPassword = decryptData(password)
        const decryptNewPassword = decryptData(newPassword)

        const [results] = await query('select * from users where username = ?', [decryptUser])
        if (results.length === 0) {
            return res.json({ code: 1, msg: '账号不存在' })
        }

        const isMatch = bcrypt.compareSync(decryptPassword, results[0].password);
        if (!isMatch) {
            return res.json({ code: 2, msg: '当前密码不正确' })
        }

        await query('update users set password = ? where username = ?', [bcrypt.hashSync(decryptNewPassword, salt), decryptUser])
        return res.json({ code: 0, msg: '密码修改成功' })
    } catch (err) {
        return dbError(res, err)
    }
})

// 重置密码邮件
auth.post('/resetPassword', checkRateLimit, async (req, res) => {
    try {
        const { user, email } = req.body
        const [results] = await query('select * from users where username = ?', [user])
        if (results.length === 0) {
            return res.json({ code: 1, msg: '账号不存在' })
        }
        const targetEmail = results[0].email
        if (!targetEmail || targetEmail !== email) {
            return res.json({ code: 2, msg: '邮箱与账号不匹配' })
        }
        const ip = req.headers['x-forwarded-for'] || req.ip || req.socket.remoteAddress
        rateLimitMap.get(ip).count++
        const result = await sendMail(user, email)
        return res.status(result.status || 200).json(result)
    } catch (err) {
        return dbError(res, err)
    }
})

// 用户注册
auth.post('/register', async (req, res) => {
    try {
        let { name, user, email, password, img_url, captcha } = req.body;
        const ip = req.headers['x-forwarded-for'] || req.ip || req.socket.remoteAddress;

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

        const [ipResults] = await query('select * from users where ip = ?', [ip])
        if (ipResults.length > 0) {
            return res.json({ code: 2, msg: '当前网络已注册过账号，同一网络仅可注册一个账号' })
        }

        const [userResults] = await query('select * from users where username = ?', [user])
        if (userResults.length > 0) {
            return res.json({ code: 1, msg: '该账号已被注册' })
        }

        const [emailResults] = await query('select * from users where email = ?', [email])
        if (emailResults.length > 0) {
            return res.json({ code: 1, msg: '该邮箱已被注册' })
        }

        if (req.session.captcha !== captcha.toLowerCase()) {
            return res.json({ code: 3, msg: '验证码不正确' })
        }

        await query('insert into users (username, password, nickname, email, img_url, ip, appid) values (?, ?, ?, ?, ?, ?, ?)', [user, bcrypt.hashSync(password, salt), name, email, img_url, ip, generateAppId()])
        req.session.destroy(err => {
            if (err) console.error('session销毁失败:', err)
        })
        return res.json({ code: 0, msg: '注册成功' })
    } catch (err) {
        return dbError(res, err)
    }
})

// 用户登录
auth.post('/login', validateFields(['user', 'password']), async (req, res) => {
    try {
        const { user, password, freeLogin } = req.body;
        const decryptUser = decryptData(user)
        const decryptPassword = decryptData(password)

        if (!decryptUser) {
            return res.json({ code: 4, msg: '账号信息有误，请重新输入' })
        }

        const [results] = await query('select * from users where binary username = ? or email = ?', [decryptUser, decryptUser])
        if (results.length === 0) {
            return res.json({ code: 1, msg: '账号或邮箱不存在' })
        }

        if (!decryptPassword) {
            return res.json({ code: 4, msg: '密码信息有误，请重新输入' })
        }

        const isMatch = bcrypt.compareSync(decryptPassword, results[0].password);
        if (!isMatch) {
            return res.json({ code: 2, msg: '密码不正确' })
        }

        try {
            const userRow = results[0]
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
        payload = verifyRefreshToken(refreshToken)
    } catch (err) {
        clearRefreshCookie(res)
        return res.status(401).json({ code: 6, msg: '登录状态已失效，请重新登录' })
    }

    try {
        const [results] = await query('select * from users where id = ? limit 1', [payload.id])
        if (results.length === 0) {
            clearRefreshCookie(res)
            return res.status(401).json({ code: 6, msg: '登录状态已失效，请重新登录' })
        }

        const userRow = results[0]
        // 轮换：旧 refresh token 立即作废，防止被窃取后重复使用
        revokeToken(payload)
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
auth.post('/logout', (req, res) => {
    const authHeader = req.headers['authorization']
    const accessToken = authHeader && authHeader.split(' ')[1]
    if (accessToken) revokeToken(jwt.decode(accessToken))

    const refreshToken = getRefreshToken(req)
    if (refreshToken) revokeToken(jwt.decode(refreshToken))

    clearRefreshCookie(res)
    res.json({ code: 0, msg: '已退出登录' });
})

// 获取用户信息
auth.get('/getUser', authenticateToken, async (req, res) => {
    try {
        if (!req.user) {
            return res.status(401).json({ code: 4, msg: '登录状态已失效，请重新登录' })
        }
        const [results] = await query('select * from users where username = ? AND id = ?', [req.user.name, req.user.id])
        res.json({
            code: 0,
            msg: '成功',
            users: {
                id: results[0].id,
                nickname: results[0].nickname,
                username: results[0].username,
                img_url: results[0].img_url,
                appid: results[0].appid,
            }
        })
    } catch (err) {
        return dbError(res, err)
    }
})

// 修改个人头像和昵称
auth.post('/updateUser', [authenticateToken, validateFields(['nickname', 'img_url', 'username'])], async (req, res) => {
    try {
        const { nickname, img_url, username } = req.body;
        await query('update users set nickname = ?, img_url = ? where username = ?', [nickname, img_url, username])
        res.json({ code: 0, msg: '保存成功' })
    } catch (err) {
        return dbError(res, err)
    }
})

// 验证码生成
auth.get('/captcha', (req, res) => {
    const captcha = svgCaptcha.create({
        size: 6,
        ignoreChars: '0o1i',
        noise: 2,
        color: true,
        background: '#cc9966'
    });
    req.session.captcha = captcha.text.toLowerCase()
    res.json({ code: 0, imgData: captcha.data });
});

module.exports = auth
