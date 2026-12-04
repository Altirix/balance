# Balance deployment

| File | Purpose |
|---|---|
| `deploy/compose.yaml` | Services, volumes, ports. No secrets. |
| `config/postgres.env.example` | Template for database settings. |
| `config/Caddyfile` | Serves the web app. Sends `/v1` to the API. Sets cache rules. |
| `config/security-headers.caddy` | Strict CSP and other security headers. Imported by the Caddyfile. |
| `config/limits.json` | Rate limits and group storage quota. Read by the API at start. |
| `config/api.env.example` | Template for API settings, including `TRUST_PROXY` and CORS origins. |
| `config/minio.env.example` | Template for object storage settings. |
| `config/postgres.env` | Real database settings. Not committed. |
| `config/minio.env` | Real object storage settings. Not committed. |

Copy each template to its real name, then edit the passwords. Run these commands from the repository root:

```sh
cp config/postgres.env.example config/postgres.env
cp config/minio.env.example config/minio.env
docker compose -f deploy/compose.yaml up -d
docker compose -f deploy/compose.yaml down
```

Ports bind to 127.0.0.1 only.

The limits file is JSON, so notes inside it are keys that start with an underscore.
Limits live in memory. They reset when the API restarts.
Set `TRUST_PROXY=true` only when Caddy is the only way in.
