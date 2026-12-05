#!/usr/bin/env node
/**
 * 剧本校验器 —— 发布前必须跑通
 *
 *   node tools/validate.mjs            校验全部游戏
 *   node tools/validate.mjs zhiwei     只校验一个
 *
 * 它检查两类问题：
 *   结构类：断线节点、没有兜底的选项、用错的数值名、条件写错
 *   玩法类：穷举所有路径，看每个结局能不能真的走到、每个选项是不是永远点不到
 *
 * 退出码：0 = 通过，1 = 有错误
 */
import { listGames, loadGame, countPaths, exploreStates, extremeStats } from './lib.mjs';
import { enumeratePaths, MAX_PATHS } from './lib-rich.mjs';

const C = {
  ok: s => `\x1b[32m${s}\x1b[0m`,
  bad: s => `\x1b[31m${s}\x1b[0m`,
  warn: s => `\x1b[33m${s}\x1b[0m`,
  dim: s => `\x1b[2m${s}\x1b[0m`,
  bold: s => `\x1b[1m${s}\x1b[0m`,
};

const RESERVED = new Set([
  'has', 'item', 'rel', 'rep', 'true', 'false', 'null', 'undefined', 'typeof', 'new', 'void',
  'in', 'of', 'this', 'NaN', 'Infinity',
]);

function idTokens(expr) {
  const bare = String(expr)
    .replace(/'[^']*'/g, "''")
    .replace(/"[^"]*"/g, '""')
    .replace(/`[^`]*`/g, '``');
  return (bare.match(/[A-Za-z_$\u4e00-\u9fa5][A-Za-z0-9_$\u4e00-\u9fa5]*/g) || [])
    .filter(t => !RESERVED.has(t));
}

  /** 剧本里只要出现富状态/变体，就必须走富状态遍历，不能靠作者记得写 pathMode。 */
  function needsRich(story) {
    const richKeys = new Set(['items', 'relations', 'rep', 'realm']);
    for (const n of Object.values(story.nodes || {})) {
      const boxes = [n.effect, ...((n.choices || []).map(c => c.effect))];
      for (const box of boxes) {
        if (box && Object.keys(box).some(k => richKeys.has(k))) return true;
      }
      if (n.variants && n.variants.length) return true;
      for (const c of n.choices || []) {
        if (c.require && /\b(item|rel|rep)\s*\(/.test(c.require)) return true;
      }
    }
    return false;
  }

function validateGame(id) {
  const errors = [];
  const warns = [];
  let story;
  try {
    story = loadGame(id);
  } catch (e) {
    return { id, errors: [e.message], warns, stats: null };
  }

  const nodes = story.nodes;
  const statKeys = (story.stats || []).map(s => s.key);
  const nodeIds = Object.keys(nodes);

  // ---------- 基本字段 ----------
  if (!story.meta || !story.meta.title) errors.push('meta.title 缺失');
  if (story.meta && story.meta.seal != null && typeof story.meta.seal !== 'string')
    errors.push('meta.seal 应该是字符串');
  if (story.meta && story.meta.realm != null && typeof story.meta.realm !== 'string')
    errors.push('meta.realm 应该是字符串');
  if (story.meta && story.meta.age != null && typeof story.meta.age !== 'number')
    errors.push('meta.age 应该是数字');
  if (!Array.isArray(story.stats) || !story.stats.length) errors.push('stats 缺失或为空');
  for (const s of story.stats || []) {
    if (typeof s.init !== 'number') errors.push(`数值「${s.key}」缺少 init`);
    if (typeof s.min !== 'number' || typeof s.max !== 'number') errors.push(`数值「${s.key}」缺少 min/max`);
    if (s.max <= s.min) errors.push(`数值「${s.key}」的 max 必须大于 min`);
    if (typeof s.init === 'number' && (s.init < s.min || s.init > s.max))
      errors.push(`数值「${s.key}」的 init 超出 [min, max]`);
  }
  if (!nodes[story.start]) errors.push(`start 指向不存在的节点：${story.start}`);

  // 人物表：关系键必须是 characters 里登记过的人
  const charKeys = new Set();
  for (const c of story.characters || []) {
    if (!c || typeof c.key !== 'string' || !c.key) {
      errors.push('characters 里有缺少 key 的条目');
      continue;
    }
    if (charKeys.has(c.key)) errors.push(`characters 里「${c.key}」重复登记`);
    charKeys.add(c.key);
  }
  const aliases = (story.meta && story.meta.saveAliases) || {};
  for (const [oldKey, newKey] of Object.entries(aliases.relations || {})) {
    if (!charKeys.has(newKey)) errors.push(`saveAliases.relations 的「${newKey}」不在 characters 里`);
    if (!oldKey) errors.push('saveAliases.relations 有空键');
  }

  const records = (story.meta && story.meta.records) || {};
  for (const group of ['friends', 'enemies']) {
    const list = records[group];
    if (list == null) continue;
    if (!Array.isArray(list)) {
      errors.push(`meta.records.${group} 应该是数组`);
      continue;
    }
    list.forEach((r, i) => {
      const where = `meta.records.${group}[${i + 1}]`;
      if (!r || !r.name || !r.text) errors.push(`${where} 缺少 name/text`);
      if (r && r.name && !charKeys.has(r.name))
        errors.push(`${where} 的「${r.name}」不在 characters 里`);
      if (r && r.require) {
        try {
          new Function('has', 'item', 'rel', 'rep', ...statKeys, 'return (' + r.require + ')');
        } catch (e) {
          errors.push(`${where} 的 require 写法有误：${e.message}`);
        }
      }
    });
  }

  // ---------- 逐节点 ----------
  const outTargets = new Map();
  for (const [nid, n] of Object.entries(nodes)) {
    const outs = [];
    if (n.next) outs.push(n.next);
    if (n.ending && n.ending.next) outs.push(n.ending.next);
    (n.choices || []).forEach(c => outs.push(c.next));
    outTargets.set(nid, outs);
    for (const t of outs) {
      if (t == null) errors.push(`「${nid}」有选项没写 next`);
      else if (!nodes[t]) errors.push(`「${nid}」指向不存在的节点「${t}」`);
    }

    // 走向图标注（可选字段）
    if (n.map != null && typeof n.map !== 'boolean')
      errors.push(`「${nid}」的 map 应该是布尔值`);
    if (n.mapTitle != null && typeof n.mapTitle !== 'string')
      errors.push(`「${nid}」的 mapTitle 应该是字符串`);
    if (n.event != null && typeof n.event !== 'string')
      errors.push(`「${nid}」的 event 应该是字符串`);

    if (n.ending) {
      if (n.choices || n.next) warns.push(`「${nid}」是结局节点，同时写了出口，出口会被忽略`);
      if (!n.ending.title) errors.push(`结局「${nid}」缺少 title`);
      if (n.ending.next != null) {
        if (n.ending.type !== 'chapter') warns.push(`「${nid}」不是章节终点，ending.next 会被忽略`);
        if (typeof n.ending.next !== 'string' || !nodes[n.ending.next])
          errors.push(`「${nid}」的 ending.next 指向不存在的节点「${n.ending.next}」`);
      }
    } else {
      if (!n.text) errors.push(`「${nid}」没有正文 text`);
      if (!n.next && !(n.choices || []).length) errors.push(`「${nid}」没有出口（next / choices / ending 都没有）`);
      if ((n.choices || []).length && !n.choices.some(c => !c.require))
        errors.push(`「${nid}」所有选项都带条件，玩家可能卡死——必须留一条无条件选项`);
      if ((n.choices || []).length > 6) warns.push(`「${nid}」有 ${n.choices.length} 个选项，手机上可能一屏放不下`);
    }

    // effect 里的数值名
    const checkEff = (eff, where) => {
      if (!eff) return;
      for (const k of Object.keys(eff)) {
        if (k === 'flags') {
          if (!Array.isArray(eff.flags)) errors.push(`${where} 的 flags 应该是数组`);
          continue;
        }
        if (k === 'items' || k === 'relations' || k === 'rep') {
          const box = eff[k];
          if (!box || typeof box !== 'object' || Array.isArray(box)) {
            errors.push(`${where} 的 ${k} 应该是对象`);
          } else {
            for (const n of Object.keys(box)) {
              if (typeof box[n] !== 'number') errors.push(`${where} 的 ${k}.${n} 应该是数字`);
              if (k === 'relations' && !charKeys.has(n))
                errors.push(`${where} 的关系键「${n}」不在 characters 表里`);
            }
          }
          continue;
        }
        if (k === 'realm') {
          if (typeof eff[k] !== 'string') errors.push(`${where} 的 realm 应该是字符串`);
          continue;
        }
        if (typeof eff[k] === 'number') {
          if (!statKeys.includes(k)) errors.push(`${where} 用了未定义的数值「${k}」`);
        } else if (typeof eff[k] !== 'boolean') {
          errors.push(`${where} 的「${k}」既不是数字也不是布尔值`);
        }
      }
    };
    if (n.variants != null) {
      if (!Array.isArray(n.variants)) {
        errors.push(`「${nid}」的 variants 应该是数组`);
      } else {
        n.variants.forEach((v, i) => {
          if (!v || typeof v !== 'object' || typeof v.text !== 'string' || !v.text)
            errors.push(`「${nid}」第 ${i + 1} 条 variants 缺少 text`);
          if (v && v.replace != null && typeof v.replace !== 'boolean')
            errors.push(`「${nid}」第 ${i + 1} 条 variants 的 replace 应该是布尔值`);
          if (v && v.require) {
            try {
              new Function('has', 'item', 'rel', 'rep', ...statKeys, 'return (' + v.require + ')');
            } catch (e) {
              errors.push(`「${nid}」第 ${i + 1} 条 variants 的 require 语法错误：${v.require}`);
            }
            for (const t of idTokens(v.require)) {
              if (!statKeys.includes(t)) errors.push(`「${nid}」第 ${i + 1} 条 variants 的 require 引用了不存在的名字「${t}」`);
            }
          }
        });
      }
    }

    checkEff(n.effect, `「${nid}」effect`);
    (n.choices || []).forEach((c, i) => {
      if (!c.text) errors.push(`「${nid}」第 ${i + 1} 个选项缺少 text`);
      if (c.mapText != null && typeof c.mapText !== 'string')
        errors.push(`「${nid}」第 ${i + 1} 个选项的 mapText 应该是字符串`);
      if (c.event != null && typeof c.event !== 'string')
        errors.push(`「${nid}」第 ${i + 1} 个选项的 event 应该是字符串`);
      checkEff(c.effect, `「${nid}」第 ${i + 1} 个选项的 effect`);
      if (c.require) {
        try {
          new Function('has', 'item', 'rel', 'rep', ...statKeys, 'return (' + c.require + ')');
        } catch (e) {
          errors.push(`「${nid}」第 ${i + 1} 个选项的 require 语法错误：${c.require}`);
        }
        for (const t of idTokens(c.require)) {
          if (!statKeys.includes(t)) errors.push(`「${nid}」第 ${i + 1} 个选项的 require 引用了不存在的名字「${t}」`);
        }
      }
    });
  }

  // ---------- 连通性 ----------
  const seen = new Set();
  const stack = [story.start];
  while (stack.length) {
    const cur = stack.pop();
    if (seen.has(cur) || !nodes[cur]) continue;
    seen.add(cur);
    (outTargets.get(cur) || []).forEach(t => stack.push(t));
  }
  const orphans = nodeIds.filter(n => !seen.has(n));
  if (orphans.length) errors.push(`这些节点走不到：${orphans.join(', ')}`);

  // ---------- 路径 / 状态空间 ----------
  const useStateGraph = !(story.meta && (story.meta.pathMode || story.meta.rich)) && !needsRich(story);
  let results, usedChoices, cycles, truncated, states = 0, paths = null, mode = 'full', ex = null;

  if (useStateGraph) {
    paths = countPaths(story);
    const stateRun = exploreStates(story);
    results = stateRun.results;
    usedChoices = stateRun.usedChoices;
    cycles = stateRun.cycles;
    truncated = stateRun.truncated;
    states = stateRun.states;
    ex = extremeStats(story);
    mode = 'state-graph';
    if (truncated) warns.push(`状态空间超过 ${states} 个，只遍历了前面一部分，结论可能不完整`);
    if (paths.truncated) warns.push(`通关路径超过 ${paths.count} 条（已按量级截断，不影响结局可达性检查）`);
  } else {
    const pathMode = (story.meta && story.meta.pathMode) || 'full';
    const dedupe = pathMode === 'state';
    const beam = pathMode === 'beam' ? (story.meta.pathBeam || 120) : 0;
    const sample = pathMode === 'sample' ? (story.meta.pathSamples || 5000) : 0;
    const run = enumeratePaths(story, { dedupe, beam, sample });
    results = run.results;
    usedChoices = run.usedChoices;
    cycles = run.cycles;
    truncated = run.truncated;
    paths = { count: results.length, truncated };
    states = results.length;
    mode = sample ? 'sample' : (beam ? 'beam' : (dedupe ? 'state' : 'full'));
    if (truncated) warns.push(`通关${beam ? '采样' : (dedupe ? '状态' : '路径')}超过 ${MAX_PATHS} 条，只枚举了前面一部分，结论可能不完整`);
    if (beam) warns.push(`路径数为采样结果（每节点最多 ${beam} 个状态），数值范围可能有少量偏差`);
    if (sample) warns.push(`路径数为 ${sample} 次随机采样，数值范围与选项覆盖可能有少量偏差`);
  }

  if (cycles.length) {
    const uniq = [...new Set(cycles)];
    errors.push(`检测到环（引擎不支持循环）：${uniq[0]}`);
  }

  const endings = Object.entries(nodes).filter(([, n]) => n.ending);
  const hit = new Map();
  for (const r of results) hit.set(r.end, (hit.get(r.end) || 0) + 1);

  if (!results.length) {
    errors.push('没有任何一条路径能走到结局——检查最后的选项条件是不是全都满足不了');
  }
  for (const [nid, n] of endings) {
    const title = n.ending.title || nid;
    if (!seen.has(nid)) errors.push(`结局「${title}」是不可达节点（没有任何 next 指向它）`);
  }
  for (const [nid, n] of endings) {
    const title = n.ending.title || nid;
    const isChapterNext = n.ending.type === 'chapter' && n.ending.next;
    if (isChapterNext) continue; // 章节中转站，不是最终结局
    if (!hit.get(title)) errors.push(`结局「${title}」的条件永远满足不了——数值涨不到，或者需要的标记拿不到`);
  }

  // 永远点不到的选项
  for (const [nid, n] of Object.entries(nodes)) {
    (n.choices || []).forEach((c, i) => {
      if (!c.require) return;
      if ((usedChoices.get(`${nid}#${i}`) || 0) === 0) {
        warns.push(`选项永远点不到：「${nid}」第 ${i + 1} 个（条件 ${c.require}）`);
      }
    });
  }

  // ---------- 数值范围 ----------
  const ranges = {};
  if (results.length) {
    for (const k of statKeys) {
      let lo = ex ? ex[k].min : Infinity;
      let hi = ex ? ex[k].max : -Infinity;
      for (const r of results) {
        const v = r.stats[k];
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
      if (!Number.isFinite(lo)) lo = 0;
      if (!Number.isFinite(hi)) hi = 0;
      ranges[k] = [lo, hi];
    }
  }

  return { id, title: story.meta.title, errors, warns, stats: {
    nodes: nodeIds.length, endings, hit, results, ranges, truncated, paths, states, mode
  } };
}

// ------------------------------ 输出 ------------------------------
const args = process.argv.slice(2);
const targets = args.length ? args : listGames();

if (!targets.length) {
  console.log(C.bad('games/ 下面没有任何游戏'));
  process.exit(1);
}

let failed = 0;
for (const id of targets) {
  const r = validateGame(id);
  const head = `${C.bold('▶ ' + id)}${r.title ? '  ' + r.title : ''}`;
  console.log('\n' + head);

  const s = r.stats;
  if (s) {
    console.log(C.ok(`  ✓ 结构  `) + C.dim(`${s.nodes} 个节点 / ${s.endings.length} 个结局`));
    const reach = s.truncated ? '（截断）' : '';
    if (s.mode === 'state-graph') {
      const plus = s.paths.truncated ? '+' : '';
      console.log(C.ok(`  ✓ 路径  `) + C.dim(`${s.paths.count}${plus} 条通关路径`));
      console.log(C.ok(`  ✓ 状态  `) + C.dim(`${s.states} 个去重状态${s.truncated ? '（截断）' : ''}`));
    } else {
      const modeLabel = s.mode === 'sample' ? '采样' : (s.mode === 'state' ? '状态' : '路径');
      console.log(C.ok(`  ✓ ${modeLabel}  `) + C.dim(`${s.results.length} 条通关${modeLabel}${reach}`));
    }
    const list = s.endings
      .map(([, n]) => `${n.ending.title}(${s.hit.get(n.ending.title) || 0})`)
      .join('  ');
    console.log(C.ok(`  ✓ 结局  `) + C.dim(list));
    const rng = Object.entries(s.ranges).map(([k, v]) => `${k} ${v[0]}~${v[1]}`).join('  ');
    if (rng) console.log(C.ok(`  ✓ 数值  `) + C.dim(rng));
  }

  for (const e of r.errors) console.log(C.bad('  ✗ ' + e));
  for (const w of r.warns) console.log(C.warn('  ! ' + w));

  if (r.errors.length) failed++;
  else console.log(C.ok('  → 通过'));
}

console.log(
  '\n' + (failed
    ? C.bad(`${failed} / ${targets.length} 个游戏有错误`)
    : C.ok(`全部通过（${targets.length} 个游戏）`))
);
process.exit(failed ? 1 : 0);
