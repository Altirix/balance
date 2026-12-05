# The flake's packages: the server and web builds of nix/packages.nix, plus one entry per program so that
# `nix run .#balance-admin -- --help` and friends work. The per-program entries are links into balance-server, not
# separate builds.
{ pkgs, built }:
let
  inherit (built) balance-server balance-web balance-pnpm-deps;
  program =
    name: description:
    pkgs.runCommand name
      {
        meta = balance-server.meta // {
          inherit description;
          mainProgram = name;
        };
      }
      ''
        mkdir -p $out/bin
        ln -s ${balance-server}/bin/${name} $out/bin/${name}
      '';
in
{
  inherit balance-server balance-web balance-pnpm-deps;
  balance-api = program "balance-api" "Balance HTTP API";
  balance-worker = program "balance-worker" "Balance background worker";
  balance-migrate = program "balance-migrate" "Balance database migrations";
  balance-admin = program "balance-admin" "Balance operator tool";
  default = balance-server;
}
