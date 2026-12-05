#!/usr/bin/env node
// 无依赖浏览器 smoke：启动本地 server + headless Chrome，走一局终章并打开故人录。
// 用法：npm run smoke
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = 8770;
const CDP_PORT = 9333;
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

if (!existsSync(CHROME)) {
  console.log('skip: 没有找到 Chrome');
  process.exit(0);
}

let server, chrome, ws;
const clean = () => {
  try { ws && ws.close(); } catch {}
  try { chrome && chrome.kill('SIGKILL'); } catch {}
  try { server && server.kill('SIGKILL'); } catch {}
};
process.on('exit', clean);
process.on('SIGINT', () => { clean(); process.exit(130); });

const serverP = spawn('python3', ['tools/http-server.py', String(PORT)], { cwd: ROOT, stdio: 'ignore' });
server = serverP;
const chromeP = spawn(CHROME, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  '--no-sandbox', '--disable-dev-shm-usage',
  '--remote-debugging-port=' + CDP_PORT,
  '--user-data-dir=/tmp/huaben-smoke-' + process.pid,
  `http://127.0.0.1:${PORT}/engine/index.html?game=renjian`,
], { stdio: 'ignore' });
chrome = chromeP;

async function waitJson(url, tries = 80) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url);
      if (r.ok) return await r.json();
    } catch {}
    await sleep(250);
  }
  throw new Error('timeout: ' + url);
}

const list = await waitJson(`http://127.0.0.1:${CDP_PORT}/json/list`);
const page = list.find(t => t.type === 'page');
if (!page) throw new Error('no page target');

ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  ws.addEventListener('open', resolve, { once: true });
  ws.addEventListener('error', reject, { once: true });
});
let seq = 0;
const pending = new Map();
ws.addEventListener('message', ev => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
});
function cdp(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, m => m.error ? reject(new Error(m.error.message)) : resolve(m.result));
    ws.send(JSON.stringify({ id, method, params }));
  });
}
async function ev(expression) {
  const r = await cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.text || 'evaluate failed');
  return r.result ? r.result.value : undefined;
}
async function waitFor(expression, tries = 60) {
  for (let i = 0; i < tries; i++) {
    if (await ev(expression)) return true;
    await sleep(150);
  }
  throw new Error('timeout: ' + expression);
}

await cdp('Runtime.enable');
await cdp('Page.enable');
await sleep(600);

const save = {
  stats: { 修为: 30, 道心: 90, 灵石: 0 },
  flags: {
    '所执·执诺': true, '人间道': true, '青崖宗重建': true, '裴照残': true,
    '见雪掌权': true, '苏晚知道': true, '剑折': true, '镇子被盯': true,
    '天幕': true, '见过·苏晚': true, '见过·沈青梧': true, '见过·阿萤': true,
    '见过·陆见雪': true, '见过·老周': true, '见过·裴照': true,
    '见过·陆承渊': true, '见过·陆玄机': true,
  },
  items: { 铜钱: 1 },
  relations: { 苏晚: 7, 沈青梧: 6, 阿萤: 8, 裴照: 4, 陆见雪: 6 },
  rep: {}, realm: '炼虚', age: 20, node: 'e_ch12',
  chapter: '第十二章 · 北冥', log: [], path: [{ n: 'e_ch12' }],
};
await ev(`localStorage.setItem('huaben.save.renjian', ${JSON.stringify(JSON.stringify(save))})`);
await cdp('Page.reload', { ignoreCache: true });
await sleep(900);
await waitFor(`!!document.querySelector('#btn-continue') && !document.querySelector('#btn-continue').hidden`);
await ev(`document.querySelector('#btn-continue').click()`);
await sleep(600);
await waitFor(`document.querySelector('#end-title')?.textContent === '人间'`);
await ev(`document.querySelector('#btn-end-continue').click()`);
await sleep(600);

const plan = ['去青崖宗看看。', '回人间，不选任何人。'];
let pi = 0;
for (let step = 0; step < 80; step++) {
  const st = await ev(`(() => ({
    end: document.querySelector('#scr-end').classList.contains('is-on'),
    title: document.querySelector('#end-title')?.textContent || '',
    choices: [...document.querySelectorAll('.choice')].map(b => ({ t: b.textContent.trim(), locked: b.classList.contains('is-locked') })),
  }))()`);
  if (st.end) {
    if (st.title === '人间道') break;
    if (st.title === '人间') {
      await ev(`document.querySelector('#btn-end-continue').click()`);
      await sleep(500);
      continue;
    }
    throw new Error('unexpected ending: ' + st.title);
  }
  if (st.choices.length > 1) {
    const kw = plan[pi] || '';
    const hit = st.choices.find(c => kw && c.t.includes(kw) && !c.locked);
    if (hit) pi++;
    await ev(`(() => {
      const kw = ${JSON.stringify(hit ? kw : '')};
      const b = [...document.querySelectorAll('.choice')].find(x =>
        !x.classList.contains('is-locked') && (!kw || x.textContent.includes(kw)) && !x.classList.contains('is-dead'));
      if (b) b.click();
    })()`);
  } else {
    await ev(`(() => {
      const b = [...document.querySelectorAll('.choice')].find(x => !x.classList.contains('is-locked') && !x.classList.contains('is-dead'));
      if (b) b.click();
    })()`);
  }
  await sleep(300);
  await ev(`document.querySelector('#stage').click()`);
}

const title = await ev(`document.querySelector('#end-title').textContent`);
if (title !== '人间道') throw new Error('main ending not reached: ' + title);
await ev(`document.querySelector('#btn-end-records').click()`);
await sleep(400);
const records = await ev(`document.querySelector('#records-body').innerText`);
for (const name of ['苏晚', '陆玄机', '敌 友']) {
  if (!records.includes(name)) throw new Error('records missing: ' + name);
}
console.log('ok: 人间道 + 故人录');
console.log('records\n' + records.split('\n').slice(0, 12).join('\n'));

async function runCase(label, node, overrides, choice, expected) {
  const s = JSON.parse(JSON.stringify(save));
  s.node = node;
  Object.assign(s, overrides || {});
  await ev(`localStorage.setItem('huaben.save.renjian', ${JSON.stringify(JSON.stringify(s))})`);
  await cdp('Page.reload', { ignoreCache: true });
  await sleep(900);
  await waitFor(`!!document.querySelector('#btn-continue') && !document.querySelector('#btn-continue').hidden`);
  await ev(`document.querySelector('#btn-continue').click()`);
  await sleep(700);
  const hit = await ev(`(() => {
    const b = [...document.querySelectorAll('.choice')].find(x => !x.classList.contains('is-locked') && x.textContent.includes(${JSON.stringify(choice)}));
    if (!b) return false;
    b.click(); return true;
  })()`);
  if (!hit) throw new Error(label + ': choice not found: ' + choice);
  await sleep(700);
  const got = await ev(`document.querySelector('#end-title').textContent`);
  if (got !== expected) throw new Error(label + ': expected ' + expected + ', got ' + got);
  console.log('ok: ' + label + ' -> ' + got);
}

await runCase('人物结局', 'c13_5', { relations: { 苏晚: 8, 沈青梧: 8, 阿萤: 8, 裴照: 8, 陆见雪: 7 } }, '回青溪，和苏晚开酒肆。', '人间烟火');
await runCase('隐藏结局', 'c13_6', {
  stats: { 修为: 30, 道心: 95, 灵石: 0 },
  flags: { ...save.flags, '所执·执雨': true },
  items: { 铜钱: 1 },
  relations: { 苏晚: 8, 沈青梧: 8, 阿萤: 8, 裴照: 8, 陆见雪: 7 },
}, '把铜钱放在母亲碑前。', '一文钱');
await runCase('失败结局', 'c13_6', {
  stats: { 修为: 30, 道心: 60, 灵石: 0 },
}, '放弃。', '道消');

clean();
process.exit(0);
