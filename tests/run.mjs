// Сквозная проверка в настоящем Chrome без окна: node tests/run.mjs. В сеть не ходит.
// Снимки: PULL_OUT=папка. Одна часть: PULL_PART=1…10.
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { launch, sleep } from "./cdp.mjs";
import * as T from "./traces.mjs";

// Части независимы и идут одновременно, у каждой свой Chrome и свой сервер
if (!process.env.PULL_PART) {
  const res = await Promise.all([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => new Promise((r) => {
    const c = spawn(process.execPath, [fileURLToPath(import.meta.url)], { env: { ...process.env, PULL_PART: String(n) } });
    let out = "";
    for (const st of [c.stdout, c.stderr]) st.on("data", (d) => (out += d));
    c.on("exit", (code) => (console.log(out.trim()), r(code)));
  })));
  process.exit(res.some(Boolean) ? 1 : 0);
}
const PART = +process.env.PULL_PART;
const SRC = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = process.env.PULL_OUT;
if (OUT) mkdirSync(OUT, { recursive: true });

// страница считает свои загрузки и всё, что на ней изменилось
const page = (body, head = "") => `<!DOCTYPE html><html lang="ru"><head><meta charset="utf-8"><title>Стенд</title><script>sessionStorage.n=+(sessionStorage.n||0)+1;window.muts=0;window.wheels='';addEventListener('wheel',e=>wheels+=Math.round(e.timeStamp)+':'+e.deltaY+' ',{passive:true});addEventListener('load',()=>setTimeout(()=>new MutationObserver(m=>muts+=m.length).observe(document,{subtree:true,childList:true,attributes:true}),100))</script>${head}<style>body{margin:0;font:18px/1.6 system-ui;background:#f4f1ea;color:#222}main{max-width:820px;margin:0 auto;padding:40px}.tall{height:6000px}</style></head><body><main>${body}</main></body></html>`;
const TALL = `<h1>Заголовок страницы</h1><p>Обычный текст, который можно читать и прокручивать.</p><div class="tall"></div>`;
const LIST = (n) => Array.from({ length: n }, (_, i) => `<p>Строка ${i}</p>`).join("");
const VIDEO = (o) => `<canvas id="c" width="64" height="36" hidden></canvas><video id="v" ${o} style="width:100%;height:500px;background:#000;display:block"></video><script>setInterval(()=>c.getContext('2d').fillRect(0,0,Math.random()*60,30),50);c.getContext('2d');v.srcObject=c.captureStream(20);v.play()</script>`;
const F = () => `http://b.test:${PORT}`; // чужой сайт во фрейме
const PAGES = {
  "/plain": () => page(TALL),
  "/short": () => page("<h1>Короткая страница</h1><p>Прокручивать нечего.</p>"),
  "/form": () => page(`<input id="t"><input id="s" type="search"><input id="y" name="search_query"><div role="search"><input id="q"></div><textarea id="a">уже было</textarea><div id="ce" contenteditable style="border:1px solid"></div><input id="cb" type="checkbox">${TALL}`),
  "/video": () => page(VIDEO("muted") + TALL),
  "/loop": () => page(VIDEO("muted loop") + TALL),
  "/sound": () => page(`<audio id="v"></audio><script>const x=new AudioContext(),d=x.createMediaStreamDestination(),o=x.createOscillator();o.connect(d);o.start();v.srcObject=d.stream;v.play()</script>${TALL}`),
  "/dialog": () => page(`<dialog id="d">Окно</dialog><script>d.showModal()</script>${TALL}`),
  "/aria": () => page(`<div role="dialog" aria-modal="true" style="position:fixed;left:300px;top:100px;width:200px;height:100px;background:#fff">Окно</div>${TALL}`),
  "/ariahidden": () => page(`<div role="dialog" aria-modal="true" style="position:fixed;left:300px;top:100px;width:200px;height:100px;opacity:0">Окно</div>${TALL}`),
  "/popover": () => page(`<div popover id="d">Меню</div><script>d.showPopover()</script>${TALL}`),
  "/overlay": () => page(`<div style="position:fixed;inset:0;background:rgb(0 0 0/.5)">Просмотр</div>${TALL}`),
  "/header": () => page(`<div style="position:fixed;left:0;right:0;top:0;height:300px;background:#fff">Шапка</div>${TALL}`),
  "/locked": () => page(TALL, "<style>body{overflow:hidden}</style>"),
  "/inner": () => page(`<div id="i" style="height:400px;overflow:auto;background:#fff">${LIST(60)}</div>${TALL}`),
  "/app": () => page(`<div style="position:absolute;inset:0;display:grid;grid-template-rows:80px 1fr"><b>Шапка</b><div id="i" style="overflow:auto">${LIST(90)}</div></div>`),
  "/chat": () => page(`<div id="i" style="height:400px;overflow:auto;display:flex;flex-direction:column-reverse;background:#fff"><div>${LIST(60)}</div></div>${TALL}`),
  "/map": () => page(`<div id="m" style="height:400px;background:#cde">Карта</div><script>m.addEventListener('wheel',e=>e.preventDefault(),{passive:false})</script>${TALL}`),
  "/late": () => page(`${TALL}<script>addEventListener('wheel',e=>e.preventDefault(),{passive:false})</script>`),
  "/frame": () => page(`<iframe id="f" src="${F()}/short" style="width:300px;height:150px"></iframe>${TALL}`),
  "/player": () => page(`<iframe allowfullscreen src="${F()}/short" style="width:800px;height:450px"></iframe>${TALL}`),
  "/leave": () => page(`${TALL}<script>addEventListener('beforeunload',e=>e.preventDefault())</script>`),
  "/red": () => page(`<button style="background:#e4002b;color:#fff;border:0;padding:12px 24px">Купить</button><p><a href="#">Ссылка</a></p>${TALL}`, "<style>body{background:#fff!important}</style>"),
  "/green": () => page(`<p><a href="#" style="color:#5fd38d">Ссылка</a></p>${TALL}`, "<style>body{background:#14181a!important;color:#eee!important}</style>"),
  "/hostile": () => page(TALL, "<style>div{display:none!important;opacity:0!important;transform:scale(.1)!important}*{filter:invert(1)}</style>"),
};
const server = createServer((q, s) => {
  const p = PAGES[new URL(q.url, "http://x").pathname];
  if (!p) return s.writeHead(404, { "content-type": "text/html" }).end("нет");
  s.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" }).end(p());
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const PORT = server.address().port;

// копия: проверка обновления меняет версию
const EXT = mkdtempSync(join(tmpdir(), "pull-ext-"));
for (const f of ["manifest.json", "background.js", "core.js", "page.js", "popup", "icons"]) cpSync(join(SRC, f), join(EXT, f), { recursive: true });
const manifest = (o) => writeFileSync(join(EXT, "manifest.json"), JSON.stringify({ ...JSON.parse(readFileSync(join(SRC, "manifest.json"), "utf8")), ...o }));
manifest({});
// У событий тачпада на Mac wheelDelta = −3·delta (так его считает Chrome), а CDP всегда ставит ±120, как у мыши.
// Поэтому в копии берём его из сдвига, остальное в странице настоящее.
const code = readFileSync(join(EXT, "page.js"), "utf8");
if (code.split("e.wheelDeltaY").length !== 2) throw new Error("в page.js изменилось чтение wheelDeltaY");
// Пальцев на тачпаде у CDP тоже нет: каждое событие — отдельный жест. Когда их убрали, говорит play. Настоящий scrollend — в части 10.
const END = 'area.addEventListener("scrollend"';
if (code.split(END).length !== 2) throw new Error("в page.js изменилось ожидание scrollend");
writeFileSync(join(EXT, "page.js"), code.replace("e.wheelDeltaY", "-3 * e.deltaY").replace(END, PART === 10 ? END : 'addEventListener("pull-end"'));
if (PART === 10) {
  // у жеста из CDP нет ни остановки, ни 100 мс ожидания в конце
  const core = readFileSync(join(EXT, "core.js"), "utf8");
  if (!/const SURE = 350;/.test(core) || !/const REST = 80;/.test(core)) throw new Error("в core.js изменились сроки");
  if (process.env.PULL_REAL !== "keep") writeFileSync(join(EXT, "core.js"), core.replace("const SURE = 350;", "const SURE = 0;").replace("const REST = 80;", "const REST = 5;"));
}

// раз в минуту долго, в копии чаще
{
  const bg = readFileSync(join(EXT, "background.js"), "utf8");
  if (!bg.includes("periodInMinutes: 1 ")) throw new Error("в background.js изменился срок проверки");
  writeFileSync(join(EXT, "background.js"), bg.replace("periodInMinutes: 1 ", "periodInMinutes: 0.05 "));
}

const b = await launch();
let failed = 0;
const ok = (name, cond, extra = "") => {
  if (!cond) failed++;
  console.log(`${cond ? "ok  " : "FAIL"} ${name}${cond ? "" : " " + JSON.stringify(extra)}`);
};
const targets = new Map();
const worlds = new Map();
const errors = [];
const dialogs = [];
let leave = false; // что отвечать на «Покинуть страницу?»
b.on((m) => {
  if (m.method === "Target.attachedToTarget") {
    targets.set(m.params.sessionId, m.params.targetInfo);
    b.send("Runtime.enable", {}, m.params.sessionId).catch(() => {});
    b.send("Page.enable", {}, m.params.sessionId).catch(() => {});
  } else if (m.method === "Target.detachedFromTarget") targets.delete(m.params.sessionId);
  else if (m.method === "Runtime.executionContextCreated" && m.params.context.name === "Обновить жестом") worlds.set(m.sessionId, m.params.context.id);
  else if (m.method === "Runtime.exceptionThrown") errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
  else if (m.method === "Page.javascriptDialogOpening") dialogs.push(m.params.type), b.send("Page.handleJavaScriptDialog", { accept: leave }, m.sessionId).catch(() => {});
});
const ev = async (sid, expression, contextId) => {
  const r = await b.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, ...(contextId ? { contextId } : {}) }, sid);
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
};
const until = async (fn, ms = 5000) => {
  for (const end = Date.now() + ms; ; ) {
    const v = await fn();
    if (v || Date.now() > end) return v;
    await sleep(30);
  }
};
const shot = async (sid, name, clip) => {
  if (!OUT) return;
  const { data } = await b.send("Page.captureScreenshot", { format: "png", ...(clip ? { clip } : {}) }, sid);
  writeFileSync(join(OUT, name + ".png"), Buffer.from(data, "base64"));
};

const MAC = { userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36", platform: "MacIntel" };
const X = 600, Y = 220;
async function open(path, { mac = true, wait = 1300, dark = false, host = "a.test" } = {}) {
  const { targetId } = await b.send("Target.createTarget", { url: "about:blank", newWindow: true, width: 1200, height: 900 });
  const { sessionId: sid } = await b.send("Target.attachToTarget", { targetId, flatten: true });
  await b.send("Page.enable", {}, sid);
  await b.send("Runtime.enable", {}, sid);
  if (mac) await b.send("Emulation.setUserAgentOverride", MAC, sid);
  await b.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: dark ? "dark" : "light" }] }, sid);
  await b.send("Page.navigate", { url: `http://${host}:${PORT}${path}` }, sid);
  await until(() => ev(sid, "location.host&&document.readyState==='complete'").catch(() => false));
  await b.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: X, y: Y }, sid);
  await sleep(wait);
  return { sid, loads: () => until(() => ev(sid, "+sessionStorage.n").catch(() => 0)), close: () => b.send("Target.closeTarget", { targetId }).catch(() => {}) };
}
// события идут по часам записи; время ставим сами, чтобы занятый компьютер не мешал
async function play(sid, events, { x = X, y = Y, side = 0, modifiers = 0, ack = true, lift = 400 } = {}) { // lift — через сколько после последнего события убрать пальцы; 0 — не убирать
  const t0 = performance.now();
  const wall = Date.now();
  let at = 0;
  const sent = [];
  for (const [dt, d] of events) {
    at += dt;
    while (performance.now() - t0 < at) await (at - (performance.now() - t0) > 17 ? sleep(1) : new Promise(setImmediate));
    sent.push(b.send("Input.dispatchMouseEvent", { type: "mouseWheel", x, y, deltaX: d * side, deltaY: -d, modifiers, timestamp: (wall + at) / 1000 }, sid).catch(() => {}));
  }
  const done = Promise.all(sent);
  if (lift) {
    await sleep(Math.max(1, at + lift - (performance.now() - t0)));
    await up(sid);
  }
  if (ack) await Promise.race([done, sleep(400)]); // круг живёт 0,25 с после последнего события: чтобы его застать, ответов не ждём
}
const up = (sid) => ev(sid, "dispatchEvent(new Event('pull-end')),1").catch(() => {});
const parse = (s) => s.split(" ").map((e) => e.split(":").map(Number));
const DRAG = parse(T.slowDragRight); // настоящая медленная протяжка, 1,6 с
const PULL = DRAG.slice(0, 80); // тянут медленно и останавливаются
const PART_WAY = [[0, 1], [8, 2], ...Array.from({ length: 46 }, () => [8, 4])]; // ведут, но до конца не довели
const HELD = 900; // столько после отпускания ждём обновления, мс
const areas = (sid) => ev(sid, "[...document.documentElement.children].filter(e=>e.localName==='div'&&e.style.width==='8px').length");
const HAND = T.pulls.map((x) => parse(x.replace(/@\d+/g, ""))); // как тянет человек: коротко и быстро
// то же, но пальцы не отпустили: ведут до самого быстрого места, тормозят и лежат
const hold = (e) => {
  const n = e.findLastIndex(([, d], i) => i && d > e[i - 1][1] * 1.1 && d > 40);
  const v = e[n][1];
  return [...e.slice(0, n + 1), [8, Math.round(v * 0.7)], [8, Math.round(v * 0.4)], [8, Math.round(v * 0.15)], [8, 1], [180, 1], [160, -1], [200, 1]];
};
const READ = parse(T.reading.replace(/@\d+/g, ""));
const ring = (sid) => ev(sid, `(()=>{const h=[...document.documentElement.children].find(e=>e.localName==='div'&&e.getAttribute('aria-hidden')&&e.style.width==='64px');if(!h)return null;const r=h.getBoundingClientRect(),c=getComputedStyle(h);return{x:r.left+r.width/2,y:Math.round(r.top),w:r.width,o:+c.opacity,top:h.checkVisibility({opacityProperty:true})}})()`);
const reloaded = async (p, was = 1) => until(async () => (await p.loads()) > was, HELD);
// одна страница, одна протяжка: обновилась ли
async function pull(path, { prep, ...o } = {}) {
  const p = await open(path, o);
  if (prep) await prep(p.sid);
  await play(p.sid, PULL, o);
  const r = !!(await reloaded(p));
  const seen = r ? null : await ring(p.sid);
  await p.close();
  return { r, seen };
}
const yes = async (name, path, o) => { const { r } = await pull(path, o); ok(name, r); };
const no = async (name, path, o) => { const { r, seen } = await pull(path, o); ok(name, !r && !seen, { r, seen }); };
const click = async (sid, x, y) => { for (const type of ["mousePressed", "mouseReleased"]) await b.send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 }, sid); await b.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: X, y: Y }, sid); };
const type = (id, text, blur = true) => async (sid) => {
  await ev(sid, `document.getElementById('${id}').focus()`);
  await b.send("Input.insertText", { text }, sid);
  if (blur) await ev(sid, "document.activeElement.blur()");
};

try {
  const ext = (await b.send("Extensions.loadUnpacked", { path: EXT })).id;
  let p, s, t;
  if (PART === 9) {
    // без режима разработчика перезапущенное расширение из папки остаётся выключенным
    const cx = await b.send("Target.createTarget", { url: "chrome://extensions" });
    const cs = (await b.send("Target.attachToTarget", { targetId: cx.targetId, flatten: true })).sessionId;
    await until(() => ev(cs, "!!chrome.developerPrivate").catch(() => false));
    await ev(cs, "chrome.developerPrivate.updateProfileConfiguration({inDeveloperMode:true}).then(()=>1)");
    await b.send("Target.closeTarget", { targetId: cx.targetId });
  }

  if (PART === 1) {
    console.log("— потянули");
    p = await open("/plain");
    ok("до жеста страница не изменилась", (await ev(p.sid, "muts")) === 0);
    await play(p.sid, PART_WAY, { ack: false, lift: 0 });
    s = await until(() => ring(p.sid), 200);
    await shot(p.sid, "half");
    ok("появился круг, сверху по центру", s && Math.abs(s.x - (await ev(p.sid, "document.documentElement.clientWidth")) / 2) < 1 && s.w === 64 && s.y > -40, s);
    await sleep(600);
    s = await ring(p.sid);
    await up(p.sid);
    await sleep(350);
    ok("не дотянули и отпустили: круг ждал и уехал, страница та же", s?.o > 0.3 && !(await ring(p.sid)) && (await p.loads()) === 1, s);
    await sleep(700);
    ok("не дотянули: круга нет, страница та же", !(await ring(p.sid)) && (await p.loads()) === 1, await ring(p.sid));
    await play(p.sid, PULL);
    ok("дотянули: обновилась", await reloaded(p));
    await sleep(1500);
    ok("и только один раз", (await p.loads()) === 2, await p.loads());
    await p.close();

    p = await open("/plain");
    await play(p.sid, PULL, { lift: 0 });
    await sleep(3000);
    s = await ring(p.sid);
    await shot(p.sid, "holding");
    ok("держат 3 секунды: круг полный, само не обновляет", (await p.loads()) === 1 && s?.o === 1, s);
    await up(p.sid);
    ok("отпустили: обновилась", await reloaded(p));
    await sleep(700);
    ok("один раз", (await p.loads()) === 2);
    await p.close();
    p = await open("/plain");
    await play(p.sid, DRAG.slice(0, 40), { lift: 0 });
    await sleep(1500);
    s = [(await ring(p.sid))?.o > 0.3, await p.loads()];
    await play(p.sid, DRAG.slice(40, 90));
    ok("остановились на полпути, круг ждёт, потянули дальше: обновилась", s.join() === "true,1" && (await reloaded(p)), s);
    await p.close();
    await yes("короткая страница без прокрутки", "/short");

    console.log("— отмена");
    p = await open("/plain");
    const total = (e) => e.reduce((n, [, d]) => n + d, 0);
    await play(p.sid, PULL, { lift: 0 });
    await sleep(1000);
    s = await ring(p.sid);
    await play(p.sid, Array.from({ length: 5 }, () => [8, -4]), { lift: 0 });
    await sleep(400);
    ok("дотянули, держали и повели наверх: круг уехал ещё до отпускания", s?.o === 1 && !(await ring(p.sid)), s);
    const more = Array.from({ length: 60 }, () => [8, -12]);
    await play(p.sid, more, { lift: 0 });
    await sleep(200);
    t = [await ev(p.sid, "scrollY"), 740 - total(PULL)];
    ok("ведут дальше: страница прокручивается за пальцами", Math.abs(t[0] - t[1]) <= 2, t);
    await up(p.sid);
    ok("отпустили: не обновилась, области не осталось", !(await reloaded(p)) && !(await areas(p.sid)));
    await ev(p.sid, "scrollTo(0,0)");
    await sleep(1100);
    await play(p.sid, PULL);
    ok("потянули снова: обновилась", await reloaded(p));
    await p.close();
    p = await open("/plain");
    await play(p.sid, [...PULL.slice(0, 33), [8, -2], [8, -4], [8, -6]], { lift: 0 });
    await sleep(250);
    ok("повели обратно: круга нет", !(await ring(p.sid)));
    await play(p.sid, PULL);
    ok("не отпустив, потянули снова: не считается", !(await reloaded(p)) && !(await areas(p.sid)), await p.loads());
    await sleep(700);
    let full = 0;
    for (let i = 25; i < 66 && !full; i += 5) {
      await ev(p.sid, "scrollTo(0,0)");
      await sleep(1000);
      await play(p.sid, [...PULL.slice(0, i), ...Array.from({ length: 5 }, () => [8, -6])], { lift: 100 });
      await sleep(500);
      if ((await p.loads()) > 1) full = i;
    }
    ok("обратно в последний миг: отменяется при любой длине до полного круга и сразу после", !full, full);
    await p.close();
  }

  if (PART === 7) {
    console.log("— настоящие жесты");
    const missed = [];
    for (const [i, e] of HAND.entries()) {
      p = await open("/plain");
      await play(p.sid, hold(e));
      if (!(await reloaded(p))) missed.push([i + 1, await ev(p.sid, "wheels")]);
      await p.close();
    }
    ok("восемь настоящих жестов, пальцы не отпустили: обновилась каждый раз", !missed.length, missed);

    let gone = 0;
    for (const e of HAND.slice(1)) {
      p = await open("/short");
      await play(p.sid, e.slice(-175), { lift: 20 });
      await sleep(900);
      if ((await p.loads()) > 1 || (await ring(p.sid))) gone++;
      await p.close();
    }
    ok("те же броски, но отпустили: ни разу, и круга не осталось", !gone, gone);
    const rec = (x) => [parse(x.replace(/ E\d+$/, "")), +/E(\d+)$/.exec(x)[1]];
    for (const [name, list, want] of [["держали и отпустили", T.kept, 2], ["увели обратно", T.undone, 1], ["бросили", T.thrown, 1]]) {
      t = [];
      for (const x of list) {
        const [e, lift] = rec(x);
        p = await open("/plain");
        await play(p.sid, e, { lift });
        await sleep(700);
        t.push(await p.loads(), await areas(p.sid));
        await p.close();
      }
      ok("запись с Mac, " + name, t.join() === [want, 0, want, 0, want, 0].join(), t);
    }
  }

  if (PART === 2) {
    console.log("— прокрутка и инерция");
    p = await open("/plain");
    const flicks = ["swipeUp", "swipeUpFast", "swipeDown", "swipeDownFast", "swipeLeft", "swipeRightFast"].map((n) => parse(T[n]));
    let max = 0;
    const flick = async (e) => { await play(p.sid, e, { lift: 20 }); if (await ring(p.sid)) max++; };
    await ev(p.sid, "scrollTo(0,5000)");
    for (let i = 0; i < 12; i++) await flick([[60 + i * 15, 1], ...flicks[i % 6].slice(1, 40)]);
    ok("12 быстрых бросков подряд, пока не упёрлись в верх", (await ev(p.sid, "scrollY")) === 0 && (await p.loads()) === 1, [await ev(p.sid, "scrollY"), await p.loads()]);
    for (let i = 0; i < 6; i++) {
      await ev(p.sid, `scrollTo(0,${[400, 60, 900, 5, 1500, 200][i]})`);
      await sleep(650);
      await flick(flicks[i]);
    }
    await sleep(400);
    ok("бросок к верху, пауза, снова: шесть раз с разных мест", (await p.loads()) === 1, await p.loads());
    await ev(p.sid, "scrollTo(0,300)");
    for (let i = 0; i < 12; i++) await flick(flicks[i % 6].slice(0, 24 + (i % 5) * 4));
    await sleep(400);
    ok("частые броски к верху и наверху, инерция обрывается", (await p.loads()) === 1, await p.loads());
    ok("после бросков кругов не осталось", !(await ring(p.sid)));
    ok("за всё это круг ни разу не показался", max === 0, max);
    await sleep(1000);
    await play(p.sid, hold(HAND[2]));
    ok("остановились, потянули и держат: обновилась", await reloaded(p));
    await p.close();

    p = await open("/plain");
    await ev(p.sid, "scrollTo(0,150)");
    await play(p.sid, PULL);
    await sleep(500);
    ok("одним движением доехали до верха и тянут дальше: нет", (await p.loads()) === 1 && (await ev(p.sid, "scrollY")) === 0);
    await p.close();

    p = await open("/plain");
    await play(p.sid, READ, { lift: 100 });
    await sleep(600);
    ok("25 с настоящего чтения с возвратами наверх: ни одного обновления", (await p.loads()) === 1, await p.loads());
    await p.close();

  }

  if (PART === 5) {
    console.log("— мышь, клавиши, вбок");
    const notch = (n, d, dt) => Array.from({ length: n }, () => [dt, d]);
    for (const [name, e] of [["щелчки по 40", notch(40, 40, 30)], ["щелчки по 100, как на Windows", notch(30, 100, 50)], ["запись мыши с Mac", parse(T.mac).map(([a, d]) => [a, d])]]) {
      p = await open("/plain");
      await play(p.sid, e);
      await sleep(400);
      ok("колесо мыши, " + name, (await p.loads()) === 1 && !(await ring(p.sid)));
      await p.close();
    }
    for (const [name, modifiers] of [["Alt", 1], ["Ctrl, он же щипок", 2], ["Cmd", 4], ["Shift", 8]]) await no("зажат " + name, "/plain", { modifiers });
    await no("тянут вбок", "/plain", { side: 0.8 });
    await no("на Windows расширение молчит", "/plain", { mac: false });
  }

  if (PART === 3) {
    console.log("— набранный текст");
    await no("набрано в поле", "/form", { prep: type("t", "привет") });
    await yes("набрали и стёрли", "/form", { prep: async (sid) => { await type("t", "п", false)(sid); await b.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 }, sid); await ev(sid, "document.activeElement.blur()"); } });
    await no("дописано в текст, который был", "/form", { prep: type("a", "ещё") });
    await no("набрано в редакторе", "/form", { prep: type("ce", "привет") });
    await no("поставлена галочка", "/form", { prep: async (sid) => { const [x, y] = await ev(sid, "(()=>{const r=cb.getBoundingClientRect();return[r.x+6,r.y+6]})()"); await click(sid, x, y); } });
    await yes("запрос в поиске уже отправлен", "/form", { prep: type("s", "котики") });
    await yes("то же в поле вроде YouTube", "/form", { prep: type("y", "котики") });
    await no("запрос ещё набирают", "/form", { prep: type("q", "котики", false) });
    await yes("поля пустые, курсор в поле", "/form", { prep: (sid) => ev(sid, "t.focus()") });

    console.log("— видео");
    await yes("идёт большое видео без звука", "/video");
    await yes("видео на паузе", "/video", { prep: (sid) => ev(sid, "v.pause()") });
    await yes("немая заставка по кругу", "/loop");
    await yes("играет звук", "/sound");
    await yes("сайт сообщил, что играет", "/plain", { prep: (sid) => ev(sid, "navigator.mediaSession.playbackState='playing';1") });
    await no("щёлкнули во фрейм", "/frame", { prep: async (sid) => { const [x, y] = await ev(sid, "(()=>{const r=f.getBoundingClientRect();return[r.x+50,r.y+50]})()"); await click(sid, x, y); } });
    await yes("большой чужой плеер, на странице уже щёлкали", "/player", { x: 600, y: 700, prep: (sid) => click(sid, 60, 700) });
  }

  if (PART === 4) {
    console.log("— окна");
    await no("открыто окно dialog", "/dialog");
    await no("окно с aria-modal в стороне от курсора", "/aria");
    await yes("спрятанное окно не мешает", "/ariahidden");
    await no("открыто меню", "/popover");
    await no("просмотр поверх страницы", "/overlay");
    await yes("над закреплённой шапкой", "/header");
    await no("прокрутка страницы заперта", "/locked");
  }

  if (PART === 8) {
    console.log("— внутренняя прокрутка");
    await no("внутренний список не в самом верху", "/inner", { prep: (sid) => ev(sid, "i.scrollTop=80") });
    await yes("внутренний список в самом верху", "/inner");
    await no("сайт прокручивает середину, курсор над ней", "/app");
    await no("то же, курсор над шапкой", "/app", { y: 30 });
    p = await open("/chat");
    await play(p.sid, PULL);
    ok("чат снизу вверх: прокручивается и не обновляется", (await ev(p.sid, "i.scrollTop")) < -100 && !(await reloaded(p)) && !(await ring(p.sid)), await ev(p.sid, "i.scrollTop"));
    await p.close();
    await no("карта сама берёт колесо", "/map");
    await no("сайт берёт колесо позже нас", "/late");
    p = await open("/plain");
    await b.send("Runtime.evaluate", { expression: "document.documentElement.requestFullscreen()", userGesture: true, awaitPromise: true }, p.sid);
    await sleep(300);
    await play(p.sid, PULL);
    ok("полный экран", (await ev(p.sid, "!!document.fullscreenElement")) && !(await reloaded(p)));
    await p.close();

  }

  if (PART === 6) {
    console.log("— сайт спрашивает «Покинуть страницу?»");
    p = await open("/leave");
    await click(p.sid, 60, 700);
    await play(p.sid, PULL);
    await until(() => dialogs.length, 2000);
    ok("остались: страница цела", dialogs.join() === "beforeunload" && (await p.loads()) === 1, dialogs);
    ok("круг убирается", await until(async () => !(await ring(p.sid)), 9500));
    leave = true;
    await p.close();

    console.log("— вид");
    for (const [name, dark, path] of [["light", false, "/plain"], ["dark", true, "/plain"], ["hostile", false, "/hostile"], ["red", false, "/red"], ["green", true, "/green"]]) {
      p = await open(path, { dark });
      await play(p.sid, PART_WAY, { ack: false, lift: 0 });
      await sleep(60);
      s = await until(() => ring(p.sid), 200);
      ok("круг виден: " + name, s?.o > 0.3 && s.w === 64, s);
      await shot(p.sid, "ring-" + name, { x: 400, y: 0, width: 400, height: 160, scale: 2 });
      await p.close();
    }

    console.log("— окошко");
    const popup = async (mac, scheme = "light") => {
      const helper = await b.send("Target.createTarget", { url: `chrome-extension://${ext}/popup/popup.html`, background: true });
      const hs = (await b.send("Target.attachToTarget", { targetId: helper.targetId, flatten: true })).sessionId;
      await sleep(200);
      await b.send("Target.activateTarget", { targetId: p.target }).catch(() => {});
      await ev(hs, "chrome.windows.getAll({populate:true}).then(w=>chrome.windows.update(w.find(x=>x.tabs.some(t=>/a\\.test/.test(t.url))).id,{focused:true})).then(w=>chrome.action.openPopup({windowId:w.id})).then(()=>1)");
      const box = await until(async () => (await b.send("Target.getTargets")).targetInfos.find((x) => x.type === "page" && x.url.endsWith("popup.html") && x.targetId !== helper.targetId));
      const q = (await b.send("Target.attachToTarget", { targetId: box.targetId, flatten: true })).sessionId;
      if (mac) await b.send("Emulation.setUserAgentOverride", MAC, q);
      await b.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: scheme }] }, q);
      await b.send("Page.reload", {}, q);
      await sleep(400);
      return { q, hs, close: async () => { for (const id of [box.targetId, helper.targetId]) await b.send("Target.closeTarget", { targetId: id }).catch(() => {}); await sleep(200); } };
    };
    p = await open("/plain");
    let w = await popup(true);
    t = await ev(w.q, "({b:document.body.offsetWidth,host:document.querySelector('#host').textContent,on:document.querySelector('#on').checked,site:!document.querySelector('#site').hidden,none:document.querySelector('#none').hidden,over:document.documentElement.scrollWidth>innerWidth})");
    ok("ширина 360, сайт, включено", t.b === 360 && t.host === "a.test" && t.on && t.site && t.none && !t.over, t);
    await shot(w.q, "popup-light", { x: 0, y: 0, width: 360, height: await ev(w.q, "document.body.offsetHeight"), scale: 2 });
    await b.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "dark" }] }, w.q);
    await sleep(250);
    await shot(w.q, "popup-dark", { x: 0, y: 0, width: 360, height: await ev(w.q, "document.body.offsetHeight"), scale: 2 });
    await ev(w.q, "document.querySelector('#on').click()");
    await sleep(200);
    t = await ev(w.hs, "chrome.storage.local.get(null)");
    ok("выключенный сайт запомнен", t.off?.join() === "a.test", t);
    await w.close();
    await play(p.sid, PULL);
    ok("на выключенном сайте не срабатывает, перезагрузка не нужна", !(await reloaded(p)) && !(await ring(p.sid)));
    w = await popup(false);
    t = await ev(w.q, "({t:document.querySelector('#none').textContent,s:document.querySelector('#site').hidden})");
    ok("на Windows окошко объясняет, что жеста нет", /только на Mac/.test(t.t) && t.s, t);
    await shot(w.q, "popup-win", { x: 0, y: 0, width: 360, height: await ev(w.q, "document.body.offsetHeight"), scale: 2 });
    await ev(w.hs, "chrome.storage.local.clear()");
    await w.close();
    await sleep(700);
    await play(p.sid, PULL);
    ok("включили обратно: работает", await reloaded(p));
    await p.close();
  }
  if (PART === 9) {
    console.log("— новая версия");
    const world = (q, code) => ev(q.sid, code, worlds.get(q.sid)).catch((e) => e.message);
    const version = (q) => world(q, "chrome.runtime.getManifest().version");
    const worker = async () => {
      const w = await until(async () => (await b.send("Target.getTargets")).targetInfos.find((x) => x.type === "service_worker" && x.url.includes(ext)));
      return (await b.send("Target.attachToTarget", { targetId: w.targetId, flatten: true })).sessionId;
    };
    const rings = (q) => ev(q.sid, "[...document.documentElement.children].filter(e=>e.localName==='div'&&e.getAttribute('aria-hidden')&&e.style.width==='64px').length");
    const plain = await open("/plain");
    const text = await open("/form");
    await type("t", "привет")(text.sid);
    const empty = await open("/form");
    const off = await open("/plain", { host: "b.test" });
    await world(plain, "chrome.storage.local.set({off:['b.test']})");

    // права: предупреждение то же, что было без фона
    const x = await b.send("Target.createTarget", { url: `chrome-extension://${ext}/popup/popup.html`, background: true });
    const xs = (await b.send("Target.attachToTarget", { targetId: x.targetId, flatten: true })).sessionId;
    await until(() => ev(xs, "!!chrome.management?.getPermissionWarningsByManifest||document.readyState==='complete'"));
    const old = JSON.stringify({ ...JSON.parse(readFileSync(join(SRC, "manifest.json"), "utf8")), background: undefined, host_permissions: undefined, permissions: ["storage", "activeTab"] });
    t = await ev(xs, `Promise.all([${JSON.stringify(old)},JSON.stringify(chrome.runtime.getManifest())].map(m=>chrome.management.getPermissionWarningsByManifest(m)))`).catch((e) => e.message);
    ok("новых предупреждений о правах нет", Array.isArray(t) && t[0].length && t[0].join() === t[1].join(), t);
    await b.send("Target.closeTarget", { targetId: x.targetId });

    // версия вышла, пока держат: жест доводится до конца, обновление ждёт
    const mid = await open("/plain");
    let w = await worker();
    manifest({ version: "9.9.1" });
    await play(mid.sid, PULL, { ack: false, lift: 0 });
    t = await ev(w, "busy()");
    await ev(w, "fresh()");
    ok("во время жеста расширение не перезагружается", t === true && (await version(mid)) !== "9.9.1", t);
    await sleep(400);
    await up(mid.sid);
    ok("и жест доводится до конца", await reloaded(mid));
    const got = await until(async () => (await version(plain)) === "9.9.1", 90000);
    ok("новая версия включилась сама, открытая вкладка получила её без обновления", got, await version(plain));
    ok("страницу при этом не трогали", (await plain.loads()) === 1 && (await ev(plain.sid, "muts")) === 0, [await plain.loads(), await ev(plain.sid, "muts")]);
    ok("список выключенных сайтов цел", (await world(plain, "chrome.storage.local.get('off').then(x=>x.off.join())")) === "b.test");
    await sleep(1500);
    await b.send("Page.bringToFront", {}, plain.sid);
    await play(plain.sid, PART_WAY, { ack: false, lift: 0 });
    t = await until(() => rings(plain), 200);
    ok("круг один", t === 1, t);
    await sleep(1300);
    await play(plain.sid, PULL);
    ok("жест работает новой версией", await reloaded(plain));
    await sleep(1200);
    ok("и обновляет один раз", (await plain.loads()) === 2, await plain.loads());
    for (const [name, q, want] of [["набранное до обновления цело", text, false], ["пустая форма не мешает", empty, true], ["выключенный сайт остался выключен", off, false]]) {
      await b.send("Page.bringToFront", {}, q.sid);
      if (q === empty) await ev(q.sid, "a.value='',1"); // в этом поле текст был от сайта
      await play(q.sid, PULL);
      ok(name, !!(await reloaded(q)) === want);
    }
    // ещё раз: старых скриптов уже двое
    const twice = await open("/plain");
    for (const v of ["9.9.2", "9.9.3"]) {
      manifest({ version: v });
      await until(async () => (await version(twice)) === v, 90000);
    }
    await sleep(1500);
    await play(twice.sid, PART_WAY, { ack: false, lift: 0 });
    t = await until(() => rings(twice), 200);
    ok("после двух обновлений подряд круг один", (await version(twice)) === "9.9.3" && t === 1, [await version(twice), t]);
    for (const q of [plain, text, empty, off, mid, twice]) await q.close();
  }
  if (PART === 10) {
    console.log("— настоящий scrollend");
    const go = (q, yDistance, speed) => b.send("Input.synthesizeScrollGesture", { x: X, y: Y, yDistance, speed, gestureSourceType: "mouse", preventFling: true }, q.sid).catch(() => {});
    for (const path of ["/plain", "/short"]) {
      p = await open(path);
      void go(p, 500, 500);
      await sleep(850);
      s = [(await ring(p.sid))?.o === 1, await p.loads(), await areas(p.sid)];
      ok("тянут: круг полный, обновления нет, " + path, s.join() === "true,1,1", s);
      ok("жест кончился: обновилась", await until(async () => (await p.loads()) > 1, 2500));
      await p.close();
    }
    p = await open("/plain");
    await go(p, 60, 300);
    await sleep(500);
    ok("чуть потянули: не обновилась, области не осталось", (await p.loads()) === 1 && !(await areas(p.sid)) && !(await ring(p.sid)), [await p.loads(), await areas(p.sid)]);
    await go(p, -400, 800);
    await sleep(300);
    ok("после этого страница прокручивается", Math.abs((await ev(p.sid, "scrollY")) - 400) < 30, await ev(p.sid, "scrollY"));
    await ev(p.sid, "scrollTo(0,0)");
    await sleep(1100);
    await go(p, -400, 800);
    await sleep(300);
    ok("сверху вниз прокрутка обычная", Math.abs((await ev(p.sid, "scrollY")) - 400) < 30, await ev(p.sid, "scrollY"));
    await p.close();
  }
  ok("ошибок нет", errors.length === 0, errors);
} catch (e) {
  failed++;
  console.log("FAIL часть " + PART + ": " + e.stack);
} finally {
  await b.close();
  server.close();
  rmSync(EXT, { recursive: true, force: true });
}
console.log(failed ? `часть ${PART}: не прошло ${failed}` : `часть ${PART}: всё прошло`);
process.exit(failed ? 1 : 0);
