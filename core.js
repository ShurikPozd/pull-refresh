// Логика жеста без страницы: когда он начался, сколько протянули пальцами и пальцы ли это вообще.
// В событиях wheel нет ни касания, ни отрыва. Но инерция только затухает, а живые пальцы
// то ускоряются, то замедляются, и новое касание всегда начинается с почти нулевой скорости.
(() => {
  const PULL = 1 / 3; // сколько тянуть: доля высоты окна
  const PULL_MIN = 220; // …но не меньше, пикселей
  const STILL = 900; // сколько страница должна простоять наверху до жеста, мс: лишние броски вдогонку бывают до 640
  const GAP = 250; // пальцы замерли или отпущены: жест кончился, мс
  const FADE_MS = 150; // столько без признаков пальцев терпим, мс
  const FADE = 0.88; // …если скорость за это время упала ниже этой доли
  const EVEN = 0.95; // …а выше этой — тянут ровно
  const LULL = 250; // похоже на инерцию, но, может, пальцы просто притормозили: столько ждём, мс
  const SHOW = 0.15; // с какой доли появляется круг

  // Первое событие мыши на Mac: сдвиг 4,0002 и дальше дробный (wheelDelta от 12) или сразу 40 (120).
  // У тачпада сдвиги целые и начинаются с пары пикселей.
  const mouse = (d, wheelDelta) => wheelDelta >= 120 || (wheelDelta >= 12 && !Number.isInteger(d));

  // Следит за всеми событиями: не коснулись ли тачпада заново
  class Watch {
    constructor(still) {
      this.still = still; // с какого времени страница стоит
      this.t = -1e9;
      this.v = 0;
    }
    moved(t) {
      this.still = Math.max(this.still, t);
    }
    // true — это начало нового движения вверх, и страница до него постояла
    touch(t, dy) {
      const gap = Math.max(t - this.t, 4);
      const v = Math.abs(dy) / Math.min(gap, 100);
      const was = this.v;
      this.t = t;
      this.v = v;
      const anew = gap >= GAP || (was >= 0.5 ? v < was * 0.4 : v > was * 1.4);
      if (!anew || dy > 0) return false;
      if (t - this.still >= STILL) return true;
      if (was >= 0.5 || gap >= GAP) this.still = t; // бросок вдогонку: снова ждём, пока человек остановится
      return false;
    }
  }

  // Одно движение от касания
  class Pull {
    constructor(height) {
      this.need = Math.max(PULL_MIN, height * PULL);
      this.sure = 0; // засчитано
      this.wait = 0; // ещё не ясно, пальцы ли это
      this.x = this.y = this.back = this.n = this.rare = 0;
      this.t = this.d = this.v = 0;
      this.near = []; // последние события, для ровной скорости
      this.level = 0;
      this.since = 0;
      this.touch = false;
    }
    get part() {
      return Math.min(1, this.sure / this.need);
    }
    // одно событие; true — жест продолжается, false — это уже не он
    add(t, dx, dy, wheelDelta) {
      const gap = this.n ? t - this.t : 8;
      if (gap > GAP) return false;
      const dt = Math.max(gap, 4);
      if (!this.n++) this.since = t;
      this.t = t;
      this.x += Math.abs(dx);
      if (dy > 0) this.back += dy;
      if (this.back > 4) return false; // повели обратно
      const d = Math.max(0, -dy);
      if (d && !this.touch) {
        if (mouse(d, Math.abs(wheelDelta))) return false;
        this.touch = true;
      }
      this.y += d;
      if (gap > 45) this.rare++;
      if (this.rare > 2 && this.rare > this.n / 2) return false; // щелчки колеса редкие, тачпад шлёт события каждые 8–17 мс
      if (this.x > 15 && this.x > this.y * 0.6) return false; // вбок: назад или вперёд

      const v = d / dt;
      this.wait += d;
      this.near.push([dt, d]);
      let ms = 0, px = 0;
      for (let i = this.near.length - 1; i >= 0; i--) {
        if (ms >= 48) {
          this.near.splice(0, i + 1);
          break;
        }
        ms += this.near[i][0];
        px += this.near[i][1];
      }
      const smooth = px / ms;
      // скорость выросла: пальцы. Сравниваем и сдвиг, и скорость: события бывают склеены по два
      if (this.n > 1 && d > this.d && v > this.v * 1.12) this.count(t, smooth);
      else {
        this.level = Math.max(this.level, smooth);
        if (t - this.since >= FADE_MS) {
          if (smooth < this.level * FADE) this.wait = 0; // пройденное с последнего ускорения сделала инерция
          else if (smooth >= this.level * EVEN) this.count(t, smooth); // между ними ещё не ясно, ждём
          if (t - this.since >= FADE_MS + LULL) return false;
        }
      }
      this.d = d;
      this.v = v;
      return true;
    }
    count(t, level) {
      this.sure += this.wait;
      this.wait = 0;
      this.since = t;
      this.level = level;
    }
  }

  // — цвет круга: оттенок сайта, а светлота обратная фону, чтобы круг не сливался

  // sRGB 0–255 → OKLCH: светлота 0–1, насыщенность, оттенок
  function oklch([r, g, b]) {
    const [R, G, B] = [r, g, b].map((c) => ((c /= 255) <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
    const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
    const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
    const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
    const k = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
    return { l: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, c: Math.hypot(a, k), h: ((Math.atan2(k, a) * 180) / Math.PI + 360) % 360 };
  }
  const BLUE = 238;
  // цвета сайта [[rgb, вес]…] → главный оттенок; бесцветный сайт — синий
  function hue(colors) {
    const bins = new Map();
    for (const [rgb, weight] of colors) {
      const { l, c, h } = oklch(rgb);
      if (c < 0.06 || l < 0.2 || l > 0.95) continue;
      const k = Math.round(h / 30) % 12;
      const w = weight * Math.min(c, 0.2);
      const b = bins.get(k) || { w: 0, x: 0, y: 0 };
      b.w += w;
      b.x += w * Math.cos((h * Math.PI) / 180);
      b.y += w * Math.sin((h * Math.PI) / 180);
      bins.set(k, b);
    }
    const top = [...bins.values()].sort((a, b) => b.w - a.w)[0];
    return top ? ((Math.atan2(top.y, top.x) * 180) / Math.PI + 360) % 360 : BLUE;
  }
  // на тёмном фоне светлый круг, на светлом тёмный
  const paint = (h, light) => {
    const at = (l, c) => `oklch(${l} ${c} ${Math.round(h)})`;
    return light
      ? { back: at(0.42, 0.13), line: at(0.57, 0.12), main: at(0.92, 0.05), edge: "rgb(255 255 255/.7)" }
      : { back: at(0.92, 0.025), line: at(0.79, 0.045), main: at(0.46, 0.13), edge: "rgb(0 0 0/.35)" };
  };

  globalThis.PullCore = { Watch, Pull, STILL, GAP, SHOW, oklch, hue, paint };
})();
