import { hydrateIcons, icon } from "./icons.js";
import { deleteDevice, getConfig, isConfigured, isSyncableUrl, loadKey, loadOtherDevices } from "./lib.js";

const content = document.getElementById("content");
const search = document.getElementById("search");
const refreshBtn = document.getElementById("refresh");
let devices = [];

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  Object.assign(node, props);
  for (const c of children) if (c != null) node.append(c);
  return node;
}

function ago(ts) {
  const s = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (s < 60) return "Just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(ts).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function host(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

function favicon(url) {
  const u = new URL(chrome.runtime.getURL("/_favicon/"));
  u.searchParams.set("pageUrl", url);
  u.searchParams.set("size", "32");
  return u.toString();
}

function openTabs(urls, ev) {
  const safe = urls.filter(isSyncableUrl);
  safe.forEach((url, i) => chrome.tabs.create({ url, active: i === 0 && !(ev?.metaKey || ev?.ctrlKey) }));
}

/** Centered empty/error state: icon, title, optional detail and action. */
function state(iconName, title, detail, action) {
  const box = el("div", { className: "state" },
    el("div", { className: "state-icon" }, icon(iconName, 20)),
    el("p", { className: "state-title", textContent: title }),
    detail ? el("p", { className: "state-detail", textContent: detail }) : null,
    action ? el("button", { className: "btn", textContent: action.label, onclick: action.onClick }) : null);
  content.replaceChildren(box);
}

const openSettings = { label: "Open settings", onClick: () => chrome.runtime.openOptionsPage() };

function removeButton(d, label) {
  const btn = el("button", {
    className: "icon-btn subtle", title: "Remove from server", ariaLabel: `Remove ${label}`,
    onclick: async () => {
      if (!confirm(`Remove "${label}" from the server?\n\nIf that device is still set up, it will reappear the next time its tabs change.`)) return;
      try {
        await deleteDevice(await getConfig(), d.id);
        devices = devices.filter((x) => x.id !== d.id);
        render();
      } catch (e) {
        alert(`Could not remove: ${e.message}`);
      }
    },
  });
  btn.append(icon("trash", 15));
  return btn;
}

function deviceHeader(name, meta, d) {
  return el("div", { className: "device-head" },
    el("div", { className: "device-icon" }, icon("laptop", 16)),
    el("div", { className: "device-text" },
      el("div", { className: "device-name", textContent: name }),
      el("div", { className: "device-meta", textContent: meta })),
    removeButton(d, name));
}

function tabRow(t) {
  const a = el("a", {
    className: "tab", href: t.url, title: t.url,
    onclick: (e) => { e.preventDefault(); openTabs([t.url], e); },
  },
  el("img", { className: "favicon", src: favicon(t.url), alt: "", width: 16, height: 16 }),
  el("span", { className: "tab-title", textContent: t.title || host(t.url) || t.url }),
  t.pinned ? el("span", { className: "tab-pin", title: "Pinned" }, icon("pin", 12)) : null,
  el("span", { className: "tab-host", textContent: host(t.url) }));
  return el("li", {}, a);
}

function render() {
  const q = search.value.trim().toLowerCase();
  if (!devices.length) {
    return state("devices", "No other devices yet", "Set up Ferry on your other computer and its tabs will appear here.");
  }
  const sections = [];
  for (const d of devices) {
    if (d.error) {
      const label = `Device ${d.id.slice(0, 6)}`;
      sections.push(el("section", { className: "device" },
        deviceHeader(label, "Can't be read", d),
        el("p", { className: "device-error", textContent: d.error })));
      continue;
    }
    const s = d.snapshot;
    const windows = s.windows
      .map((w) => w.tabs.filter((t) => !q || t.title.toLowerCase().includes(q) || t.url.toLowerCase().includes(q)))
      .filter((tabs) => tabs.length);
    if (q && !windows.length) continue;
    const total = windows.reduce((n, w) => n + w.length, 0);

    const section = el("section", { className: "device" },
      deviceHeader(s.deviceName, `${total} ${total === 1 ? "tab" : "tabs"} · ${ago(s.createdAt)}`, d));

    windows.forEach((tabs, i) => {
      if (windows.length > 1) {
        section.append(el("div", { className: "window-head" },
          el("span", { textContent: `Window ${i + 1}` }),
          el("button", { className: "text-btn", textContent: "Open all", onclick: (e) => openTabs(tabs.map((t) => t.url), e) })));
      }
      section.append(el("ul", { className: "tabs" }, ...tabs.map(tabRow)));
    });
    sections.push(section);
  }
  if (!sections.length) return state("search", "No matching tabs");
  content.replaceChildren(...sections);
}

async function load() {
  const cfg = await getConfig();
  if (!isConfigured(cfg) || !(await loadKey())) {
    return state("key", "Not set up yet", "Connect to your server and set your passphrase.", openSettings);
  }
  try {
    devices = await loadOtherDevices();
    render();
  } catch (e) {
    state("cloudOff", "Can't reach your server", e.message, openSettings);
  }
}

hydrateIcons();
document.getElementById("settings").onclick = () => chrome.runtime.openOptionsPage();
refreshBtn.onclick = async () => {
  refreshBtn.classList.add("spinning");
  refreshBtn.disabled = true;
  try {
    await chrome.runtime.sendMessage({ type: "sync-now" });
    await load();
  } finally {
    refreshBtn.classList.remove("spinning");
    refreshBtn.disabled = false;
  }
};
search.addEventListener("input", render);
load();
