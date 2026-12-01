'use strict';

const db = require('ep_etherpad-lite/node/db/DB');
const hooks = require('ep_etherpad-lite/static/js/pluginfw/hooks');
const sessionManager = require('ep_etherpad-lite/node/db/SessionManager');
const webaccess = require('ep_etherpad-lite/node/hooks/express/webaccess');
const settingsModule = require('ep_etherpad-lite/node/utils/Settings');
const settings = settingsModule.default || settingsModule;

const MAX_QUERY_LENGTH = 1000;

const getCookie = (req, name) => {
  const v = req.cookies && req.cookies[name];
  return typeof v === 'string' && v !== '' ? v : null;
};

// The HTTP API session cookie set by integrators, read the same way core reads
// it for the pad socket.
const getSessionCookie = (req) => {
  const prefix = (settings.cookie && settings.cookie.prefix) || '';
  return getCookie(req, `${prefix}sessionID`) || getCookie(req, 'sessionID');
};

// Mirrors the decision in core's SecurityManager.checkAccess() for a pad that
// already exists, without its side effect of creating an author record for
// every pad checked. On top of that, a requester who is not logged in only
// sees group pads their HTTP API session covers: knowing a pad's contents
// must never reveal its name to an anonymous visitor.
const canAccessPad = async (padId, padData, user, sessionCookie) => {
  if (!settings.loadTest && settings.requireAuthentication) {
    if (user == null) return false;
    if (!user.is_admin) {
      const padAuthzs = user.padAuthorizations || {};
      if (!webaccess.normalizeAuthzLevel(padAuthzs[padId])) return false;
    }
  }

  const isFalse = (x) => x === false;
  if (hooks.callAll('onAccessCheck', {padID: padId, token: null, sessionCookie}).some(isFalse)) {
    return false;
  }

  const sessionAuthorID = await sessionManager.findAuthorID(padId.split('$')[0], sessionCookie);
  if (settings.requireSession && !sessionAuthorID) return false;
  if (user == null && !sessionAuthorID) return false;

  if (padId.includes('$') && !(padData && padData.publicStatus) && !sessionAuthorID) return false;

  return true;
};

exports.registerRoute = (hookName, args, cb) => {
  args.app.get('/search', async (req, res) => {
    const searchString = req.query.query;
    if (typeof searchString !== 'string' || searchString.trim() === '' ||
        searchString.length > MAX_QUERY_LENGTH) {
      return res.status(400).json({error: 'a non-empty query parameter is required'});
    }

    const user = (req.session && req.session.user) || null;
    const sessionCookie = getSessionCookie(req);
    if (user == null && sessionCookie == null) {
      return res.status(401).json({error: 'authentication required'});
    }

    const needle = searchString.toLowerCase();
    const result = {};
    try {
      const pads = await db.findKeys('pad:*', '*:*:*');
      for (const key of pads) {
        const padId = key.slice('pad:'.length);
        const padData = await db.get(key);
        const padText = (padData && padData.atext && padData.atext.text) || '';
        if (padText.toLowerCase().indexOf(needle) === -1) continue;
        if (!await canAccessPad(padId, padData, user, sessionCookie)) continue;
        result.pad = key;
      }
      res.json(result);
    } catch (err) {
      console.error('ep_search /search failed:', err);
      res.status(500).json({error: 'search failed'});
    }
  });
  cb(null);
};
