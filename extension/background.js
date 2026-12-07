// Service worker: uploads this device's encrypted tabs when they change.
// MV3 workers are killed when idle, so no state lives in globals except a
// short debounce timer; a periodic alarm is the safety net.

import { uploadNow } from "./lib.js";

const DEBOUNCE_MS = 4000;
let timer = null;

function schedule() {
  clearTimeout(timer);
  timer = setTimeout(run, DEBOUNCE_MS);
}

async function run(opts) {
  try {
    const r = await uploadNow(opts);
    await chrome.storage.local.set({ lastError: null });
    return r;
  } catch (e) {
    await chrome.storage.local.set({ lastError: `${new Date().toLocaleString()}: ${e.message}` });
    return { error: e.message };
  }
}

chrome.tabs.onCreated.addListener(schedule);
chrome.tabs.onRemoved.addListener(schedule);
chrome.tabs.onMoved.addListener(schedule);
chrome.tabs.onAttached.addListener(schedule);
chrome.tabs.onDetached.addListener(schedule);
chrome.tabs.onUpdated.addListener((_id, info) => {
  if (info.url || info.title || info.pinned !== undefined || info.status === "complete") schedule();
});

chrome.alarms.create("periodic", { periodInMinutes: 5 });
chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === "periodic") run();
});

chrome.runtime.onStartup.addListener(() => run());
chrome.runtime.onInstalled.addListener((d) => {
  if (d.reason === "install") chrome.runtime.openOptionsPage();
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === "sync-now") {
    run({ force: true }).then(sendResponse);
    return true; // async response
  }
});
