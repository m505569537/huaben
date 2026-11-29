/**
 * 选项后果审计：一个选项到底有没有影响后面？
 *
 * 三类“真影响”：
 *   branch  下一步节点不同（真的分叉）
 *   gated   效果改了后面某个 require 会读的数值/物品/关系/声望/标记
 *   result  选完立刻有一段结果正文（至少不是无声选项）
 *
 * 其余算 flavor：只写数值或只写一个没人读的 flag。
 * 这不是硬错误，但“三个选项只加一点道心”就是假选择。
 *
 * 用法：node tools/audit-choices.mjs [游戏id...]
 */
import { listGames, loadGame } from './lib.mjs';

const C = {
  b: s => `\x1b[1m${s}\x1b[0m`,
  dim: s => `\x1b[2m${s}\x1b[0m`,
  ok: s => `\x1b[32m${s}\x1b[0m`,
  warn: s => `\x1b[33m${s}\x1b[0m`,
  bad: s => `\x1b[31m${s}\x1b[0m`,
};

function audit(id) {
  const story = loadGame(id);
  const nodes = story.nodes;
  const statKeys = story.stats.map(s => s.key);

  const reachable = start => {
    const seen = new Set(), stack = [start];
    while (stack.length) {
      const nid = stack.pop();
      if (!nid || seen.has(nid)) continue;
      seen.add(nid);
      const n = nodes[nid];
      if (!n) continue;
      if (n.next) stack.push(n.next);
      (n.choices || []).forEach(c => stack.push(c.next));
    }
    return seen;
  };

  const requiresIn = nid => {
    const n = nodes[nid];
    if (!n) return [];
    const out = [];
    if (n.require) out.push(n.require);
    (n.variants || []).forEach(v => v.require && out.push(v.require));
    (n.choices || []).forEach(c => c.require && out.push(c.require));
    return out;
  };

  const tokens = req => {
    const t = { flags:new Set(), stats:new Set(), items:new Set(), rels:new Set(), reps:new Set() };
    for (const m of req.matchAll(/has\(\s*['"]([^'"]+)['"]\s*\)/g)) t.flags.add(m[1]);
    for (const m of req.matchAll(/item\(\s*['"]([^'"]+)['"]\s*\)/g)) t.items.add(m[1]);
    for (const m of req.matchAll(/rel\(\s*['"]([^'"]+)['"]\s*\)/g)) t.rels.add(m[1]);
    for (const m of req.matchAll(/rep\(\s*['"]([^'"]+)['"]\s*\)/g)) t.reps.add(m[1]);
    for (const k of statKeys) if (new RegExp(k + '\\s*(>=|<=|==|>|<)').test(req)) t.stats.add(k);
    return t;
  };

  const rows = [];
  for (const [nid, n] of Object.entries(nodes)) {
    if (!n.choices || n.choices.length < 2) continue;
    const nexts = new Set(n.choices.map(c => c.next));
    for (const [i, c] of n.choices.entries()) {
      const reach = reachable(c.next);
      const tk = { flags:new Set(), stats:new Set(), items:new Set(), rels:new Set(), reps:new Set() };
      for (const rid of reach) {
        for (const req of requiresIn(rid)) {
          const t = tokens(req);
          for (const k in tk) t[k].forEach(x => tk[k].add(x));
        }
      }
      const eff = c.effect || {};
      const hits = [];
      (eff.flags || []).forEach(f => tk.flags.has(f) && hits.push('flag:' + f));
      Object.keys(eff).forEach(k => typeof eff[k] === 'number' && tk.stats.has(k) && hits.push(k));
      Object.keys(eff.items || {}).forEach(k => tk.items.has(k) && hits.push('item:' + k));
      Object.keys(eff.relations || {}).forEach(k => tk.rels.has(k) && hits.push('rel:' + k));
      Object.keys(eff.rep || {}).forEach(k => tk.reps.has(k) && hits.push('rep:' + k));
      rows.push({
        nid, i, chapter: n.chapter || '',
        text: c.text,
        next: c.next,
        branch: nexts.size > 1,
        gated: hits.length > 0,
        result: !!c.result,
        hits,
      });
    }
  }

  const total = rows.length;
  const branch = rows.filter(r => r.branch).length;
  const gated = rows.filter(r => r.gated).length;
  const immediate = rows.filter(r => r.result && !r.gated && !r.branch).length;
  const flavor = rows.filter(r => !r.result && !r.gated && !r.branch).length;

  const setFlags = new Set(), readFlags = new Set();
  for (const n of Object.values(nodes)) {
    (n.effect?.flags || []).forEach(f => setFlags.add(f));
    (n.choices || []).forEach(c => (c.effect?.flags || []).forEach(f => setFlags.add(f)));
    const reqs = [];
    if (n.require) reqs.push(n.require);
    (n.variants || []).forEach(v => v.require && reqs.push(v.require));
    (n.choices || []).forEach(c => c.require && reqs.push(c.require));
    for (const r of reqs) for (const m of r.matchAll(/has\(\s*['"]([^'"]+)['"]\s*\)/g)) readFlags.add(m[1]);
  }
  // 见过/所执/功法是人物面板在读，不算剧情死旗标
  const uiFlag = f => ['见过·','所执·','功法·'].some(p => f.startsWith(p));
  const deadFlags = [...setFlags].filter(f => !readFlags.has(f) && !uiFlag(f));

  const reqs = [];
  for (const [nid, n] of Object.entries(nodes)) {
    if (n.require) reqs.push(`${nid}: ${n.require}`);
    (n.variants || []).forEach((v, i) => v.require && reqs.push(`${nid} variant#${i + 1}: ${v.require}`));
    (n.choices || []).forEach((c, i) => c.require && reqs.push(`${nid}#${i + 1}: ${c.require}`));
  }

  console.log(`\n${C.b('▶ ' + id)}  ${story.meta.title}`);
  console.log(`  ${C.ok('选项')} ${total} 个：` +
    `${C.ok(branch + ' 真分支')} · ${C.ok(gated + ' 被后续读取')} · ` +
    `${C.warn(immediate + ' 只有即时结果')} · ${C.bad(flavor + ' 纯加数值')}`);
  console.log(`  ${C.ok('后续条件')} ${reqs.length ? reqs.length + ' 条' : C.bad('0 条')}`);
  console.log(`  ${C.ok('写进存档的 flag')} ${setFlags.size} 个，` +
    `${C.bad(deadFlags.length + ' 个剧情里从来没被读过')}${C.dim('（见过/所执/功法由面板读，不计）')}`);

  const byChapter = new Map();
  for (const r of rows) {
    const ch = r.chapter || '(未标章节)';
    if (!byChapter.has(ch)) byChapter.set(ch, { total:0, branch:0, gated:0, immediate:0, flavor:0 });
    const b = byChapter.get(ch);
    b.total++;
    if (r.branch) b.branch++;
    if (r.gated) b.gated++;
    if (!r.branch && !r.gated && r.result) b.immediate++;
    if (!r.branch && !r.gated && !r.result) b.flavor++;
  }
  if (byChapter.size > 1) {
    console.log(`\n  ${C.dim('按章：')}`);
    for (const [ch, b] of byChapter) {
      console.log(`    ${ch}  ${b.total} 个 · ` +
        `${C.ok(b.branch + ' 分支')} · ${C.ok(b.gated + ' 读取')} · ` +
        `${C.warn(b.immediate + ' 即时')} · ${C.bad(b.flavor + ' 纯数值')}`);
    }
  }

  const sameNext = rows.filter(r => !r.branch && !r.gated).slice(0, 8);
  if (sameNext.length) {
    console.log(`\n  ${C.warn('同质选项（同一 next，且没有后续读取）')}`);
    for (const r of sameNext) {
      console.log(`    ${C.dim(r.nid)} ${r.text.slice(0, 26)} -> ${r.next}` +
        (r.result ? C.dim(' · 有即时结果') : ''));
    }
  }
  if (deadFlags.length) {
    console.log(`\n  ${C.warn('写而不读的 flag（前 20 个）')}`);
    console.log('    ' + deadFlags.slice(0, 20).join(' / '));
  }
  if (reqs.length) {
    console.log(`\n  ${C.dim('全部 require：')}`);
    reqs.forEach(r => console.log('    ' + C.dim(r)));
  }
}

const targets = process.argv.slice(2);
const ids = targets.length ? targets : listGames();
for (const id of ids) audit(id);
console.log(`\n${C.dim('规则：每个选项至少要有 真分支 / 后续读取 / 即时结果 之一；否则它就是假选择。')}`);
