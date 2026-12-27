// Значки из SVG: node icons/src/make.mjs
import { readFileSync, writeFileSync } from "node:fs";
import { launch, sleep } from "../../tests/cdp.mjs";
const b = await launch();
const { targetId } = await b.send("Target.createTarget", { url: "about:blank" });
const { sessionId } = await b.send("Target.attachToTarget", { targetId, flatten: true });
await b.send("Emulation.setDefaultBackgroundColorOverride", { color: { r: 0, g: 0, b: 0, a: 0 } }, sessionId);
for (const s of [16, 32, 48, 128]) {
  const svg = readFileSync(new URL(s < 32 ? "icon-small.svg" : "icon.svg", import.meta.url), "utf8");
  await b.send("Emulation.setDeviceMetricsOverride", { width: s, height: s, deviceScaleFactor: 1, mobile: false }, sessionId);
  await b.send("Runtime.evaluate", { expression: `document.body.style.margin=0;document.body.innerHTML=${JSON.stringify(svg.replace("<svg ", `<svg style="display:block;width:${s}px;height:${s}px" `))}` }, sessionId);
  await sleep(100);
  const { data } = await b.send("Page.captureScreenshot", { format: "png" }, sessionId);
  writeFileSync(new URL(`../${s}.png`, import.meta.url), Buffer.from(data, "base64"));
}
await b.close();
