{
  lib,
  stdenv,
  nodejs_22,
  nodejs-slim_22,
  pnpm_10_latest,
  pnpmConfigHook,
  makeWrapper,
  src,
  version,
  pnpmDeps,
}:

# The balance server: the HTTP API, the background worker, the migration job and the operator tool (balance-admin),
# from the pnpm workspace of Altirix/balance (apps/api, apps/worker, packages/*). The source comes from the caller:
# flake.nix passes the checkout (nix/source.nix), a package set elsewhere can pass a fetched tree. To bump, change the
# source and refresh the pnpm deps hash (nix/pnpm-deps.nix).
#
# Like the Docker image (deploy/Dockerfile) there is no JavaScript build: the TypeScript source runs on Node 22 (the
# major of .nvmrc; the runtime is nodejs-slim, without npm) through tsx, a dev dependency of the API and the worker. Production dependencies plus tsx are kept;
# the test-only packages (PGlite, drizzle-kit, type packages) and the root tooling are pruned from node_modules.
stdenv.mkDerivation {
  pname = "balance-server";
  inherit version src pnpmDeps;

  nativeBuildInputs = [
    nodejs_22
    pnpm_10_latest
    pnpmConfigHook
    makeWrapper
  ];

  # The runtime. In buildInputs, so the shebangs of scripts in node_modules point to it rather than to the full nodejs
  # of the build.
  buildInputs = [ nodejs-slim_22 ];

  pnpmWorkspaces = [
    "@balance/api..."
    "@balance/worker..."
  ];

  # Nothing to compile. The TypeScript type check runs in the repository's own CI.
  dontBuild = true;

  installPhase = ''
    runHook preInstall

    app=$out/lib/balance
    mkdir -p $app/apps $app/packages $out/bin
    cp -r package.json pnpm-workspace.yaml tsconfig.base.json node_modules $app/
    cp -r packages/core packages/schema $app/packages/
    cp -r apps/api apps/worker $app/apps/
    # The default limits file and the Caddy config, for the NixOS module (nix/caddy.nix).
    install -Dm444 -t $out/share/balance config/limits.json config/Caddyfile config/security-headers.caddy

    # Production dependencies and tsx only (nix/prune-node-modules.sh).
    (
      cd $app
      source ${./prune-node-modules.sh}
      prune_node_modules apps/api apps/worker packages/core packages/schema
    )
    # pnpmConfigHook pointed the shebangs at the build's nodejs; point them at the runtime.
    patchShebangs --update --host $app/node_modules

    wrap() {
      makeWrapper ${lib.getExe nodejs-slim_22} "$out/bin/$1" \
        --chdir "$app/apps/$2" \
        --set-default NODE_ENV production \
        --add-flags "--import tsx $3"
    }
    wrap balance-api api src/main.ts
    wrap balance-migrate api src/db/migrate.ts
    wrap balance-worker worker src/main.ts
    if [ -f "$app/apps/api/src/admin/cli.ts" ]; then
      wrap balance-admin api src/admin/cli.ts
    else
      echo "apps/api/src/admin/cli.ts is not in this source: no balance-admin" >&2
    fi

    runHook postInstall
  '';

  meta = {
    description = "Self-hosted bill splitting: API, worker, migrations and the operator tool";
    homepage = "https://github.com/Altirix/balance";
    license = { spdxId = "PolyForm-Noncommercial-1.0.0"; fullName = "PolyForm Noncommercial License 1.0.0"; url = "https://polyformproject.org/licenses/noncommercial/1.0.0"; free = false; };
    platforms = lib.platforms.linux;
    mainProgram = "balance-api";
  };
}
