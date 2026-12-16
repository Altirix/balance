# Balance on NixOS

This guide runs Balance on a NixOS host with the flake in this repository. The flake builds the server and the web app from the pnpm workspace. It also has a NixOS module, `services.balance`. Docker Compose ([README.md](README.md)) stays the way to run Balance on other systems.

**No NixOS host has run this module yet.** The packages build and run. A full NixOS system with the module builds, and a VM test of it passed. See [What was proven](#what-was-proven) before you rely on it.

## What you get

| Piece                     | What it is                                                                                                |
| ------------------------- | --------------------------------------------------------------------------------------------------------- |
| `balance-migrate.service` | One-shot job. Applies the database migrations. The API and the worker start after it.                     |
| `balance-api.service`     | The HTTP API on `127.0.0.1:8787`. It counts as started once `/v1/healthz` answers.                        |
| `balance-worker.service`  | Recurring bills, exchange rates, retention, and attachment clean up.                                      |
| `services.postgresql`     | A local database `balance` with a role `balance`. Peer login over the unix socket, so no password exists. |
| `/var/lib/balance/files`  | Attachment files, with the API's `filesystem` driver. The API and the worker share it.                    |
| `services.caddy`          | A virtual host for your domain. It serves the web app and sends `/v1` to the API.                         |
| `balance-admin`           | The operator tool on the system path. It runs as the service user with the service settings.              |

The units run as the system user `balance`. They have a strict sandbox: a read-only system, no capabilities, private `/tmp`, a system call filter, and no access to home folders. `MemoryDenyWriteExecute` is off on purpose. Node compiles JavaScript at run time, and it crashes with that setting on. This was tested here with the kernel switch that systemd uses.

Secrets are files. systemd hands each file to the unit as a credential (`LoadCredential`). A small start script turns it into the variable the app reads. No secret goes into the Nix store or into a unit file. The files work with sops-nix and agenix.

The firewall stays closed unless you set `openFirewall = true`.

## Minimal host configuration

Add the flake as an input of your system flake. The repository is private, so Nix needs a token for GitHub (see [The private repository](#the-private-repository)).

```nix
{
  inputs = {
    nixpkgs.url = "github:nixos/nixpkgs/nixos-26.05";
    balance.url = "github:Altirix/balance";
  };

  outputs = { nixpkgs, balance, ... }: {
    nixosConfigurations.lab = nixpkgs.lib.nixosSystem {
      system = "x86_64-linux";
      modules = [
        balance.nixosModules.default
        ./configuration.nix
      ];
    };
  };
}
```

Then, in `configuration.nix`:

```nix
{
  services.balance = {
    enable = true;
    domain = "balance.example.org";
    openFirewall = true;
  };
}
```

That is all for a single host. Postgres, the file folder, and Caddy are set up for you. Caddy gets a certificate for the domain, so the domain must point to the host.

Do not make the `balance` input follow your `nixpkgs`. The packages are built with the nixpkgs that this flake pins, which is the one Altirix/nix-packages pins. A different nixpkgs means a different build and no cache hit.

## Options

| Option                            | Default                        | Meaning                                                                                 |
| --------------------------------- | ------------------------------ | --------------------------------------------------------------------------------------- |
| `enable`                          | `false`                        | Turns Balance on.                                                                       |
| `domain`                          | none                           | The public host name. Required.                                                         |
| `baseUrl`                         | `https://<domain>`             | The site address in the join links of `balance-admin`.                                  |
| `package`, `webPackage`           | this flake's builds            | The server and the web files. Point them at other builds to use another cache.          |
| `listen.host`, `listen.port`      | `127.0.0.1`, `8787`            | Where the API listens. The API takes no unix socket.                                    |
| `trustedProxyHops`                | `1`                            | Proxies in front of the API. Add one for each CDN in front of Caddy.                    |
| `groupCreation`                   | `open`                         | `operator`: only `balance-admin groups create` makes groups.                            |
| `limitsFile`                      | the package's `limits.json`    | Rate limits, quotas, caps, retention.                                                   |
| `logLevel`                        | `info`                         | Log level of the API and the worker.                                                    |
| `database.createLocally`          | `true`                         | Local Postgres with peer login.                                                         |
| `database.urlFile`                | none                           | File with a full `DATABASE_URL`, for an existing Postgres.                              |
| `storage.createLocally`           | `true`                         | Files in `/var/lib/balance/files`.                                                      |
| `storage.s3.*`                    | none                           | `endpoint`, `bucket`, `region`, `accessKeyFile`, `secretKeyFile` for an S3 store.       |
| `reverseProxy`                    | `caddy`                        | `none` leaves the proxy to you.                                                         |
| `openFirewall`                    | `false`                        | Opens TCP 80 and 443 and UDP 443 for Caddy.                                             |
| `rates.*`                         | as `config/worker.env.example` | `enable`, `providerUrl`, `referenceProvider`, `fallback`, `backfillDays`, `publishUtc`. |
| `scan.provider`                   | `null`                         | `ollama` or `anthropic`. Off by default.                                                |
| `scan.ollama.*`                   | local Ollama                   | `configureService`, `host`, `port`, `model`.                                            |
| `scan.anthropic.*`                | none                           | `apiKeyFile`, `model`.                                                                  |
| `api.settings`, `worker.settings` | `{}`                           | More environment keys from the example env files. Never secrets.                        |
| `environmentFile`                 | none                           | An extra env file, for settings that must stay out of the store.                        |
| `webRoot`, `caddySite`            | read only                      | The web files and the generated Caddy site, for your own proxy.                         |

The module stops the build with a clear message on a wrong combination. Examples: an external database without `database.urlFile`, S3 without its key files, or the hosted scan without a key file.

## Secrets with sops-nix

The services read secret files as root through systemd, so the default owner `root` and mode `0400` are fine.

```nix
{
  sops.secrets.balance-database-url = { };
  sops.secrets.balance-s3-access = { };
  sops.secrets.balance-s3-secret = { };

  services.balance = {
    database.createLocally = false;
    database.urlFile = config.sops.secrets.balance-database-url.path;
    storage.createLocally = false;
    storage.s3 = {
      endpoint = "http://127.0.0.1:3900";
      accessKeyFile = config.sops.secrets.balance-s3-access.path;
      secretKeyFile = config.sops.secrets.balance-s3-secret.path;
    };
  };
}
```

The database file holds one line, for example `postgres://balance:the-password@db.lan:5432/balance`.

## Secrets with agenix

```nix
{
  age.secrets.anthropic-api-key.file = ../secrets/anthropic-api-key.age;

  services.balance.scan = {
    provider = "anthropic";
    anthropic.apiKeyFile = config.age.secrets.anthropic-api-key.path;
  };
}
```

## An existing Postgres

Make a role and a database for Balance on that server. Then put the full URL with its password in a secret file and set `database.createLocally = false` and `database.urlFile`. The migration job runs at every start and applies only what is missing.

A local Postgres that you already run with `services.postgresql` needs nothing extra. The module adds the database `balance` and the role `balance` to it with `ensureDatabases` and `ensureUsers`.

## An existing S3 store

Set `storage.createLocally = false` and the `storage.s3` options. Make a user that may use only the bucket, as in "The attachment bucket and its user" of [README.md](README.md). Garage (`services.garage`) and SeaweedFS work as local stores. MinIO is no longer in nixpkgs from 26.11 on, so this module does not set it up.

## Your own reverse proxy

Set `reverseProxy = "none"`. Then your proxy must do what `config/Caddyfile` does:

- Serve `services.balance.webRoot` as the site root. Send unknown paths to `/index.html`.
- Send `/v1/*` to `listen.host:listen.port`. Set `X-Forwarded-For` to the client address and drop the one the client sent.
- Never buffer or compress `/v1/groups/*/stream`. It is a Server-Sent Events stream that stays open up to an hour.
- Refuse a `/v1` body over 3 MB, except `POST /v1/groups/<id>/scan`, which may be 21 MB.
- Send the headers of `config/security-headers.caddy` on every answer: the CSP, `Permissions-Policy`, `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff`, HSTS, and `Cross-Origin-Opener-Policy: same-origin`.
- Cache `/assets/*` and `/ocr/*` for a year (immutable). `/ocr/` holds the on-device receipt reader: the PaddleOCR models, the ONNX Runtime files, and the Tesseract files, about 32 MB in versioned folders. Send `no-cache` for `/`, `/index.html`, `/sw.js`, and `/manifest.webmanifest`. Send `no-store` for `/g` and `/g/*`.
- Send no `Cross-Origin-Embedder-Policy`. The app does not use it.
- Keep no access log with client addresses, or decide that on purpose.

Set `trustedProxyHops` to the number of proxies in front of the API. Another Caddy can `import` the file in `services.balance.caddySite` inside its own site block.

## Receipt scan on an NVIDIA card (T4)

The module turns on `services.ollama` on the same host and pulls the model. The card needs the NVIDIA driver and a CUDA build of Ollama. The old option `services.ollama.acceleration` is gone in this nixpkgs: choose the package instead.

```nix
{ config, pkgs, ... }:
{
  nixpkgs.config.allowUnfree = true;

  hardware.graphics.enable = true;
  services.xserver.videoDrivers = [ "nvidia" ];
  hardware.nvidia = {
    open = true; # the T4 is a Turing card, which the open kernel module supports
    package = config.boot.kernelPackages.nvidiaPackages.stable;
    nvidiaPersistenced = true;
  };

  services.ollama.package = pkgs.ollama-cuda;

  services.balance.scan = {
    provider = "ollama";
    ollama.model = "qwen2.5vl:7b";
  };
}
```

The CUDA build of Ollama is not in the public NixOS cache, so the host compiles it once. The T4 has 16 GB of memory, so a 7B or 12B vision model fits. Run the evaluation in [README.md](README.md) before you trust a model. Ollama listens on `127.0.0.1` only. It has no login, so keep it there.

With `scan.ollama.configureService = false`, the module uses an Ollama at `scan.ollama.host` and `port` that you run elsewhere.

## Run balance-admin

Run it as root. It starts a short unit as the user `balance`, with the API's settings and credentials:

```sh
sudo balance-admin groups list
```

```sh
sudo balance-admin groups create --name "Flat 3" --currency EUR --member Ana --member Ben --base-url https://balance.example.org
```

```sh
sudo balance-admin stats
```

`groups create` prints the join link once. With `groupCreation = "operator"` this is the only way to make a group.

## Backups

Back up two things together: the database and the attachment files. A row without its file shows "not found" in the app.

```nix
{
  services.postgresqlBackup = {
    enable = true;
    databases = [ "balance" ];
    startAt = "*-*-* 03:15:00";
  };

  services.restic.backups.balance = {
    paths = [ "/var/backup/postgresql" "/var/lib/balance/files" ];
    repository = "/mnt/backup/balance";
    passwordFile = config.sops.secrets.restic-password.path;
    timerConfig.OnCalendar = "*-*-* 03:45:00";
  };
}
```

With an S3 store, back up the bucket instead of the folder, for example with `rclone sync`. Caddy keeps its certificates in `/var/lib/caddy`. Caddy gets new ones on its own, so a backup of that folder is optional.

To restore, stop `balance-api` and `balance-worker`. Restore the dump with `pg_restore` and the folder with its owner `balance`. Then start the units again.

## Upgrades and rollbacks

Update the input and switch:

```sh
nix flake update balance
```

```sh
sudo nixos-rebuild switch --flake .#lab
```

The migration job runs before the new API starts. Migrations only go forward. A rollback to an older generation runs older code on the newer schema, which may fail. So take a database dump before an upgrade that has new migrations. Roll back the code with `nixos-rebuild switch --rollback`. Restore the dump if the older code does not start.

## The private repository

Altirix/balance is private, and Altirix/nix-packages is public with public CI. These are the ways to build and cache Balance:

| Way                          | What it needs                                                                                                                                                                                                                                                                               | State                                                                |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| A: this flake                | nix-config takes `github:Altirix/balance` as an input. Hosts and nix-config CI need a GitHub token that can read the repository (`access-tokens = github.com=...` in `nix.conf`). Builds come from the host, or from this repository's own CI pushing to the attic cache.                   | Works today. This repository has no CI job that pushes to the cache. |
| B: nix-packages with a token | nix-packages gets `balance/` (a ready change exists, see below). Its CI needs a token as `NIX_GITHUB_PRIVATE_USERNAME` and `NIX_GITHUB_PRIVATE_PASSWORD` in the Nix daemon's environment. The weekly upstream check needs it too. Hosts need no token: they pull the builds from the cache. | Ready, not applied.                                                  |
| C: make Balance public       | Nothing. nix-packages fetches the source like any other package.                                                                                                                                                                                                                            | A choice for the owner.                                              |

To use the nix-packages builds with this module, set the packages:

```nix
{
  services.balance.package = inputs.nix-packages.packages.x86_64-linux.balance-server;
  services.balance.webPackage = inputs.nix-packages.packages.x86_64-linux.balance-web;
}
```

The recipes in nix-packages are copies of `nix/pnpm-deps.nix`, `nix/server.nix`, `nix/web.nix`, and `nix/prune-node-modules.sh`. Copy them again when they change here. Both repositories pin the same nixpkgs, so the same source gives the same build.

## Moving the module into nix-config

The module is one file, `nix/module.nix`. It takes the flake (`self`) only for the default packages. To keep it in nix-config's `modules/services` instead, copy it there. Replace the `{ self }:` line and set `package` and `webPackage` to the nix-packages builds. It also imports `nix/caddy.nix`, so copy that file next to it. Fit the option path to the naming there; this guide does not know nix-config's own names.

## When pnpm-lock.yaml changes

The dependency fetch has a fixed hash in `nix/pnpm-deps.hash`. It changes with every change of `pnpm-lock.yaml`. Run this from the repository root:

```sh
nix/update-pnpm-hash.sh
```

The script builds the fetch with a dummy hash, reads the real one from the error, writes it, and builds again. The files under `nix/` and `flake.nix` must be known to git (`git add`), or the flake does not see them.

## Checks

```sh
nix build .#balance-server .#balance-web
```

```sh
nix flake check
```

| Check                                                                 | What it does                                                                                                                                                                                                                                                                                                                                                                              |
| --------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `balance-server`, `balance-web`, `balance-admin`, `balance-pnpm-deps` | The packages build.                                                                                                                                                                                                                                                                                                                                                                       |
| `smoke-open`, `smoke-operator`                                        | In the build sandbox: Postgres on a socket with peer login, the migrations, the API, Caddy with the generated site, the web page and its CSP, the reader files under `/ocr/` with their cache rule and headers and no `Cross-Origin-Embedder-Policy`, the 3 MB body limit, `balance-admin groups create`, a join through the API, and one worker tick. Once for each group creation mode. |
| `module-local`, `module-external`                                     | Two host configurations. Builds each whole system, checks the unit files hold no secret, and checks the Caddy config with `caddy adapt`.                                                                                                                                                                                                                                                  |
| `assertion-storage`, `assertion-database`, `assertion-anthropic`      | Wrong combinations fail with the module's message.                                                                                                                                                                                                                                                                                                                                        |
| `vm`                                                                  | A NixOS VM: boots, migrates, answers through Caddy, `balance-admin`, a join, and the worker. Needs KVM.                                                                                                                                                                                                                                                                                   |

## What was proven

These ran on one Linux machine with Nix and no KVM, on the code of 6 December 2026. No NixOS host was deployed.

| Claim                                                                                                                 | State                                                      |
| --------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| The pnpm fetch, the server, and the web app build from the lockfile, with no network in the build                     | Proven                                                     |
| The server runs: migrations, API, worker, `balance-admin`, against a real Postgres over a unix socket with peer login | Proven (smoke checks)                                      |
| The Caddy site from `config/Caddyfile` loads in Caddy and serves the CSP, cache rules, reader files, and body limit   | Proven (smoke checks)                                      |
| A NixOS system with the module builds, with local and with external services                                          | Proven (module checks)                                     |
| The module's assertions                                                                                               | Proven                                                     |
| The units start in a booted NixOS with their sandbox: migrations, API, worker, Caddy, `balance-admin`, a join         | Proven once (VM test, see below)                           |
| Node fails with `MemoryDenyWriteExecute`                                                                              | Proven with the kernel switch, not with systemd            |
| Caddy gets a real certificate, HTTP/3, the firewall                                                                   | Not proven                                                 |
| sops-nix and agenix files, an external Postgres or S3 store                                                           | Not proven. Only evaluated.                                |
| The Ollama scan on a GPU, the hosted scan                                                                             | Not proven                                                 |
| Backups, restore, upgrades, rollbacks                                                                                 | Not proven                                                 |
| The nix-packages change builds in nix-packages' CI                                                                    | Not proven. It builds and passes its lint in a local copy. |

The VM test ran without KVM, in plain emulation. It passed in 11 minutes and 34 seconds. The start of the API took more than a minute there. On real hardware it takes seconds, but a very slow host may need a longer `TimeoutStartSec` on `balance-api.service`.
