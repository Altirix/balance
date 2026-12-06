# The flake's checks (`nix flake check`): the packages, two smoke runs of the built programs in the build sandbox, the
# module evaluated in two configurations with its generated units and Caddy config, the module's assertions, and the
# NixOS VM test (needs KVM to finish in reasonable time).
{
  self,
  pkgs,
  nixpkgs,
}:
let
  inherit (pkgs) lib;
  own = self.packages.${pkgs.stdenv.hostPlatform.system};

  # A NixOS system with the module and `config`, evaluated, not built.
  evalSystem =
    config:
    nixpkgs.lib.nixosSystem {
      inherit (pkgs.stdenv.hostPlatform) system;
      modules = [
        self.nixosModules.default
        {
          # Enough of a host to evaluate: no boot loader or disks are built.
          boot.loader.grub.enable = false;
          fileSystems."/" = {
            device = "/dev/null";
            fsType = "ext4";
          };
          system.stateVersion = "26.05";
        }
        config
      ];
    };

  configs = {
    # Everything on the host: Postgres, files, Caddy.
    local = {
      services.balance = {
        enable = true;
        domain = "balance.example.org";
        groupCreation = "operator";
        openFirewall = true;
        scan.provider = "ollama";
      };
    };
    # An existing Postgres and S3 store, another proxy in front.
    external = {
      services.balance = {
        enable = true;
        domain = "balance.example.org";
        reverseProxy = "none";
        trustedProxyHops = 2;
        database = {
          createLocally = false;
          urlFile = "/run/secrets/balance-database-url";
        };
        storage = {
          createLocally = false;
          s3 = {
            endpoint = "http://garage.lan:3900";
            accessKeyFile = "/run/secrets/balance-s3-access";
            secretKeyFile = "/run/secrets/balance-s3-secret";
          };
        };
        scan = {
          provider = "anthropic";
          anthropic.apiKeyFile = "/run/secrets/anthropic-api-key";
        };
      };
    };
  };

  # Builds what the module generates for one configuration: the systemd units, the admin wrapper and, with Caddy, the
  # Caddy config (checked with `caddy adapt`). Evaluating the toplevel's drvPath runs every assertion of the system.
  moduleCheck =
    name: config:
    let
      sys = evalSystem config;
      inherit (sys.config.systemd) units;
      unit = n: units.${n}.unit;
      caddy = sys.config.services.caddy;
    in
    pkgs.runCommand "balance-module-${name}"
      {
        toplevel = builtins.unsafeDiscardStringContext sys.config.system.build.toplevel.drvPath;
        api = unit "balance-api.service";
        worker = unit "balance-worker.service";
        migrate = unit "balance-migrate.service";
        admin = lib.findFirst (p: (p.name or "") == "balance-admin") null sys.config.environment.systemPackages;
        caddyConfig = if caddy.enable then caddy.configFile else "";
        nativeBuildInputs = [ pkgs.caddy ];
      }
      ''
        echo "system: $toplevel"
        for u in "$api" "$worker" "$migrate"; do
          for f in "$u"/*.service; do
            echo "== $f"
            grep -E '^(ExecStart|User|LoadCredential|Environment="(DATABASE_URL|OBJECT_STORAGE_DRIVER|API_HOST|GROUP_CREATION|SCAN_PROVIDER))' "$f" || true
            # No secret in the unit: credentials come in by file.
            if grep -qiE 'SECRET_KEY=|API_KEY=|DATABASE_URL=postgres(ql)?://[^@]*:[^@]*@' "$f"; then
              echo "a secret value is in $f" >&2
              exit 1
            fi
          done
        done
        test -x "$admin/bin/balance-admin"
        if [ -n "$caddyConfig" ]; then
          caddy adapt --config "$caddyConfig" --adapter caddyfile > adapted.json
          grep -q 'Content-Security-Policy' adapted.json
          grep -q 'flush_interval' adapted.json
          echo "Caddy config adapts"
        fi
        touch $out
      '';

  # Invalid combinations must fail with the module's own message.
  failedAssertions =
    config:
    map (a: a.message) (lib.filter (a: !a.assertion) (evalSystem config).config.assertions);
  expectAssertion =
    name: config: needle:
    let
      messages = failedAssertions config;
    in
    assert lib.assertMsg (lib.any (lib.hasInfix needle) messages)
      "assertion check ${name}: expected a message with '${needle}', got: ${builtins.toJSON messages}";
    pkgs.writeText "balance-assertion-${name}" (lib.concatStringsSep "\n" messages);
in
{
  inherit (own)
    balance-server
    balance-web
    balance-admin
    balance-pnpm-deps
    ;

  smoke-open = import ./tests/smoke.nix {
    inherit pkgs;
    server = own.balance-server;
    web = own.balance-web;
  };
  smoke-operator = import ./tests/smoke.nix {
    inherit pkgs;
    server = own.balance-server;
    web = own.balance-web;
    groupCreation = "operator";
  };

  module-local = moduleCheck "local" configs.local;
  module-external = moduleCheck "external" configs.external;

  assertion-storage =
    expectAssertion "storage"
      {
        services.balance = {
          enable = true;
          domain = "x.example";
          storage.createLocally = false;
        };
      }
      "storage.s3.endpoint";
  assertion-database =
    expectAssertion "database"
      {
        services.balance = {
          enable = true;
          domain = "x.example";
          database.createLocally = false;
        };
      }
      "database.urlFile";
  assertion-anthropic =
    expectAssertion "anthropic"
      {
        services.balance = {
          enable = true;
          domain = "x.example";
          scan.provider = "anthropic";
        };
      }
      "apiKeyFile";

  vm = import ./tests/vm.nix { inherit self pkgs; };
}
