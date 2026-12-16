# CI audit tools

The tools of the `audit` job in `.github/workflows/ci.yml` and of the release checks in `.github/workflows/release.yml`. What each one checks: [developer guide, section 10.8](../../../docs/guide/developer-guide.md#108-supply-chain-and-workflow-audits).

Each tool is pinned here, so CI runs the same version every time and Dependabot proposes updates:

| File | Tools | Pinned by |
|---|---|---|
| `go.mod`, `go.sum` | actionlint, gitleaks | Go module checksums |
| `requirements.txt` | zizmor, shellcheck | pip hashes |
| `compose.yaml` | hadolint, Trivy | image digest |

## Run them locally

From the repository root. Go, Python 3 and Docker are needed.

```bash
go -C tools/ci/audit build -o "$PWD/.audit/" github.com/rhysd/actionlint/cmd/actionlint github.com/zricethezav/gitleaks/v8
python3 -m venv .audit/venv
.audit/venv/bin/pip install --require-hashes --no-deps -r tools/ci/audit/requirements.txt
export PATH="$PWD/.audit:$PWD/.audit/venv/bin:$PATH"

actionlint
zizmor --offline .github/
git ls-files -z '*.sh' | xargs -0 shellcheck
gitleaks dir . --no-banner --redact
docker compose -f tools/ci/audit/compose.yaml run --rm hadolint
pnpm audit --prod
pnpm exec sherif
pnpm --filter @balance/tools-ci licences
```

## Update a tool by hand

- Go tools: `go -C tools/ci/audit get -tool github.com/rhysd/actionlint/cmd/actionlint@<version>`, then `go -C tools/ci/audit mod tidy`.
- Python tools: change the version in `requirements.in`, then regenerate `requirements.txt` with pip-tools: `pip-compile --generate-hashes --no-strip-extras --output-file tools/ci/audit/requirements.txt tools/ci/audit/requirements.in`.
- Images: change the tag and the digest together in `compose.yaml`.
