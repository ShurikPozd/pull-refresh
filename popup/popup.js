const $ = (id) => document.getElementById(id);
const read = async () => (await chrome.storage.local.get("off")).off || [];
let host = "";

// Расширение из папки: новую версию берёт фон, раз в минуту. Здесь то же, когда закрывают окошко: версии до 0.3.1
// без фона, а это окошко они читают с диска уже новое, и другого пути обновиться у них нет.
let stale = false;
async function check() {
  const mine = chrome.runtime.getManifest();
  if (mine.update_url) return;
  const disk = await (await fetch(chrome.runtime.getURL("manifest.json"), { cache: "no-store" })).json();
  stale = !!disk.version && disk.version !== mine.version;
}
addEventListener("pagehide", () => stale && chrome.runtime.reload());

$("on").onchange = async () => {
  const off = (await read()).filter((h) => h !== host);
  if (!$("on").checked) off.push(host);
  await chrome.storage.local.set({ off });
};

(async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true }).catch(() => []);
  try {
    const u = new URL(tab.url);
    if (/^https?:$/.test(u.protocol) && u.hostname !== "chromewebstore.google.com") host = u.hostname;
  } catch {}
  $("on").checked = !(await read()).includes(host);
  $("host").textContent = host;
  const mac = /^Mac/.test(navigator.platform);
  $("site").hidden = !host || !mac;
  $("none").hidden = !$("site").hidden;
  $("none").textContent = mac ? "Эта вкладка не с сайта, здесь жест не работает." : "Жест работает только на Mac с тачпадом. Здесь расширение выключено.";
  await check().catch(() => {});
})();
