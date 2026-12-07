import { hydrateIcons, icon } from "./icons.js";
import { base64ToBytes, decryptSnapshot, deriveKey, generatePassphrase } from "./crypto.js";
import {
  clearKey, deleteDevice, deleteOwnBlob, fetchDevices, fetchSalt, getConfig, isConfigured, loadKey, saveKey, setConfig,
} from "./lib.js";

const $ = (id) => document.getElementById(id);
const status = (msg, kind = "") => {
  $("status").textContent = msg;
  $("status").className = kind;
};

async function init() {
  const cfg = await getConfig();
  $("serverUrl").value = cfg.serverUrl;
  $("token").value = cfg.token;
  $("deviceName").value = cfg.deviceName;
  $("upload").checked = cfg.upload;
  const key = await loadKey();
  $("passphrase").required = !key;
  if (!key) $("passphrase").placeholder = "Required";
  const { lastError } = await chrome.storage.local.get("lastError");
  if (lastError) status(`Last sync error: ${lastError}`, "error");
}

function setRevealed(visible) {
  $("passphrase").type = visible ? "text" : "password";
  const label = visible ? "Hide passphrase" : "Show passphrase";
  $("reveal").title = label;
  $("reveal").ariaLabel = label;
  $("reveal").replaceChildren(icon(visible ? "eyeOff" : "eye"));
}

$("generate").addEventListener("click", () => {
  $("passphrase").value = generatePassphrase();
  setRevealed(true);
});

$("reveal").addEventListener("click", () => setRevealed($("passphrase").type === "password"));

$("form").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  let origin;
  try {
    const u = new URL($("serverUrl").value.trim());
    const local = ["localhost", "127.0.0.1"].includes(u.hostname);
    if (u.protocol !== "https:" && !local) throw new Error("Server URL must use https://");
    origin = `${u.protocol}//${u.hostname}/*`;
  } catch (e) {
    return status(e.message, "error");
  }

  // Must be the first await so it still counts as a user gesture.
  const granted = await chrome.permissions.request({ origins: [origin] });
  if (!granted) return status("Permission to reach the server was declined.", "error");

  $("save").disabled = true;
  try {
    const old = await getConfig();
    const cfg = {
      ...old,
      serverUrl: $("serverUrl").value.trim(),
      token: $("token").value.trim(),
      deviceName: $("deviceName").value.trim() || "Unnamed device",
      upload: $("upload").checked,
    };

    status("Contacting server…");
    const salt = await fetchSalt(cfg);

    const passphrase = $("passphrase").value;
    let key = await loadKey();
    if (passphrase) {
      status("Deriving key (takes a second)…");
      key = await deriveKey(passphrase, salt);
    } else if (!key || cfg.serverUrl !== old.serverUrl) {
      throw new Error("Enter the encryption passphrase.");
    }

    // If other devices exist, make sure this passphrase can read them.
    const others = (await fetchDevices(cfg)).filter((d) => d.id !== cfg.deviceId);
    if (others.length) {
      const results = await Promise.allSettled(
        others.map((d) => decryptSnapshot(key, d.id, base64ToBytes(d.blob))),
      );
      const unreadable = others.filter((_, i) => results[i].status === "rejected");
      if (unreadable.length === others.length) {
        const ok = confirm(
          `This passphrase cannot decrypt any of the ${others.length} other device(s) on the server.\n\n` +
          "If you mistyped it, click Cancel and check it.\n\n" +
          "If you are starting over with a new passphrase (or these are old leftovers), click OK to delete " +
          "them from the server. Set the new passphrase on your other devices too.",
        );
        if (!ok) throw new Error("Passphrase does not match your other devices.");
        for (const d of unreadable) await deleteDevice(cfg, d.id);
      }
    }

    await saveKey(key);
    await setConfig({ ...cfg, lastFingerprint: null });
    if (!cfg.upload && old.upload) await deleteOwnBlob(cfg).catch(() => {});
    $("passphrase").value = "";
    setRevealed(false);
    $("passphrase").required = false;
    $("passphrase").placeholder = "Leave blank to keep the current one";

    const r = await chrome.runtime.sendMessage({ type: "sync-now" });
    if (r?.error) throw new Error(r.error);
    status(cfg.upload ? "Connected. This device's tabs are syncing." : "Connected (view only).", "ok");
  } catch (e) {
    status(e.message, "error");
  } finally {
    $("save").disabled = false;
  }
});

$("reset").addEventListener("click", async () => {
  if (!confirm("Remove this device's tabs from the server and forget the key here?")) return;
  const cfg = await getConfig();
  try {
    if (isConfigured(cfg)) await deleteOwnBlob(cfg);
  } catch (e) {
    status(`Could not delete from server: ${e.message}`, "error");
  }
  await clearKey();
  await setConfig({ lastFingerprint: null, seen: {} });
  $("passphrase").required = true;
  $("passphrase").placeholder = "Required";
  status("Key forgotten on this device.", "ok");
});

hydrateIcons();
init();
