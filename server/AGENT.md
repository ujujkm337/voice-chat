# 703070 agent endpoints (in `voice-chat-api`)

Additive agent support for the `703070` terminal CLI
(<https://github.com/ujujkm337/703070-agent>). No existing routes, auth or KV
formats are changed; agent state uses `agent:*` KV prefixes.

| Route | Purpose |
|---|---|
| `POST /api/agent/device` | Create a device code (10 min TTL) |
| `GET /api/agent/device/:code` | Approval status (does not consume the code) |
| `POST /api/agent/device/:code/approve` | Approve with a cabinet session token |
| `POST /api/agent/device/:code/poll` | Mint + return the device token once |
| `POST /api/agent/device/poll` | Same, with `{code}` in the JSON body |
| `GET /api/agent/me` | Current user (device token or session token) |
| `GET\|POST /api/agent/key` | Issue/reuse the user's `sk-703070-…` gateway key named `703070-agent` |
| `POST /api/agent/logout` | Revoke device token + agent gateway key |
| `GET /agent?code=XXXX-XXXX` | Paper Swiss login/approval page |
| `GET /agent/install.sh`, `/agent/install.ps1`, `/agent/install.cmd`, `/i` | One-line installers (embedded copies of `ujujkm337/703070-agent/scripts/*`) |

Deploy notes:

- Build the single-file bundle with `node server/build.mjs` (`dist/worker.js`).
- Upload via the Cloudflare Workers API (multipart: metadata + `worker.js`).
  **Omit `secret_text` bindings from the metadata to preserve existing secrets**
  (`GEMINI_API_KEY`, `FREEAI_API_KEY`) — verified experimentally: a PUT without
  a secret binding keeps the stored secret. Include only the KV binding and
  plain-text vars you intend to set.
- The live Worker was deployed from the then-live script plus this agent block;
  this branch carries the same block on top of `main` (gateway v1.1.0) for the
  next regular deploy.
