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

// как на странице: Watch ждёт касания, Pull считает. Возвращает времена обновлений
const parseY = (s) => s.split(" ").map((x) => { const [, a, d, y] = /^(\d+):(-?\d+)(?:@(\d+))?$/.exec(x); return [+a, +d, y && +y]; });
function browse(events, { height = 861, y = 0, rested = true } = {}) {
  const w = new Watch(rested ? -1e6 : 0);
  let t = 0, p = null, last = -1e6;
  const fired = [];
  for (const [dt, d, ny] of events) {
    t += dt;
    const touch = w.touch(t, -d);
    if (p && t - last > GAP) p = null;
    if (!p && touch && y < 1) p = new Pull(height);
    last = t;
    if (ny !== undefined && ny !== y) (y = ny), w.moved(t);
    if (!p) continue;
    if (y >= 1 || !p.add(t, 0, -d, 3 * d)) p = null;
    else if (p.part >= 1) fired.push(t), (p = null), w.moved(t + 1500);
  }
  return fired;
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
const READ = parseY(T.reading);

test("восемь настоящих «потяните, чтобы обновить» срабатывают все", () => {
  for (const height of [500, 861, 1200]) PULLS.forEach((e, i) => assert.ok(browse(e, { height }).length, `${i + 1}, окно ${height}`));
  let n = 0;
  for (const e of PULLS) for (let i = 0; i < 100; i++) n += browse(jankY(e, 0.3)).length > 0;
  console.log(`на занятой странице удалось ${n / 8}%`);
  assert.ok(n >= 760, n);
});
test("настоящее чтение с возвратами наверх: ни разу, 1200 вариантов", () => {
  for (const height of [500, 861, 1200]) assert.deepEqual(browse(READ, { height }), []);
  let bad = 0;
  for (const chance of [0, 0.1, 0.3, 0.5]) for (let i = 0; i < 300; i++) bad += browse(jankY(READ, chance)).length;
  assert.equal(bad, 0);
});
test("доехали до верха, инерция ещё идёт: сама по себе не обновляет", () => {
  for (const e of PULLS) for (const chance of [0, 0.3, 0.5]) for (let i = 0; i < 60; i++) {
    const peak = e.findLastIndex(([, d]) => d >= 40); // дальше только инерция
    const tail = jankY(e.slice(Math.max(0, peak - 30)), chance);
    const r = browse([[8, 90, 300], [8, 88, 0], ...tail], { y: 900, rested: false });
    assert.deepEqual(r, []);
  }
});
test("броски вдогонку наверху, пока не остановились, не обновляют", () => {
  const flicks = [2, 3, 6].map((i) => PULLS[i].slice(0, 45));
  for (let k = 0; k < 300; k++) {
    const chain = [[8, 90, 0]];
    for (let i = 0; i < 6; i++) chain.push(...flicks[Math.floor(rnd() * 3)].slice(0, 25 + Math.floor(rnd() * 20)), [20 + rnd() * 300, 1]);
    assert.deepEqual(browse(chain, { y: 100, rested: false }), []);
  }
});
test("постояла наверху и потянули: срабатывает, даже если инерция ещё не стихла", () => {
  const tail = PULLS[2].slice(12, 130); // чуть больше секунды затухания
  assert.equal(browse([[8, 90, 0], ...tail, [60, 1], ...PULLS[2].slice(1)], { y: 500, rested: false }).length, 1);
  assert.equal(browse([[8, 90, 0], [950, 1], ...PULLS[2].slice(1)], { y: 500, rested: false }).length, 1);
});
test("лёгкое движение не обновляет", () => {
  assert.deepEqual(browse(PULLS[2].slice(0, 5)), []);
  assert.deepEqual(browse([[0, 1], [8, 3], [8, 6], [8, 12], [8, 18], [8, 22], [8, 20], [8, 17], [8, 15], [8, 13], [8, 11], [8, 9], [8, 8], [8, 6], [8, 5]]), []);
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
