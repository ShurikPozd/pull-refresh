// Жест на странице. Пока не потянули, здесь только три пассивных слушателя и ничего больше.
(() => {
  if (!/^Mac/.test(navigator.platform) || !/html/.test(document.contentType)) return; // не Mac — молчим
  const { Watch, Pull, GAP, SHOW, oklch, hue, paint } = globalThis.PullCore;
  const GRACE = 450; // круг полон: ещё можно повести обратно и отменить, мс

  const stop = new AbortController();
  const typed = new Set(); // WeakRef полей, где человек что-то набирал
  const watch = new Watch(performance.now() + 300); // сразу после загрузки докатывается инерция прошлой страницы
  let before = null; // прошлое событие: сайт мог забрать его уже после нас
  let g = null; // текущий жест

  addEventListener("wheel", onWheel, { passive: true, signal: stop.signal });
  // прокрутилась страница или список под курсором; где именно, не выясняем
  addEventListener("scroll", (e) => (e.target === document || e.target.matches?.(":hover")) && watch.moved(performance.now()), { passive: true, capture: true, signal: stop.signal });
  addEventListener("input", onInput, { passive: true, capture: true, signal: stop.signal });

  function onWheel(e) {
    const touch = watch.touch(e.timeStamp, e.deltaY);
    if (g && !g.full && e.timeStamp - g.pull.t > GAP) drop(); // прошлое движение давно кончилось
    if (!g && (!touch || !begin(e))) return; // обычная прокрутка: дальше не идём
    const taken = e.defaultPrevented || before?.defaultPrevented;
    before = e;
    if (taken || !e.isTrusted || e.deltaMode || e.buttons || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || scrollY >= 1 || g.inner.some(moved)) return drop();
    if (g.full) return e.deltaY > 0 && (g.back += e.deltaY) > 4 ? drop() : undefined;
    if (!g.pull.add(e.timeStamp, e.deltaX, e.deltaY, e.wheelDeltaY)) return drop();
    if (g.pull.part < SHOW) return;
    if (!g.asked) {
      if (busy(g.path)) return drop();
      g.asked = true;
      void allow(g);
    }
    if (g?.on) show(g); // allow мог сразу всё отменить
  }

  const expire = (mine) => g === mine && drop();
  const moved = (el) => Math.abs(el.scrollTop) >= 1; // у перевёрнутых лент (чатов) отсчёт отрицательный
  function begin(e) {
    if (!e.isTrusted || scrollY >= 1 || document.fullscreenElement || (visualViewport?.scale ?? 1) > 1.01) return false;
    const path = e.composedPath().filter((n) => n instanceof Element);
    const inner = path.filter((n) => n !== document.body && n !== document.documentElement && n.scrollHeight > n.clientHeight + 1);
    g = { pull: new Pull(innerHeight), path, inner, back: 0, asked: false, on: false, full: false, timer: 0, ring: null };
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
    show(mine);
  }

  function show(mine) {
    mine.ring ||= makeRing();
    const part = mine.pull.part;
    mine.ring.set(part);
    clearTimeout(mine.timer);
    if (part < 1) return void (mine.timer = setTimeout(expire, GAP, mine));
    mine.full = true;
    mine.ring.full();
    mine.timer = setTimeout(() => {
      if (g !== mine) return;
      if (before?.defaultPrevented || busy(mine.path)) return drop();
      location.reload();
      // сайт спросил «Покинуть страницу?», и человек остался
      mine.timer = setTimeout(expire, 8000, mine);
    }, GRACE);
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
  function filled() {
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
  // со звуком — всегда; без звука — если большое: немые ролики в ленте и рекламе не в счёт
  const plays = (m) => !m.paused && !m.ended && ((!m.muted && m.volume > 0) || (!m.loop && inView(m) > 0.2));
  function watching() {
    if (document.pictureInPictureElement) return true;
    const media = [...document.querySelectorAll("video,audio")];
    if (media.some(plays)) return true;
    // музыка без элемента на странице видна только так; ролики под курсором на YouTube тоже пишут «играет», но их видно выше
    if (!media.some((m) => !m.paused) && navigator.mediaSession?.playbackState === "playing") return true;
    // внутрь чужого плеера не заглянуть: большой плеер на странице, где уже щёлкали, считаем включённым
    return navigator.userActivation?.hasBeenActive && [...document.querySelectorAll("iframe")].some((f) => f.allowFullscreen && inView(f) > 0.2);
  }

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
    return !!document.fullscreenElement || focus?.localName === "iframe" || filled() || watching() || covered(path) || app(path);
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
    const arc = svg("circle", { cx: 32, cy: 32, r: 26, stroke: main, "stroke-width": 5, pathLength: 100, "stroke-dasharray": "0 100", transform: "rotate(-90 32 32)" });
    const arrow = svg("path", { d: "M41.5 32a9.5 9.5 0 1 1-2.8-6.7L41.5 28M41.5 21.5V28H35", stroke: main, "stroke-width": 3.4 });
    css(arrow, { "transform-origin": "32px 32px" });
    if (!calm) {
      css(host, { transition: "transform .2s ease-out,opacity .15s linear" });
      css(arc, { transition: "stroke-dasharray .2s ease-out" });
      css(arrow, { transition: "transform .2s ease-out" });
    }
    pic.append(track, arc, arrow);
    disk.append(pic);
    host.attachShadow({ mode: "closed" }).append(disk);
    document.documentElement.append(host);
    host.offsetWidth; // первое положение, чтобы появиться плавно
    const down = 28;
    return {
      set(p) {
        const k = Math.min(1, (p - SHOW) / (0.6 - SHOW));
        css(host, { opacity: String(0.3 + 0.7 * k), transform: `translateY(${calm ? down : -40 + (40 + down) * k}px)` });
        arc.setAttribute("stroke-dasharray", `${p * 100} 100`);
        css(arc, { "stroke-dasharray": `${p * 100} 100` });
        if (!calm) css(arrow, { transform: `rotate(${p * 300}deg)` });
      },
      full() {
        track.setAttribute("stroke", main);
        if (!calm) arrow.animate([{ transform: "rotate(-60deg)" }, { transform: "rotate(300deg)" }], { duration: 700, iterations: Infinity });
      },
      remove() {
        css(host, { opacity: "0" });
        setTimeout(() => host.remove(), calm ? 0 : 140);
      },
    };
  }
})();
