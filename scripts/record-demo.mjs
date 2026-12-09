import puppeteer from 'puppeteer-core';

const BASE = 'http://localhost:3211';
const OUT = process.argv[2] ?? 'tapescope.webm';
const W = 1440, H = 810;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await puppeteer.launch({
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true,
  args: [`--window-size=${W},${H}`, '--enable-gpu', '--use-angle=metal', '--ignore-gpu-blocklist', '--hide-scrollbars'],
  defaultViewport: { width: W, height: H, deviceScaleFactor: 1 },
});
const page = await browser.newPage();

// Skip the first-visit tour, and draw a cursor (headless capture has none).
await page.evaluateOnNewDocument(() => {
  localStorage.setItem('tapescope:tour-seen', '1');
  addEventListener('DOMContentLoaded', () => {
    const dot = document.createElement('div');
    dot.style.cssText =
      'position:fixed;z-index:99999;left:0;top:0;width:18px;height:18px;margin:-9px 0 0 -9px;border-radius:50%;' +
      'background:rgba(255,255,255,.9);box-shadow:0 0 0 2px rgba(0,0,0,.35);pointer-events:none;transition:transform .12s';
    document.body.appendChild(dot);
    addEventListener('pointermove', (e) => { dot.style.left = e.clientX + 'px'; dot.style.top = e.clientY + 'px'; }, true);
    addEventListener('pointerdown', () => (dot.style.transform = 'scale(.6)'), true);
    addEventListener('pointerup', () => (dot.style.transform = ''), true);
  });
});

let mouse = { x: W / 2, y: H / 2 };
async function moveTo(x, y, ms = 700) {
  const steps = Math.max(8, Math.round(ms / 16));
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2; // ease in-out
    await page.mouse.move(mouse.x + (x - mouse.x) * e, mouse.y + (y - mouse.y) * e);
    await sleep(ms / steps);
  }
  mouse = { x, y };
}
async function centerOf(find) {
  const box = await page.evaluate(find);
  if (!box) throw new Error('element not found: ' + find);
  return box;
}
const byText = (selector, text) => `(() => {
  const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find((e) => e.textContent.trim().startsWith(${JSON.stringify(text)}));
  if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
})()`;
async function click(selector, text, pause = 500) {
  const { x, y } = await centerOf(byText(selector, text));
  await moveTo(x, y);
  await sleep(150);
  await page.mouse.down(); await sleep(70); await page.mouse.up();
  await sleep(pause);
}

try {
await page.goto(BASE + '/', { waitUntil: 'networkidle2' });
const gl = await page.evaluate(() => !!document.createElement('canvas').getContext('webgl2'));
if (!gl) throw new Error('WebGL2 is not available in headless Chrome');
// Let the landing demo boot before the camera rolls.
await page.waitForFunction(() => document.body.innerText.includes('Running right now'), { timeout: 60000 });
await moveTo(W / 2, H / 2, 10);

const recorder = await page.screencast({ path: OUT, fps: 30, quality: 12 });

// 1. Landing page: the live demo painting.
await sleep(4500);
await moveTo(760, 470, 900);
await sleep(1200);

// 2. A look at the directory.
await page.evaluate(() => document.querySelector('.overflow-y-auto').scrollTo({ top: 900, behavior: 'smooth' }));
await sleep(2600);
await page.evaluate(() => document.querySelector('.overflow-y-auto').scrollTo({ top: 0, behavior: 'smooth' }));
await sleep(1400);

// 3. Open the chip.
await click('a span', 'Open this chip', 0);
await page.waitForFunction(() => document.body.innerText.includes('Run the chip'), { timeout: 60000 });
await sleep(1500);

// 4. Run it.
await click('button', 'Run', 5500);

// 5. Tilt into 3D and orbit.
await click('button', '3D', 1200);
await moveTo(640, 430, 600);
await page.mouse.down({ button: 'right' });
await moveTo(900, 380, 2600);
await moveTo(760, 470, 1800);
await page.mouse.up({ button: 'right' });
await sleep(800);

// 6. Which gates is it made of?
await click('button', 'Cells', 900);
await click('button', 'dfxtp', 2600);
await click('button', 'nand2', 2200);
await page.keyboard.press('Escape');
await sleep(500);

// 7. Back to flat, trace the clock.
await click('button', 'Layers', 500);
await click('button', 'Flat', 900);
await click('button', 'clk', 1800);
await click('button', 'Zoom to it', 3000);
await click('button', 'Fit', 1500);
await page.keyboard.press('Escape');
await sleep(2500);

await recorder.stop();
console.log('saved', OUT);
} finally {
  await browser.close();
}
