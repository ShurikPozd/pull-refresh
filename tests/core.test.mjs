// node --test tests/core.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import "../core.js";
import * as T from "./traces.mjs";
const { Watch, Pull, HOLD, GAP, hue, oklch, paint } = globalThis.PullCore;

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

// как на странице: Watch ждёт касания, Pull считает, а время удержания идёт и без событий.
const parseY = (s) => s.split(" ").map((x) => { const [, a, d, y] = /^(\d+):(-?\d+)(?:@(\d+))?$/.exec(x); return [+a, +d, y && +y]; });
function browse(events, { height = 861, y = 0, rested = true, after = 1500 } = {}) {
  const w = new Watch(rested ? -1e6 : 0);
  let p = null, t = 0;
  const out = { fired: [], shown: 0 };
  const step = (now) => {
    if (!p) return;
    if (p.part < 1 && now - p.t >= GAP) return void (p = null);
    if (!p.seen(now)) return;
    if (!p.ring) (p.ring = true), out.shown++;
    if (p.part < 1) return;
    if (now - p.from >= HOLD && p.resting(now)) out.fired.push(Math.round(now)), (p = null), w.moved(now + 1500);
  };
  for (const [dt, d, ny] of [...events, [after, 0]]) {
    for (let now = t + 4; now < t + dt; now += 4) step(now);
    t += dt;
    if (dt === after) break;
    const touch = w.touch(t, -d);
    if (!p && touch && y < 1) p = new Pull(height);
    if (ny !== undefined && ny !== y) (y = ny), w.moved(t);
    if (!p) continue;
    if (y >= 1 || !p.add(t, 0, -d, 3 * d)) p = null;
    else step(t);
  }
  return out;
}
// склейка событий, как на занятой странице; место страницы не теряется
function jankY(events, chance) {
  const out = [];
  let dt = 0, d = 0, y;
  for (const [a, b, c] of events) {
    dt += a;
    d += b;
    y = c ?? y;
    if (rnd() < chance) continue;
    out.push([Math.max(1, dt + (rnd() - 0.5) * 2), d, y]);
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
    const r = browse(jankY(e, chance), { height: [500, 861, 1200][i % 3] });
    if (chance < 0.2) bad += r.fired.length;
    else hard += r.fired.length; // склеена треть или половина событий: так тормозит редкая страница
    shown += r.shown > 0;
  }
  console.log(`круг мелькнул в ${((shown / all.length / 360) * 100).toFixed(0)}% бросков; обновлений на сильно тормозящей странице ${hard} из ${all.length * 180}`);
  assert.equal(bad, 0);
  assert.ok(hard <= 3, hard);
});
test("потянули и держат: обновляет", () => {
  for (const stop of [24, 60, 120, 200, 300]) {
    let n = 0;
    for (let i = 0; i < 400; i++) n += browse(held(PULLS[i % 8], { stop })).fired.length === 1;
    console.log(`остановка за ${stop} мс: удалось ${n / 4}%`);
    assert.ok(n >= (stop > 200 ? 340 : 390), `${stop}: ${n}`);
  }
});
test("медленно тянут дольше удержания: обновляет, как только остановились", () => {
  const r = browse(parse(T.slowDragRight));
  assert.equal(r.fired.length, 1);
  assert.ok(r.fired[0] < 1700, r.fired); // последнее событие на 1542 мс
});
// плавное торможение дольше трети секунды похоже на инерцию; порог мягче — и обновляет тех, кто отпустил
test("медленно тянут и плавно тормозят, события приходят неровно: чаще всего обновляет", () => {
  const e = parse(T.slowDragRight);
  let n = 0;
  for (let i = 0; i < 300; i++) n += browse(e.map(([a, d]) => [Math.max(1, a + (rnd() - 0.5) * 6), d]), { height: [700, 761, 861, 1000][i % 4] }).fired.length === 1;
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
    bad += browse(jankY(e, [0, 0.1][i % 2])).fired.length;
  }
  console.log("обновлений после медленного отпускания:", bad, "из 400");
  assert.ok(bad <= 4, bad);
});
test("отпустили или повели обратно раньше срока: не обновляет", () => {
  for (let i = 0; i < 200; i++) {
    const e = held(PULLS[i % 8], { stop: 60, rest: 0 });
    assert.deepEqual(browse([...e, [300, -2], [8, -3], [8, -6]]).fired, []);
  }
});
test("настоящее чтение с возвратами наверх: ни разу, 1200 вариантов", () => {
  let bad = 0, shown = 0;
  for (const chance of [0, 0.1, 0.3, 0.5]) for (let i = 0; i < 300; i++) {
    const r = browse(jankY(READ, chance), { height: [500, 861, 1200][i % 3] });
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
  const e = parse(T.slowDragRight).slice(0, 40);
  assert.equal(run([...e, [8, -3], [8, -3], ...parse(T.slowDragRight).slice(40)]).done, false);
  assert.equal(run([...e, [300, 5], ...parse(T.slowDragRight).slice(40)]).done, false);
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
