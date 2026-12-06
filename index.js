'use strict';

const db = require('ep_etherpad-lite/node/db/DB');
const hooks = require('ep_etherpad-lite/static/js/pluginfw/hooks');
const webaccess = require('ep_etherpad-lite/node/hooks/express/webaccess');
const settingsModule = require('ep_etherpad-lite/node/utils/Settings');
const settings = settingsModule.default || settingsModule;

const MAX_QUERY_LENGTH = 1000;
const MAX_SESSION_IDS = 50;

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

// Resolves the HTTP API session cookie once per request into a map of
// groupID -> authorID for the sessions that are still valid. This is the
// same lookup core's SessionManager.findAuthorID() does per pad, done up
// front so a search over many pads costs a single round of session reads.
const resolveSessions = async (sessionCookie) => {
  const byGroup = new Map();
  if (sessionCookie == null) return byGroup;
  const ids = sessionCookie.replace(/^"|"$/g, '').split(',')
      .map((id) => id.trim()).filter((id) => id !== '').slice(0, MAX_SESSION_IDS);
  const infos = await Promise.all(ids.map((id) => db.get(`session:${id}`)));
  const now = Math.floor(Date.now() / 1000);
  for (const si of infos) {
    if (si == null || typeof si.groupID !== 'string' || !(now < si.validUntil)) continue;
    if (!byGroup.has(si.groupID)) byGroup.set(si.groupID, si.authorID);
  }
  return byGroup;
};

// Mirrors the decision in core's checkAccess() for a pad that already
// exists, without its side effect of creating an author record for every
// pad checked. On top of that, a requester who is not logged in only sees
// group pads their HTTP API session covers: knowing a pad's contents must
// never reveal its name to an anonymous visitor.
const canAccessPad = (padId, padData, user, sessionCookie, sessions) => {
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

  const sessionAuthorID = sessions.get(padId.split('$')[0]);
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
      const sessions = await resolveSessions(sessionCookie);
      // Without a login, only pads covered by a valid session can match, so
      // there is nothing to scan when the cookie names none.
      if (user == null && sessions.size === 0) return res.json(result);
      const pads = await db.findKeys('pad:*', '*:*:*');
      for (const key of pads) {
        const padId = key.slice('pad:'.length);
        const padData = await db.get(key);
        const padText = (padData && padData.atext && padData.atext.text) || '';
        if (padText.toLowerCase().indexOf(needle) === -1) continue;
        if (!canAccessPad(padId, padData, user, sessionCookie, sessions)) continue;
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
