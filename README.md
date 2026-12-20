# X Media Vault

Chrome / Edge Manifest V3 extension to collect, search, offline-cache (IndexedDB), and download images and videos from X posts in the browser Side Panel without using the X API.

## Build

    npm install
    npm run typecheck
    npm run release

- dist/: Unpacked extension directory for local testing (chrome://extensions).
- x-media-vault-store.zip: Release archive with manifest.json at the zip root (ready for Chrome Web Store / GitHub Releases).
