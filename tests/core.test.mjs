// node --test tests/core.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import "../core.js";
import * as T from "./traces.mjs";
const { Watch, Pull, GAP, hue, oklch, paint } = globalThis.PullCore;

const parse = (s) => s.split(" ").map((x) => x.split(":").map(Number));
// прогон: докуда дошёл круг и чем кончилось
function run(events, { height = 900, notch = 3, side = 0 } = {}) {
  const p = new Pull(height);
  let t = 1000;
  let max = 0;
  for (const [dt, d] of events) {
    t += dt;
    if (!p.add(t, d * side, -d, d * notch)) return { max, end: t - 1000, done: false };
    max = Math.max(max, p.part);
    if (max >= 1) return { max, end: t - 1000, done: true };
  }
  return { max, end: t - 1000, done: false };
}
let seed = 1;
const rnd = () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
const noise = (k) => 1 + (rnd() - 0.5) * 2 * k;
// живые пальцы: разгон, ход, торможение, дрожь скорости; step — частота событий
function hand({ px, ms, step = 8, shake = 0.25 }) {
  const out = [];
  let sum = 0, sent = 0;
  for (let t = 0; t < ms; t += step) {
    const bell = Math.sin((Math.PI * (t + step / 2)) / ms) ** 0.7;
    sum += px * bell * (step / ms) * 1.35 * noise(shake);
    const d = Math.round(sum - sent);
    sent += d;
    out.push([step + (rnd() - 0.5), out.length ? d : Math.min(d, 3) || 1]);
  }
  return out;
}

// как на странице: Watch ждёт касания, Pull считает, область под курсором узнаёт, когда пальцы убрали.
// Четвёртое в событии: через сколько мс после него убраны. По умолчанию при каждой паузе, на 100-й мс: раньше Chrome не скажет
const parseY = (s) => s.split(" ").filter((x) => x[0] !== "E").map((x) => { const [, a, d, y] = /^(\d+):(-?\d+)(?:@(\d+))?$/.exec(x); return [+a, +d, y && +y]; });
const lifts = (events, ms = 100) => events.map(([dt, d, y], i) => [dt, d, y, i + 1 === events.length || events[i + 1][0] > 130 ? ms : undefined]);
const COAST = 60; // после инерции конец приходит сразу: в записях через 10–24 мс
function browse(events, { height = 861, y = 0, rested = true, lift } = {}) {
  const w = new Watch(rested ? -1e6 : 0);
  let p = null, t = 0, ring = false, calm = false;
  const out = { fired: [], shown: 0, full: 0 };
  const show = (now) => {
    if (p.y < 40 || !p.seen(now)) return;
    if (!ring) (ring = true), out.shown++;
    if (p.part >= 1) out.full ||= now;
  };
  const drop = () => (p = null);
  const quiet = (from, to, end) => {
    if (!p) return;
    if (to - from >= p.lull && (end === undefined || end > p.lull)) {
      if (p.down) p.rest();
      calm = true;
      show(from + p.lull);
    }
    if (end !== undefined && to - from > end) {
      if (p.down && calm && p.released(from + end)) out.fired.push(Math.round(from + end)), w.moved(from + end + 1500);
      drop();
    } else if (!p.down && to - from >= GAP) drop();
  };
  if (lift === undefined && !events.some((e) => e[3])) events = lifts(events);
  events.forEach(([dt, d, ny], i) => {
    if (i) quiet(t, t + dt, events[i - 1][3]);
    t += dt;
    const touch = w.touch(t, -d);
    if (!p && touch && y < 1) (p = new Pull(height)), (ring = false);
    if (ny !== undefined && ny !== y) (y = ny), w.moved(t);
    if (!p) return;
    calm = false;
    if (y >= 1 || !p.add(t, 0, -d, 3 * d)) return drop();
    if (p.y >= 80) p.down = true;
    show(t);
  });
  quiet(t, t + 1e5, lift ?? events.at(-1)[3]);
  return out;
}
// склейка событий, как на занятой странице; место страницы не теряется
function jankY(events, chance) {
  const out = [];
  let dt = 0, d = 0, y;
  for (const [a, b, c, end] of events) {
    dt += a;
    d += b;
    y = c ?? y;
    if (!end && rnd() < chance) continue;
    out.push([Math.max(1, dt + (rnd() - 0.5) * 2), d, y, end]);
    dt = d = 0;
    y = undefined;
  }
  return out;
}
const PULLS = T.pulls.map(parseY);
// первая запись оборвалась посреди инерции: доводим её до конца, иначе это выглядит как удержание
for (let d = PULLS[0].at(-1)[1]; d >= 1; d *= 0.94) PULLS[0].push([8, Math.round(d)]);
const READ = parseY(T.reading);
const FLICKS = ["swipeUp", "swipeUpFast", "swipeDown", "swipeDownFast", "swipeLeft", "swipeLeftFast", "swipeRight", "doubleSwipeRight"];

// бросок, который не отпустили: пальцы ведут как в записи, тормозят за stop мс и лежат, изредка подрагивая
function held(e, { stop = 80, rest = 900, shake = 0.3 } = {}) {
  const peak = e.findLastIndex(([, d], i) => i && d > e[i - 1][1] * 1.1 && d > 40); // отрыв
  const out = e.slice(0, peak + 1);
  const v = out.at(-1)[1] / out.at(-1)[0];
  for (let t = 8; t <= stop; t += 8) out.push([8, Math.max(0, Math.round(v * 8 * (1 - t / stop) * noise(shake)))]);
  for (let t = 0; t < rest; ) {
    const dt = 60 + rnd() * 300;
    out.push([dt, rnd() < 0.5 ? 1 : -1]);
    t += dt;
  }
  return out;
}
test("броски без удержания не обновляют и почти не показывают круг", () => {
  let shown = 0, bad = 0, hard = 0;
  const all = [...PULLS, ...FLICKS.map((n) => parse(T[n]))];
  for (const e of all) for (const chance of [0, 0.1, 0.3, 0.5]) for (let i = 0; i < 90; i++) {
    const r = browse(jankY(lifts(e, COAST), chance), { height: [500, 861, 1200][i % 3] });
    if (chance < 0.2) bad += r.fired.length;
    else hard += r.fired.length; // склеена треть или половина событий: так тормозит редкая страница
    shown += r.shown > 0;
  }
  console.log(`круг мелькнул в ${((shown / all.length / 360) * 100).toFixed(0)}% бросков; обновлений на сильно тормозящей странице ${hard} из ${all.length * 180}`);
  assert.equal(bad, 0);
  assert.ok(hard <= 3, hard);
});
const KEPT = T.kept.map(parseY), UNDONE = T.undone.map(parseY), THROWN = T.thrown.map(parseY);
const end = (s) => +/E(\d+)$/.exec(s)[1];
test("запись с Mac: держали и отпустили — обновляет, и только после отпускания", () => {
  for (const height of [700, 861, 949]) KEPT.forEach((e, i) => {
    const last = e.reduce((a, [dt]) => a + dt, 0);
    const r = browse(e, { height, lift: end(T.kept[i]) });
    assert.deepEqual(r.fired, [last + end(T.kept[i])], `${height} ${i}`);
    assert.ok(r.full && r.full < 900, r.full);
  });
});
test("запись с Mac: держат сколько угодно — само не обновляет", () => {
  for (const e of KEPT) assert.deepEqual(browse([...e, [60000, 1], [30000, -1], [8, 1]], { lift: 200 }).fired.length, 1);
  for (const e of KEPT) assert.deepEqual(browse([...e, [60000, 1]], { lift: Infinity }).fired, []);
});
test("запись с Mac: увели обратно или бросили — не обновляет", () => {
  for (const [list, src] of [[UNDONE, T.undone], [THROWN, T.thrown]]) for (const height of [500, 700, 861, 949, 1200]) list.forEach((e, i) => {
    for (const chance of [0, 0.1, 0.3]) for (let k = 0; k < 30; k++) assert.deepEqual(browse(jankY(e, chance), { height, lift: end(src[i]) }).fired, [], `${height} ${i}`);
  });
  for (const e of UNDONE) assert.ok(browse(e, { lift: 100 }).full); // круг успел дойти до конца
});
test("не дотянули, постояли, дотянули", () => {
  const some = [[8, 1], [8, 3], ...Array.from({ length: 12 }, () => [8, 9])];
  assert.deepEqual(browse(some, { lift: 500 }).fired, []);
  assert.equal(browse([...some, [1500, 2], ...Array.from({ length: 16 }, () => [8, 9])], { lift: 500 }).fired.length, 1);
});
test("потянули и держат: обновляет", () => {
  for (const stop of [24, 60, 120, 200, 300]) {
    let n = 0;
    for (let i = 0; i < 400; i++) n += browse(held(PULLS[i % 8], { stop }), { lift: 130 }).fired.length === 1;
    console.log(`остановка за ${stop} мс: удалось ${n / 4}%`);
    assert.ok(n >= (stop > 200 ? 340 : 390), `${stop}: ${n}`);
  }
});
test("медленно тянут, встали и отпустили: обновляет", () => {
  assert.equal(browse(parse(T.slowDragRight), { lift: 400 }).fired.length, 1);
});
// плавное торможение дольше трети секунды похоже на инерцию; порог мягче — и обновляет тех, кто отпустил
test("медленно тянут и плавно тормозят, события приходят неровно: чаще всего обновляет", () => {
  const e = parse(T.slowDragRight);
  let n = 0;
  for (let i = 0; i < 300; i++) n += browse(e.map(([a, d]) => [Math.max(1, a + (rnd() - 0.5) * 6), d]), { height: [700, 761, 861, 1000][i % 4], lift: 400 }).fired.length === 1;
  console.log(`медленная протяжка: удалось ${(n / 3).toFixed(0)}%`);
  assert.ok(n >= 140, n);
});
test("медленно тянули и отпустили на ходу: инерция не обновляет", () => {
  let bad = 0;
  for (let i = 0; i < 400; i++) {
    const v = 5 + rnd() * 12; // пикселей за событие, 0,6–2,1 за мс
    const e = [[8, 1], [8, 3]];
    for (let k = 0; k < 50 + rnd() * 40; k++) e.push([8, Math.round(v * noise(0.2))]);
    for (let d = v; d >= 0.5; d *= 0.968) e.push([8, Math.max(1, Math.round(d))]); // как в записях: за 0,3 с до 0,3
    bad += browse(jankY(lifts(e, COAST), [0, 0.1][i % 2])).fired.length;
  }
  console.log("обновлений после медленного отпускания:", bad, "из 400");
  assert.ok(bad <= 4, bad);
});
test("отпустили или повели обратно раньше срока: не обновляет", () => {
  for (let i = 0; i < 200; i++) {
    const e = held(PULLS[i % 8], { stop: 60, rest: 0 });
    assert.deepEqual(browse([...e, [300, -2], [8, -3], [8, -6]], { lift: 300 }).fired, []);
    const r = browse(e, { lift: 100 }); // только дотянули и сразу убрали
    assert.ok(!r.fired.length || r.fired[0] - r.full >= 250, r);
  }
});
test("настоящее чтение с возвратами наверх: ни разу, 1200 вариантов", () => {
  let bad = 0, shown = 0;
  for (const chance of [0, 0.1, 0.3, 0.5]) for (let i = 0; i < 300; i++) {
    const r = browse(jankY(lifts(READ), chance), { height: [500, 861, 1200][i % 3] });
    bad += r.fired.length;
    shown += r.shown;
  }
  console.log("круг за 1200 чтений показался раз:", shown);
  assert.equal(bad, 0);
});
test("доехали до верха, инерция ещё идёт; частые броски вдогонку", () => {
  for (const e of PULLS) for (const chance of [0, 0.3, 0.5]) for (let i = 0; i < 60; i++) {
    const peak = e.findLastIndex(([, d]) => d >= 40); // дальше только инерция
    assert.deepEqual(browse([[8, 90, 300], [8, 88, 0], ...jankY(e.slice(Math.max(0, peak - 30)), chance)], { y: 900, rested: false }).fired, []);
  }
  const flicks = [2, 3, 6].map((i) => PULLS[i]);
  for (let k = 0; k < 300; k++) {
    const chain = [];
    for (let i = 0; i < 6; i++) chain.push(...flicks[Math.floor(rnd() * 3)].slice(0, 25 + Math.floor(rnd() * 20)), [20 + rnd() * 40, 1]);
    chain.push(...PULLS[2]);
    assert.deepEqual(browse(chain).fired, []);
  }
});
test("лёгкое движение не обновляет", () => {
  assert.deepEqual(browse([[0, 1], [8, 3], [8, 6], [8, 12], [8, 18], [8, 22], [8, 20], [8, 17], [8, 15], [8, 13], [8, 11], [8, 9], [8, 8], [8, 6], [8, 5]]).fired, []);
});
test("цвет: оттенок сайта, бесцветный сайт синий, круг обратен фону", () => {
  assert.ok(Math.abs(hue([[[255, 0, 0], 1], [[250, 250, 250], 50]]) - 29) < 3);
  assert.ok(Math.abs(hue([[[0, 130, 60], 5], [[0, 0, 238], 1]]) - 150) < 10);
  assert.equal(hue([[[255, 255, 255], 9], [[30, 30, 30], 9]]), 238);
  assert.equal(hue([]), 238);
  assert.ok(oklch([255, 255, 255]).l > 0.99 && oklch([0, 0, 0]).l < 0.01);
  assert.match(paint(29, true).back, /^oklch\(0\.42 /);
  assert.match(paint(29, false).back, /^oklch\(0\.92 /);
});
test("настоящая медленная протяжка засчитывается", () => {
  const r = run(parse(T.slowDragRight));
  assert.ok(r.done && r.end < 900, JSON.stringify(r));
  assert.ok(run(parse(T.slowDragRight), { height: 1400 }).done);
});
test("живая протяжка за 0,7–2 с почти всегда удаётся", () => {
  for (const step of [8, 16.7]) for (const ms of [700, 1000, 1500, 2000]) for (const px of [600, 900]) {
    let n = 0;
    for (let i = 0; i < 200; i++) n += run(hand({ px, ms, step })).done;
    console.log(`шаг ${step} мс, ${ms} мс, ${px} px: удалось ${n / 2}%`);
    assert.ok(n >= (ms === 700 && step > 10 ? 140 : 180), // коротко и редкие события: иногда придётся потянуть ещё раз
      `${step} ${ms} ${px}: ${n}`);
  }
});
test("ровная протяжка без дрожи засчитывается, короткая нет", () => {
  const even = (n, d) => [[8, 1], [8, 2], ...Array.from({ length: n }, () => [8, d])];
  assert.ok(run(even(120, 5)).done);
  assert.ok(!run(even(40, 5)).done);
});
test("повели обратно, остановились, вбок", () => {
  const e = parse(T.slowDragRight).slice(0, 28);
  assert.equal(run([...e, [8, -3], [8, -3], ...parse(T.slowDragRight).slice(28)]).done, false);
  assert.equal(run([...e, [300, 5], ...parse(T.slowDragRight).slice(28)]).done, false);
  assert.equal(run(parse(T.slowDragRight), { side: 0.8 }).done, false);
  assert.equal(run(parse(T.slowDragRight), { side: 0.2 }).done, true);
});
test("быстрое начало на тачпаде мышью не считается", () => {
  assert.ok(run([[8, 7], ...parse(T.slowDragRight).slice(20)]).done);
  assert.ok(run([[8, 20], ...parse(T.slowDragRight).slice(20)]).done);
});
test("колесо мыши: запись с Mac и частые щелчки", () => {
  assert.equal(run(parse(T.mac)).max, 0);
  assert.equal(run(parse(T.mac).map(([a, d]) => [a, Math.round(d)])).done, false);
  for (const step of [8, 20, 50, 100]) for (const d of [4.0002, 12, 40, 100]) assert.equal(run(Array.from({ length: 200 }, () => [step, d * (1 + rnd())])).max, 0);
});
