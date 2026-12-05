(function(){
  'use strict';

  var $ = function(s){ return document.querySelector(s); };
  var CN = ['壹','贰','叁','肆','伍','陆','柒','捌'];

  // 当前游戏 id：内联打包时由 HUABEN.game 注入，开发时读 ?game= 参数
  var GAME_ID  = (window.HUABEN && window.HUABEN.game) ||
                 new URLSearchParams(location.search).get('game') || 'zhiwei';
  var SAVE_KEY = 'huaben.save.' + GAME_ID;
  var ENDS_KEY = 'huaben.ends.' + GAME_ID;
  var SEEN_KEY = 'huaben.seen.' + GAME_ID;

  var S = { stats:{}, flags:{}, items:{}, relations:{}, rep:{}, node:null, log:[], chapter:'', path:[], realm:'', age:19 };
  var endNext = null;
  var finishTyping = null;
  var lastPick = null;   // 最近一次抉择前的快照，供结局归因兜底

  /* ---------------- 工具 ---------------- */
  function esc(s){
    return String(s == null ? '' : s)
      .replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
      .replace(/"/g,'&quot;');
  }

  /* ---------------- 存储（带健康检查，绝不静默失败） ---------------- */
  var LS = (function(){
    var probe = '__zw_probe__';
    try{
      localStorage.setItem(probe, '1');
      var ok = localStorage.getItem(probe) === '1';
      localStorage.removeItem(probe);
      if(ok){
        return {
          ok: true,
          get: function(k){ try{ return localStorage.getItem(k); }catch(e){ return null; } },
          set: function(k, v){ try{ localStorage.setItem(k, v); return true; }catch(e){ return false; } },
          del: function(k){ try{ localStorage.removeItem(k); }catch(e){} }
        };
      }
    }catch(e){ /* file:// 或被策略禁止 */ }
    return { ok:false, get:function(){ return null; }, set:function(){ return false; }, del:function(){} };
  })();

  function store(k, v){ return LS.set(k, v); }
  function read(k){ return LS.get(k); }
  function drop(k){ LS.del(k); }

  /* ---------------- 探索记录（跨周目保留） ---------------- */
  var SEEN = (function(){
    try{
      var d = JSON.parse(read(SEEN_KEY) || '{}');
      if(!d || typeof d !== 'object') d = {};
      d.nodes = d.nodes || {};
      d.choices = d.choices || {};
      d.lastRun = Array.isArray(d.lastRun) ? d.lastRun : [];
      return d;
    }catch(e){
      return { nodes:{}, choices:{}, lastRun:[] };
    }
  })();

  function persistSeen(){
    try{ store(SEEN_KEY, JSON.stringify(SEEN)); }catch(e){}
  }
  function markSeenNode(id){
    if(!id) return;
    SEEN.nodes[id] = 1;
  }
  function markSeenChoice(id, i){
    if(id == null || i == null) return;
    SEEN.choices[id + '#' + i] = 1;
  }

  /* ---------------- 存档码（与 localStorage 无关，永远可用） ---------------- */
  function b64enc(str){
    var bytes = new TextEncoder().encode(str), bin = '';
    for(var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  }
  function b64dec(b64){
    var bin = atob(b64), bytes = new Uint8Array(bin.length);
    for(var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }

  function makeCode(){
    return 'ZW1:' + b64enc(JSON.stringify({
      v:1, s:S.stats, f:S.flags, n:S.node, c:S.chapter,
      i:S.items, r:S.relations, rp:S.rep, realm:S.realm, age:S.age,
      p:S.path.slice(-400)
    }));
  }

  function parseCode(txt){
    txt = String(txt || '').replace(/\s+/g, '');
    if(txt.indexOf('ZW1:') !== 0) throw new Error('开头应该是 ZW1:');
    var d = JSON.parse(b64dec(txt.slice(4)));
    if(!d || !d.n || !STORY.nodes[d.n]) throw new Error('节点无效');
    return d;
  }

  function applyCode(d){
    S.stats = {};
    STORY.stats.forEach(function(s){
      S.stats[s.key] = (d.s && d.s[s.key] != null) ? d.s[s.key] : s.init;
    });
    S.flags = d.f || {};
    S.items = d.i || {};
    S.relations = d.r || {};
    S.rep = d.rp || {};
    S.realm = d.realm || (STORY.meta.realm || '凡人');
    S.age = d.age || (STORY.meta.age || 19);
    S.chapter = d.c || '';
    S.log = [];
    S.path = Array.isArray(d.p) ? d.p.filter(function(p){ return p && p.n && STORY.nodes[p.n]; }).slice(-400) : [];
    if(!S.path.length || S.path[S.path.length - 1].n !== d.n) S.path.push({ n:d.n });
    lastPick = null;
    buildHUD();
    show('scr-game');
    $('#prose').textContent = '';
    $('#choices').innerHTML = '';
    goto(d.n);
  }

  /* ---------------- 存档 ---------------- */
  function save(){
    store(SAVE_KEY, JSON.stringify({
      stats: S.stats, flags: S.flags, items: S.items, relations: S.relations, rep: S.rep,
      realm: S.realm, age: S.age, node: S.node,
      log: S.log.slice(-300), chapter: S.chapter,
      path: S.path.slice(-2000)
    }));
    persistSeen();
  }
  function hasSave(){ return !!read(SAVE_KEY); }

  function migrateSaveAliases(d){
    if(!d) return d;
    var a = STORY.meta && STORY.meta.saveAliases;
    if(!a) return d;
    ['flags', 'relations', 'rep'].forEach(function(box){
      var map = a[box];
      if(!map || !d[box]) return;
      Object.keys(map).forEach(function(oldKey){
        if(d[box][oldKey] == null) return;
        if(d[box][map[oldKey]] == null) d[box][map[oldKey]] = d[box][oldKey];
        // flags 只复制不删除：旧存档需要它，新存档里的“见过·陆玄机”是老祖本人
        if(box !== 'flags') delete d[box][oldKey];
      });
    });
    return d;
  }

  function readSave(){
    try{ return migrateSaveAliases(JSON.parse(read(SAVE_KEY) || 'null')); }catch(e){ return null; }
  }

  function endings(){
    try{
      var list = JSON.parse(read(ENDS_KEY) || '[]');
      if(!Array.isArray(list)) return [];
      var valid = {};
      for(var k in STORY.nodes){
        var e = STORY.nodes[k].ending;
        if(e && e.type !== 'chapter') valid[e.title] = 1;
      }
      return list.filter(function(t){ return !!valid[t]; });
    }catch(e){ return []; }
  }
  function totalEndings(){
    var n = 0;
    for (var k in STORY.nodes){
      var e = STORY.nodes[k].ending;
      if (e && e.type !== 'chapter') n++;
    }
    return n;
  }

  /* ---------------- 条件与结算 ---------------- */
  function evalCond(expr, st){
    if(!expr) return true;
    st = st || S;
    try{
      var scope = {
        has: function(f){ return !!(st.flags && st.flags[f]); },
        item: function(n){ return (st.items && st.items[n]) || 0; },
        rel: function(n){ return (st.relations && st.relations[n]) || 0; },
        rep: function(n){ return (st.rep && st.rep[n]) || 0; }
      };
      STORY.stats.forEach(function(s){ scope[s.key] = (st.stats && st.stats[s.key]) || 0; });
      var keys = Object.keys(scope);
      var vals = keys.map(function(k){ return scope[k]; });
      return !!new Function(keys.join(','), '"use strict";return (' + expr + ');')(...vals);
    }catch(e){
      console.warn('[话本] 条件写错了：' + expr, e);
      return false;
    }
  }

  function cond(expr){
    return evalCond(expr, S);
  }

  function clamp(n, min, max){ return Math.max(min, Math.min(max, n)); }

  /** 在一个脱离当前存档的 st 上重放效果，用于走向图与结局归因 */
  function applyTo(st, eff){
    if(!eff) return;
    Object.keys(eff).forEach(function(k){
      var v = eff[k];
      if(k === 'flags'){
        (v || []).forEach(function(f){ st.flags[f] = true; });
        return;
      }
      if(k === 'items'){
        Object.keys(v || {}).forEach(function(n){
          st.items[n] = Math.max(0, (st.items[n] || 0) + v[n]);
        });
        return;
      }
      if(k === 'relations'){
        Object.keys(v || {}).forEach(function(n){
          st.relations[n] = clamp((st.relations[n] || 0) + v[n], -100, 100);
        });
        return;
      }
      if(k === 'rep'){
        Object.keys(v || {}).forEach(function(n){
          st.rep[n] = clamp((st.rep[n] || 0) + v[n], -100, 100);
        });
        return;
      }
      if(k === 'realm'){
        st.realm = String(v);
        return;
      }
      if(typeof v === 'number'){
        var cfg = null;
        for(var i=0;i<STORY.stats.length;i++) if(STORY.stats[i].key === k) cfg = STORY.stats[i];
        var min = cfg ? cfg.min : 0;
        var max = cfg ? cfg.max : 9999;
        var before = (st.stats[k] == null) ? (cfg ? cfg.init : 0) : st.stats[k];
        st.stats[k] = Math.max(min, Math.min(max, before + v));
      } else if(typeof v === 'boolean'){
        st.flags[k] = v;
      }
    });
  }

  function applyEffect(eff){
    var changes = [];
    if(!eff) return changes;
    Object.keys(eff).forEach(function(k){
      var v = eff[k];
      if(k === 'flags'){
        (v || []).forEach(function(f){ S.flags[f] = true; });
        return;
      }
      if(k === 'items'){
        Object.keys(v || {}).forEach(function(n){
          var before = S.items[n] || 0;
          var after = Math.max(0, before + v[n]);
          S.items[n] = after;
          if(after !== before) changes.push({ key:n, d:after - before });
        });
        return;
      }
      if(k === 'relations'){
        Object.keys(v || {}).forEach(function(n){
          var before = S.relations[n] || 0;
          var after = clamp(before + v[n], -100, 100);
          S.relations[n] = after;
          if(after !== before) changes.push({ key:n, d:after - before });
        });
        return;
      }
      if(k === 'rep'){
        Object.keys(v || {}).forEach(function(n){
          var before = S.rep[n] || 0;
          var after = clamp(before + v[n], -100, 100);
          S.rep[n] = after;
          if(after !== before) changes.push({ key:n, d:after - before });
        });
        return;
      }
      if(k === 'realm'){
        S.realm = String(v);
        return;
      }
      if(typeof v === 'number'){
        var cfg = null;
        for(var i=0;i<STORY.stats.length;i++) if(STORY.stats[i].key === k) cfg = STORY.stats[i];
        var min = cfg ? cfg.min : 0;
        var max = cfg ? cfg.max : 9999;
        var before = (S.stats[k] == null) ? (cfg ? cfg.init : 0) : S.stats[k];
        var after = Math.max(min, Math.min(max, before + v));
        S.stats[k] = after;
        if(after !== before) changes.push({ key:k, d:after - before });
      } else if(typeof v === 'boolean'){
        S.flags[k] = v;
      }
    });
    return changes;
  }

  /* ---------------- 界面 ---------------- */
  function show(id){
    document.querySelectorAll('.screen').forEach(function(el){
      el.classList.toggle('is-on', el.id === id);
    });
  }

  function buildHUD(){
    var html = STORY.stats.map(function(s){
      var noBar = s.bar === false;
      return '<div class="stat' + (noBar ? ' no-bar' : '') + '" data-k="' + esc(s.key) + '">' +
        '<div class="stat-name">' + esc(s.key) + '</div>' +
        '<div class="stat-val">' + (S.stats[s.key] || 0) + '</div>' +
        (noBar ? '' : '<div class="stat-bar"><i style="background:' + (s.color || '#d3b073') + '"></i></div>') +
      '</div>';
    }).join('');

    if(STORY.meta.realm){
      html += '<button class="stat stat-realm" id="realm-cell" type="button" title="人物详情">' +
        '<div class="stat-name">境界</div>' +
        '<div class="stat-val" id="realm-val">' + esc(S.realm || '凡人') + '</div>' +
        '<div class="stat-hint">详情</div>' +
      '</button>';
    }

    $('#stats').innerHTML = html;
    paintHUD();
  }

  function paintHUD(){
    STORY.stats.forEach(function(s){
      var el = document.querySelector('.stat[data-k="' + s.key + '"]');
      if(!el) return;
      var v = S.stats[s.key] || 0;
      el.querySelector('.stat-val').textContent = v;
      if(s.bar !== false){
        var pct = (v - s.min) / Math.max(1, s.max - s.min) * 100;
        pct = Math.max(0, Math.min(100, pct));
        var bar = el.querySelector('.stat-bar i');
        if(bar) bar.style.width = pct.toFixed(1) + '%';
      }
    });

    var realm = document.getElementById('realm-val');
    if(realm) realm.textContent = S.realm || '凡人';
  }

  function toast(c){
    var el = document.createElement('div');
    el.className = 'toast ' + (c.d > 0 ? 'up' : 'down');
    el.textContent = (c.d > 0 ? '+' : '') + c.d + ' ' + c.key;
    $('#toasts').appendChild(el);
    setTimeout(function(){ el.remove(); }, 1750);
  }

  function setChapter(txt){
    if(txt) S.chapter = txt;
    $('#chapter').textContent = S.chapter || '';
  }

  /* ---------------- 打字机 ---------------- */
  function typeText(host, text, onDone){
    var speed = 17;
    var i = 0;
    var stopped = false;
    var tw = document.createElement('span');
    var caret = document.createElement('span');
    caret.className = 'caret';
    caret.textContent = '▍';
    host.innerHTML = '';
    host.appendChild(tw);
    host.appendChild(caret);

    function finish(){
      if(stopped) return;
      stopped = true;
      clearInterval(timer);
      tw.textContent = text;
      if(caret.parentNode) caret.remove();
      finishTyping = null;
      onDone && onDone();
    }

    var timer = setInterval(function(){
      i += 1;
      tw.textContent = text.slice(0, i);
      if(i >= text.length) finish();
    }, speed);

    finishTyping = finish;
    return finish;
  }

  /* ---------------- 渲染节点 ---------------- */
  function goto(id, extraChanges, result){
    var node = STORY.nodes[id];
    if(!node){
      console.error('[话本] 找不到节点：' + id);
      return;
    }
    var replaceText = null;
    (node.variants || []).forEach(function(v){
      if(v && v.replace && replaceText === null && cond(v.require)) replaceText = v.text;
    });
    var extraText = '';
    (node.variants || []).forEach(function(v){
      if(!v || v.replace) return;
      if(cond(v.require)) extraText += (extraText ? '\n\n' : '') + (v.text || '');
    });
    var mainText = (replaceText != null) ? replaceText : (node.text || '');
    var bodyText = (result ? result + '\n\n' : '') + mainText +
      (extraText ? '\n\n' + extraText : '');
    S.node = id;
    if(!S.path.length || S.path[S.path.length - 1].n !== id){
      S.path.push({ n:id });
      if(S.path.length > 2000) S.path = S.path.slice(-2000);
    }
    markSeenNode(id);

    var changes = (extraChanges || []).concat(applyEffect(node.effect));
    paintHUD();
    changes.forEach(toast);

    if(node.ending){ showEnding(node.ending, node); return; }

    if(node.chapter) setChapter(node.chapter);
    S.log.push({ ch: S.chapter, text: bodyText });
    save();

    $('#stage').scrollTop = 0;
    typeText($('#prose'), bodyText, function(){
      requestAnimationFrame(function(){ revealChoices(node); });
    });
    renderChoices(node, true);
  }

  function renderChoices(node, hidden){
    var box = $('#choices');
    box.innerHTML = '';
    box.style.visibility = hidden ? 'hidden' : 'visible';

    var list = node.choices;
    if(!list && node.next) list = [{ text:'继续', next: node.next }];
    if(!list){
      var d = document.createElement('div');
      d.className = 'deadend';
      d.textContent = '这条线到这里断了。';
      box.appendChild(d);
      return;
    }

    var open = 0;
    list.forEach(function(c, i){
      var ok = cond(c.require);
      if(ok) open++;
      var b = document.createElement('button');
      b.className = 'choice' + (ok ? '' : ' is-locked');
      b.style.animationDelay = (i * 66) + 'ms';
      b.type = 'button';
      b.innerHTML =
        '<span class="mark">' + (CN[i] || (i + 1)) + '</span>' +
        '<span class="ctext">' + esc(c.text) +
          (ok ? '' : '<span class="lock">' + esc(c.hint || c.require || '条件不足') + '</span>') +
        '</span>';
      if(ok){
        b.addEventListener('click', function(){ pick(c, i); });
      }
      box.appendChild(b);
    });

    if(open === 0){
      var tip = document.createElement('div');
      tip.className = 'deadend';
      tip.textContent = '条件都不满足——这个剧本需要一条兜底选项。';
      box.appendChild(tip);
    }
  }

  function revealChoices(node){
    var box = $('#choices');
    box.style.visibility = 'visible';
    var first = box.firstElementChild;
    if(!first) return;

    var st = $('#stage');
    var sr = st.getBoundingClientRect();
    var br = box.getBoundingClientRect();
    if(br.bottom <= sr.bottom - 8) return;

    // 长段落不要自动滚到底：玩家还没读开头，不能先把选项推上来
    var proseLen = ($('#prose').textContent || '').length;
    if(proseLen > 130) return;

    // 选项整体放得下就滚到底，让玩家一眼看到全部；放不下就只保证第一个完整可见
    if(br.height < sr.height - 32){
      st.scrollTo({ top: st.scrollHeight, behavior:'smooth' });
    } else {
      first.scrollIntoView({ block:'nearest', behavior:'smooth' });
    }
  }

  function pick(c, i){
    if(finishTyping) finishTyping();
    lastPick = {
      node: S.node,
      idx: i,
      stats: Object.assign({}, S.stats),
      flags: Object.assign({}, S.flags),
      items: Object.assign({}, S.items),
      relations: Object.assign({}, S.relations),
      rep: Object.assign({}, S.rep),
      realm: S.realm
    };
    var here = S.path.length ? S.path[S.path.length - 1] : null;
    if(here && here.n === S.node) here.c = i;
    markSeenChoice(S.node, i);
    document.querySelectorAll('.choice').forEach(function(el){ el.classList.add('is-dead'); });
    var changes = applyEffect(c.effect);
    setTimeout(function(){ goto(c.next, changes, c.result); }, 110);
  }

  /* ---------------- 结局 ---------------- */
  function showEnding(e, node){
    var isChapter = e.type === 'chapter';
    var list = endings();
    if(!isChapter && list.indexOf(e.title) === -1){
      list.push(e.title);
      store(ENDS_KEY, JSON.stringify(list));
    }
    SEEN.lastRun = S.path.map(function(p){ return { n:p.n, c:p.c }; });
    SEEN.lastEnding = e.title;
    persistSeen();
    var chapterNext = isChapter && e.next && STORY.nodes[e.next] ? e.next : null;
    endNext = chapterNext;
    if(chapterNext){
      // 章节终点不丢档：把下一章的起点写进存档，玩家可以继续
      S.node = chapterNext;
      save();
    }else{
      drop(SAVE_KEY);
    }
    finishTyping = null;

    $('#end-label').textContent = e.label || (isChapter ? '章节 · 完' : '结局');
    $('#end-title').textContent = e.title || '';
    $('#end-rank').textContent = e.rank || '';
    $('#end-rank').style.display = e.rank ? '' : 'none';
    var epilogue = '';
    ((node && node.variants) || []).forEach(function(v){
      if(v && !v.replace && v.text && cond(v.require)) epilogue += (epilogue ? '\n\n' : '') + v.text;
    });
    $('#end-text').textContent = (e.text || '') + (epilogue ? '\n\n' + epilogue : '');
    $('#end-comment').textContent = e.comment || '';
    $('#end-progress').textContent = isChapter
      ? (chapterNext ? '本章完 · 可继续下一章' : '本章完 · 下一章待续')
      : '已解锁结局 ' + list.length + ' / ' + totalEndings();
    $('#btn-end-continue').hidden = !chapterNext;
    $('#btn-end-records').hidden = isChapter || !(STORY.meta && STORY.meta.records);
    if(isChapter){
      $('#records-sheet').classList.remove('is-on');
      $('#end-recap').hidden = true;
      $('#end-recap').innerHTML = '';
      $('#btn-end-recap').hidden = true;
    }else{
      renderRecap();
      $('#btn-end-recap').hidden = $('#end-recap').hidden;
    }
    show('scr-end');
    $('#scr-end').scrollTop = 0;
  }

  function continueChapter(){
    if(!endNext || !STORY.nodes[endNext]) return;
    var next = endNext;
    endNext = null;
    show('scr-game');
    goto(next);
  }

  /* ---------------- 路程回放 ---------------- */
  function replayRun(run){
    run = run || S.path;
    var st = {
      stats:{}, flags:{}, items:{}, relations:{}, rep:{},
      realm: STORY.meta.realm || '凡人'
    };
    STORY.stats.forEach(function(s){ st.stats[s.key] = s.init; });
    var steps = [];
    run.forEach(function(step){
      var n = STORY.nodes[step.n];
      if(!n) return;
      applyTo(st, n.effect);
      steps.push({
        id: step.n,
        c: step.c,
        stats: Object.assign({}, st.stats),
        flags: Object.assign({}, st.flags),
        items: Object.assign({}, st.items),
        relations: Object.assign({}, st.relations),
        rep: Object.assign({}, st.rep),
        realm: st.realm
      });
      if(step.c != null && n.choices && n.choices[step.c]){
        applyTo(st, n.choices[step.c].effect);
      }
    });
    return steps;
  }

  function snapshotAt(id){
    // 最近一次抉择前的手上数值最准确，优先用它（旧存档没有完整路径时尤其重要）
    if(lastPick && lastPick.node === id){
      return {
        id:id, c:lastPick.idx, stats:lastPick.stats, flags:lastPick.flags,
        items:lastPick.items, relations:lastPick.relations, rep:lastPick.rep, realm:lastPick.realm
      };
    }
    // 旧存档只有当前节点：直接用存档里的当前数值
    if(S.node === id && S.path.length === 1 && !S.path[0].c){
      return {
        id:id, stats:S.stats, flags:S.flags,
        items:S.items, relations:S.relations, rep:S.rep, realm:S.realm
      };
    }
    var steps = replayRun(currentRun());
    for(var i = steps.length - 1; i >= 0; i--){
      if(steps[i].id === id) return steps[i];
    }
    return null;
  }

  function lastDecision(steps){
    for(var i = steps.length - 1; i >= 0; i--){
      var n = STORY.nodes[steps[i].id];
      if(steps[i].c != null && n && n.choices && n.choices.length > 1) return steps[i];
    }
    return null;
  }

  /** 某个标记在剧本里的来源，用于告诉玩家「这东西当初在哪一幕」 */
  function flagSourceLabel(flag){
    var run = currentRun();
    var inRun = {};
    run.forEach(function(s){ inRun[s.n] = s; });

    var best = null;
    Object.keys(STORY.nodes).forEach(function(id){
      var n = STORY.nodes[id];
      var here = !!inRun[id];
      (n.choices || []).forEach(function(c, i){
        if(c.effect && c.effect.flags && c.effect.flags.indexOf(flag) >= 0){
          var score = here ? (inRun[id].c === i ? 6 : 4) : 0;
          if(!best || score > best.score){
            best = { id:id, choice:i, score:score };
          }
        }
      });
      if(n.effect && n.effect.flags && n.effect.flags.indexOf(flag) >= 0){
        var score2 = here ? 2 : 0;
        if(!best || score2 > best.score){
          best = { id:id, choice:null, score:score2 };
        }
      }
    });
    if(!best) return '';

    var node = STORY.nodes[best.id];
    var label = node.mapTitle || node.chapter || autoTitle(node);
    var step = inRun[best.id];

    if(!step) return '（' + label + ' 没走到）';
    if(best.choice != null && step.c != null && step.c !== best.choice){
      var picked = node.choices[step.c];
      var pickedLabel = picked && (picked.mapText || trunc(picked.text, 10));
      return '（' + label + (pickedLabel ? ' 你选了「' + pickedLabel + '」' : ' 选了别的') + '）';
    }
    return '（' + label + '）';
  }

  function requireGap(expr, st){
    if(!expr) return { met:true, gaps:[] };
    if(evalCond(expr, st)) return { met:true, gaps:[] };

    var gaps = [], m;
    var reHas = /has\(\s*['"]([^'"]+)['"]\s*\)/g;
    while((m = reHas.exec(expr))){
      if(!st.flags[m[1]]){
        var txt = '缺 ' + m[1] + flagSourceLabel(m[1]);
        if(gaps.indexOf(txt) < 0) gaps.push(txt);
      }
    }
    var reNum = /([A-Za-z_\u4e00-\u9fa5][A-Za-z0-9_\u4e00-\u9fa5]*)\s*(>=|<=|==|>|<)\s*(-?\d+)/g;
    while((m = reNum.exec(expr))){
      var k = m[1], op = m[2], need = +m[3], have = st.stats[k];
      if(have == null) continue;
      var note = '';
      if(op === '>=' && have < need) note = k + ' 差 ' + (need - have);
      else if(op === '>' && have <= need) note = k + ' 差 ' + (need + 1 - have);
      else if(op === '<=' && have > need) note = k + ' 多 ' + (have - need);
      else if(op === '<' && have >= need) note = k + ' 多 ' + (have - need + 1);
      else if(op === '==' && have !== need) note = k + ' 需 ' + need;
      if(note && gaps.indexOf(note) < 0) gaps.push(note);
    }

    var reRel = /rel\(\s*['"]([^'"]+)['"]\s*\)\s*(>=|>|<=|<|==)\s*(-?\d+)/g;
    while((m = reRel.exec(expr))){
      var who = m[1], rop = m[2], rneed = +m[3], rhave = (st.relations && st.relations[who]) || 0;
      var rnote = '';
      if(rop === '>=' && rhave < rneed) rnote = who + ' 差 ' + (rneed - rhave);
      else if(rop === '>' && rhave <= rneed) rnote = who + ' 差 ' + (rneed + 1 - rhave);
      else if(rop === '<=' && rhave > rneed) rnote = who + ' 多 ' + (rhave - rneed);
      else if(rop === '<' && rhave >= rneed) rnote = who + ' 多 ' + (rhave - rneed + 1);
      else if(rop === '==' && rhave !== rneed) rnote = who + ' 需 ' + rneed;
      if(rnote && gaps.indexOf(rnote) < 0) gaps.push(rnote);
    }

    var reItem = /item\(\s*['"]([^'"]+)['"]\s*\)\s*(>=|>)\s*(\d+)/g;
    while((m = reItem.exec(expr))){
      var iname = m[1], ineed = +m[3], ihave = (st.items && st.items[iname]) || 0;
      if(ihave < ineed){
        var inote = '缺 ' + iname + ' ×' + (ineed - ihave);
        if(gaps.indexOf(inote) < 0) gaps.push(inote);
      }
    }

    var reRep = /rep\(\s*['"]([^'"]+)['"]\s*\)\s*(>=|>|<=|<|==)\s*(-?\d+)/g;
    while((m = reRep.exec(expr))){
      var rwho = m[1], pop = m[2], pneed = +m[3], phave = (st.rep && st.rep[rwho]) || 0;
      var pnote = '';
      if(pop === '>=' && phave < pneed) pnote = rwho + ' 差 ' + (pneed - phave);
      else if(pop === '>' && phave <= pneed) pnote = rwho + ' 差 ' + (pneed + 1 - phave);
      if(pnote && gaps.indexOf(pnote) < 0) gaps.push(pnote);
    }

    return { met:false, gaps: gaps.length ? gaps : ['条件未满足'] };
  }

  /* ---------------- 结局归因 ---------------- */
  function renderRecap(){
    var box = $('#end-recap');
    if(!box) return;
    box.hidden = true;
    box.innerHTML = '';

    var steps = replayRun();
    var dec = lastDecision(steps);
    var node = null, idx = null, snap = null;

    // lastPick 是点下选项前的真实快照；只在它确实是「决策点」时优先，
    // 否则回退到路径里最后一个多选项节点，避免归因停在「继续」按钮上。
    var pickNode = lastPick && STORY.nodes[lastPick.node];
    if(pickNode && pickNode.choices && pickNode.choices.length > 1 && lastPick.idx != null){
      node = pickNode;
      idx = lastPick.idx;
      snap = { stats:lastPick.stats, flags:lastPick.flags, items:lastPick.items, relations:lastPick.relations, rep:lastPick.rep, realm:lastPick.realm };
    }else if(dec){
      node = STORY.nodes[dec.id];
      idx = dec.c;
      snap = dec;
    }else if(pickNode && lastPick.idx != null){
      node = pickNode;
      idx = lastPick.idx;
      snap = { stats:lastPick.stats, flags:lastPick.flags, items:lastPick.items, relations:lastPick.relations, rep:lastPick.rep, realm:lastPick.realm };
    }

    if(!node || !node.choices || idx == null || !node.choices[idx]) return;

    var chosen = node.choices[idx];
    var alts = node.choices.map(function(c, i){ return { c:c, i:i }; })
      .filter(function(o){ return o.i !== idx; });

    var altRows = alts.map(function(o){
      var g = requireGap(o.c.require, snap);
      var target = STORY.nodes[o.c.next];
      var to = '另一条支线';
      if(target && target.ending){
        to = endings().indexOf(target.ending.title) >= 0
          ? target.ending.title
          : (target.ending.label || '另一条结局');
      }
      return { c:o.c, met:g.met, gaps:g.gaps, to:to };
    });

    var available = altRows.filter(function(r){ return r.met; }).length;
    var gapUnion = [];
    altRows.forEach(function(r){
      if(r.met) return;
      r.gaps.forEach(function(g){ if(gapUnion.indexOf(g) < 0) gapUnion.push(g); });
    });

    var sentence;
    if(available > 0){
      sentence = '这一局不是命定的——同一个抉择点，另有 ' + available + ' 条路当时就能走。';
    }else if(altRows.length){
      sentence = '另外 ' + altRows.length + ' 条路当时都锁着：' + gapUnion.slice(0, 4).join('、') + '。';
    }else{
      sentence = '这是这条线上唯一的出口。';
    }

    var statChips = STORY.stats.map(function(s){
      var v = snap.stats[s.key] != null ? snap.stats[s.key] : s.init;
      return '<span class="recap-chip">' + esc(s.key) + ' <b>' + v + '</b></span>';
    }).join('');

    var html = '';
    html += '<div class="recap-k">本局归因</div>';
    html += '<p class="recap-sentence">' + esc(sentence) + '</p>';
    html += '<div class="recap-k">最后的抉择 · ' + esc(node.chapter || '') + '</div>';
    html += '<div class="recap-choice"><span class="recap-who">你选了</span>' + esc(chosen.text) + '</div>';
    html += '<div class="recap-stats">' + statChips + '</div>';

    if(altRows.length){
      html += '<div class="recap-k recap-alts-h">同一个抉择点的其它路</div>';
      html += '<div class="recap-alts">' + altRows.map(function(r){
        var meta = !r.c.require ? '无条件'
          : (r.met ? '当时可达' : r.gaps.join(' · '));
        return '<div class="recap-alt ' + (r.met ? 'ok' : 'no') + '">' +
          '<span class="ra-text">' + esc(r.c.text) + '</span>' +
          '<span class="ra-meta">' + esc(meta) + '</span>' +
          '<span class="ra-to">' + esc(r.to) + '</span>' +
        '</div>';
      }).join('') + '</div>';
    }

    box.innerHTML = html;
    box.hidden = false;
  }

  /* ---------------- 走向图 ---------------- */
  var MAP = {
    returnTo: 'title',
    mode: 'all',
    spoiler: false,
    expandBranches: true,
    graph: null
  };
  var CIRCLED = ['①','②','③','④','⑤','⑥','⑦','⑧'];
  var SVG_NS = 'http://www.w3.org/2000/svg';

  function uniq(arr){
    var out = [];
    (arr || []).forEach(function(x){ if(x && out.indexOf(x) < 0) out.push(x); });
    return out;
  }

  function trunc(s, n){
    s = String(s || '');
    return s.length > n ? s.slice(0, n) + '…' : s;
  }

  function autoTitle(n){
    var t = String(n.text || '').replace(/\s+/g, ' ').trim();
    if(!t) return n.chapter || '……';
    var first = t.split(/[。！？!?，,；;]/)[0] || t;
    return first.length > 14 ? first.slice(0, 14) + '…' : first;
  }

  function nodeTitle(id){
    var n = STORY.nodes[id];
    if(!n) return id;
    if(n.ending) return n.ending.title || '结局';
    return n.mapTitle || autoTitle(n);
  }

  function activeNodeId(){
    if(S.node && STORY.nodes[S.node]) return S.node;
    var d = readSave();
    if(d && d.node && STORY.nodes[d.node]) return d.node;
    return null;
  }

  function currentRun(){
    if(S.path && S.path.length) return S.path;
    var d = readSave();
    if(d && Array.isArray(d.path) && d.path.length) return d.path;
    return SEEN.lastRun || [];
  }

  function isCheckpoint(id){
    var n = STORY.nodes[id];
    if(!n) return false;
    if(id === STORY.start || n.ending) return true;
    if(n.choices && n.choices.length > 1) return true;
    if(n.map === true || n.mapTitle) return true;
    if(activeNodeId() === id) return true;
    return false;
  }

  function collectBag(bag, eff){
    if(!eff) return;
    Object.keys(eff).forEach(function(k){
      var v = eff[k];
      if(k === 'flags'){
        (v || []).forEach(function(f){
          if(bag.flags.indexOf(f) < 0) bag.flags.push(f);
        });
        return;
      }
      if(k === 'items'){
        Object.keys(v || {}).forEach(function(n){
          bag.items[n] = (bag.items[n] || 0) + v[n];
        });
        return;
      }
      if(k === 'relations'){
        Object.keys(v || {}).forEach(function(n){
          bag.relations[n] = (bag.relations[n] || 0) + v[n];
        });
        return;
      }
      if(k === 'rep'){
        Object.keys(v || {}).forEach(function(n){
          bag.rep[n] = (bag.rep[n] || 0) + v[n];
        });
        return;
      }
      if(typeof v === 'number') bag.stats[k] = (bag.stats[k] || 0) + v;
    });
  }

  function simpleVariantMatch(expr, bag){
    expr = String(expr || '');
    if(!expr) return false;
    var m;
    var reHas = /has\(\s*['"]([^'"]+)['"]\s*\)/g;
    while((m = reHas.exec(expr))){
      if((bag.flags || []).indexOf(m[1]) < 0) return false;
    }
    var reRich = /\b(item|rel|rep)\(\s*['"]([^'"]+)['"]\s*\)\s*(>=|<=|==|>|<)\s*(-?\d+)/g;
    while((m = reRich.exec(expr))){
      var box = m[1] === 'item' ? 'items' : (m[1] === 'rel' ? 'relations' : 'rep');
      var v = (bag[box] && bag[box][m[2]]) || 0;
      var b = +m[4];
      if(m[3] === '>=' && !(v >= b)) return false;
      if(m[3] === '<=' && !(v <= b)) return false;
      if(m[3] === '==' && !(v === b)) return false;
      if(m[3] === '>' && !(v > b)) return false;
      if(m[3] === '<' && !(v < b)) return false;
    }
    var reNum = /([^\s&|()<>!=]+)\s*(>=|<=|==|>|<)\s*(-?\d+)/g;
    while((m = reNum.exec(expr))){
      var k = m[1];
      if(!bag.stats || bag.stats[k] == null) return false;
      var a = +bag.stats[k], c = +m[3];
      if(m[2] === '>=' && !(a >= c)) return false;
      if(m[2] === '<=' && !(a <= c)) return false;
      if(m[2] === '==' && !(a === c)) return false;
      if(m[2] === '>' && !(a > c)) return false;
      if(m[2] === '<' && !(a < c)) return false;
    }
    return true;
  }

  function variantOutcome(n, bag){
    if(!n || !n.variants) return '';
    for(var i = 0; i < n.variants.length; i++){
      var v = n.variants[i];
      if(!v || !v.text) continue;
      if(!v.require || simpleVariantMatch(v.require, bag)) return v.text;
    }
    return '';
  }

  function buildMapGraph(){
    var nodes = STORY.nodes;
    var ids = Object.keys(nodes).filter(isCheckpoint);
    var nodeMap = {};

    ids.forEach(function(id){
      var n = nodes[id];
      var flags = [], events = [];
      if(n.effect && n.effect.flags) flags = n.effect.flags.slice();
      if(n.event) events.push(n.event);
      var isDec = !!(n.choices && n.choices.length > 1);
      nodeMap[id] = {
        id: id,
        n: n,
        type: n.ending ? 'ending' : (id === STORY.start ? 'start' : (isDec ? 'decision' : 'story')),
        w: n.ending ? 142 : (isDec ? 194 : 174),
        flags: flags,
        events: events,
        edgeBags: {},
        edgeTexts: {},
        x: 0, y: 0, h: 0
      };
    });

    var edges = [];
    var optionIds = [];
    ids.forEach(function(id){
      var n = nodes[id];
      if(n.ending){
        // 章节终点不是地图终点：ending.next 是下一章的起点，必须接上，
        // 否则第五、六、七章会被算成没有入边的“顶层”，和序章并排。
        if(n.ending.next && nodeMap[n.ending.next]){
          edges.push({
            from: id, to: n.ending.next, idx: null,
            c: { next: n.ending.next }, bag: { flags: [], events: [], stats: {}, items: {}, relations: {}, rep: {} },
            label: '继续'
          });
        }
        return;
      }
      var outs = n.choices
        ? n.choices.map(function(c, i){ return { c:c, i:i }; })
        : [{ c:{ next:n.next }, i:null }];

      outs.forEach(function(o){
        if(!o.c || !o.c.next) return;
        var bag = { flags:[], events:[], stats:{}, items:{}, relations:{}, rep:{} };
        collectBag(bag, o.c.effect);
        if(o.c.event) bag.events.push(o.c.event);

        var cur = o.c.next, guard = 0, trail = [], branchText = '';
        while(cur && !isCheckpoint(cur) && nodes[cur] && guard++ < 400){
          var nn = nodes[cur];
          trail.push(cur);
          var vText = variantOutcome(nn, bag);
          if(vText) branchText = vText;
          else if(!branchText && nn.text) branchText = nn.text;
          collectBag(bag, nn.effect);
          if(nn.event) bag.events.push(nn.event);
          if(nn.choices && nn.choices.length){
            var cc = nn.choices[0];
            collectBag(bag, cc.effect);
            if(cc.event) bag.events.push(cc.event);
            cur = cc.next;
          }else{
            cur = nn.next;
          }
        }
        if(!cur || !nodes[cur] || !nodeMap[cur]) return;

        var finalV = variantOutcome(nodes[cur], bag);
        if(finalV) branchText = finalV;

        if(o.i != null){
          nodeMap[id].edgeBags[o.i] = bag;
          if(branchText) nodeMap[id].edgeTexts[o.i] = branchText;
        }

        var outcome = o.c.result ? o.c.result : '';
        if(branchText) outcome = outcome ? outcome + '\n\n' + branchText : branchText;

        if(o.i != null && MAP.expandBranches !== false){
          var optId = id + '::opt' + o.i;
          nodeMap[optId] = {
            id: optId,
            n: {
              chapter: n.chapter,
              mapTitle: o.c.mapText || trunc(o.c.text, 14),
              text: outcome || '这条分支没有额外独白。',
              option: true
            },
            type: 'option',
            parent: id,
            idx: o.i,
            choice: o.c,
            w: 164,
            flags: [],
            events: [],
            edgeBags: {},
            edgeTexts: {},
            x: 0, y: 0, h: 0
          };
          optionIds.push(optId);
          edges.push({
            from: id, to: optId, idx: o.i, c: o.c, bag: bag,
            option: true, label: o.c.mapText || trunc(o.c.text, 16)
          });
          edges.push({
            from: optId, to: cur, idx: null, c: o.c, bag: bag,
            option: true, label: ''
          });
        } else {
          edges.push({
            from: id, to: cur, idx: o.i, c: o.c, bag: bag,
            trail: trail, branchText: branchText,
            label: o.c.mapText || trunc(o.c.text, 16)
          });
        }
      });
    });
    ids = ids.concat(optionIds);

    var byFrom = {}, byTo = {};
    ids.forEach(function(id){ byFrom[id] = []; byTo[id] = []; });
    edges.forEach(function(e){
      if(byFrom[e.from]) byFrom[e.from].push(e);
      if(byTo[e.to]) byTo[e.to].push(e);
    });

    // 最长路径分层（剧本本身是 DAG，校验器保证无环）
    var depth = {}, visiting = {};
    function depthOf(id){
      if(depth[id] != null) return depth[id];
      if(visiting[id]) return 0;
      visiting[id] = true;
      var d = 0;
      (byTo[id] || []).forEach(function(e){
        d = Math.max(d, depthOf(e.from) + 1);
      });
      visiting[id] = false;
      depth[id] = d;
      return d;
    }
    ids.forEach(depthOf);

    // 稳定顺序：从起点深度优先遍历
    var seq = {}, si = 0;
    function dfs(id){
      if(seq[id] != null) return;
      seq[id] = si++;
      (byFrom[id] || []).forEach(function(e){ dfs(e.to); });
    }
    dfs(STORY.start);
    ids.filter(function(id){ return seq[id] == null; }).sort()
      .forEach(function(id){ seq[id] = si++; });

    var layers = [];
    ids.forEach(function(id){
      var d = depth[id];
      (layers[d] = layers[d] || []).push(nodeMap[id]);
    });
    for(var li = 0; li < layers.length; li++) if(!layers[li]) layers[li] = [];

    layers.forEach(function(layer){
      layer.sort(function(a, b){ return seq[a.id] - seq[b.id]; });
    });

    // 用前驱的重心排两轮，减少交叉
    for(var pass = 0; pass < 2; pass++){
      for(var d = 1; d < layers.length; d++){
        var prevIndex = {};
        layers[d - 1].forEach(function(nd, ix){ prevIndex[nd.id] = ix; });
        layers[d].forEach(function(nd){
          var ps = (byTo[nd.id] || []).map(function(e){ return prevIndex[e.from]; })
            .filter(function(v){ return v != null; });
          nd._b = ps.length ? ps.reduce(function(a, b){ return a + b; }, 0) / ps.length : 999;
        });
        layers[d].sort(function(a, b){
          return (a._b - b._b) || (seq[a.id] - seq[b.id]);
        });
      }
    }

    var GAP_X = 24, PAD = 20;
    var maxW = 0;
    layers.forEach(function(layer){
      var w = 0;
      layer.forEach(function(nd, i){ w += nd.w + (i ? GAP_X : 0); });
      maxW = Math.max(maxW, w);
    });

    return {
      ids: ids,
      nodes: nodeMap,
      edges: edges,
      layers: layers,
      byTo: byTo,
      canvasW: Math.max(maxW + PAD * 2, 300),
      gapX: GAP_X,
      pad: PAD
    };
  }

  function mapCardHTML(nd, snaps){
    var n = nd.n, id = nd.id;

    if(nd.type === 'option'){
      var optRun = currentRun();
      var chosen = optRun.some(function(s){ return s.n === nd.parent && s.c === nd.idx; });
      var taken = !!SEEN.choices[nd.parent + '#' + nd.idx];
      var reveal = taken || chosen || MAP.spoiler;
      var ocls = 'map-node is-option' + (chosen ? ' is-chosen' : '') + (reveal ? '' : ' is-unrevealed');
      var ohtml = '<div class="mn-top"><span class="mn-ch">' + esc(n.chapter || '') + '</span>' +
        '<span class="mn-badge">分支 ' + (CIRCLED[nd.idx] || (nd.idx + 1)) + '</span></div>' +
        '<div class="mn-title">' + esc(n.mapTitle || '') + '</div>' +
        '<div class="mn-option-text">' +
          (reveal ? esc(trunc(n.text || '', 76)) : '未走分支 · 点【剧透】看结果') +
        '</div>';
      if(chosen) ohtml += '<div class="mn-foot"><span class="mn-now">你选了这条</span></div>';
      else if(taken) ohtml += '<div class="mn-foot">已走过</div>';
      return { cls: ocls, html: ohtml };
    }
    var run = currentRun();
    var runSet = {};
    run.forEach(function(s){ runSet[s.n] = true; });
    var inRun = !!runSet[id];
    var isChapterEnd = !!(n.ending && n.ending.type === 'chapter');
    var unlocked = !!n.ending && !isChapterEnd && endings().indexOf(n.ending.title) >= 0;
    var visited = n.ending
      ? (isChapterEnd ? (!!SEEN.nodes[id] || inRun) : unlocked)
      : (!!SEEN.nodes[id] || inRun || id === STORY.start);
    var reveal = visited || MAP.spoiler;
    var dec = !!(n.choices && n.choices.length > 1);
    var current = activeNodeId() === id;
    var isRunEnd = run.length > 0 && run[run.length - 1].n === id;

    var cls = 'map-node';
    if(n.ending) cls += ' is-ending';
    if(isChapterEnd) cls += ' is-chapter';
    if(n.ending && unlocked) cls += ' is-unlocked';
    if(!visited && !MAP.spoiler) cls += ' is-locked';
    if(dec) cls += ' is-decision';
    if(current) cls += ' is-current';

    var title = reveal ? nodeTitle(id) : '？？？';
    var chapter = n.ending ? (n.ending.label || (isChapterEnd ? '章节' : '结局')) : (n.chapter || '');
    var badge = isChapterEnd ? '章节' : (n.ending ? '结局' : (nd.type === 'start' ? '起点' : (dec ? ('抉择 · ' + n.choices.length + ' 选') : '剧情')));

    var html = '<div class="mn-top"><span class="mn-ch">' + esc(chapter) + '</span>' +
      '<span class="mn-badge">' + badge + '</span></div>';

    if(n.ending){
      html += '<div class="mn-etitle">' + esc(title) + '</div>';
      if(reveal && n.ending.rank) html += '<div class="mn-rank">' + esc(n.ending.rank) + '</div>';
      if(isChapterEnd){
        var chFoot = visited ? '已抵达' : '未抵达';
        if(current) chFoot = '<span class="mn-now">本局终点</span>' + chFoot;
        else if(isRunEnd) chFoot = '<span class="mn-now">上次终点</span>' + chFoot;
        html += '<div class="mn-foot">' + chFoot + '</div>';
      }else{
        var foot = unlocked ? '已解锁' : '未解锁';
        if(current) foot = '<span class="mn-now">本局终点</span>' + foot;
        else if(isRunEnd) foot = '<span class="mn-now">上次终点</span>' + foot;
        html += '<div class="mn-foot">' + foot + '</div>';
      }
      return { cls:cls, html:html };
    }

    html += '<div class="mn-title">' + esc(title) + '</div>';

    if(!reveal){
      html += '<div class="mn-mask">尚未抵达</div>';
      return { cls:cls, html:html };
    }

    var chips = uniq((nd.events || []).concat(nd.flags || [])).filter(function(f){ return f.indexOf('见过·') !== 0; }).slice(0, 4);
    if(chips.length){
      html += '<div class="mn-events">' + chips.map(function(c){
        return '<span class="mn-chip">' + esc(c) + '</span>';
      }).join('') + '</div>';
    }

    if(dec){
      var snap = snaps[id] || null;
      var chosenIdx = null;
      for(var i = run.length - 1; i >= 0; i--){
        if(run[i].n === id){ chosenIdx = run[i].c; break; }
      }

      html += '<div class="mn-opts">';
      n.choices.forEach(function(c, i){
        var chosen = chosenIdx === i;
        var taken = !!SEEN.choices[id + '#' + i];
        var met = (snap && c.require) ? evalCond(c.require, snap) : null;
        var locked = met === false;
        var ocls = 'mn-opt' + (chosen ? ' is-chosen' : '') +
          (taken && !chosen ? ' is-taken' : '') +
          (locked ? ' is-locked' : '') + (met === true ? ' is-met' : '') +
          (!snap ? ' is-unknown' : '');

        // 没走过的选项不剧透后果：只显示条件，不显示它会带来什么
        var ochips = [];
        var bag = nd.edgeBags[i];
        if(bag && (chosen || taken || MAP.spoiler)){
          ochips = ochips.concat(bag.events || [], bag.flags || []);
          Object.keys(bag.stats || {}).forEach(function(k){
            if(Math.abs(bag.stats[k]) >= 10){
              ochips.push(k + ' ' + (bag.stats[k] > 0 ? '+' : '') + bag.stats[k]);
            }
          });
          Object.keys(bag.items || {}).forEach(function(k){
            if(bag.items[k]) ochips.push(k + ' ×' + bag.items[k]);
          });
          Object.keys(bag.relations || {}).forEach(function(k){
            if(bag.relations[k]) ochips.push(k + ' ' + (bag.relations[k] > 0 ? '+' : '') + bag.relations[k]);
          });
          Object.keys(bag.rep || {}).forEach(function(k){
            if(bag.rep[k]) ochips.push(k + ' ' + (bag.rep[k] > 0 ? '+' : '') + bag.rep[k]);
          });
        }
        ochips = uniq(ochips).slice(0, 4);
        var btext = (nd.edgeTexts && nd.edgeTexts[i]) ? nd.edgeTexts[i] : '';

        html += '<div class="' + ocls + '">' +
          '<span class="num">' + (CIRCLED[i] || (i + 1)) + '</span>' +
          '<span class="txt">' + esc(c.mapText || trunc(c.text, 15)) +
            (c.require ? '<span class="hint">' + esc(c.hint || ('需 ' + c.require)) + '</span>' : '') +
            (btext && !MAP.expandBranches && (chosen || taken || MAP.spoiler) ? '<span class="mn-branch">→ ' + esc(trunc(btext, 30)) + '</span>' : '') +
            (ochips.length ? '<span class="mn-ochips">' + ochips.map(function(x){
              var isNum = /^[^ ]+ [+-]\d+$/.test(x);
              return '<span class="mn-chip' + (isNum ? ' num' : '') + '">' + esc(x) + '</span>';
            }).join('') + '</span>' : '') +
          '</span>' +
        '</div>';
      });
      html += '</div>';
    }

    var nowLabel = MAP.returnTo === 'game' ? '现在' : '上次停在这里';
    var foot2 = current ? '<span class="mn-now">' + nowLabel + '</span>'
      : (inRun ? '本局经过' : (visited ? '已走过' : ''));
    if(foot2) html += '<div class="mn-foot">' + foot2 + '</div>';

    return { cls:cls, html:html };
  }

  function addArrowMarker(defs, id, color){
    var m = document.createElementNS(SVG_NS, 'marker');
    m.setAttribute('id', id);
    m.setAttribute('viewBox', '0 0 8 8');
    m.setAttribute('refX', '7');
    m.setAttribute('refY', '4');
    m.setAttribute('markerWidth', '6');
    m.setAttribute('markerHeight', '6');
    m.setAttribute('orient', 'auto');
    var p = document.createElementNS(SVG_NS, 'path');
    p.setAttribute('d', 'M0 0 L8 4 L0 8 z');
    p.setAttribute('fill', color);
    m.appendChild(p);
    defs.appendChild(m);
  }

  function bezierPoint(x0, y0, x1, y1, x2, y2, x3, y3, t){
    var mt = 1 - t;
    var a = mt * mt * mt, b = 3 * mt * mt * t, c = 3 * mt * t * t, d = t * t * t;
    return {
      x: a * x0 + b * x1 + c * x2 + d * x3,
      y: a * y0 + b * y1 + c * y2 + d * y3
    };
  }

  function drawMapEdges(svg, graph){
    var defs = document.createElementNS(SVG_NS, 'defs');
    addArrowMarker(defs, 'ar-cur', '#d3b073');
    addArrowMarker(defs, 'ar-taken', 'rgba(211,176,115,.42)');
    addArrowMarker(defs, 'ar-dim', 'rgba(211,176,115,.16)');
    svg.appendChild(defs);

    var pairGroups = {};
    graph.edges.forEach(function(e){
      var key = e.from + '->' + e.to;
      (pairGroups[key] = pairGroups[key] || []).push(e);
    });

    graph.edges.forEach(function(e){
      var a = graph.nodes[e.from], b = graph.nodes[e.to];
      if(!a || !b) return;
      var group = pairGroups[e.from + '->' + e.to] || [e];
      var rank = group.indexOf(e);
      var k = (a.n.choices && a.n.choices.length) ? a.n.choices.length : 1;
      var sx = a.x + (e.idx == null ? a.w / 2 : a.w * (e.idx + 1) / (k + 1));
      var sy = a.y + a.h;
      var tx = group.length > 1
        ? b.x + b.w * (rank + 1) / (group.length + 1)
        : b.x + b.w / 2;
      var ty = b.y;
      var dy = Math.max(24, ty - sy);

      var path = document.createElementNS(SVG_NS, 'path');
      path.setAttribute('d',
        'M' + sx + ' ' + sy +
        ' C' + sx + ' ' + (sy + dy * 0.48) +
        ' ' + tx + ' ' + (ty - dy * 0.48) +
        ' ' + tx + ' ' + ty);
      path.setAttribute('class', 'map-edge');
      path.setAttribute('marker-end', 'url(#ar-dim)');
      svg.appendChild(path);
      e.path = path;

      if(e.idx != null && a.n.choices && a.n.choices.length > 1){
        var pt = bezierPoint(sx, sy, sx, sy + dy * 0.48, tx, ty - dy * 0.48, tx, ty, 0.12);
        var txt = document.createElementNS(SVG_NS, 'text');
        txt.setAttribute('x', pt.x);
        txt.setAttribute('y', pt.y);
        txt.setAttribute('text-anchor', 'middle');
        txt.setAttribute('class', 'map-edge-num');
        txt.textContent = CIRCLED[e.idx] || (e.idx + 1);
        svg.appendChild(txt);
        e.numEl = txt;
      }
    });
  }

  function runCheckpointEdges(run){
    var set = {}, prev = null, prevC = null;
    run.forEach(function(step){
      if(isCheckpoint(step.n)){
        if(prev != null){
          set[prev + '#' + (prevC == null ? 'n' : prevC)] = true;
        }
        prev = step.n;
        prevC = (step.c == null ? null : step.c);
      }
    });
    return { set:set, last:prev, lastC:prevC };
  }

  function applyMapState(graph){
    var run = currentRun();
    var runSet = {};
    run.forEach(function(s){ runSet[s.n] = true; });
    var runInfo = runCheckpointEdges(run);
    var currentId = activeNodeId();
    var modeRun = MAP.mode === 'run' && run.length > 0;

    graph.ids.forEach(function(id){
      var nd = graph.nodes[id];
      if(!nd || !nd.el) return;
      nd.el.classList.toggle('is-dim', modeRun && !runSet[id]);
      nd.el.classList.toggle('is-current', currentId === id);
    });

    graph.edges.forEach(function(e){
      var key = e.from + '#' + (e.idx == null ? 'n' : e.idx);
      var cur = !!runInfo.set[key];
      if(!cur && runInfo.last === e.from && runInfo.lastC === e.idx){
        if(runSet[e.to] || (currentId && e.trail.indexOf(currentId) >= 0)) cur = true;
      }
      var taken = (e.idx != null)
        ? !!SEEN.choices[key]
        : (!!SEEN.nodes[e.from] && !!SEEN.nodes[e.to]);

      if(!e.path) return;
      e.path.classList.toggle('is-current', cur);
      e.path.classList.toggle('is-taken', !cur && taken);
      e.path.classList.toggle('is-dim', modeRun && !cur);
      e.path.setAttribute('marker-end',
        cur ? 'url(#ar-cur)' : (taken ? 'url(#ar-taken)' : 'url(#ar-dim)'));
      if(e.numEl) e.numEl.classList.toggle('is-dim', modeRun && !cur);
    });
  }

  function updateMapHeader(){
    var run = currentRun();
    if(!run.length && MAP.mode === 'run') MAP.mode = 'all';

    var seenCount = Object.keys(SEEN.nodes || {}).filter(function(id){ return !!STORY.nodes[id]; }).length;
    var total = totalEndings();
    var sub = '已走过 ' + seenCount + ' 个节点';
    if(total > 0) sub += ' · 结局 ' + endings().length + ' / ' + total;
    $('#map-sub').textContent = sub;
    $('#btn-map-spoiler').textContent = MAP.spoiler ? '收起剧透' : '剧透';
    $('#btn-map-spoiler').setAttribute('aria-pressed', MAP.spoiler ? 'true' : 'false');
    var bbtn = $('#btn-map-branches');
    if(bbtn){
      bbtn.textContent = MAP.expandBranches ? '收起分支' : '分支卡';
      bbtn.setAttribute('aria-pressed', MAP.expandBranches ? 'true' : 'false');
    }

    var modeBtn = $('#btn-map-mode');
    modeBtn.textContent = MAP.mode === 'run' ? '看全部' : '只看本局';
    modeBtn.disabled = !run.length;

    var tip = document.querySelector('.map-tip');
    if(tip){
      tip.textContent = MAP.expandBranches
        ? '每个选项一张分支卡 · 点卡片看结果'
        : '点【分支卡】展开选项结果 · 点节点看详情';
    }
  }

  function locateMapCurrent(graph){
    if(!graph) return;
    var targetId = activeNodeId();
    if(!targetId){
      var run = currentRun();
      if(run.length) targetId = run[run.length - 1].n;
    }
    var nd = targetId ? graph.nodes[targetId] : null;
    if(!nd) nd = graph.nodes[STORY.start];
    if(!nd) return;

    var body = $('#map-body');
    if(!body) return;
    body.scrollTo({
      left: Math.max(0, nd.x + nd.w / 2 - body.clientWidth / 2),
      top: Math.max(0, nd.y - 70),
      behavior: 'smooth'
    });
  }

  var MAP_OPTION_H = 118;

  function mountVisibleMapCards(){
    var graph = MAP.graph;
    if(!graph) return;
    var body = $('#map-body');
    if(!body) return;
    var top = body.scrollTop - body.clientHeight;
    var bottom = body.scrollTop + body.clientHeight * 2;
    graph.ids.forEach(function(id){
      var nd = graph.nodes[id];
      if(!nd || nd.type !== 'option' || !nd.el) return;
      var visible = (nd.y + nd.h >= top) && (nd.y <= bottom);
      if(visible && !nd.mounted){
        var res = mapCardHTML(nd, MAP.snaps || {});
        nd.el.className = res.cls;
        nd.el.innerHTML = res.html;
        nd.el.tabIndex = 0;
        nd.el.dataset.id = id;
        (function(nid){
          nd.el.onclick = function(){ openMapDetail(nid); };
          nd.el.onkeydown = function(ev){
            if(ev.key === 'Enter' || ev.key === ' '){ ev.preventDefault(); openMapDetail(nid); }
          };
        })(id);
        nd.mounted = true;
      }else if(!visible && nd.mounted){
        nd.el.innerHTML = '';
        nd.el.onclick = null;
        nd.el.onkeydown = null;
        nd.el.tabIndex = -1;
        nd.mounted = false;
      }
    });
    applyMapState(graph);
  }

  function bindMapScroll(){
    var body = $('#map-body');
    if(body && !body.dataset.scrollBound){
      body.dataset.scrollBound = '1';
      body.addEventListener('scroll', function(){
        if(!MAP.graph) return;
        mountVisibleMapCards();
      }, { passive:true });
    }
  }

  function renderMap(){
    var canvas = $('#map-canvas');
    if(!canvas) return;
    canvas.innerHTML = '';

    var graph = buildMapGraph();
    MAP.graph = graph;

    var steps = replayRun(currentRun());
    var snaps = {};
    steps.forEach(function(s){ snaps[s.id] = s; });

    // 最近一次抉择用点选前的真实快照覆盖回放结果
    if(lastPick && lastPick.node && snaps[lastPick.node]){
      snaps[lastPick.node] = {
        id: lastPick.node,
        c: lastPick.idx,
        stats: lastPick.stats,
        flags: lastPick.flags,
        items: lastPick.items,
        relations: lastPick.relations,
        rep: lastPick.rep,
        realm: lastPick.realm
      };
    }else if(S.node && S.path.length === 1 && !S.path[0].c && snaps[S.node]){
      // 旧存档只有当前节点时，用存档里的当前数值
      snaps[S.node] = {
        id:S.node, stats:S.stats, flags:S.flags,
        items:S.items, relations:S.relations, rep:S.rep, realm:S.realm
      };
    }

    MAP.snaps = snaps;
    var nodeEls = [];
    graph.ids.forEach(function(id){
      var nd = graph.nodes[id];
      var el = document.createElement('div');
      el.style.width = nd.w + 'px';
      el.style.visibility = 'hidden';
      if(nd.type === 'option'){
        // 选项卡占位：只渲染视口附近的卡，避免一次生成几百张
        el.className = 'map-node is-option';
        el.style.height = MAP_OPTION_H + 'px';
        nd.h = MAP_OPTION_H;
        nd.mounted = false;
        el.tabIndex = -1;
      }else{
        var res = mapCardHTML(nd, snaps);
        el.className = res.cls;
        el.innerHTML = res.html;
        el.tabIndex = 0;
        el.dataset.id = id;
        el.addEventListener('click', function(){ openMapDetail(id); });
        el.addEventListener('keydown', function(ev){
          if(ev.key === 'Enter' || ev.key === ' '){ ev.preventDefault(); openMapDetail(id); }
        });
        nd.h = 0;
      }
      canvas.appendChild(el);
      nd.el = el;
      if(nd.type !== 'option'){
        nd.h = el.offsetHeight;
        nd.w = el.offsetWidth;
      }
      nodeEls.push(nd);
    });

    // 纵向：按层高排列
    var y = graph.pad;
    graph.layers.forEach(function(layer){
      var maxH = 0;
      layer.forEach(function(nd){
        nd.y = y;
        if(nd.h > maxH) maxH = nd.h;
      });
      y += maxH + 58;
    });
    var canvasH = Math.max(y - 58 + graph.pad, 240);

    // 横向：层内居中
    graph.layers.forEach(function(layer){
      var total = 0;
      layer.forEach(function(nd, i){ total += nd.w + (i ? graph.gapX : 0); });
      var x = Math.max(graph.pad, (graph.canvasW - total) / 2);
      layer.forEach(function(nd){
        nd.x = x;
        x += nd.w + graph.gapX;
      });
    });

    nodeEls.forEach(function(nd){
      nd.el.style.left = nd.x + 'px';
      nd.el.style.top = nd.y + 'px';
      nd.el.style.visibility = '';
    });

    canvas.style.width = graph.canvasW + 'px';
    canvas.style.height = canvasH + 'px';

    var svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('class', 'map-edges');
    svg.setAttribute('width', graph.canvasW);
    svg.setAttribute('height', canvasH);
    canvas.insertBefore(svg, canvas.firstChild);
    drawMapEdges(svg, graph);

    bindMapScroll();
    applyMapState(graph);
    mountVisibleMapCards();
    updateMapHeader();

    setTimeout(function(){ locateMapCurrent(graph); }, 80);
  }

  function openMap(from){
    if(finishTyping) finishTyping();
    MAP.returnTo = from || 'title';
    if(MAP.returnTo === 'game' && !S.node) MAP.returnTo = 'title';
    MAP.mode = 'all';
    MAP.spoiler = false;
    MAP.expandBranches = !(window.matchMedia && window.matchMedia('(max-width: 700px)').matches);
    show('scr-map');
    renderMap();
  }

  function closeMap(){
    $('#map-sheet').classList.remove('is-on');
    if(MAP.returnTo === 'title'){
      toCover();
    }else if(MAP.returnTo === 'game'){
      show('scr-game');
    }else{
      show('scr-end');
    }
  }

  function openMapDetail(id){
    var gnode = MAP.graph && MAP.graph.nodes[id];
    if(gnode && gnode.type === 'option'){
      var runO = currentRun();
      var chosenO = runO.some(function(s){ return s.n === gnode.parent && s.c === gnode.idx; });
      var takenO = !!SEEN.choices[gnode.parent + '#' + gnode.idx];
      var revealO = takenO || chosenO || MAP.spoiler;
      $('#map-sheet-title').textContent = gnode.n.mapTitle || '分支';
      $('#map-sheet-body').innerHTML = revealO
        ? '<div class="md-ch">' + esc(gnode.n.chapter || '') + '</div>' +
          '<h3 class="md-title">' + esc(gnode.n.mapTitle || '') + '</h3>' +
          '<div class="md-text">' + esc(gnode.n.text || '') + '</div>'
        : '<div class="md-lock">这条分支你还没走。<br>点【剧透】看它的结果。</div>';
      $('#map-sheet').classList.add('is-on');
      return;
    }
    var n = STORY.nodes[id];
    if(!n) return;

    var unlocked = !!n.ending && endings().indexOf(n.ending.title) >= 0;
    var run = currentRun();
    var inRun = run.some(function(s){ return s.n === id; });
    var visited = n.ending ? unlocked : (!!SEEN.nodes[id] || inRun);
    var reveal = visited || MAP.spoiler;
    var html = '';

    if(!reveal){
      html = '<div class="md-lock">尚未抵达这里。<br>走过的路会在此点亮。</div>';
      $('#map-sheet-title').textContent = '未抵达';
    }else{
      html += '<div class="md-ch">' + esc(n.ending ? (n.ending.label || '结局') : (n.chapter || '')) + '</div>';
      html += '<h3 class="md-title">' + esc(nodeTitle(id)) + '</h3>';

      if(n.ending){
        if(n.ending.rank) html += '<div class="mn-rank">' + esc(n.ending.rank) + '</div>';
        html += '<div class="md-end-text">' + esc(n.ending.text || '') + '</div>';
        if(n.ending.comment) html += '<div class="md-comment">' + esc(n.ending.comment) + '</div>';
      }else{
        html += '<div class="md-text">' + esc(n.text || '') + '</div>';

        var evs = uniq(((n.effect && n.effect.flags) || []).concat(n.event ? [n.event] : []));
        if(evs.length){
          html += '<div class="md-events">' + evs.map(function(e){
            return '<span class="md-event">' + esc(e) + '</span>';
          }).join('') + '</div>';
        }

        if(n.choices && n.choices.length){
          var snap = snapshotAt(id);
          var gnd = MAP.graph && MAP.graph.nodes[id];
          var chosenIdx = null;
          for(var i = run.length - 1; i >= 0; i--){
            if(run[i].n === id){ chosenIdx = run[i].c; break; }
          }

          html += '<div class="md-h">这一处的选项</div>';
          n.choices.forEach(function(c, i){
            var met = snap ? evalCond(c.require, snap) : null;
            var meta;
            if(c.require){
              meta = c.hint || ('需 ' + c.require);
              if(met === true) meta += ' · 当时可达';
              else if(met === false) meta += ' · 当时不满足';
            }else{
              meta = '无条件';
            }
            if(chosenIdx === i) meta += ' · 你选了这条';

            var mcls = met === false ? 'no' : (met === true ? 'ok' : '');
            var btext = (gnd && gnd.edgeTexts && gnd.edgeTexts[i]) ? gnd.edgeTexts[i] : '';
            html += '<div class="md-opt' + (chosenIdx === i ? ' is-chosen' : '') + '">' +
              '<div class="mo-t">' + (CIRCLED[i] || (i + 1)) + ' ' + esc(c.text) + '</div>' +
              (btext && (chosenIdx === i || MAP.spoiler) ? '<div class="mo-branch">→ ' + esc(trunc(btext, 90)) + '</div>' : '') +
              '<div class="mo-meta ' + mcls + '">' + esc(meta) + '</div>' +
            '</div>';
          });
        }
      }
      $('#map-sheet-title').textContent = nodeTitle(id);
    }

    $('#map-sheet-body').innerHTML = html;
    $('#map-sheet').classList.add('is-on');
  }

  /* ---------------- 人物 · 行囊 ---------------- */
  function relLabel(v){
    if(v >= 15) return '生死';
    if(v >= 8) return '知交';
    if(v >= 1) return '相识';
    if(v >= -7) return '陌路';
    if(v >= -14) return '有隙';
    return '敌意';
  }

  function zhiValue(){
    for(var k in (S.flags || {})){
      if(k.indexOf('所执·') === 0) return k.slice(3);
    }
    return S.flags && S.flags['所执'] ? String(S.flags['所执']) : '未定';
  }

  function zhiTendency(){
    var seeds = STORY.meta && STORY.meta.zhiSeeds;
    if(!seeds) return '';
    var counts = [];
    for(var z in seeds){
      var n = 0;
      (seeds[z] || []).forEach(function(f){ if(S.flags && S.flags[f]) n++; });
      if(n) counts.push({ z:z, n:n });
    }
    counts.sort(function(a, b){ return b.n - a.n; });
    return counts.slice(0, 2).map(function(x){ return x.z + ' ' + x.n; }).join(' / ');
  }

  function openCharSheet(){
    var chars = (STORY.characters || []).filter(function(c){ return !c.meet || (S.flags && S.flags[c.meet]); });
    var relHtml = chars.length ? chars.map(function(c){
      var v = (S.relations && S.relations[c.key]) || 0;
      return '<div class="char-row">' +
        '<span class="char-name">' + esc(c.key) + '</span>' +
        '<span class="char-meta">' + relLabel(v) + '</span>' +
        '<span class="char-val">' + (v > 0 ? '+' : '') + v + '</span>' +
      '</div>';
    }).join('') : '<div class="char-empty">尚无</div>';

    var items = Object.keys(S.items || {}).filter(function(k){ return S.items[k] > 0; });
    var itemHtml = items.length ? items.map(function(k){
      return '<div class="char-row">' +
        '<span class="char-name">' + esc(k) + '</span>' +
        '<span class="char-val">×' + S.items[k] + '</span>' +
      '</div>';
    }).join('') : '<div class="char-empty">空空如也</div>';

    var reps = Object.keys(S.rep || {}).filter(function(k){ return S.rep[k] !== 0; });
    var repHtml = reps.length ? reps.map(function(k){
      var v = S.rep[k];
      return '<div class="char-row">' +
        '<span class="char-name">' + esc(k) + '</span>' +
        '<span class="char-val">' + (v > 0 ? '+' : '') + v + '</span>' +
      '</div>';
    }).join('') : '<div class="char-empty">尚无</div>';

    var skills = Object.keys(S.flags || {}).filter(function(k){ return k.indexOf('功法·') === 0; });
    var skillHtml = skills.length ? skills.map(function(k){
      return '<div class="char-row">' +
        '<span class="char-name">' + esc(k.slice(3)) + '</span>' +
        '<span class="char-val">已习</span>' +
      '</div>';
    }).join('') : '<div class="char-empty">尚无</div>';

    var zhi = zhiValue();
    var tendency = zhi === '未定' ? zhiTendency() : '';
    var html = '' +
      '<div class="char-sec"><div class="char-h">此刻</div><div class="char-grid">' +
        '<div class="char-kv"><span>境界</span><b>' + esc(S.realm || '凡人') + '</b></div>' +
        '<div class="char-kv"><span>年龄</span><b>' + esc(S.age || 19) + ' 岁</b></div>' +
        '<div class="char-kv"><span>所执</span><b>' + esc(zhi) +
          (tendency ? '<span class="char-sub">倾向 ' + esc(tendency) + '</span>' : '') + '</b></div>' +
        '<div class="char-kv"><span>道心</span><b>' + esc(S.stats['道心'] != null ? S.stats['道心'] : 0) + '</b></div>' +
        '<div class="char-kv"><span>修为</span><b>' + esc(S.stats['修为'] != null ? S.stats['修为'] : 0) + '</b></div>' +
        '<div class="char-kv"><span>灵石</span><b>' + esc(S.stats['灵石'] != null ? S.stats['灵石'] : 0) + '</b></div>' +
      '</div></div>' +
      '<div class="char-sec"><div class="char-h">人物</div>' + relHtml + '</div>' +
      '<div class="char-sec"><div class="char-h">行囊</div>' + itemHtml + '</div>' +
      '<div class="char-sec"><div class="char-h">声望</div>' + repHtml + '</div>' +
      '<div class="char-sec"><div class="char-h">功法</div>' + skillHtml + '</div>' +
      '<div class="char-note">关系与行囊会随着选择变化。这里不是数值面板，是他记得的人和东西。' +
        (zhi === '未定' ? ' 所执倾向会随选择变化，第五章定型。' : '') + '</div>';

    $('#char-sheet-body').innerHTML = html;
    $('#char-sheet').classList.add('is-on');
  }

  /* ---------------- 故人录 ---------------- */
  function openRecords(){
    var rec = STORY.meta && STORY.meta.records;
    if(!rec) return;
    var seen = {};
    var html = '';
    [['friends', '故 人'], ['enemies', '敌 友']].forEach(function(pair){
      var key = pair[0], title = pair[1];
      var items = rec[key] || [];
      var block = '';
      items.forEach(function(r){
        if(!r || !r.name || seen[r.name]) return;
        if(r.require && !cond(r.require)) return;
        seen[r.name] = 1;
        block += '<div class="record-card"><div class="record-name">' + r.name +
          '</div><div class="record-text">' + (r.text || '') + '</div></div>';
      });
      if(block) html += '<div class="record-section">' + title + '</div>' + block;
    });
    $('#records-body').innerHTML = html || '<div class="record-empty">还没有故人。</div>';
    $('#records-sheet').classList.add('is-on');
  }

  /* ---------------- 流程 ---------------- */
  function newGame(){
    S.stats = {}; S.flags = {}; S.items = {}; S.relations = {}; S.rep = {};
    S.log = []; S.chapter = ''; S.path = [];
    S.realm = STORY.meta.realm || '凡人';
    S.age = STORY.meta.age || 19;
    lastPick = null;
    STORY.stats.forEach(function(s){ S.stats[s.key] = s.init; });
    buildHUD();
    show('scr-game');
    $('#prose').textContent = '';
    $('#choices').innerHTML = '';
    goto(STORY.start);
  }

  function resume(){
    var d = readSave();
    if(!d) return newGame();
    S.stats = {};
    STORY.stats.forEach(function(s){
      S.stats[s.key] = (d.stats && d.stats[s.key] != null) ? d.stats[s.key] : s.init;
    });
    S.flags = d.flags || {};
    S.items = d.items || {};
    S.relations = d.relations || {};
    S.rep = d.rep || {};
    S.realm = d.realm || (STORY.meta.realm || '凡人');
    S.age = d.age || (STORY.meta.age || 19);
    S.log = d.log || [];
    S.chapter = d.chapter || '';
    S.path = Array.isArray(d.path) ? d.path.filter(function(p){ return p && p.n && STORY.nodes[p.n]; }).slice(-2000) : [];
    if(!S.path.length || S.path[S.path.length - 1].n !== (d.node || STORY.start)){
      if(d.node && STORY.nodes[d.node]) S.path.push({ n:d.node });
    }
    lastPick = null;
    buildHUD();
    show('scr-game');
    $('#prose').textContent = '';
    $('#choices').innerHTML = '';
    goto(d.node || STORY.start);
  }

  function toCover(){
    show('scr-title');
    var has = hasSave();
    var start = $('#btn-start'), cont = $('#btn-continue');
    start.textContent = has ? '重新开始' : ((STORY.meta && STORY.meta.startLabel) || '开 始');
    start.className = has ? 'btn-ghost' : 'btn-primary';
    cont.hidden = !has;
    cont.className = has ? 'btn-primary' : 'btn-ghost';
    var n = endings().length;
    var total = totalEndings();
    var btn = $('#btn-ends');
    btn.hidden = false;
    btn.textContent = n > 0
      ? '走向图 · 结局 ' + n + ' / ' + total
      : '故事走向图';
  }

  /* ---------------- 存储告警 ---------------- */
  function checkStore(){
    if(LS.ok) return;
    var cover = $('#warnbar');
    cover.hidden = false;
    cover.innerHTML = location.protocol === 'file:'
      ? '<b>进度不会自动保存。</b>你是双击打开文件的，浏览器把本地存储当成临时数据。在项目目录运行 <b>./serve.sh</b>，' +
        '改用 <b>http://127.0.0.1:8765</b> 打开就会自动存档；也可以用下面的「存档码」手动保存。'
      : '<b>进度不会自动保存。</b>浏览器禁用了本地存储（无痕模式或站点设置拦截了）。请用工具栏的「存档」导出存档码。';

    var game = $('#warnbar-game');
    game.hidden = false;
    game.textContent = '进度不会保存 · 点下方「存档」导出存档码';
    $('#btn-code-cover').hidden = false;
  }

  /* ---------------- 存档码界面 ---------------- */
  function openCode(){
    var out = $('#code-out');
    var msg = $('#code-msg');
    msg.textContent = '';
    msg.className = 'code-msg';
    if(S.node){
      out.value = makeCode();
      out.placeholder = '';
    } else {
      out.value = '';
      out.placeholder = '还没有进行中的游戏';
    }
    $('#code-sheet').classList.add('is-on');
  }

  function closeCode(){ $('#code-sheet').classList.remove('is-on'); }

  function copyCode(){
    var box = $('#code-out'), msg = $('#code-msg');
    var txt = box.value;
    if(!txt){ msg.textContent = '还没有可导出的存档'; msg.className = 'code-msg bad'; return; }

    function ok(){ msg.textContent = '已复制到剪贴板'; msg.className = 'code-msg ok'; }
    function fb(){
      box.focus(); box.select();
      try{ document.execCommand('copy'); ok(); }
      catch(e){ msg.textContent = '复制失败，请长按选中手动复制'; msg.className = 'code-msg bad'; }
    }
    if(navigator.clipboard && navigator.clipboard.writeText){
      navigator.clipboard.writeText(txt).then(ok).catch(fb);
    } else fb();
  }

  function loadCode(){
    var msg = $('#code-msg');
    try{
      var d = parseCode($('#code-in').value);
      closeCode();
      applyCode(d);
    }catch(e){
      msg.textContent = '存档码无效：' + (e.message || '解析失败');
      msg.className = 'code-msg bad';
    }
  }

  /* ---------------- 绑定 ---------------- */
  function applyTheme(){
    var theme = (STORY.meta && STORY.meta.theme) || 'palace';
    document.documentElement.setAttribute('data-theme', theme);
    document.body.setAttribute('data-theme', theme);
    var m = document.querySelector('meta[name="theme-color"]');
    var colors = { ink:'#0a1110', paper:'#efe9dc', palace:'#14100e' };
    if(m) m.setAttribute('content', colors[theme] || '#14100e');
  }

  function init(){
    applyTheme();
    $('#t-title').textContent = STORY.meta.title;
    $('#t-sub').textContent = STORY.meta.subtitle;
    $('#t-tag').textContent = STORY.meta.tagline;
    $('#btn-continue').hidden = !hasSave();
    document.title = STORY.meta.title;

    var seal = (STORY.meta && STORY.meta.seal) || (STORY.meta.title || '').slice(0, 2);
    if(seal){
      $('#seal').textContent = seal;
    }else{
      $('#seal').style.display = 'none';
    }

    $('#btn-start').addEventListener('click', function(){
      drop(SAVE_KEY);
      newGame();
    });
    $('#btn-continue').addEventListener('click', resume);
    $('#btn-end-continue').addEventListener('click', continueChapter);
    $('#btn-again').addEventListener('click', newGame);
    $('#btn-end-home').addEventListener('click', toCover);
    $('#btn-home').addEventListener('click', toCover);

    $('#btn-log').addEventListener('click', function(){
      var body = $('#sheet-body');
      body.innerHTML = S.log.length
        ? S.log.map(function(l){
            return '<div class="log-item">' +
              (l.ch ? '<div class="log-ch">' + esc(l.ch) + '</div>' : '') +
              '<div class="log-tx">' + esc(l.text) + '</div></div>';
          }).join('')
        : '<div class="log-empty">还没有记录</div>';
      $('#sheet').classList.add('is-on');
      body.scrollTop = body.scrollHeight;
    });
    $('#btn-sheet-close').addEventListener('click', function(){
      $('#sheet').classList.remove('is-on');
    });

    $('#btn-end-recap').addEventListener('click', function(){
      var box = $('#end-recap');
      if(box && !box.hidden) box.scrollIntoView({ behavior:'smooth', block:'start' });
    });

    $('#btn-code').addEventListener('click', openCode);
    $('#btn-code-cover').addEventListener('click', openCode);
    $('#btn-code-close').addEventListener('click', closeCode);
    $('#btn-copy').addEventListener('click', copyCode);
    $('#btn-load-code').addEventListener('click', loadCode);

    // 走向图
    $('#btn-map').addEventListener('click', function(){ openMap('game'); });
    $('#btn-ends').addEventListener('click', function(){ openMap('title'); });
    $('#btn-end-map').addEventListener('click', function(){ openMap('end'); });
    $('#btn-map-close').addEventListener('click', closeMap);
    $('#btn-map-sheet-close').addEventListener('click', function(){
      $('#map-sheet').classList.remove('is-on');
    });
    var branchBtn = $('#btn-map-branches');
    if(branchBtn){
      branchBtn.addEventListener('click', function(){
        MAP.expandBranches = !MAP.expandBranches;
        renderMap();
      });
    }
    $('#btn-map-spoiler').addEventListener('click', function(){
      MAP.spoiler = !MAP.spoiler;
      renderMap();
    });
    $('#btn-map-mode').addEventListener('click', function(){
      if(!currentRun().length) return;
      MAP.mode = MAP.mode === 'run' ? 'all' : 'run';
      renderMap();
    });
    $('#btn-map-locate').addEventListener('click', function(){
      locateMapCurrent(MAP.graph);
    });

    // 人物 · 行囊
    $('#stats').addEventListener('click', function(e){
      if(e.target.closest('.stat-realm')) openCharSheet();
    });
    $('#btn-char-sheet-close').addEventListener('click', function(){
      $('#char-sheet').classList.remove('is-on');
    });
    $('#btn-end-records').addEventListener('click', openRecords);
    $('#btn-records-close').addEventListener('click', function(){
      $('#records-sheet').classList.remove('is-on');
    });

    // 刷新/关页前再落一次盘
    window.addEventListener('pagehide', function(){
      if(S.node && STORY.nodes[S.node] && !STORY.nodes[S.node].ending &&
         !$('#scr-end').classList.contains('is-on')) save();
    });

    // 点正文区跳过打字机
    $('#stage').addEventListener('click', function(){
      if(finishTyping) finishTyping();
    });

    toCover();
    checkStore();
  }

  /* ---------------- 启动：优先用已内联的剧本，否则动态加载 ---------------- */
  function boot(){ init(); }

  if (typeof STORY !== 'undefined' && STORY && STORY.nodes) {
    boot();
  } else {
    var gid  = GAME_ID;
    var base = (window.HUABEN && window.HUABEN.gamesBase) || '../games/';
    var tag  = document.createElement('script');
    tag.src  = base + gid + '/story.js?v=' + Date.now();
    tag.onload  = boot;
    tag.onerror = function(){
      document.body.innerHTML = '<pre style="padding:48px 28px;color:#c0473a;font:13px/1.9 ui-monospace,monospace;white-space:pre-wrap">'
        + '找不到剧本\n\n  ' + tag.src + '\n\n检查 games/' + gid + '/story.js 是否存在，\n或地址栏的 ?game= 参数写错了。</pre>';
    };
    document.head.appendChild(tag);
  }
})();

