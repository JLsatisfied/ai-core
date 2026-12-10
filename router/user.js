const express = require('express');
const admin = express.Router();

const auth = require('./auth')
const ai = require('./ai')
const conversation = require('./conversation')
const share = require('./share')

admin.use(auth)
admin.use(ai)
admin.use(conversation)
admin.use(share)

module.exports = admin
