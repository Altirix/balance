# Balance deployment

| File | Purpose |
|---|---|
| `deploy/compose.yaml` | Services, volumes, ports. No secrets. |
| `config/postgres.env.example` | Template for database settings. |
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
