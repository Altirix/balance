{ lib }:

# The balance source as the Nix builds see it, cut from this checkout: the workspace manifests, the lockfile and the
# packages the server and the web app are built from. Tests, docs, node_modules and build output stay out, so editing
# them does not rebuild anything. Used by flake.nix. A copy of the recipes elsewhere (Altirix/nix-packages) passes a
# fetched source instead, see nix/packages.nix.
let
  fs = lib.fileset;
  root = ../.;

  # pnpm checks the lockfile against every workspace package, so each package.json has to be there, also those of
  # tools/ and tests/ whose code is not built.
  manifestsIn =
    dir:
    let
      dirs = lib.attrNames (lib.filterAttrs (_: type: type == "directory") (builtins.readDir dir));
    in
    map (name: dir + "/${name}/package.json") (
      lib.filter (name: builtins.pathExists (dir + "/${name}/package.json")) dirs
    );

  # Generated or local folders inside each built package. Only present in a working tree, never in git.
  junkIn =
    dir:
    lib.concatMap (
      name:
      map (sub: fs.maybeMissing (dir + "/${name}/${sub}")) [
        "node_modules"
        "dist"
        "test"
        "coverage"
      ]
    ) (lib.attrNames (lib.filterAttrs (_: type: type == "directory") (builtins.readDir dir)));

  manifests = fs.unions (
    [
      (root + "/package.json")
      (root + "/pnpm-lock.yaml")
      (root + "/pnpm-workspace.yaml")
    ]
    ++ manifestsIn (root + "/apps")
    ++ manifestsIn (root + "/packages")
    ++ manifestsIn (root + "/tests")
    ++ manifestsIn (root + "/tools")
  );
in
{
  # Only what `pnpm install` reads: a code change does not touch the dependency fetch.
  manifests = fs.toSource {
    inherit root;
    fileset = manifests;
  };

  # Everything the server and web builds need.
  full = fs.toSource {
    inherit root;
    fileset = fs.difference (fs.unions [
      manifests
      (root + "/tsconfig.base.json")
      # Installed as share/balance by nix/server.nix: the default limits and the Caddy site the module serves.
      (root + "/config/limits.json")
      (root + "/config/Caddyfile")
      (root + "/config/security-headers.caddy")
      (root + "/apps")
      (root + "/packages")
    ]) (fs.unions (junkIn (root + "/apps") ++ junkIn (root + "/packages")));
  };
}
