const Router = require('express').Router();
const crypto = require('crypto')

const { verifyPortalToken } = require('../modules/auth/session');
const App = require('../models/App');
const User = require('../models/User');
const Grant = require('../models/Grant');
const Session = require('../models/Session')
const RefreshTokens = require('../models/RefreshTokens')
const AuthCode = require('../models/AuthCode')
const { logError } = require('../modules/logs');
const { encrypt } = require('../modules/crypto');
const { default: mongoose } = require('mongoose');


function hashString(value) {
    return crypto.createHash('sha256').update(value).digest('hex')
}

function validRedirectUri(value) {
    try {
        const url = new URL(value)
        if (url.hash || value.includes('*') || url.hostname === '' || url.hostname.includes('*')) return false
        if (url.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(url.hostname)) return false
        return true
    } catch {
        return false
    }
}

function validRedirectUris(values) {
    return Array.isArray(values) && values.length <= 20 && values.every(validRedirectUri)
}

Router.get('/', verifyPortalToken, async (req, res) => {
    try {

        if (!req.user) {
            return res.status(401).json({ success: false, message: "Unauthorized" })
        }

        const user = await User.findById(req.user.id)

        if (!user) {
            return res.status(404).json({ success: false, message: "User not found" })
        }

        const apps = await App.find({ ownerId: user._id }).select('ownerId name description clientId redirectUrls scopes providers.provider providers.enabled theme status')

        if (!apps) {
            return res.status(404).json({ success: true, message: "No apps found", data: [] })
        }

        res.status(200).json({ success: true, message: "Data fetched successfully", data: apps })

    } catch (error) {
        logError(error)
        res.status(500).json({ success: false, message: "Internal server error." })
    }
})

Router.post('/', verifyPortalToken, async (req, res) => {
    try {

        if (!req.user) {
            return res.status(401).json({ success: false, message: "Unauthorized" })
        }

        const user = await User.findById(req.user.id)

        if (!user) {
            return res.status(404).json({ success: false, message: "User not found." })
        }

        const { name, description, redirectUrls, scopes } = req.body

        if (!name) {
            return res.status(403).json({ success: false, message: "Missing required field (name)." })
        }

        const clientId = crypto.randomBytes(16).toString('hex')
        const rawClientSecret = hashString(crypto.randomBytes(64).toString('hex'))
        const clientSecret = hashString(rawClientSecret)

        if (redirectUrls !== undefined && !validRedirectUris(redirectUrls)) {
            return res.status(400).json({ success: false, message: "Invalid redirect URLs." })
        }

        const app = await App.create({
            ownerId: user._id,
            name: name,
            description: description || '',
            clientId,
            clientSecret,
            redirectUrls: redirectUrls || [],
            scopes: scopes || [],
            providers: []
        })

        if (!app) {
            return res.status(418).json({ success: false, message: "Something went wrong." })
        }

        app.clientSecret = rawClientSecret

        res.status(200).json({ success: true, message: "App created successfully", data: app })

    } catch (error) {
        logError(error)
        res.status(500).json({ success: false, message: "Internal server error." })
    }
})

Router.get('/:id', verifyPortalToken, async (req, res) => {
    try {

        if (!req.user) {
            return res.status(401).json({ success: false, message: "Unauthorized" })
        }

        if (!mongoose.isValidObjectId(req.params.id)) {
            return res.status(400).json({ succes: false, message: "Malformed app id." })
        }

        const app = await App.findOne({ _id: req.params.id, ownerId: req.user.id })

        if (!app) {
            return res.status(404).json({ success: false, message: "No apps found", data: [] })
        }

        res.status(200).json({ success: true, message: "Data fetched successfully", data: app })

    } catch (error) {
        logError(error)
        res.status(500).json({ success: false, message: "Internal server errror." })
    }
})

const THEME_FIELDS = ['primaryColor', 'logoUrl', 'bannerUrl', 'supportUrl', 'headline', 'tagline', 'darkMode', 'asideHeadline', 'asideText', 'asideCode', 'asidePoints'];

function httpsUrl(value) {
    if (typeof value !== 'string') return null;
    const raw = value.trim();
    if (!raw) return '';
    if (raw.length > 512) return null;
    try { const url = new URL(raw); return url.protocol === 'https:' ? url.href : null; } catch { return null; }
}

function cleanTheme(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return { error: 'Invalid theme payload.' };
    const out = {};
    if (input.primaryColor !== undefined) {
        const color = String(input.primaryColor).trim();
        if (!/^#[0-9a-f]{6}$/i.test(color)) return { error: 'Use a 6-digit hex color such as #f2b23e.' };
        out.primaryColor = color.toLowerCase();
    }
    for (const field of ['logoUrl', 'bannerUrl', 'supportUrl']) {
        if (input[field] === undefined) continue;
        const url = httpsUrl(input[field]);
        if (url === null) return { error: `Invalid ${field === 'supportUrl' ? 'support' : field === 'logoUrl' ? 'logo' : 'banner'} URL. Use HTTPS.` };
        out[field] = url;
    }
    if (input.headline !== undefined) {
        const headline = String(input.headline).trim();
        if (headline.length > 80) return { error: 'Headline is limited to 80 characters.' };
        out.headline = headline;
    }
    if (input.tagline !== undefined) {
        const tagline = String(input.tagline).trim();
        if (tagline.length > 160) return { error: 'Tagline is limited to 160 characters.' };
        out.tagline = tagline;
    }
    if (input.darkMode !== undefined) {
        if (typeof input.darkMode !== 'boolean') return { error: 'Invalid appearance mode.' };
        out.darkMode = input.darkMode;
    }
    if (input.asideHeadline !== undefined) {
        const value = String(input.asideHeadline).trim();
        if (value.length > 80) return { error: 'Panel headline is limited to 80 characters.' };
        out.asideHeadline = value;
    }
    if (input.asideText !== undefined) {
        const value = String(input.asideText).trim();
        if (value.length > 240) return { error: 'Panel description is limited to 240 characters.' };
        out.asideText = value;
    }
    if (input.asideCode !== undefined) {
        if (typeof input.asideCode !== 'boolean') return { error: 'Invalid endpoint card setting.' };
        out.asideCode = input.asideCode;
    }
    if (input.asidePoints !== undefined) {
        if (!Array.isArray(input.asidePoints) || input.asidePoints.length > 3) return { error: 'Add up to 3 panel bullets.' };
        const points = [];
        for (const point of input.asidePoints) {
            if (!point || typeof point !== 'object') return { error: 'Invalid panel bullet.' };
            const title = String(point.title || '').trim();
            const text = String(point.text || '').trim();
            if (title.length > 40) return { error: 'Bullet titles are limited to 40 characters.' };
            if (text.length > 120) return { error: 'Bullet text is limited to 120 characters.' };
            if (title || text) points.push({ title, text });
        }
        out.asidePoints = points;
    }
    for (const key of Object.keys(input)) if (!THEME_FIELDS.includes(key)) return { error: `Unknown appearance field: ${key}.` };
    return { value: out };
}

Router.patch('/:id', verifyPortalToken, async (req, res) => {
    try {

        if (!req.user) {
            return res.status(401).json({ success: false, message: "Unauthorized" })
        }

        const user = await User.findById(req.user.id)

        if (!user) {
            return res.status(404).json({ success: false, message: "User not found." })
        }

        const { name, description, redirectUrls, scopes, providers, theme, status } = req.body

        if (redirectUrls !== undefined && !validRedirectUris(redirectUrls)) {
            return res.status(400).json({ success: false, message: "Invalid redirect URLs." })
        }
        if (scopes !== undefined && (!Array.isArray(scopes) || scopes.some(scope => !['username', 'email', 'profile', 'phone', 'address', 'birthDate'].includes(scope)))) {
            return res.status(400).json({ success: false, message: "Invalid scopes." })
        }
        if (status !== undefined && !['active', 'disabled'].includes(status)) {
            return res.status(400).json({ success: false, message: "Invalid status." })
        }

        const updates = {}
        for (const [key, value] of Object.entries({ name, description, redirectUrls, scopes, providers, status })) {
            if (value !== undefined) updates[key] = value
        }
        if (theme !== undefined) {
            const cleaned = cleanTheme(theme)
            if (cleaned.error) return res.status(400).json({ success: false, message: cleaned.error })
            for (const [key, value] of Object.entries(cleaned.value)) updates[`theme.${key}`] = value
        }

        const app = await App.findOneAndUpdate(
            { _id: req.params.id, ownerId: user._id },
            { $set: updates },
            { returnDocument: 'after', runValidators: true }
        )

        if (!app) {
            return res.status(418).json({ success: false, message: "Something went wrong." })
        }

        res.status(200).json({ success: true, message: "App updated successfully", data: app })

    } catch (error) {
        logError(error)
        res.status(500).json({ success: false, message: "Internal server error." })
    }
})

Router.delete('/:id', verifyPortalToken, async (req, res) => {
    try {

        if (!req.user) {
            return res.status(401).json({ success: false, message: "Unauthorized" })
        }

        if (!mongoose.isValidObjectId(req.params.id)) {
            return res.status(403).json({ success: false, message: "Invalid app id provided." })
        }

        const app = await App.findOneAndDelete({ ownerId: req.user.id, _id: req.params.id })

        if (!app) {
            return res.status(404).json({ success: false, message: "No app found", data: [] })
        }

        await Promise.all([
            Grant.deleteMany({ appId: app._id }),
            AuthCode.deleteMany({ appId: app._id }),
            Session.updateMany({ appId: app._id, revokedAt: null }, { $set: { revokedAt: new Date(), revokedBy: 'system' } }),
            RefreshTokens.deleteMany({ appId: app._id })
        ])

        res.status(200).json({ success: true, message: "App deleted successfully", data: app })

    } catch (error) {
        logError(error)
        res.status(500).json({ success: false, message: "Internal server error." })
    }
})

Router.put('/:id/redirects', verifyPortalToken, async (req, res) => {
    try {

        if (!req.params.id || !mongoose.isValidObjectId(req.params.id)) {
            return res.status(403).json({ success: false, message: "Malformed request url" })
        }
        if (!Array.isArray(req.body.redirectUrls) || !validRedirectUris(req.body.redirectUrls)) {
            return res.status(400).json({ success: false, message: "Invalid redirect URLs." })
        }

        const user = await User.findById(req.user.id)

        if (!user) {
            return res.status(404).json({ success: false, message: "User not found" })
        }

        const app = await App.findOneAndUpdate({
            ownerId: user._id, _id: req.params.id
        },
            {
                redirectUrls: req.body.redirectUrls
            })

        if (!app) {
            return res.status(404).json({ success: false, message: "No app found" })
        }
        res.status(200).json({ success: true, message: "Redirect urls updated successfully." })

    } catch (error) {
        logError(error)
        res.status(500).json({ success: false, message: "Internal server error." })
    }
})

Router.put('/:id/scopes', verifyPortalToken, async (req, res) => {
    try {

        if (!req.params.id || !mongoose.isValidObjectId(req.params.id)) {
            return res.status(403).json({ success: false, message: "Malformed request url" })
        }
        if (!req.body.scopes) {
            return res.status(403).json({ success: false, message: "Missing required fields." })
        }

        const app = await App.findOneAndUpdate({ ownerId: req.user.id, _id: req.params.id }, { $set: { scopes: req.body.scopes } }, { returnDocument: 'after' })

        if (!app) {
            return res.status(403).json({ success: false, message: "App not found" })
        }

        res.status(200).json({ success: true, message: "App scopes updated successfully." })

    } catch (error) {
        logError(error)
        res.status(500).json({ success: false, message: "Internal server error." })
    }
})

Router.patch('/:id/appearance', verifyPortalToken, async (req, res) => {
    try {

        if (!req.params.id || !mongoose.isValidObjectId(req.params.id)) {
            return res.status(403).json({ success: false, message: "Malformed request url" })
        }

        const { primaryColor, logoUrl, bannerUrl, darkMode } = req.body

        if (!req.body || Object.keys(req.body).length === 0) {
            return res.status(400).json({ success: false, message: "Body cannot be empty" })
        }

        if (primaryColor !== undefined && !/^#[0-9a-f]{3,8}$/i.test(primaryColor)) {
            return res.status(400).json({ success: false, message: "Invalid primary color." })
        }

        const updateData = {}

        if (primaryColor !== undefined) updateData["theme.primaryColor"] = primaryColor
        if (logoUrl !== undefined) updateData["theme.logoUrl"] = logoUrl
        if (bannerUrl !== undefined) updateData["theme.bannerUrl"] = bannerUrl
        if (darkMode !== undefined) updateData["theme.darkMode"] = darkMode

        if (Object.keys(updateData).length === 0) {
            return res.status(400).json({ success: false, message: "No valid fields provided." })
        }

        const app = await App.findOneAndUpdate(
            {
                ownerId: req.user.id,
                _id: req.params.id
            },
            {
                $set: updateData
            },
            {
                returnDocument: "after"
            })

        if (!app) {
            return res.status(404).json({ success: false, message: "App not found or unauthorized" })
        }

        res.status(200).json({ success: true, message: "App appearance update successfully.", data: app })

    } catch (error) {
        logError(error)
        res.status(500).json({ success: false, message: "Internal server error." })
    }
})

Router.get('/:id/providers', verifyPortalToken, async (req, res) => {
    try {

        if (!req.params.id || !mongoose.isValidObjectId(req.params.id)) {
            return res.status(403).json({ success: false, message: "Malformed request url" })
        }

        const app = await App.findOne({
            ownerId: req.user.id,
            _id: req.params.id
        })

        if (!app) {
            return res.status(404).json({ success: false, message: "App not found" })
        }

        res.status(200).json({ success: true, message: "Data fetched successfully.", data: app.providers })

    } catch (error) {
        logError(error)
        res.status(500).json({ success: false, message: "Internal server error." })
    }
})

Router.put('/:id/providers/:provider', verifyPortalToken, async (req, res) => {
    try {

        if (!req.params.id || !mongoose.isValidObjectId(req.params.id)) {
            return res.status(403).json({ success: false, message: "Malformed request url" })
        }

        if (!req.params.provider || !['x', 'apple', 'google', 'microsoft', 'discord', 'github'].includes(req.params.provider)) {
            return res.status(400).json({ success: false, message: "Missing or invalid provider" })
        }

        const { _id, provider, ...body } = req.body
        const updates = {}
        for (const key in body) {
            updates[`providers.$.${key}`] = key === 'clientSecret' ? encrypt(body[key]) : body[key]
        }

        const existing = await App.findOne({
            ownerId: req.user.id,
            _id: req.params.id
        })
        if (!existing) {
            return res.status(404).json({ success: false, message: "App not found" })
        }
        const providerIndex = existing.providers.findIndex(item => item.provider === req.params.provider)
        const update = providerIndex >= 0
            ? { $set: Object.fromEntries(Object.entries(body).map(([key, value]) => [`providers.${providerIndex}.${key}`, key === 'clientSecret' ? encrypt(value) : value])) }
            : { $push: { providers: { provider: req.params.provider, ...Object.fromEntries(Object.entries(body).map(([key, value]) => [key, key === 'clientSecret' ? encrypt(value) : value])) } } }
        const app = await App.findOneAndUpdate({ _id: existing._id, ownerId: req.user.id }, update, { returnDocument: "after", runValidators: true })

        if (!app) {
            return res.status(404).json({ success: false, message: "App or provider not found" })
        }

        res.status(200).json({ success: true, message: "Provider updated successfully.", data: app })

    } catch (error) {
        logError(error)
        res.status(500).json({ success: false, message: "Internal server error." })
    }
})

Router.post('/:id/secret/rotate', verifyPortalToken, async (req, res) => {
    try {

        if (!req.params.id || !mongoose.isValidObjectId(req.params.id)) {
            return res.status(400).json({ success: false, message: "Malformed request url" })
        }

        const clientSecret = crypto.randomBytes(64).toString('hex')
        const clientSecretHash = hashString(clientSecret)

        const app = await App.updateOne({
            ownerId: req.user.id,
            _id: req.params.id
        }, {
            $set: {
                clientSecret: clientSecretHash,
                clientSecretLastRotation: Date.now()
            }
        })

        if (app.matchedCount === 0) {
            return res.status(404).json({ success: false, message: "No app found" })
        }

        res.status(200).json({ success: true, message: "Client secret rotated successfully", data: clientSecret })

    } catch (error) {
        logError(error)
        res.status(500).json({ success: false, message: "Internal server error." })
    }
})

const SCOPE_FIELDS = {
    username: ['username'],
    email: ['email', 'emailVerifiedAt'],
    profile: ['profile'],
    phone: ['phone'],
    address: ['address'],
    birthDate: ['birthDate']
}

const FIELDS = Object.values(SCOPE_FIELDS).flat().join(' ')

function pickByScopes(user, scopes) {
    const out = { id: user._id }
    for (const scope of scopes) {
        for (const field of SCOPE_FIELDS[scope] ?? []) {
            if (user[field] !== undefined) out[field] = user[field]
        }
    }
    return out
}

Router.get('/:id/users', verifyPortalToken, async (req, res) => {
    try {

        if (!req.params.id || !mongoose.isValidObjectId(req.params.id)) {
            return res.status(400).json({ success: false, message: "Malformed request url" })
        }

        const app = await App.exists({ _id: req.params.id, ownerId: req.user.id })

        if (!app) {
            return res.status(404).json({ success: false, message: "App not found" })
        }

        const grants = await Grant.find({ appId: req.params.id, $or: [{ revokedAt: null }, { bannedAt: { $ne: null } }] })
            .populate({ path: 'userId', select: FIELDS, match: { status: 'active' } })
            .select('userId scopes bannedAt bannedUntil -_id')
            .lean()

        const data = grants
            .filter(g => g.userId)
            .map(g => ({
                scopes: g.scopes,
                banned: Grant.banIsActive(g), bannedUntil: g.bannedUntil,
                user: pickByScopes(g.userId, g.scopes)
            }))

        if (!data) {
            return res.status(404).json({ success: false, message: "No user found" })
        }

        res.status(200).json({ success: true, message: "Users found successfully", data: data })

    } catch (error) {
        logError(error)
        res.status(500).json({ success: false, message: "Internal server error" })
    }
})

Router.get('/:id/users/:userId', verifyPortalToken, async (req, res) => {
    try {
        if (!mongoose.isValidObjectId(req.params.id) || !mongoose.isValidObjectId(req.params.userId)) {
            return res.status(400).json({ success: false, message: "Malformed request url" })
        }

        const app = await App.exists({ _id: req.params.id, ownerId: req.user.id })
        if (!app) {
            return res.status(404).json({ success: false, message: "App not found" })
        }

        const grant = await Grant.findOne({
            appId: req.params.id,
            userId: req.params.userId,
            revokedAt: null,
            ...Grant.notBannedFilter()
        }).populate({ path: 'userId', select: FIELDS, match: { status: 'active' } })

        if (!grant || !grant.userId) {
            return res.status(404).json({ success: false, message: "No user found" })
        }

        res.status(200).json({ success: true, message: "User found successfully", data: { scopes: grant.scopes, user: pickByScopes(grant.userId, grant.scopes) } })
    } catch (error) {
        logError(error)
        res.status(500).json({ success: false, message: "Internal server error" })
    }
})

Router.delete('/:id/users/:userId', verifyPortalToken, async (req, res) => {
    try {

        if (!mongoose.isValidObjectId(req.params.id) || !mongoose.isValidObjectId(req.params.userId)) {
            return res.status(400).json({ success: false, message: "Malformed request url" })
        }

        const app = await App.exists({ _id: req.params.id, ownerId: req.user.id })
        if (!app) {
            return res.status(404).json({ success: false, message: "App not found" })
        }

         const grant = await Grant.findOneAndUpdate(
            { appId: req.params.id, userId: req.params.userId, revokedAt: null },
            { $set: { revokedAt: new Date() } },
            { returnDocument: 'after' }
        )

        if (!grant) {
            return res.status(404).json({ success: false, message: "User not found" })
        }

        await Promise.all([
            Session.updateMany({ appId: req.params.id, userId: req.params.userId, revokedAt: null }, { $set: { revokedAt: new Date(), revokedBy: 'system' } }),
            RefreshTokens.updateMany({ appId: req.params.id, userId: req.params.userId, revokedAt: null }, { $set: { revokedAt: new Date() } })
        ])

        res.status(200).json({ success: true, message: "User permission revoked successfully" })

    } catch (error) {
        logError(error)
        res.status(500).json({ success: false, message: "Internal server error" })
    }
})

Router.post('/:id/users/:userId/ban', verifyPortalToken, async (req, res) => {
    try {

        if (!mongoose.isValidObjectId(req.params.id) || !mongoose.isValidObjectId(req.params.userId)) {
            return res.status(400).json({ success: false, message: "Malformed request url" })
        }

        const app = await App.exists({ _id: req.params.id, ownerId: req.user.id })
        if (!app) {
            return res.status(404).json({ success: false, message: "App not found" })
        }

        let bannedUntil = null
        if (req.body.bannedUntil !== undefined && req.body.bannedUntil !== null && req.body.bannedUntil !== '') {
            const raw = String(req.body.bannedUntil)
            const parsed = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? new Date(`${raw}T23:59:59.999Z`) : new Date(raw)
            if (Number.isNaN(parsed.getTime())) {
                return res.status(400).json({ success: false, message: "Invalid ban end date." })
            }
            if (parsed <= new Date()) {
                return res.status(400).json({ success: false, message: "Ban end date must be in the future." })
            }
            bannedUntil = parsed
        }

        const grant = await Grant.findOneAndUpdate({
            appId: req.params.id,
            userId: req.params.userId
        },
            {
                $set: {
                    bannedAt: new Date(),
                    bannedUntil
                }
            },
            {
                returnDocument: 'after'
            })

        if (!grant) {
            return res.status(404).json({ success: false, message: "User not found" })
        }

        await Promise.all([
            Session.updateMany({ appId: req.params.id, userId: req.params.userId, revokedAt: null }, { $set: { revokedAt: new Date(), revokedBy: 'system' } }),
            RefreshTokens.updateMany({ appId: req.params.id, userId: req.params.userId, revokedAt: null }, { $set: { revokedAt: new Date() } })
        ])

        res.status(200).json({
            success: true,
            message: bannedUntil
                ? `User banned until ${bannedUntil.toISOString().slice(0, 10)}.`
                : "User banned permanently."
        })

    } catch (error) {
        logError(error)
        res.status(500).json({ success: false, message: "Internal server error." })
    }
})

Router.post('/:id/users/:userId/unban', verifyPortalToken, async (req, res) => {
    try {
        if (!mongoose.isValidObjectId(req.params.id) || !mongoose.isValidObjectId(req.params.userId)) return res.status(400).json({success:false,message:'Invalid application or user.'});
        if (!await App.exists({_id:req.params.id,ownerId:req.user.id})) return res.status(404).json({success:false,message:'App not found.'});
        const result = await Grant.updateOne({appId:req.params.id,userId:req.params.userId,bannedAt:{$ne:null}},{$set:{bannedAt:null,bannedUntil:null}});
        res.status(result.matchedCount ? 200 : 404).json({success:Boolean(result.matchedCount),message:result.matchedCount ? 'User unbanned. They can authorize again. Revoked sessions stay revoked.' : 'Banned user not found.'});
    } catch { res.status(500).json({success:false,message:'Could not unban user.'}); }
});

module.exports = Router;
