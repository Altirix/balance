{ fetchPnpmDeps, pnpm_10_latest, src, version, hash }:

# The pnpm store for the balance server and web app: a fixed-output fetch of every package that pnpm-lock.yaml lists
# for @balance/api, @balance/worker and @balance/web and their workspace dependencies. Nothing of tools/ or tests/ is
# fetched (the eval suite's onnxruntime-node, Playwright and its browsers stay out).
#
# To bump: the hash changes whenever pnpm-lock.yaml changes. Run nix/update-pnpm-hash.sh from the repository root, or
# set `hash = ""`, build, and copy the hash from the mismatch error into nix/pnpm-deps.hash.
fetchPnpmDeps {
  pname = "balance";
  inherit src version hash;
  pnpm = pnpm_10_latest;
  pnpmWorkspaces = [
    "@balance/api..."
    "@balance/worker..."
    "@balance/web..."
  ];
  fetcherVersion = 5;
}
