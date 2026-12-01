![Publish Status](https://github.com/ether/ep_search/workflows/Node.js%20Package/badge.svg) [![Backend Tests Status](https://github.com/ether/ep_search/actions/workflows/test-and-release.yml/badge.svg)](https://github.com/ether/ep_search/actions/workflows/test-and-release.yml)

# Search Within Pads for Etherpad
A very crude search function

DO NOT USE THIS IN PRODUCTION

## Access rules

`GET /search?query=<text>` only returns pads the requester can open:

* Anonymous requests (no login and no HTTP API `sessionID` cookie) get a 401.
* With `requireAuthentication`, a user only finds pads they have opened in
  their current login session; admins find any pad they could open.
* An HTTP API session finds the group pads that session covers.
  `requireSession` and private group pads are respected as in core.
* A missing or empty `query` gets a 400.

# TODO
* Add functionality

## Installation

Install from the Etherpad admin UI (**Admin → Manage Plugins**,
search for `ep_search` and click *Install*), or from the Etherpad
root directory:

```sh
pnpm run plugins install ep_search
```

> ⚠️ Don't run `npm i` / `npm install` yourself from the Etherpad
> source tree — Etherpad tracks installed plugins through its own
> plugin-manager, and hand-editing `package.json` can leave the
> server unable to start.

After installing, restart Etherpad.
