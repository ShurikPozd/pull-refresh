// Логика жеста без страницы: сколько протянули пальцами и пальцы ли это вообще.
// В событиях wheel нет ни начала жеста, ни отрыва пальцев. Но инерция только затухает,
// а живые пальцы всё время то чуть быстрее, то чуть медленнее. Поэтому пройденное засчитывается,
// лишь когда после него скорость выросла или держится ровно. Просто затухает — пальцев уже нет.
(() => {
  const PULL = 1 / 3; // сколько тянуть: доля высоты окна
  const PULL_MIN = 220; // …но не меньше, пикселей
  const MIN_MS = 500; // быстрее этого круг не заполнить: рывок так долго не длится
  const REST = 500; // столько тишины отделяет новый жест от прежней прокрутки, мс
  const GAP = 250; // пальцы замерли или отпущены: жест кончился, мс
  const FADE_MS = 150; // столько без признаков пальцев терпим, мс
  const FADE = 0.88; // …если скорость за это время упала ниже этой доли
  const EVEN = 0.95; // …а выше этой — тянут ровно
  const DROP = 0.25; // резкий провал скорости: пальцы переставили, это уже второй бросок
  const SHOW = 0.35; // с какой доли появляется круг
  // Первое событие мыши на Mac: сдвиг 4,0002 и дальше дробный (wheelDelta от 12) или сразу 40 (120).
  // У тачпада сдвиги целые и начинаются с пары пикселей.
  const mouse = (d, wheelDelta) => wheelDelta >= 120 || (wheelDelta >= 12 && !Number.isInteger(d));

  class Pull {
    constructor(height) {
      this.need = Math.max(PULL_MIN, height * PULL);
      this.sure = 0; // засчитано
      this.wait = 0; // ещё не ясно, пальцы ли это
      this.x = this.y = this.back = this.n = 0;
      this.last = this.t = this.d = this.v = 0;
      this.near = []; // последние события, для ровной скорости
      this.level = 0;
      this.since = 0;
      this.touch = false;
    }
    get part() {
      return Math.min(1, this.sure / this.need);
    }
    // одно событие; true — жест продолжается, false — это не жест
    add(t, dx, dy, wheelDelta) {
      const gap = this.n ? t - this.t : 8;
      if (this.n && gap > GAP) return false;
      const dt = Math.max(gap, 4);
      if (!this.n) this.since = t;
      this.n++;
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
      if (this.x > 15 && this.x > this.y * 0.6) return false; // вбок: назад или вперёд

      const v = d / dt;
      this.wait += Math.min(d, (this.need / MIN_MS) * Math.min(dt, 24));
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
      if (this.level > 0.3 && v < this.level * DROP) return false;
      // скорость выросла: пальцы. Сравниваем и сдвиг, и скорость: события бывают склеены по два
      if (this.n > 1 && d > this.d && v > this.v * 1.12) this.count(t, smooth);
      else {
        this.level = Math.max(this.level, smooth);
        if (t - this.since >= FADE_MS) {
          if (smooth < this.level * FADE) return false;
          if (smooth >= this.level * EVEN) this.count(t, smooth); // между ними ещё не ясно, ждём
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

  globalThis.PullCore = { Pull, REST, GAP, SHOW, MIN_MS };
})();
