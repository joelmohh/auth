const Router = require('express').Router();
const { notLoggedIn, loggedIn } = require('../modules/auth/session')

const App = require('../models/App');
const { appTheme } = require('../modules/dashboard/render');

async function brandedApp(clientId) {
    if (!clientId || typeof clientId !== 'string') return null;
    const app = await App.findOne({ clientId: clientId.slice(0, 64), status: 'active' }).select('name clientId theme').lean();
    if (!app) return null;
    return { name: app.name, clientId: app.clientId, theme: appTheme(app) };
}

function authPage(view) {
    return async (req, res, next) => {
        try {
            const app = await brandedApp(req.query.client_id);
            res.render(view, { app, theme: app ? app.theme : null });
        } catch (error) { next(error); }
    };
}

Router.get('/', notLoggedIn, authPage('login'));
Router.get('/login', notLoggedIn, authPage('login'));
Router.get('/signup', notLoggedIn, authPage('signup'));
Router.get('/reset-password', (req, res) => {
    res.render('resetPassword');
})
Router.get('/verify-otp', (req, res) => {
    res.redirect('/login');
})
Router.get('/terms', (req, res) => {
    res.render('terms');
})
Router.get('/privacy', (req, res) => {
    res.render('privacy');
})

const { load, helpers } = require('../modules/dashboard/render');

function dashboard(view) {
    return async (req, res, next) => {
        try {
            const data = await load(req);
            if (!data) return res.redirect('/login');
            res.set('Cache-Control', 'private, no-store');
            res.set('Vary', 'Cookie');
            if (data.notFound) return res.status(404).render('error', { status: 404, title: 'App not found', message: 'The application does not exist or is not yours.' });
            const host = req.get('host') || '';
            const isLocal = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host);
            const forwarded = String(req.get('x-forwarded-proto') || '').split(',')[0].trim();
            const proto = isLocal ? req.protocol : 'https';
            res.render(view, { dashboard: data, h: helpers(), currentPath: req.path, origin: `${proto}://${req.get('host')}` });
        } catch (error) { next(error); }
    };
}

Router.get('/dashboard', loggedIn, dashboard('dashboard/index'));
Router.get('/dashboard/apps', loggedIn, dashboard('dashboard/apps'));
Router.get('/dashboard/apps/:id', loggedIn, dashboard('dashboard/app'));
Router.get('/dashboard/apps/:id/users', loggedIn, dashboard('dashboard/app-users'));
Router.get('/dashboard/apps/:id/settings', loggedIn, dashboard('dashboard/app-settings'));
Router.get('/dashboard/account', loggedIn, dashboard('dashboard/profile'));

Router.get('/dashboard/apps/:id/preview', loggedIn, async (req, res, next) => {
    try {
        const data = await load(req);
        if (!data) return res.redirect('/login');
        if (!data.selectedApp) return res.redirect('/dashboard/apps');
        const app = data.selectedApp;
        const theme = appTheme(app);
        if (req.query.kind === 'consent') {
            const redirectUri = (app.redirectUrls && app.redirectUrls[0]) || `https://${app.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.example.com/oauth/callback`;
            return res.render('authorize', { app, theme, preview: true, client_id: app.clientId, redirect_uri: redirectUri, scopes: app.scopes || [], state: '', code_challenge: '', code_challenge_method: '' });
        }
        res.render('login', { app: { name: app.name, clientId: app.clientId, theme }, theme, preview: true });
    } catch (error) { next(error); }
});

module.exports = Router;
