# Ferry

End-to-end encrypted sync of open tabs between Chromium browsers (Helium, Chrome, …), stored on your own server.

- **`extension/`**: a browser extension. It encrypts this browser's open tabs with your passphrase, uploads them, and shows your other devices' tabs in its toolbar popup.
- **`server/`**: a small Bun + SQLite server for your NAS. It stores one encrypted blob per device and cannot read any of them.

## What is protected

| Who | Can see |
|---|---|
| The server, the NAS, its backups, anyone who breaks into it | Number of devices, when each one syncs, blob sizes (rounded to 4 KiB). **No URLs, titles or device names.** |
| Someone on the network | Only encrypted HTTPS traffic. |
| A company HTTPS-inspecting proxy on the work Mac | Same as the server, plus the access token, so it could delete or overwrite blobs. Still can't read them. |
| Someone with only the access token | Can upload junk or delete blobs; still can't read anything. |
| Software on a device where the extension runs (e.g. work-Mac monitoring) | Everything shown in that browser. Encryption can't help here. |

Crypto: PBKDF2-SHA256 (600,000 iterations, per-server random salt) → AES-256-GCM with a fresh random IV per upload. Each blob is bound to its device ID, so the server can't swap blobs between devices. The browser also rejects a blob older than one it has already seen, so the server can't replay stale data. The derived key is stored as a non-exportable `CryptoKey` in IndexedDB; the passphrase itself is never stored.

Only open `http(s)` tabs are synced. Incognito tabs, history, page contents and cookies are never touched. Syncing is read-only: it never opens or closes tabs on its own.

## 1. Prepare Tailscale (admin console, once)

The NAS doesn't need Tailscale installed: a Tailscale container next to the server handles it. In the [Tailscale admin console](https://login.tailscale.com/admin):

1. **DNS** page: under *HTTPS Certificates*, click **Enable HTTPS**.
2. **Access controls** page: make sure the policy lets devices use Funnel. Newer tailnets have this by default; if not, add:
   ```json
   "nodeAttrs": [{ "target": ["autogroup:member"], "attr": ["funnel"] }]
   ```
3. **Settings → Keys**: **Generate auth key**, leave *Reusable* off, and copy the key (`tskey-auth-…`).

Then generate the server's access token on your Mac and keep it for later:

```bash
openssl rand -hex 32
```

## 2. Run it on the UGREEN NAS (from the web UI, no SSH)

Written for the UGREEN DXP4800 Pro (UGOS Pro, Intel x86-64). Menu names may differ slightly between UGOS versions.

1. Install the **Docker** app from the UGOS App Center if it isn't already.
2. In **Files**, create a folder, e.g. `docker/ferry`, and upload these two files from this repo's `server/` folder:
   - `server.ts`
   - `serve.json`
3. In the **Docker** app, go to **Project → Create**. Name it `ferry`, choose the `docker/ferry` folder as its path, and paste in the contents of `server/docker-compose.yml`.
4. In the pasted text, replace:
   - `PASTE_TAILSCALE_AUTH_KEY` with the auth key from step 1.
   - `PASTE_SYNC_TOKEN` with the token you generated.
5. Deploy the project. Two containers start: `ferry-tailscale` and `ferry`.
6. Back in the Tailscale admin console's **Machines** page, a machine called `ferry` appears. Open its **⋯** menu, choose **Disable key expiry** (otherwise it drops off after 180 days), and note its full name, e.g. `ferry.tail1234.ts.net`.
7. From any network (your phone on cellular works), open `https://ferry.tail1234.ts.net/api/health`. It should show `{"ok":true}`; the first request can take a minute while the HTTPS certificate is issued. Every other path needs the access token.

The server container has no ports on the NAS or your LAN; the only way in is through Funnel. The compose file stores the access token in plain text in that NAS folder; that's acceptable, since the token can't decrypt anything. The auth key only works once, so it's harmless after the first start.

**Turning it off:** stop the project in the Docker app. **Updating:** upload the new `server.ts` and restart the project.

## 3. Install the extension in Helium (on each Mac)

1. Copy the `extension/` folder to a permanent place on the Mac (e.g. `~/Applications/ferry-extension`). Helium ties the extension's identity and settings to that folder path: moving it later makes it a new device and leaves the old one on the server (remove it from the popup with **Remove**).
2. Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked**, and pick the `extension/` folder.
3. The settings page opens. Fill in:
   - **Server URL**: `https://ferry.<your-tailnet>.ts.net`.
   - **Access token**: the token you generated in step 1.
   - **Encryption passphrase**: on the first Mac, click **Generate** and save it in your password manager. On the second Mac, paste the same one.
   - **Device name**, e.g. *Work MacBook*.
   - **Share this device's tabs**: untick on a device that should only *view* others (e.g. if you don't want personal tabs leaving your personal Mac, untick it there).
4. Click **Save and connect** and allow access to your server when Helium asks.

Click the extension's toolbar icon to see and open your other devices' tabs.

If your work Mac blocks Developer mode, unpacked extensions can't be installed there. You'd need to check with IT.

## Passphrase

The passphrase is the only thing protecting the data, and anyone holding the encrypted blobs can try guesses offline. Use a generated one (~125 bits). If you lose it, click **Forget this device** on every Mac and set a new one.

## Releases

Bump `version` in `extension/manifest.json`, commit, then tag and push:

```bash
git tag v0.1.0 && git push origin v0.1.0
```

GitHub Actions runs the tests and attaches `ferry-extension-v0.1.0.zip` to a GitHub Release. That zip is what you upload to the Chrome Web Store.

## Development

```bash
cd server && bun test      # server + crypto tests (uses extension/crypto.js)
cd server && SYNC_TOKEN=$(openssl rand -hex 32) bun server.ts   # local server on :8787
```

For local testing, the extension accepts `http://localhost:8787` as the server URL.
