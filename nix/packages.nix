# The balance packages, built against the nixpkgs given. flake.nix passes the checkout; a package set elsewhere (such
# as Altirix/nix-packages) can copy nix/{pnpm-deps,server,web,packages}.nix and pass a fetched source, its version and
# the pnpm deps hash, so both build from the same recipe.
{
  pkgs,
  src,
  depsSrc ? src,
  version,
  pnpmDepsHash,
}:
let
  inherit (pkgs) callPackage;
in
rec {
  balance-pnpm-deps = callPackage ./pnpm-deps.nix {
    src = depsSrc;
    inherit version;
    hash = pnpmDepsHash;
  };
  balance-server = callPackage ./server.nix {
    inherit src version;
    pnpmDeps = balance-pnpm-deps;
  };
  balance-web = callPackage ./web.nix {
    inherit src version;
    pnpmDeps = balance-pnpm-deps;
  };
}
