// Только обновление самого расширения: новая версия в папке подхватывается сама. В сеть не ходит.
const FILES = chrome.runtime.getManifest().content_scripts[0].js;

// Идёт ли сейчас жест или открыто окошко: тогда перезагрузку отложим
async function busy() {
  if ((await chrome.runtime.getContexts({ contextTypes: ["POPUP"] })).length) return true;
  const tabs = await chrome.tabs.query({ active: true });
  const said = await Promise.all(tabs.map((t) => chrome.tabs.sendMessage(t.id, "busy", { frameId: 0 }).catch(() => false)));
  return said.includes(true);
}

async function fresh() {
  try {
    const mine = chrome.runtime.getManifest();
    if (mine.update_url) return;
    if (!(await chrome.alarms.get("fresh"))) await chrome.alarms.create("fresh", { periodInMinutes: 1 });
    const disk = await (await fetch(chrome.runtime.getURL("manifest.json"), { cache: "no-store" })).json();
    if (disk?.version && disk.version !== mine.version && !(await busy())) chrome.runtime.reload();
  } catch {}
}

// После установки, обновления или включения в открытых вкладках нашего скрипта нет или он старый.
// storage.session при этом пустеет, а при обычном пробуждении фона — нет. Лишний запуск page.js заметит сам.
async function wake() {
  if ((await chrome.storage.session.get("woke")).woke) return;
  await chrome.storage.session.set({ woke: true });
  for (const t of await chrome.tabs.query({ url: ["http://*/*", "https://*/*"], discarded: false }))
    chrome.scripting.executeScript({ target: { tabId: t.id }, files: FILES, injectImmediately: true }).catch(() => {});
}

chrome.alarms.onAlarm.addListener(fresh);
void wake();
void fresh();
