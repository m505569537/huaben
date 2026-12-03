/**
 * 工具链公用：定位游戏、沙箱加载剧本、枚举路径
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const GAMES_DIR = path.join(ROOT, 'games');

/** 列出所有游戏目录（含 story.js 的） */
export function listGames() {
  if (!fs.existsSync(GAMES_DIR)) return [];
  return fs.readdirSync(GAMES_DIR, { withFileTypes: true })
    .filter(d => d.isDirectory() && fs.existsSync(path.join(GAMES_DIR, d.name, 'story.js')))
    .map(d => d.name)
    .sort();
}

/** 在沙箱里执行 story.js，拿到 STORY 对象 */
export function loadGame(id) {
  const file = path.join(GAMES_DIR, id, 'story.js');
  if (!fs.existsSync(file)) throw new Error(`找不到剧本文件：${path.relative(ROOT, file)}`);
  const ctx = vm.createContext({ console });
  vm.runInContext(
    fs.readFileSync(file, 'utf8') + '\n;globalThis.__STORY__ = STORY;',
    ctx,
    { filename: file }
  );
  const story = ctx.__STORY__;
  if (!story || !story.nodes) throw new Error(`${path.relative(ROOT, file)} 里没有导出合法的 STORY 对象`);
  return story;
}

export const MAX_PATHS = 200000;

/** 章节终点带 next 时，它是中转站，不是最终结局。 */
function chapterNext(story, n) {
  const nx = n && n.ending && n.ending.type === 'chapter' && n.ending.next;
  return nx && story.nodes[nx] ? nx : null;
}

/**
 * 穷举所有通关路径：一边走一边结算数值和标记，用来判断
 * 「这个结局到底够不够得着」「这个选项是不是永远点不到」
 */
function samplePaths(story, samples) {
  const statKeys = story.stats.map(s => s.key);
  const initStats = Object.fromEntries(story.stats.map(s => [s.key, s.init]));
  const results = [];
  const reached = new Set();
  const usedChoices = new Map();
  const cycles = [];
  let truncated = false;

  const clamp = (n, min, max) => Math.max(min, Math.min(max, n));

  const initialState = () => ({
    stats: { ...initStats },
    flags: {},
    items: {},
    relations: {},
    rep: {},
    realm: (story.meta && story.meta.realm) || '凡人',
  });

  const cloneState = st => ({
    stats: { ...st.stats },
    flags: { ...st.flags },
    items: { ...st.items },
    relations: { ...st.relations },
    rep: { ...st.rep },
    realm: st.realm,
  });

  function apply(eff, st) {
    if (!eff) return;
    for (const k of Object.keys(eff)) {
      const v = eff[k];
      if (k === 'flags') { (v || []).forEach(f => { st.flags[f] = true; }); continue; }
      if (k === 'items') {
        for (const n of Object.keys(v || {})) st.items[n] = Math.max(0, (st.items[n] || 0) + v[n]);
        continue;
      }
      if (k === 'relations') {
        for (const n of Object.keys(v || {})) st.relations[n] = clamp((st.relations[n] || 0) + v[n], -100, 100);
        continue;
      }
      if (k === 'rep') {
        for (const n of Object.keys(v || {})) st.rep[n] = clamp((st.rep[n] || 0) + v[n], -100, 100);
        continue;
      }
      if (k === 'realm') { st.realm = String(v); continue; }
      if (typeof v === 'number') {
        const cfg = story.stats.find(s => s.key === k);
        if (!cfg) continue;
        st.stats[k] = Math.max(cfg.min, Math.min(cfg.max, (st.stats[k] ?? cfg.init) + v));
      } else if (typeof v === 'boolean') {
        st.flags[k] = v;
      }
    }
  }

  function evalCond(expr, st) {
    if (!expr) return true;
    try {
      const scope = {
        has: f => !!st.flags[f],
        item: n => st.items[n] || 0,
        rel: n => st.relations[n] || 0,
        rep: n => st.rep[n] || 0,
      };
      for (const k of statKeys) scope[k] = st.stats[k];
      return !!new Function(...Object.keys(scope), 'return (' + expr + ')')(...Object.values(scope));
    } catch {
      return true;
    }
  }

  // 固定种子，保证每次校验结果一致
  let seed = 0x9e3779b9;
  const rand = () => {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  for (let n = 0; n < samples; n++) {
    if (results.length >= MAX_PATHS) { truncated = true; break; }
    let st = initialState();
    let id = story.start;
    const path = new Set();
    let depth = 0;
    while (id && depth <= 500) {
      const node = story.nodes[id];
      if (!node) break;
      if (path.has(id)) { cycles.push([...path, id].join(' → ')); break; }

      reached.add(id);
      apply(node.effect, st);
      path.add(id);

      if (node.ending) {
        const cn = chapterNext(story, node);
        if (cn) { id = cn; continue; }
        results.push({
          end: node.ending.title || id,
          stats: st.stats, flags: st.flags, items: st.items,
          relations: st.relations, rep: st.rep, realm: st.realm, depth,
        });
        break;
      }

      let list = node.choices;
      if (!list && node.next) list = [{ text: '（继续）', next: node.next }];
      if (!list) break;

      const avail = list.map((c, i) => ({ c, i })).filter(o => evalCond(o.c.require, st));
      if (!avail.length) break;

      const pick = avail[Math.floor(rand() * avail.length)];
      usedChoices.set(`${id}#${pick.i}`, (usedChoices.get(`${id}#${pick.i}`) || 0) + 1);
      apply(pick.c.effect, st);
      id = pick.c.next;
      depth++;
    }
  }

  return {
    results, reached, usedChoices, cycles, truncated, statKeys,
    dedupe: false, beam: 0, sample: samples,
  };
}

export function enumeratePaths(story, options = {}) {
  if (options.sample) return samplePaths(story, options.sample);
  const dedupe = !!options.dedupe;
  const beam = options.beam || 0;
  const perNode = new Map();
  const statKeys = story.stats.map(s => s.key);
  const initStats = Object.fromEntries(story.stats.map(s => [s.key, s.init]));

  const results = [];
  const reached = new Set();
  const usedChoices = new Map();
  const cycles = [];
  const seenStates = new Set();
  let truncated = false;

  const stableObj = o => Object.keys(o || {}).sort().map(k => k + ':' + o[k]).join(',');
  const stateKey = (id, st) => id + '|' +
    stableObj(st.stats) + '|' + stableObj(st.flags) + '|' +
    stableObj(st.items) + '|' + stableObj(st.relations) + '|' +
    stableObj(st.rep) + '|' + st.realm;

  const cloneState = st => ({
    stats: { ...st.stats },
    flags: { ...st.flags },
    items: { ...st.items },
    relations: { ...st.relations },
    rep: { ...st.rep },
    realm: st.realm,
  });

  function initialState() {
    return {
      stats: { ...initStats },
      flags: {},
      items: {},
      relations: {},
      rep: {},
      realm: (story.meta && story.meta.realm) || '凡人',
    };
  }

  function clamp(n, min, max) { return Math.max(min, Math.min(max, n)); }

  function apply(eff, st) {
    if (!eff) return;
    for (const k of Object.keys(eff)) {
      const v = eff[k];
      if (k === 'flags') { (v || []).forEach(f => { st.flags[f] = true; }); continue; }
      if (k === 'items') {
        for (const n of Object.keys(v || {})) st.items[n] = Math.max(0, (st.items[n] || 0) + v[n]);
        continue;
      }
      if (k === 'relations') {
        for (const n of Object.keys(v || {})) st.relations[n] = clamp((st.relations[n] || 0) + v[n], -100, 100);
        continue;
      }
      if (k === 'rep') {
        for (const n of Object.keys(v || {})) st.rep[n] = clamp((st.rep[n] || 0) + v[n], -100, 100);
        continue;
      }
      if (k === 'realm') { st.realm = String(v); continue; }
      if (typeof v === 'number') {
        const cfg = story.stats.find(s => s.key === k);
        if (!cfg) continue;
        st.stats[k] = Math.max(cfg.min, Math.min(cfg.max, (st.stats[k] ?? cfg.init) + v));
      } else if (typeof v === 'boolean') {
        st.flags[k] = v;
      }
    }
  }

  function evalCond(expr, st) {
    if (!expr) return true;
    try {
      const scope = {
        has: f => !!st.flags[f],
        item: n => st.items[n] || 0,
        rel: n => st.relations[n] || 0,
        rep: n => st.rep[n] || 0,
      };
      for (const k of statKeys) scope[k] = st.stats[k];
      return !!new Function(...Object.keys(scope), 'return (' + expr + ')')(...Object.values(scope));
    } catch {
      return true;
    }
  }

  function walk(id, state, onPath, depth) {
    if (results.length >= MAX_PATHS) { truncated = true; return; }
    const n = story.nodes[id];
    if (!n || depth > 500) return;
    if (onPath.has(id)) { cycles.push([...onPath, id].join(' → ')); return; }

    reached.add(id);
    const st = cloneState(state);
    apply(n.effect, st);

    if (dedupe) {
      const key = stateKey(id, st);
      if (seenStates.has(key)) return;
      seenStates.add(key);
    }
    if (beam) {
      const c = (perNode.get(id) || 0) + 1;
      if (c > beam) return;
      perNode.set(id, c);
    }

    const nextPath = new Set(onPath);
    nextPath.add(id);

    if (n.ending) {
      const cn = chapterNext(story, n);
      if (cn) { walk(cn, st, nextPath, depth + 1); return; }
      results.push({
        end: n.ending.title || id,
        stats: st.stats,
        flags: st.flags,
        items: st.items,
        relations: st.relations,
        rep: st.rep,
        realm: st.realm,
        depth,
      });
      return;
    }

    let list = n.choices;
    if (!list && n.next) list = [{ text: '（继续）', next: n.next }];
    if (!list) return;

    list.forEach((c, i) => {
      if (!evalCond(c.require, st)) return;
      usedChoices.set(`${id}#${i}`, (usedChoices.get(`${id}#${i}`) || 0) + 1);
      const s2 = cloneState(st);
      apply(c.effect, s2);
      walk(c.next, s2, nextPath, depth + 1);
    });
  }

  walk(story.start, initialState(), new Set(), 0);

  return { results, reached, usedChoices, cycles, truncated, statKeys, dedupe, beam };
}
