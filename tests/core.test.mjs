// node --test tests/core.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import "../core.js";
import * as T from "./traces.mjs";
const { Pull, MIN_MS } = globalThis.PullCore;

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
// занятая страница: события склеиваются по несколько, время немного врёт
function jank(events, chance) {
  const out = [];
  let dt = 0, d = 0;
  for (const [a, b] of events) {
    dt += a;
    d += b;
    if (rnd() < chance) continue;
    out.push([Math.max(1, dt + (rnd() - 0.5) * 2), d]);
    dt = d = 0;
  }
  return out;
}
const FLICKS = ["doubleSwipeRight", "swipeUp", "swipeUpFast", "swipeDown", "swipeDownFast", "swipeLeft", "swipeLeftFast", "swipeRight", "swipeRightFast"];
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

test("настоящие броски с инерцией не обновляют, при любом окне", () => {
  for (const name of FLICKS) for (const height of [300, 700, 900, 1400]) {
    const r = run(parse(T[name]), { height, notch: 0.01 });
    assert.ok(!r.done && r.max < 0.75, `${name} ${height}: ${JSON.stringify(r)}`);
  }
});
test("броски на занятой странице: события склеены, 5400 вариантов", () => {
  let top = 0;
  for (const name of FLICKS) for (const chance of [0.1, 0.3, 0.5]) for (let i = 0; i < 200; i++) {
    const r = run(jank(parse(T[name]), chance), { notch: 0.01 });
    top = Math.max(top, r.max);
    assert.ok(!r.done, `${name} ${chance}: ${JSON.stringify(r)}`);
  }
  console.log("докуда доходил круг при броске:", top.toFixed(2));
});
test("частые броски подряд, инерция обрывается новым касанием", () => {
  let top = 0;
  for (const name of FLICKS.slice(1)) for (const chance of [0, 0.3]) for (let i = 0; i < 200; i++) {
    const e = parse(T[name]);
    const peak = e.findIndex(([, d]) => d === Math.max(...e.map((x) => x[1])));
    const chain = [];
    for (let k = 0; k < 8; k++) chain.push(...e.slice(0, peak + 4 + Math.floor(rnd() * 10)), [20 + rnd() * 60, 1]);
    const r = run(jank(chain, chance), { notch: 0.01 });
    top = Math.max(top, r.max);
    assert.ok(!r.done, `${name}: ${JSON.stringify(r)}`);
  }
  console.log("докуда доходил круг при частых бросках:", top.toFixed(2));
});
test("одна инерция, с любого места записи, почти ничего не набирает", () => {
  for (const name of FLICKS) {
    const e = parse(T[name]);
    const peak = e.findIndex(([, d]) => d === Math.max(...e.map((x) => x[1])));
    for (let i = peak + 2; i < e.length; i++) {
      const r = run(e.slice(i), { notch: 0.01 });
      assert.ok(r.max < 0.25, `${name} с ${i}: ${JSON.stringify(r)}`);
    }
  }
});
test("настоящая медленная протяжка засчитывается", () => {
  const r = run(parse(T.slowDragRight));
  assert.ok(r.done && r.end >= MIN_MS && r.end < 1100, JSON.stringify(r));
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
  assert.ok(!run(even(45, 60)).done, "быстрее положенного круг не заполнить");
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
  for (const step of [8, 20, 50, 100]) for (const d of [4.0002, 12, 40, 100]) assert.equal(run(Array.from({ length: 200 }, () => [step, d * (1 + rnd())])).max, 0);
});
