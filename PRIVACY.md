# Privacy Policy - X Media Vault

X Media Vault is a local-first browser extension.

## Data Collection and Storage
- All saved post metadata, passively captured posts, and offline media blobs are stored strictly inside your browser's local storage (`chrome.storage.local` and `IndexedDB`).
- The extension does not operate a backend server and does not collect, sell, or transmit your browsing history, credentials, cookies, or personal information to any developer-controlled server.

## External Requests
- When you manually enter a public post URL or ID, the extension sends only the post ID to `https://api.fxtwitter.com` to fetch public post metadata.
- Media files are downloaded directly from X CDN domains (`pbs.twimg.com`, `video.twimg.com`) to your local browser cache or your PC's Downloads folder upon your action.

## Data Deletion
- You can delete individual posts, clear captured data, or wipe all offline media cache from the Side Panel at any time. Uninstalling the extension removes all locally stored data.
