# Toot

<img src="extension/icons/icon-128.png" alt="" width="96">

End-to-end encrypted sync of open tabs between Chromium browsers (Helium, Chrome, …), stored on your own server.

- **`extension/`**: a browser extension. It encrypts this browser's open tabs with your passphrase, uploads them, and shows your other devices' tabs in its toolbar popup.
- **`server/`**: a small Bun + SQLite server for your NAS. It stores one encrypted blob per device and cannot read any of them.

## What is protected

| Who | Can see |
|---|---|
| The server, the NAS, its backups, anyone who breaks into it | Number of devices, when each one syncs, blob sizes (rounded to 4 KiB). **No URLs, titles or device names.** |
| Someone on the network | Only encrypted HTTPS traffic. |
| Cloudflare (HTTPS ends at its edge), or a company HTTPS-inspecting proxy on the work Mac | Same as the server, plus the access token, so it could delete or overwrite blobs. Still can't read them. |
| Someone with only the access token | Can upload junk or delete blobs; still can't read anything. |
| Software on a device where the extension runs (e.g. work-Mac monitoring) | Everything shown in that browser. Encryption can't help here. |

Crypto: PBKDF2-SHA256 (600,000 iterations, per-server random salt) → AES-256-GCM with a fresh random IV per upload. Each blob is bound to its device ID, so the server can't swap blobs between devices. The browser also rejects a blob older than one it has already seen, so the server can't replay stale data. The derived key is stored as a non-exportable `CryptoKey` in IndexedDB; the passphrase itself is never stored.

Only open `http(s)` tabs are synced. Incognito tabs, history, page contents and cookies are never touched. Syncing is read-only: it never opens or closes tabs on its own.

## 1. Prepare Cloudflare (dashboard, once)

You need a domain on Cloudflare. One you already use for something else (e.g. Jellyfin) is fine: Toot just gets its own subdomain, like `toot.yourdomain.com`, and nothing about the existing setup changes.

1. In the [Cloudflare dashboard](https://dash.cloudflare.com), open **Zero Trust → Networks → Tunnels** and click **Create a tunnel**.
2. Choose **Cloudflared**, name it `toot`, and save.
3. On the install screen, pick **Docker**. The command shown contains a long token after `--token`; copy just that token. You don't run the command.
4. Click **Next** to add a public hostname (called *Published application routes* in newer dashboards):
   - **Subdomain**: `toot`; **Domain**: your domain.
   - **Service**: type `HTTP`, URL `toot:8787`.
5. Save the tunnel. It shows as *Inactive* until the NAS side is running.

Don't put a Cloudflare Access login in front of this hostname: the extension can't fill in a login page. The access token already guards it. If you turned on **Bot Fight Mode** or *I'm Under Attack* for the domain and syncing fails with a challenge page, add a WAF skip rule for the `toot` hostname.

Then generate the server's access token on your Mac and keep it for later:

```bash
openssl rand -hex 32
```

## 2. Run it on the UGREEN NAS (from the web UI, no SSH)

Written for the UGREEN DXP4800 Pro (UGOS Pro, Intel x86-64). Menu names may differ slightly between UGOS versions.

1. Install the **Docker** app from the UGOS App Center if it isn't already.
2. In **Files**, create a folder, e.g. `docker/toot`, and upload `server.ts` from this repo's `server/` folder.
3. In the **Docker** app, go to **Project → Create**. Name it `toot`, choose the `docker/toot` folder as its path, and paste in the contents of `server/docker-compose.yml`.
4. In the pasted text, replace:
   - `PASTE_SYNC_TOKEN` with the token you generated.
   - `PASTE_CLOUDFLARE_TUNNEL_TOKEN` with the tunnel token from step 1.
5. Deploy the project. Two containers start: `toot` and `toot-cloudflared`. Back in Cloudflare, the tunnel turns *Healthy*.
6. From any network (your phone on cellular works), open `https://toot.yourdomain.com/api/health`. It should show `{"ok":true}`. Every other path needs the access token.

The server container publishes no ports on the NAS or your LAN, and no router ports are opened; the only way in is through the tunnel. The compose file stores both tokens in plain text in that NAS folder. That's acceptable: the access token can't decrypt anything, and the tunnel token only lets someone run a copy of this tunnel (you can rotate it in the dashboard).

**Turning it off:** stop the project in the Docker app. **Updating:** upload the new `server.ts` and restart the project.

## 3. Install the extension in Helium (on each Mac)

1. Copy the `extension/` folder to a permanent place on the Mac (e.g. `~/Applications/toot-extension`). Helium ties the extension's identity and settings to that folder path: moving it later makes it a new device and leaves the old one on the server (remove it from the popup with **Remove**).
2. Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked**, and pick the `extension/` folder.
3. The settings page opens. Fill in:
   - **Server URL**: `https://toot.yourdomain.com`.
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

GitHub Actions runs the tests and attaches `toot-extension-v0.1.0.zip` to a GitHub Release. That zip is what you upload to the Chrome Web Store.

## Development

```bash
cd server && bun test      # server + crypto tests (uses extension/crypto.js)
cd server && SYNC_TOKEN=$(openssl rand -hex 32) bun server.ts   # local server on :8787
```

For local testing, the extension accepts `http://localhost:8787` as the server URL.
