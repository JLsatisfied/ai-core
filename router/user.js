const express = require('express');
const admin = express.Router();

const auth = require('./auth')
const ai = require('./ai')
const data = require('./data')
const share = require('./share')

admin.use(auth)
admin.use(ai)
admin.use(data)
admin.use(share)

module.exports = admin
