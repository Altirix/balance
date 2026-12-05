{
  lib,
  stdenvNoCC,
  nodejs_22,
  pnpm_10_latest,
  pnpmConfigHook,
  src,
  version,
  pnpmDeps,
}:

# The balance web app (apps/web): the static files of the PWA, built with `vite build`, ready for a file server. The
# OCR files of the on-device reader come from the tesseract.js packages in the lockfile (apps/web/ocr-assets.ts checks
# their SHA-256), nothing is downloaded. Source and bump: as nix/server.nix.
stdenvNoCC.mkDerivation {
  pname = "balance-web";
  inherit version src pnpmDeps;

  nativeBuildInputs = [
    nodejs_22
    pnpm_10_latest
    pnpmConfigHook
  ];

  pnpmWorkspaces = [ "@balance/web..." ];

  buildPhase = ''
    runHook preBuild
    pnpm --filter=@balance/web build
    runHook postBuild
  '';

  installPhase = ''
    runHook preInstall
    cp -r apps/web/dist $out
    runHook postInstall
  '';

  meta = {
    description = "Self-hosted bill splitting: the web app's static files";
    homepage = "https://github.com/Altirix/balance";
    license = { spdxId = "PolyForm-Noncommercial-1.0.0"; fullName = "PolyForm Noncommercial License 1.0.0"; url = "https://polyformproject.org/licenses/noncommercial/1.0.0"; free = false; };
    platforms = lib.platforms.all;
  };
}
