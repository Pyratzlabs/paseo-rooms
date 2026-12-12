# Deploying the relay

The public deployment contains the relay (`src/relay/`) and the built landing
page/shared-room React bundle. The room server and Paseo daemon always stay on
the host computer. The host connects out to the relay and keeps its daemon
credentials locally. See [Architecture](../../../docs/explanation/architecture.md).

Use this guide for your own relay. For the hosted service, see the
[private deployment pipeline](../../../ops/gitlab/README.md).

## VPS prerequisites

- A small VPS reachable on 80/443 (any provider).
- Docker Engine + the Docker Compose plugin (`docker compose version` works).
- A DNS **A record** for your rooms domain (e.g. `rooms.example.com`)
  pointing at the VPS's public IP. Caddy needs this to issue a TLS cert via
  Let's Encrypt (also needs 80/443 reachable from the internet).

## Env vars

| Var                             | Used by                                        | Meaning                                                                      |
| ------------------------------- | ---------------------------------------------- | ---------------------------------------------------------------------------- |
| `ROOMS_DOMAIN`                  | caddy, deploy.sh                               | Public domain the relay is served on, e.g. `rooms.example.com`               |
| `RELAY_AUTH_MODE`               | relay, deploy.sh                               | `open` or `key`; Compose and deploy.sh default to `key`                      |
| `RELAY_KEY`                     | relay, deploy.sh                               | Required only in `key` mode                                                  |
| `RELAY_PORT`                    | relay (compose sets this to `8080` internally) | Port the relay listens on inside its container                               |
| `RELAY_MAX_HOSTS`               | relay, Compose, deploy.sh                      | Total simultaneous host connections; default `256`                           |
| `RELAY_MAX_HOSTS_PER_SOURCE`    | relay, Compose, deploy.sh                      | Simultaneous host connections per client IP; default `32`                    |
| `RELAY_TRUSTED_PROXY_ADDRESSES` | relay, Compose, deploy.sh                      | Comma-separated exact immediate proxy IPs; required by the nginx proxy stack |
| `SSH_TARGET`                    | deploy.sh                                      | `user@host` (or an `~/.ssh/config` alias) for the VPS                        |
| `REMOTE_DIR`                    | deploy.sh (optional)                           | Remote checkout dir, default `~/paseo-rooms`                                 |
| `SSH_OPTS`                      | deploy.sh (optional)                           | Extra ssh/rsync flags, e.g. `-i ~/.ssh/id_deploy`                            |

`RELAY_KEY` and `ROOMS_DOMAIN` are never baked into the Docker image — they're
supplied at deploy time and written to a `.env` file next to `compose.yml` on
the VPS (`chmod 600`).

## First-time setup

1. Point DNS: create an A record for `ROOMS_DOMAIN` -> the VPS IP.
2. Choose `RELAY_AUTH_MODE=open` for public registration, or keep `key`
   and supply a long random `RELAY_KEY` for a private relay.
3. From your machine (or CI — see below), deploy an open relay without a key:

   ```bash
   SSH_TARGET=deploy@vps.example.com \
   ROOMS_DOMAIN=rooms.example.com \
   RELAY_AUTH_MODE=open \
   bash apps/relay-web/deploy/deploy.sh
   ```

   Or deploy a private relay that requires a registration key:

   ```bash
   SSH_TARGET=deploy@vps.example.com \
   ROOMS_DOMAIN=rooms.example.com \
   RELAY_AUTH_MODE=key \
   RELAY_KEY='replace-with-a-long-random-secret' \
   bash apps/relay-web/deploy/deploy.sh
   ```

   This builds the React client, then rsyncs `apps/relay-web/deploy/`,
   `apps/relay-web/src/relay/`, and `apps/relay-web/public/` to the VPS, writes `deploy/.env`
   there, runs `docker compose build && up -d` (relay + Caddy), and polls
   `https://$ROOMS_DOMAIN/` until it responds (Caddy's first TLS issuance can
   take up to a minute).

4. Re-running `deploy.sh` any time is safe — it's idempotent (rsync
   `--delete`, `docker compose up -d` reconciles).

## How the laptop connects

On each developer's laptop, run the room server in dial-out mode instead of
(or alongside) its local listener. For an open relay:

```bash
RELAY_URL=wss://rooms.example.com/host npm start
```

For a private relay, also set `RELAY_KEY` to the same secret as the VPS.

The room server registers v2 route IDs on startup and when rooms are
created. It unregisters revoked routes and reconnects with backoff after an
outage. Browser invitation secrets stay out of route registration.
See `apps/relay-web/deploy/paseo-rooms.service` for an example systemd **user** unit that
keeps this running in the background.

## Legacy relay deployment (GitLab CI)

The following settings describe the legacy `.gitlab-ci.yml` kept in the
public checkout. The hosted service now uses a separate, protected
[deployment project](../../../ops/gitlab/README.md). Only use this list if you
operate the older deployment yourself.

- `DEPLOY_SSH_PRIVATE_KEY` — dedicated deploy key, preferably a _File_ type
  variable. Add its public key to the deployment user's `authorized_keys`.
- `DEPLOY_SSH_KNOWN_HOSTS` — the target's pinned SSH host key(s), preferably a
  _File_ type variable (obtain with `ssh-keyscan -H <host>` from a trusted
  network).
- `DEPLOY_SSH_TARGET` — e.g. `deployer@192.168.193.100`.
- `RELAY_AUTH_MODE` — optional override (`open` or `key`). The hosted
  `paseo-rooms.pyratz.com` and legacy `paseo-rooms.pyratzlabs.fr` relays default to `open`; other domains and LAN
  deployments default to `key`.
- `RELAY_KEY` — the shared relay secret, masked; required only in `key` mode.
- `DEPLOY_REMOTE_DIR` — optional; defaults to `/home/deployer/paseo-rooms`.
- `RELAY_MAX_HOSTS` and `RELAY_MAX_HOSTS_PER_SOURCE` — optional positive integer
  overrides; defaults remain `256` and `32`. Invalid values prevent relay startup.
  CI and the manual script also reject invalid overrides before SSH, builds,
  synchronization, environment replacement, or container changes. Decimal digits
  only are accepted, from `1` through `9007199254740991`; scientific notation,
  fractions, zero, and explicitly empty values are rejected.
- `RELAY_TRUSTED_PROXY_ADDRESSES` — optional exact proxy IP override. With a domain,
  CI otherwise inspects the `nginx-proxy` container's IPv4 address on the `web`
  network. Missing discovery aborts deployment before replacing the remote `.env`.

The deploy job is omitted until all required variables are present. It updates
the same directory as the running relay, keeps `.env` out of rsync deletion,
rebuilds the chosen compose stack, and confirms that discovery reports the
expected registration mode.

The current host uses nginx-proxy on ports 80/443. With `ROOMS_DOMAIN` set,
CI uses `compose.proxy.yml` and joins its `web` network. Without a domain it
uses `compose.lan.yml`. Do not run the Caddy stack on the existing proxy host.
The proxy stack binds its raw HTTP port to `127.0.0.1:8080` for local health
checks. Public clients must use HTTPS/WSS through nginx-proxy; direct
LAN/ZeroTier links to the host's port 8080 are unavailable with this stack.
Use the separate `compose.lan.yml` setup when direct private-network access
is required.

For a manual nginx-proxy deployment, supply `RELAY_TRUSTED_PROXY_ADDRESSES`
in `.env` using the actual proxy address:

```bash
docker inspect --format '{{with index .NetworkSettings.Networks "web"}}{{.IPAddress}}{{end}}' nginx-proxy
```

Do not trust the Docker subnet or every private address. Pin the proxy's address
in its own deployment, or redeploy the relay after recreating/moving the proxy
so CI refreshes it. A stale address causes forwarding headers to be ignored and
can recreate a shared source budget. Caddy deployments also need an explicit
trusted immediate Caddy IP for per-client attribution; LAN deployments with
direct connections do not need forwarding trust.

## Health check

The relay has no `/healthz` endpoint. Both CI and `deploy.sh` check
`/.well-known/paseo-rooms` and the expected registration mode before reporting
deployment success. The manual script also verifies discovery through public HTTPS.

## Public and private registration

The relay defaults to `RELAY_AUTH_MODE=key`. A missing `RELAY_KEY` in this mode
fails startup. New relays expose `GET /.well-known/paseo-rooms` so the plugin
can discover whether a key is needed without transmitting any credentials.

An explicitly public relay can be exercised locally with:

```bash
RELAY_AUTH_MODE=open RELAY_PORT=8787 npm run relay
```

Select `ws://127.0.0.1:8787` under the plugin's Advanced settings. Public
connections send no registration key. Internet deployments must terminate TLS
and use a `wss://` origin. To deploy an open relay with any Compose file, set
`RELAY_AUTH_MODE=open` in its `.env`; no `RELAY_KEY` is required. Compose and
`deploy.sh` retain the private default. CI explicitly selects open mode for
the hosted Pyratz Labs domain, so later deployments preserve keyless access.

New room routes carry an independent ownership proof, so knowledge of a room
address does not permit registering it after its host disconnects or the relay
restarts. A new link is returned only after the relay confirms registration.
The invitation secret and encrypted room traffic remain separate from relay
access. On restart, the host restores saved invitations, approved agents and
bounded recent discussions from its private data directory. Live sockets,
image data and temporary timeline posts are lost. A private relay needs
its configured or saved registration key to reconnect.

For an older relay without discovery, select **Legacy private relay** in
Advanced settings (standalone server: `RELAY_MODE=legacy-key`). Automatic
mode reports discovery failures instead of assuming an access policy.

Private relay keys can be entered once and remembered on Unix machines in an
owner-only configuration file. They are never stored in browser preferences.
The existing endpoint-matched `paseo-rooms.env` remains a migration source;
Forget suppresses that fallback. Environment-managed keys must be changed in
the machine configuration. Saving is unavailable on Windows until a supported
credential-store adapter is provided; keys can still be entered for use in the
current flow. Keys are saved only after a successful share operation.

Connection and traffic bounds are local safeguards, not a hosted capacity
benchmark. Measure expected concurrency and configure the reverse proxy's own
connection/traffic limits before opening production admission. Direct socket
addresses are authoritative unless proxy trust is explicitly configured; do
not trust arbitrary client-supplied forwarding headers.

Operator controls for the relay executable:

- `RELAY_AUTH_MODE=key|open` (default `key`).
- `RELAY_ADMISSION_ENABLED=false` temporarily rejects new admissions without
  revoking established rooms. Restart the relay to apply configuration changes.
- `RELAY_TRUSTED_PROXY_ADDRESSES` is a comma-separated list of exact immediate
  proxy IP addresses as seen by the relay socket. Trusted proxies must overwrite
  `X-Forwarded-For` with the actual client IP or append it as the rightmost entry
  (nginx's `$proxy_add_x_forwarded_for`). Only that final entry is used; supplied
  prefixes are never trusted. Missing/malformed final entries fall back to the
  socket peer, and headers from untrusted peers are ignored. IPv4-mapped IPv6
  and equivalent IPv6 spellings share the same source budget. Without proxy
  trust, clients behind a proxy share its per-source limits. This is a single
  immediate proxy model, not traversal through an arbitrary proxy chain.
- `RELAY_MAX_HOSTS` and `RELAY_MAX_HOSTS_PER_SOURCE` adjust the total and per-IP
  host budgets. The defaults remain `256` and `32`; all values must be positive
  safe integers. A host connection may register multiple rooms, so these are
  not share-link limits. An office/VPN public IP still shares a per-source budget.

Current built-in defaults include 256 hosts (32 per source), 1,024 guest sockets
(128 per source, 64 per room), 4,096 routes (256 per host), a 2 MiB outgoing
queue limit, and a five-minute guest idle timeout. `createRelay({ limits: ... })`
allows validated overrides for embedding/testing; the executable exposes the
two host budgets above. Hosting capacity and proxy-level denial-of-service controls
must be assessed separately before general availability.

## Hostname migration

`ROOMS_DOMAIN` is the canonical hostname. For the existing nginx-proxy stack,
`ROOMS_HOSTNAMES` optionally supplies the comma-separated virtual/TLS hosts,
for example `paseo-rooms.pyratz.com,paseo-rooms.pyratzlabs.fr`. When omitted,
it defaults to `ROOMS_DOMAIN`. Both names must resolve to this server before
certificate issuance. This option is specific to `compose.proxy.yml`; it does
not change the standalone Caddy deployment. Keep the legacy host while live
invitations or old plugin installations still use it. See
`docs/how-to/migrate-hosted-domain.md` for the ordered cutover.

The independent browser client is now published through GitHub Actions; see
`docs/how-to/publish-github-pages.md`. Its artifact contains browser files only.
