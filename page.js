// Жест на странице. Пока не потянули, здесь только три пассивных слушателя и ничего больше.
(() => {
  if (!/^Mac/.test(navigator.platform) || !/html/.test(document.contentType)) return; // не Mac — молчим
  if (globalThis.pullOn) return; // эта же версия здесь уже работает
  globalThis.pullOn = true;
  const late = document.readyState !== "loading"; // фон запустил нас в давно открытой вкладке
  const { Watch, Pull, HOLD, GAP, REST, oklch, hue, paint } = globalThis.PullCore;
  const SHAKE = 4; // пальцы дрожат, и страница сдвигается на пиксель-другой

  const stop = new AbortController();
  const typed = new Set(); // WeakRef полей, где человек что-то набирал
  const watch = new Watch(performance.now() + 300); // сразу после загрузки докатывается инерция прошлой страницы
  let before = null; // прошлое событие: сайт мог забрать его уже после нас
  let g = null; // текущий жест

  addEventListener("wheel", onWheel, { passive: true, signal: stop.signal });
  // прокрутилась страница или список под курсором; где именно, не выясняем
  addEventListener("scroll", (e) => (e.target === document || e.target.matches?.(":hover")) && watch.moved(performance.now()), { passive: true, capture: true, signal: stop.signal });
  addEventListener("input", onInput, { passive: true, capture: true, signal: stop.signal });

  // фон спрашивает перед обновлением расширения, не идёт ли жест
  chrome.runtime.onMessage.addListener((m, from, reply) => void (m === "busy" && reply(!!g)));

  function onWheel(e) {
    const touch = watch.touch(e.timeStamp, e.deltaY);
    if (g?.done) return;
    if (g && g.pull.part < 1 && e.timeStamp - g.pull.t > GAP) drop(); // прошлое движение давно кончилось
    if (!g && (!touch || !begin(e))) return; // обычная прокрутка: дальше не идём
    const taken = e.defaultPrevented || before?.defaultPrevented;
    before = e;
    if (taken || !e.isTrusted || e.deltaMode || e.buttons || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || scrollY > SHAKE || g.inner.some((el) => Math.abs(el.scrollTop) > SHAKE)) return drop(); // у перевёрнутых лент (чатов) отсчёт отрицательный
    if (!g.pull.add(e.timeStamp, e.deltaX, e.deltaY, e.wheelDeltaY)) return drop();
    step(e.timeStamp);
  }

  // Что показать и сколько ещё ждать. Зовётся на каждое событие и по времени: пока держат, событий нет.
  function step(now = performance.now()) {
    const { pull } = g;
    clearTimeout(g.timer);
    const wait = (ms) => (g.timer = setTimeout((mine) => g === mine && step(), Math.max(ms, 4), g));
    const full = pull.part >= 1;
    if (!full && now - pull.t >= GAP) return drop();
    if (!pull.seen(now)) return void wait(full ? REST : GAP);
    if (!g.asked) {
      if (busy(g.path)) return drop();
      g.asked = true;
      return void allow(g);
    }
    if (!g.on) return;
    g.ring ||= makeRing();
    if (!full) {
      g.ring.pull(pull.part);
      return void wait(GAP);
    }
    const held = now - pull.from;
    if (g.from !== pull.from) {
      g.from = pull.from;
      g.ring.hold(held);
    }
    if (held < HOLD) return void wait(HOLD - held);
    if (!pull.resting(now)) return void wait(REST);
    if (before?.defaultPrevented || busy(g.path)) return drop();
    g.done = true;
    g.ring.done();
    g.timer = setTimeout((mine) => {
      location.reload();
      // сайт спросил «Покинуть страницу?», и человек остался
      mine.timer = setTimeout(() => g === mine && drop(), 8000);
    }, 160, g);
  }

  function begin(e) {
    if (!chrome.runtime?.id) return stop.abort(); // расширение обновилось, на странице уже новый скрипт
    if (!e.isTrusted || scrollY >= 1 || document.fullscreenElement || (visualViewport?.scale ?? 1) > 1.01) return false;
    const path = e.composedPath().filter((n) => n instanceof Element);
    const inner = path.filter((n) => n !== document.body && n !== document.documentElement && n.scrollHeight > n.clientHeight + 1);
    if (inner.some((n) => Math.abs(n.scrollTop) >= 1)) return false;
    g = { pull: new Pull(innerHeight), path, inner, asked: false, on: false, from: 0, done: false, timer: 0, ring: null };
    before = null;
    return true;
  }

  async function allow(mine) {
    let off;
    try {
      off = (await chrome.storage.local.get("off")).off || [];
    } catch {
      off = null; // расширение обновили или убрали: этот скрипт больше не нужен
      stop.abort();
    }
    if (g !== mine) return;
    if (!off || off.includes(location.hostname)) return drop();
    mine.on = true;
    step();
  }

  function drop() {
    if (!g) return;
    clearTimeout(g.timer);
    g.ring?.remove();
    g = before = null;
  }

  // — когда обновлять нельзя

  function onInput(e) {
    if (!e.isTrusted) return;
    const el = e.composedPath()[0];
    if (!(el instanceof Element) || el.type === "range") return;
    for (const r of typed) {
      const old = r.deref();
      if (old === el) return;
      if (!old?.isConnected) typed.delete(r);
    }
    typed.add(new WeakRef(el));
  }
  function active() {
    let el = document.activeElement;
    while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
    return el;
  }
  const isSearch = (el) => el.type === "search" || (el.localName === "input" && /search|query|^[qs]$/i.test(el.name)) || !!el.closest("search,[role=search]");
  // Что набрали до нас, мы не видели: в давно открытой вкладке бережём любое непустое поле
  function leftover(root = document) {
    for (const el of root.querySelectorAll("*")) {
      const inside = el.shadowRoot;
      if (inside && leftover(inside)) return true;
      const tag = el.localName;
      const text = tag === "textarea" || (el.isContentEditable && !el.parentElement?.isContentEditable);
      if ((!text && tag !== "input" && tag !== "select") || el.disabled || el.readOnly || isSearch(el)) continue;
      if (tag === "select" ? [...el.options].some((o, i) => o.selected !== o.defaultSelected && i) : /^(checkbox|radio)$/.test(el.type) ? el.checked !== el.defaultChecked : !/^(hidden|submit|button|reset|image|range|color)$/.test(el.type) && (el.value ?? el.textContent).trim()) {
        if (el.type === "file" || el.checkVisibility()) return true;
      }
    }
    return false;
  }
  function filled() {
    if (late && leftover()) return true;
    const focus = active();
    for (const r of typed) {
      const el = r.deref();
      if (!el?.isConnected) continue;
      if (el === focus) return true;
      if (isSearch(el)) continue; // запрос уже отправлен, терять нечего
      if (el.type === "checkbox" || el.type === "radio") {
        if (el.checked !== el.defaultChecked) return true;
      } else if (el.localName === "select" || (el.value ?? el.textContent).trim()) return true;
    }
    return false;
  }

  const inView = (el) => {
    const r = el.getBoundingClientRect();
    const w = Math.min(r.right, innerWidth) - Math.max(r.left, 0);
    const h = Math.min(r.bottom, innerHeight) - Math.max(r.top, 0);
    return w > 0 && h > 0 && el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) ? (w * h) / (innerWidth * innerHeight) : 0;
  };
  const style = (el) => getComputedStyle(el);
  const scrolls = (el) => el.scrollHeight > el.clientHeight + 1 && /auto|scroll/.test(style(el).overflowY);
  function covered(path) {
    for (const m of document.querySelectorAll("dialog:modal,[aria-modal=true],:popover-open")) if (inView(m)) return true;
    return path.some((el) => style(el).position === "fixed" && inView(el) > 0.4);
  }
  // Сайт сам прокручивает середину, а страница стоит (почта, чаты): наверху там подгружается старое,
  // и к верху тянут постоянно. Там жеста нет.
  function app(path) {
    const root = document.scrollingElement || document.documentElement;
    const locked = [document.documentElement, document.body].some((el) => el && /hidden|clip/.test(style(el).overflowY));
    if (root.scrollHeight > root.clientHeight + 1) return locked; // прокрутку страницы сайт запер, значит, что-то открыто поверх
    if (path.some(scrolls)) return true;
    for (let el = document.elementFromPoint(innerWidth / 2, innerHeight / 2); el; el = el.parentElement) if (scrolls(el)) return true;
    return false;
  }
  function busy(path) {
    const focus = active();
    // во фрейме могли набирать текст, внутрь не заглянуть; плеер — другое дело
    const frame = focus?.localName === "iframe" && !focus.allowFullscreen;
    return !!document.fullscreenElement || frame || filled() || covered(path) || app(path);
  }

  // — круг

  let pen = null;
  // любой цвет CSS → [r, g, b, прозрачность]
  function rgba(color) {
    pen ||= new OffscreenCanvas(1, 1).getContext("2d", { willReadFrequently: true });
    pen.clearRect(0, 0, 1, 1);
    pen.fillStyle = "#0000";
    pen.fillStyle = color;
    pen.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = pen.getImageData(0, 0, 1, 1).data;
    return [r, g, b, a / 255];
  }
  // светлый ли фон там, где появится круг
  function lightBack() {
    for (const el of document.elementsFromPoint(innerWidth / 2, 60)) {
      const c = rgba(style(el).backgroundColor);
      if (c[3] > 0.5) return oklch(c).l > 0.6;
    }
    const root = style(document.documentElement).colorScheme;
    return !(/dark/.test(root) && (!/light/.test(root) || matchMedia("(prefers-color-scheme: dark)").matches));
  }
  // цвет, который сайт назвал своим, потом кнопки, логотип, ссылки: по нескольку сверху страницы
  function siteHue() {
    const found = [];
    const add = (color, weight) => {
      const c = color && color !== "none" ? rgba(color) : [0, 0, 0, 0];
      if (c[3] > 0.5) found.push([c, weight]);
    };
    for (const m of document.querySelectorAll("meta[name=theme-color]")) if (!m.media || matchMedia(m.media).matches) add(m.content, 12);
    const take = (css, n, look) => [...document.querySelectorAll(css)].slice(0, n).forEach((el) => look(style(el)));
    take("header,nav,[role=banner]", 4, (s) => add(s.backgroundColor, 6));
    take("button,[role=button],input[type=submit]", 25, (s) => add(s.backgroundColor, 2));
    take("#logo svg *,[class*=logo i] svg *,a[href='/'] svg *", 20, (s) => add(s.fill, 8));
    take("svg [fill],svg path", 25, (s) => add(s.fill, 1));
    const plain = /^rgb\((?:0, 0, 238|158, 158, 255)\)$/; // цвет ссылки по умолчанию, сайт его не выбирал
    take("a[href]", 40, (s) => (add(s.backgroundColor, 1.5), plain.test(s.color) || add(s.color, 0.5)));
    return hue(found);
  }

  function makeRing() {
    const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const { back, line, main, edge } = paint(siteHue(), lightBack());
    const css = (el, o) => {
      for (const [k, v] of Object.entries(o)) el.style.setProperty(k, v, "important");
      return el;
    };
    const svg = (tag, o) => {
      const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
      for (const [k, v] of Object.entries(o)) el.setAttribute(k, v);
      return el;
    };
    const host = css(document.createElement("div"), { all: "initial", position: "fixed", left: "50%", top: "0", width: "64px", height: "64px", margin: "0 0 0 -32px", display: "block", "z-index": "2147483647", "pointer-events": "none", opacity: "0" });
    host.setAttribute("aria-hidden", "true");
    const disk = css(document.createElement("div"), { width: "64px", height: "64px", "border-radius": "50%", background: back, "box-shadow": `0 6px 24px rgb(0 0 0/.3),0 0 0 1.5px ${edge}` });
    const pic = svg("svg", { viewBox: "0 0 64 64", width: 64, height: 64, fill: "none", "stroke-linecap": "round", "stroke-linejoin": "round" });
    const track = svg("circle", { cx: 32, cy: 32, r: 26, stroke: line, "stroke-width": 5 });
    const arc = svg("circle", { cx: 32, cy: 32, r: 26, stroke: main, "stroke-width": 5, pathLength: 100, "stroke-dasharray": "0 100", opacity: 0, transform: "rotate(-90 32 32)" });
    const arrow = svg("path", { d: "M41.5 32a9.5 9.5 0 1 1-2.8-6.7L41.5 28M41.5 21.5V28H35", stroke: main, "stroke-width": 3.4 });
    css(arrow, { "transform-origin": "32px 32px" });
    const soft = "cubic-bezier(.3,1.5,.5,1)"; // с лёгким отскоком
    if (!calm) css(host, { transition: `transform .28s ${soft},opacity .15s linear` });
    if (!calm) css(arrow, { transition: "transform .2s ease-out" });
    pic.append(track, arc, arrow);
    disk.append(pic);
    host.attachShadow({ mode: "closed" }).append(disk);
    document.documentElement.append(host);
    host.offsetWidth; // первое положение, чтобы появиться плавно
    const at = (y, size) => (calm ? "translateY(28px)" : `translateY(${y}px) scale(${size})`);
    let fill = null;
    return {
      // тянут: круг опускается, стрелка поворачивается, кольцо ещё пустое
      pull(p) {
        css(host, { opacity: String(0.4 + 0.6 * p), transform: at(-30 + 58 * p, 0.7 + 0.3 * p) });
        if (!calm) css(arrow, { transform: `rotate(${p * 180 - 180}deg)` });
      },
      // дотянули: кольцо заполняется, пока держат
      hold(ms) {
        css(host, { opacity: "1", transform: at(28, 1.12) });
        if (!calm) css(arrow, { transform: "rotate(0deg)" });
        fill?.cancel();
        fill = arc.animate([{ strokeDasharray: "0 100", opacity: 1 }, { strokeDasharray: "100 100", opacity: 1 }], { duration: HOLD, fill: "forwards" });
        fill.currentTime = Math.min(ms, HOLD);
      },
      // додержали: круг вспыхивает и крутится до самой загрузки
      done() {
        css(disk, { background: main });
        track.setAttribute("stroke", main);
        arc.setAttribute("stroke", main);
        arrow.setAttribute("stroke", back);
        if (calm) return;
        css(host, { transform: at(28, 1.25) });
        disk.animate([{ boxShadow: `0 0 0 0 ${main}`, offset: 0 }, { boxShadow: "0 0 0 22px transparent", offset: 1 }], { duration: 380, easing: "ease-out" });
        arrow.animate([{ transform: "rotate(0deg)" }, { transform: "rotate(360deg)" }], { duration: 650, iterations: Infinity });
      },
      // отпустили: кольцо пустеет, круг уезжает наверх
      remove() {
        const now = getComputedStyle(arc).strokeDasharray;
        fill?.cancel();
        if (!calm) arc.animate([{ strokeDasharray: now, opacity: 1 }, { strokeDasharray: "0 100", opacity: 1 }], { duration: 160, fill: "forwards" });
        css(host, { transition: calm ? "none" : "transform .2s ease-in,opacity .2s ease-in", opacity: "0", transform: at(-40, 0.7) });
        setTimeout(() => host.remove(), calm ? 0 : 220);
      },
    };
  }
})();
