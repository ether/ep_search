'use strict';

// GET /search must only reveal the names of pads the requester can open, and
// must never act as a pad-name oracle for anonymous visitors.
const assert = require('assert').strict;
const common = require('ep_etherpad-lite/tests/backend/common');
const settingsModule = require('ep_etherpad-lite/node/utils/Settings');
const settings = settingsModule.default || settingsModule;
const plugins = require('ep_etherpad-lite/static/js/pluginfw/plugin_defs');
const padManager = require('ep_etherpad-lite/node/db/PadManager');
const groupManager = require('ep_etherpad-lite/node/db/GroupManager');
const sessionManager = require('ep_etherpad-lite/node/db/SessionManager');
const authorManagerModule = require('ep_etherpad-lite/node/db/AuthorManager');
const authorManager = authorManagerModule.default || authorManagerModule;

describe(__filename, function () {
  this.timeout(60000);
  let agent;
  const backups = {};
  const marker = `epsearch${common.randomString()}`;
  const publicPadId = `ep_search_${common.randomString()}`;
  let groupPadId;
  let groupID;
  const pads = [];

  before(async function () {
    agent = await common.init();
    pads.push(await padManager.getPad(publicPadId, `public ${marker}pub\n`));
    ({groupID} = await groupManager.createGroup());
    groupPadId = `${groupID}$private`;
    // createGroupPad leaves the pad private (publicStatus false).
    await groupManager.createGroupPad(groupID, 'private', `group ${marker}grp\n`);
    pads.push(await padManager.getPad(groupPadId));
  });

  after(async function () {
    for (const pad of pads) await pad.remove();
    await groupManager.deleteGroup(groupID);
  });

  beforeEach(async function () {
    backups.hooks = {};
    for (const hookName of ['preAuthorize', 'authenticate', 'authorize']) {
      backups.hooks[hookName] = plugins.hooks[hookName];
      plugins.hooks[hookName] = [];
    }
    backups.settings = {};
    for (const s of ['requireAuthentication', 'requireAuthorization', 'requireSession', 'users']) {
      backups.settings[s] = settings[s];
    }
    settings.requireAuthentication = false;
    settings.requireAuthorization = false;
    settings.requireSession = false;
    settings.users = {
      admin: {password: 'admin-password', is_admin: true},
      user: {password: 'user-password'},
    };
  });

  afterEach(async function () {
    Object.assign(plugins.hooks, backups.hooks);
    Object.assign(settings, backups.settings);
  });

  const search = (a, q) => a.get(`/search?query=${encodeURIComponent(q)}`);

  // Turn a response's `set-cookie` headers into a `cookie` header, so a later
  // request reuses the same express session (and its padAuthorizations).
  const cookieHeaderFrom = (res) => (res.headers['set-cookie'] || [])
      .map((c) => c.split(';')[0]).join('; ');

  describe('query validation', function () {
    it('missing query is a 400, not a 500', async function () {
      await agent.get('/search').expect(400);
    });

    it('empty and blank queries are a 400', async function () {
      await agent.get('/search?query=').expect(400);
      await agent.get('/search?query=%20%20').expect(400);
    });

    it('repeated query parameters are a 400', async function () {
      await agent.get('/search?query=a&query=b').expect(400);
    });
  });

  describe('anonymous requests', function () {
    it('are refused without revealing any pad name', async function () {
      for (const q of [`${marker}pub`, `${marker}grp`, marker]) {
        const res = await search(agent, q).expect(401);
        assert(!res.text.includes(publicPadId), res.text);
        assert(!res.text.includes(groupID), res.text);
      }
    });

    it('an unknown HTTP API session finds nothing', async function () {
      const res = await search(agent, marker).set('Cookie', 'sessionID=s.doesnotexist')
          .expect(200);
      assert.deepEqual(JSON.parse(res.text), {});
    });
  });

  describe('HTTP API session', function () {
    let sessionID;

    before(async function () {
      const {authorID} = await authorManager.createAuthor('searcher');
      ({sessionID} = await sessionManager.createSession(
          groupID, authorID, Math.floor(Date.now() / 1000) + 3600));
    });

    after(async function () {
      await sessionManager.deleteSession(sessionID);
    });

    it('finds private group pads the session covers', async function () {
      const res = await search(agent, `${marker}grp`).set('Cookie', `sessionID=${sessionID}`)
          .expect(200);
      assert.deepEqual(JSON.parse(res.text), {pad: `pad:${groupPadId}`});
    });

    it('does not reveal public pads outside the session', async function () {
      const res = await search(agent, `${marker}pub`).set('Cookie', `sessionID=${sessionID}`)
          .expect(200);
      assert.deepEqual(JSON.parse(res.text), {});
    });
  });

  describe('requireAuthentication', function () {
    beforeEach(async function () {
      settings.requireAuthentication = true;
    });

    it('unauthenticated requests are refused', async function () {
      const res = await search(agent, `${marker}pub`).expect(401);
      assert(!res.text.includes(publicPadId), res.text);
    });

    it('a user only finds pads they have opened', async function () {
      let res = await search(agent, `${marker}pub`).auth('user', 'user-password').expect(200);
      assert.deepEqual(JSON.parse(res.text), {});
      const cookie = cookieHeaderFrom(res);
      await agent.get(`/p/${publicPadId}`).set('Cookie', cookie)
          .auth('user', 'user-password').expect(200);
      res = await search(agent, `${marker}pub`).set('Cookie', cookie)
          .auth('user', 'user-password').expect(200);
      assert.deepEqual(JSON.parse(res.text), {pad: `pad:${publicPadId}`});
    });

    it('a pad the authorize hook refuses is not returned', async function () {
      settings.requireAuthorization = true;
      plugins.hooks.authorize = [{hook_fn: (hookName, {resource}, cb) => {
        if (resource === `/p/${publicPadId}`) return cb([false]);
        return cb([true]);
      }}];
      const visit = await agent.get(`/p/${publicPadId}`).auth('user', 'user-password')
          .expect(403);
      const res = await search(agent, `${marker}pub`).set('Cookie', cookieHeaderFrom(visit))
          .auth('user', 'user-password').expect(200);
      assert.deepEqual(JSON.parse(res.text), {});
    });

    it('an admin finds public pads but not private group pads', async function () {
      let res = await search(agent, `${marker}pub`).auth('admin', 'admin-password').expect(200);
      assert.deepEqual(JSON.parse(res.text), {pad: `pad:${publicPadId}`});
      res = await search(agent, `${marker}grp`).auth('admin', 'admin-password').expect(200);
      assert.deepEqual(JSON.parse(res.text), {});
    });
  });

  describe('requireSession', function () {
    it('a logged-in user without an HTTP API session finds nothing', async function () {
      settings.requireAuthentication = true;
      settings.requireSession = true;
      const res = await search(agent, `${marker}pub`).auth('admin', 'admin-password')
          .expect(200);
      assert.deepEqual(JSON.parse(res.text), {});
    });
  });
});
