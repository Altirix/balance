{
  description = "Balance: self-hosted bill splitting. Packages, a NixOS module and its checks";

  # The same nixpkgs as Altirix/nix-packages (nixos-26.05 at the commit its flake.lock pins), so a build here and a
  # build there are the same derivation and hit the same cache. This is the channel tarball of that commit: it unpacks
  # to the same nixpkgs as github:nixos/nixpkgs/<rev>. Bump both repos together.
  inputs.nixpkgs.url = "https://releases.nixos.org/nixos/26.05/nixos-26.05.14630.f68407657ad2/nixexprs.tar.xz";

  outputs =
    { self, nixpkgs }:
    let
      system = "x86_64-linux";
      pkgs = nixpkgs.legacyPackages.${system};
      source = import ./nix/source.nix { inherit (nixpkgs) lib; };
      # YYYY-MM-DD of the last commit, as nixpkgs writes versions of unreleased code.
      dateOf =
        flake:
        let
          d = flake.lastModifiedDate or "19700101000000";
        in
        "${builtins.substring 0 4 d}-${builtins.substring 4 2 d}-${builtins.substring 6 2 d}";
      built = import ./nix/packages.nix {
        inherit pkgs;
        src = source.full;
        depsSrc = source.manifests;
        version = "0-unstable-${dateOf self}";
        pnpmDepsHash = nixpkgs.lib.fileContents ./nix/pnpm-deps.hash;
      };
    in
    {
      packages.${system} = import ./nix/outputs.nix { inherit pkgs built; };

      nixosModules.default = import ./nix/module.nix { inherit self; };

      checks.${system} = import ./nix/checks.nix { inherit self pkgs nixpkgs; };

      devShells.${system}.default = pkgs.mkShell {
        packages = [
          pkgs.nodejs_22
          pkgs.pnpm_10_latest
        ];
      };
    };
}
