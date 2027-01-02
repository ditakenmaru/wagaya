/* Futable（ふたぶる。旧：わが家の今日） — 家族アプリ（画面）
 * 画面は index.html の <template id="tpl"> に書き、ここで描画する。
 * データは GAS（Googleのスプレッドシートとカレンダー）から取る。
 */
(function () {
  'use strict';

  var CFG = window.APP_CONFIG || {};
  var APP_VERSION = '80';
  var API_EXPECTED = 15;   // 画面が必要とする GAS の API_VERSION の下限（これより古い時だけ知らせる）。16 から boot に swapsAhead と cancelSwap。無い GAS では取り消しを出さない
  var DEMO = /[?&]demo=1/.test(location.search) || !!CFG.demo;
  /* 見本モードは別の名前で保存する（本物のアプリの保存を上書きしない） */
  var LSP = DEMO ? 'demo.' : '';
  var LS = {
    get: function (k) { try { return JSON.parse(localStorage.getItem(LSP + k)); } catch (e) { return null; } },
    set: function (k, v) { try { localStorage.setItem(LSP + k, JSON.stringify(v)); } catch (e) {} },
    del: function (k) { try { localStorage.removeItem(LSP + k); } catch (e) {} }
  };

  /* ---------------- 言い間違いの辞書（音声入力の誤変換を、保存する時に直す） ----------------
   * 端末ごと・本人ごと（話し方のくせは人で違う）。例：「サッカー」→「坂」。2文字以上の言葉だけ登録できる（「は」などを直さないため）。
   * 直るのは保存する文（気づき・申し送り）だけ。直した言葉は、保存した時のトーストに出す */
  var FIXES = {
    MAX: 30,
    get: function () {
      var a = LS.get('fixes');
      return (Array.isArray(a) ? a : []).filter(function (x) { return x && typeof x[0] === 'string' && x[0].length >= 2 && typeof x[1] === 'string'; });
    },
    set: function (a) { LS.set('fixes', a.slice(0, FIXES.MAX)); },
    add: function (from, to) {
      from = String(from || '').trim().slice(0, 20); to = String(to || '').trim().slice(0, 20);
      if (from.length < 2) return 'short';
      if (from === to) return 'same';
      var a = FIXES.get().filter(function (x) { return x[0] !== from; });
      if (a.length >= FIXES.MAX) return 'full';
      a.push([from, to]); FIXES.set(a); return 'ok';
    },
    del: function (from) { FIXES.set(FIXES.get().filter(function (x) { return x[0] !== from; })); },
    apply: function (text) {
      var changes = [], out = String(text || '');
      FIXES.get().sort(function (a, b) { return b[0].length - a[0].length; }).forEach(function (x) {
        var parts = out.split(x[0]);
        if (parts.length > 1) { changes.push([x[0], x[1]]); out = parts.join(x[1]); }
      });
      return { text: out, changes: changes };
    }
  };

  /* ---------------- 使われ方（回数だけ。書いた文章は残さない） ---------------- */
  var USAGE = {
    add: function (k, n) {
      if (DEMO) return;
      var u = LS.get('usage') || {}, d = new Date(), day = d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
      if (u.date !== day) { USAGE.flush(); u = LS.get('usage') || {}; if (u.date !== day) u = { date: day, counts: {} }; }
      u.counts[k] = (u.counts[k] || 0) + (n || 1);
      LS.set('usage', u);
    },
    /* 送る分には番号を付けて別に取っておき、届くまで同じ番号で送り直す（GASは同じ番号を1回しか数えない） */
    flush: function (keepalive) {
      if (DEMO || !LS.get('session') || USAGE.busy) return;
      var p = LS.get('usagePending');
      if (!p) {
        var u = LS.get('usage');
        if (!u || !u.counts || !Object.keys(u.counts).length) return;
        p = { batch: 'b' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8), date: u.date, counts: u.counts };
        LS.set('usagePending', p);
        LS.set('usage', { date: u.date, counts: {} });
      }
      USAGE.busy = true;
      api('logUsage', { date: p.date, counts: p.counts, batch: p.batch }, !!keepalive)
        .then(function () { var q = LS.get('usagePending'); if (q && q.batch === p.batch) LS.del('usagePending'); })
        .catch(function () {})
        .then(function () { USAGE.busy = false; });
    }
  };

  /* ---------------- 小さな描画の仕組み ---------------- */
  var EXPR = /\{\{\s*([^}]*?)\s*\}\}/g;
  function parseParts(str) {
    var parts = [], last = 0, m;
    EXPR.lastIndex = 0;
    while ((m = EXPR.exec(str))) {
      if (m.index > last) parts.push({ s: str.slice(last, m.index) });
      parts.push({ e: m[1] });
      last = EXPR.lastIndex;
    }
    if (last < str.length) parts.push({ s: str.slice(last) });
    return parts;
  }
  function exprOf(str) { var p = parseParts(str || ''); return p.length && p[0].e !== undefined ? p[0].e : ''; }
  function lookup(path, scope) {
    if (path === 'true') return true;
    if (path === 'false') return false;
    if (/^-?\d+(\.\d+)?$/.test(path)) return Number(path);
    var segs = path.split('.');
    var v = scope[segs[0]];
    for (var i = 1; i < segs.length; i++) { if (v == null) return undefined; v = v[segs[i]]; }
    return v;
  }
  function evalParts(parts, scope) {
    if (parts.length === 1 && parts[0].e !== undefined) return lookup(parts[0].e, scope);
    var s = '';
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i];
      if (p.e !== undefined) { var v = lookup(p.e, scope); s += v == null ? '' : v; } else s += p.s;
    }
    return s;
  }
  function compileKids(n) {
    var out = [];
    for (var c = n.firstChild; c; c = c.nextSibling) { var k = compileNode(c); if (k) out.push(k); }
    return out;
  }
  function compileNode(n) {
    if (n.nodeType === 3) {
      if (!n.nodeValue.trim()) return null;
      return { t: 'text', parts: parseParts(n.nodeValue.replace(/\s*\n\s*/g, '')) };
    }
    if (n.nodeType !== 1) return null;
    var tag = n.localName;
    if (tag === 'sc-for') return { t: 'for', list: exprOf(n.getAttribute('list')), as: n.getAttribute('as'), kids: compileKids(n) };
    if (tag === 'sc-rich') return { t: 'rich', value: exprOf(n.getAttribute('value')) };   /* 文の中の https:// を、タップで開けるリンクにして出す（v110） */
    if (tag === 'sc-if') return { t: 'if', value: exprOf(n.getAttribute('value')), kids: compileKids(n) };
    var attrs = [];
    for (var i = 0; i < n.attributes.length; i++) {
      var a = n.attributes[i];
      if (a.name.indexOf('hint-') === 0) continue;
      attrs.push({ name: a.name, parts: parseParts(a.value) });
    }
    return { t: 'el', tag: tag, ns: n.namespaceURI, attrs: attrs, kids: compileKids(n) };
  }
  /* 文の中の URL をリンクにする。http(s):// だけ（javascript: などは作らない）。文字は文字のまま出す（HTMLとして解釈しない） */
  var URL_RE = /https?:\/\/[^\s<>"'`]+/g;
  function richVNodes(str) {
    var out = [], last = 0, m;
    URL_RE.lastIndex = 0;
    while ((m = URL_RE.exec(str))) {
      var u = m[0], tail = '';
      var t = u.match(/[.,;:!?、。，．）)\]」』】>]+$/);   /* 文末の句読点・閉じ括弧はリンクに含めない */
      if (t) { tail = t[0]; u = u.slice(0, u.length - tail.length); }
      if (u.length < 9) continue;
      if (m.index > last) out.push({ text: str.slice(last, m.index) });
      var disp = u.replace(/^https?:\/\//, '').replace(/^www\./, '');
      if (disp.length > 44) disp = disp.slice(0, 43) + '…';
      out.push({ tag: 'a', ns: 'http://www.w3.org/1999/xhtml', attrs: [['href', u], ['target', '_blank'], ['rel', 'noopener noreferrer'], ['class', 'autolink']], slots: [[{ text: disp }]] });
      if (tail) out.push({ text: tail });
      last = m.index + m[0].length;
    }
    if (last < str.length) out.push({ text: str.slice(last) });
    return out.length ? out : [{ text: '' }];
  }
  function renderNode(k, scope) {
    if (k.t === 'rich') { var rv = lookup(k.value, scope); return richVNodes(rv == null ? '' : String(rv)); }
    if (k.t === 'text') { var tv = evalParts(k.parts, scope); return [{ text: tv == null ? '' : String(tv) }]; }
    if (k.t === 'el') {
      return [{ tag: k.tag, ns: k.ns, attrs: k.attrs.map(function (a) { return [a.name, evalParts(a.parts, scope)]; }), slots: k.kids.map(function (c) { return renderNode(c, scope); }) }];
    }
    if (k.t === 'if') return lookup(k.value, scope) ? flat(k.kids, scope) : [];
    if (k.t === 'for') {
      var list = lookup(k.list, scope) || [], out = [];
      for (var i = 0; i < list.length; i++) { var s = Object.create(scope); s[k.as] = list[i]; out.push.apply(out, flat(k.kids, s)); }
      return out;
    }
    return [];
  }
  function flat(kids, scope) { var out = []; for (var i = 0; i < kids.length; i++) out.push.apply(out, renderNode(kids[i], scope)); return out; }

  var HTML_NS = 'http://www.w3.org/1999/xhtml';
  var EVT = { onclick: 'click', onchange: 'input', oninput: 'input', onkeydown: 'keydown', oncommit: 'change' };
  var BOOL = { autoplay: 1, muted: 1, loop: 1, playsinline: 1, disabled: 1 };
  function same(node, v) { return v.text !== undefined ? node.nodeType === 3 : (node.nodeType === 1 && node.__tag === v.tag); }
  function create(v) {
    if (v.text !== undefined) return document.createTextNode(v.text);
    var el = v.ns && v.ns !== HTML_NS ? document.createElementNS(v.ns, v.tag) : document.createElement(v.tag);
    el.__tag = v.tag; el.__attrs = {}; el.__slots = v.slots.map(function () { return []; });
    update(el, v);
    return el;
  }
  function update(el, v) {
    if (v.text !== undefined) { if (el.nodeValue !== v.text) el.nodeValue = v.text; return; }
    var old = el.__attrs;
    for (var i = 0; i < v.attrs.length; i++) {
      var name = v.attrs[i][0], val = v.attrs[i][1];
      if (EVT[name]) {
        el['__' + name] = val;
        if (!el['__b' + name]) {
          el['__b' + name] = 1;
          (function (nm) { el.addEventListener(EVT[nm], function (e) { var f = el['__' + nm]; if (typeof f === 'function') f(e); }); })(name);
        }
        continue;
      }
      if (name === 'value') { var sv = val == null ? '' : String(val); if (el.value !== sv) el.value = sv; continue; }
      if (typeof val === 'boolean' && name.indexOf('aria-') === 0) val = String(val);
      if (old[name] === val) continue;
      old[name] = val;
      if (BOOL[name]) { if (val && val !== 'false') { el.setAttribute(name, ''); if (name === 'muted') el.muted = true; } else el.removeAttribute(name); continue; }
      if (val == null || val === false) el.removeAttribute(name); else el.setAttribute(name, String(val));
    }
    patchSlots(el, v.slots);
  }
  function patchSlots(parent, newSlots) {
    var slots = parent.__slots, anchor = null;
    /* 同じ種類の要素を別の中身に使い回した時、余った子要素を消す（残ると前の画面の部品が混ざる） */
    for (var x = newSlots.length; x < slots.length; x++) {
      (slots[x] || []).forEach(function (n) { if (n.parentNode === parent) parent.removeChild(n); });
    }
    slots.length = Math.min(slots.length, newSlots.length);
    for (var i = newSlots.length - 1; i >= 0; i--) {
      slots[i] = patchList(parent, slots[i] || [], newSlots[i], anchor);
      if (slots[i].length) anchor = slots[i][0];
    }
  }
  function patchList(parent, olds, vs, anchor) {
    var out = [];
    for (var j = 0; j < vs.length; j++) {
      var v = vs[j], o = olds[j];
      if (o && same(o, v)) { update(o, v); out.push(o); }
      else { var n = create(v); if (o) parent.replaceChild(n, o); else parent.insertBefore(n, anchor); out.push(n); }
    }
    for (var k = vs.length; k < olds.length; k++) if (olds[k].parentNode === parent) parent.removeChild(olds[k]);
    return out;
  }

  function DCLogic() { this.state = {}; }
  DCLogic.prototype.setState = function (u) {
    this.state = Object.assign({}, this.state, typeof u === 'function' ? u(this.state) : u);
    scheduleRender();
  };

  var root, compiled, comp, queued = false;
  function scheduleRender() {
    if (queued) return;
    queued = true;
    (window.requestAnimationFrame || setTimeout)(function () { queued = false; render(); });
  }
  function render() {
    var vals = comp.renderVals();
    var before = FLIP.measure();
    patchSlots(root, compiled.map(function (k) { return renderNode(k, vals); }));
    FLIP.play(before);
    numTick();
    RISE.scan();
    INFO.scan();
    checkTitle();
  }

  /* v135 の動き（Transitions.dev のレシピを UXデザイナー役が弱めた物）。
     FLIP：今日の流れで済んだ行が下へ動く時だけ（arm した次の描画だけ）。一覧は位置で使い回すので、data-flip の id で前後の位置を合わせる */
  var REDUCE = function () { return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); };
  var FLIP = {
    armed: false,
    arm: function () { if (!REDUCE()) FLIP.armed = true; },
    measure: function () {
      if (!FLIP.armed || !root) return null;
      var m = {}; Array.prototype.forEach.call(root.querySelectorAll('[data-flip]'), function (el) { m[el.getAttribute('data-flip')] = el.getBoundingClientRect().top; });
      return m;
    },
    play: function (before) {
      if (!before) return;
      FLIP.armed = false;
      Array.prototype.forEach.call(root.querySelectorAll('[data-flip]'), function (el) {
        var y0 = before[el.getAttribute('data-flip')]; if (y0 == null || !el.animate) return;
        var dy = y0 - el.getBoundingClientRect().top; if (Math.abs(dy) < 1) return;
        el.animate([{ transform: 'translateY(' + dy + 'px)' }, { transform: 'none' }], { duration: 280, easing: 'cubic-bezier(.2,.8,.2,1)' });
      });
    }
  };
  /* スクロールで出る（v137。UXデザイナー役の仕様）：data-rise の付いた物が、タブバーの上の端から入った時に一度だけ、下から20px・.35s でふわっと出る。
     一度出たかは要素でなく「タブ＋セクション＋その中の何番目」で覚える（要素は位置で使い回され、作り直されるため）。
     描いた時に画面に見えている物・上にある物は動かさない（読み直しで増えた物も）。タブを切り替えたら覚えを消す。動きを減らす設定では何もしない */
  var RISE = {
    seen: {}, tab: null, io: null, live: [],
    /* 出す単位（v139、持ち主の希望「セクションの中のカードも、それぞれふわっと」）：セクションの中にカード（インラインで background: var(--card)）があれば、
       セクション全体ではなく、見出し・切り替え（.seg）・カードを1つずつ出す。カードの中のカード、シートの中は出さない。カードが無いセクションは丸ごと */
    units: function () {
      var CARD = '[style*="background: var(--card)"],[style*="background:var(--card)"]', out = [];
      Array.prototype.forEach.call(root.querySelectorAll('[data-rise]'), function (sec) {
        if (sec.closest('[role="dialog"]')) return;
        var host = sec.closest('[data-sec]'), hk = host ? host.getAttribute('data-sec') : '';
        var cards = Array.prototype.filter.call(sec.querySelectorAll(CARD), function (c) { var up = c.parentElement && c.parentElement.closest(CARD); return !(up && sec.contains(up)) && !c.closest('[role="dialog"]'); });
        if (!cards.length) {   /* カードの無いセクションは、中の段（見出しの行・中身・ボタン）を1つずつ。段が1つならセクション丸ごと */
          var box = sec.querySelector('section') || sec, kids = Array.prototype.filter.call(box.children, function (k) { return k.offsetHeight > 0 && !k.hasAttribute('data-lazy'); });
          if (kids.length > 1 && !sec.querySelector('[data-lazy]')) kids.forEach(function (k) { out.push([k, hk]); }); else out.push([sec, hk]);
          return;
        }
        Array.prototype.forEach.call(sec.querySelectorAll('h2, .seg'), function (h) { if (!h.closest(CARD)) out.push([h, hk]); });
        cards.forEach(function (c) { out.push([c, hk]); });
      });
      /* 重なり（出す物の中にある別の出す物）は外の方だけ。セクションの中で何番目かを鍵にする */
      var els = out.map(function (x) { return x[0]; }), n = {}, res = [];
      out.forEach(function (x) {
        if (res.some(function (y) { return y[0] === x[0]; })) return;
        if (els.some(function (o) { return o !== x[0] && o.contains(x[0]); })) return;
        n[x[1]] = (n[x[1]] || 0) + 1; res.push([x[0], x[1] + '|' + n[x[1]]]);
      });
      return res;
    },
    show: function (el) { if (el.__ra) { el.__ra.forEach(function (a) { try { a.cancel(); } catch (e) {} }); el.__ra = null; } },
    scan: function () {
      if (!root) return;
      if (typeof IntersectionObserver === 'undefined' || !Element.prototype.animate) {
        Array.prototype.forEach.call(root.querySelectorAll('[data-rise], [data-rise] *'), function (el) { RISE.show(el); });
        if (RISE.io) { RISE.io.disconnect(); RISE.io = null; }
        document.documentElement.classList.remove('rise-on');
        return;
      }
      document.documentElement.classList.add('rise-on');   /* lazy の包みの薄く出る動きと重ねない（index.html） */
      var tab = (comp && comp.state && comp.state.nav) || '';
      if (tab !== RISE.tab) {
        RISE.live.forEach(function (el) { RISE.show(el); }); RISE.live = [];   /* 見張りを消す前に、止めてある物を全部出す */
        RISE.tab = tab; RISE.seen = {};
        if (RISE.io) RISE.io.disconnect(); RISE.io = null;
      }
      if (!RISE.io) {
        var bar = document.querySelector('.tabbar'), bh = bar ? bar.offsetHeight : 0;
        RISE.io = new IntersectionObserver(function (es) {
          var go = es.filter(function (e) { return e.isIntersecting && e.target.__ra; }).sort(function (a, b) { return a.boundingClientRect.top - b.boundingClientRect.top; });
          go.forEach(function (e, i) {
            var el = e.target; RISE.io.unobserve(el); RISE.seen[el.__rk] = 1;
            if (e.boundingClientRect.bottom < 0) { RISE.show(el); return; }
            var a = el.__ra; setTimeout(function () { if (el.__ra === a) { a[0].onfinish = function () { if (el.__ra === a) el.__ra = null; }; a.forEach(function (x) { x.play(); }); } }, Math.min(i, 3) * 70);
          });
        }, { rootMargin: '100000px 0px -' + bh + 'px 0px', threshold: 0 });   /* 上を広く取り、速く上へ抜けた物も知らせを受けて、そのまま出す */
      }
      var bar2 = document.querySelector('.tabbar'), vh = window.innerHeight - (bar2 ? bar2.offsetHeight : 0);   /* タブバーの裏は見えていない扱い */
      var units = RISE.units(), now = units.map(function (u) { return u[0]; });
      /* 前に止めた物で、今の単位から外れた物は出して見張りも外す（薄いまま残さない） */
      RISE.live = RISE.live.filter(function (el) { if (now.indexOf(el) >= 0 && el.__ra) return true; if (el.__ra) { RISE.io.unobserve(el); RISE.show(el); } return false; });
      units.forEach(function (u) {
        var el = u[0], k = tab + '|' + u[1];
        if (el.__rk === k) return;
        if (el.__rk) { RISE.io.unobserve(el); RISE.show(el); }
        el.__rk = k;
        if (RISE.seen[k]) return;
        var r = el.getBoundingClientRect();
        if (r.top < vh || (r.width === 0 && r.height === 0)) { RISE.seen[k] = 1; return; }
        /* ふわっと（v140、持ち主の要望で決まりの0.35秒より長い例外。docs/design.md）：先に見えて（薄さ 0.42秒）、ゆっくり止まりきる（動き 48px（低い行は26px・見出し20px）・1.05秒）。長い方の終わりで片づける */
        /* 「視差効果を減らす」の時は動かさず、その場で薄く出すだけ（0.2秒。HIG の動きの代わりのフェード） */
        el.__ra = REDUCE() ? [el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, easing: 'ease-out', fill: 'backwards' })] : [
          el.animate([{ transform: 'translateY(' + (el.tagName === 'H2' ? 20 : el.offsetHeight < 88 ? Math.min(26, Math.round(el.offsetHeight / 2)) : 48) + 'px)' }, { transform: 'none' }], { duration: 1050, easing: 'cubic-bezier(.22,1,.36,1)', fill: 'backwards' }),   /* 低い行は26px（行の半分まで）（行の半分を超えない。行の間が乱れないように） */
          el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 420, easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'backwards' })
        ];
        el.__ra.forEach(function (x) { x.pause(); });
        RISE.io.observe(el); RISE.live.push(el);
      });
    }
  };
  /* インフォグラフィックの動き（v142、持ち主「インフォグラフィックのアニメーションをふんだんに」。UXデザイナー役の P1 入り。docs/design.md）：
     今日の進み具合の輪は、そのタブで初めて画面に入った1回だけ 0 から描く（1.0秒）。% も同じ時間で数え上げ、人ごとの棒は 0.2秒遅れて 0.8秒・80ms ずつ伸ばす。
     その後は変わった分だけ（%・輪・棒をそろえて 0.5秒。持ち主の「もっとふわっと」に合わせて決まりの0.35秒より長い）。上がった時は輪が少しはずみ（0.3秒）、100% になった時だけ光の輪と --hl の点10個（0.6秒）。動きを減らす設定では何もしない */
  var INFO = {
    seen: {}, last: {}, tab: null, io: null,
    scan: function () {
      if (!root || !Element.prototype.animate) return;
      var tab = (comp && comp.state && comp.state.nav) || '';
      if (tab !== INFO.tab) { INFO.tab = tab; INFO.seen = {}; INFO.last = {}; if (INFO.io) { INFO.io.disconnect(); INFO.io = null; } }
      Array.prototype.forEach.call(root.querySelectorAll('[data-ring]'), function (box, idx) {
        var k = tab + '|ring' + idx, p = parseFloat(box.getAttribute('data-ring')) || 0, lp = INFO.last[k];
        INFO.last[k] = p;
        if (INFO.seen[k]) { if (lp != null && p !== lp) INFO.change(box, lp, p); return; }
        if (box.__iw === k) return;
        box.__iw = k;
        if (typeof IntersectionObserver === 'undefined') { INFO.seen[k] = 1; return; }
        if (!INFO.io) INFO.io = new IntersectionObserver(function (es) {
          es.forEach(function (e) {
            if (!e.isIntersecting) return;
            var b = e.target; INFO.io.unobserve(b);
            if (INFO.seen[b.__iw]) return;
            INFO.seen[b.__iw] = 1; INFO.play(b);
          });
        }, { threshold: 0.3 });
        INFO.io.observe(box);
      });
    },
    play: function (box) {
      if (REDUCE()) return;
      var c = box.querySelector('[data-draw]');
      if (c) {
        var dash = parseFloat(c.style.strokeDasharray), off = parseFloat(c.style.strokeDashoffset);
        if (!isNaN(dash) && !isNaN(off) && off < dash) c.animate([{ strokeDashoffset: String(dash) }, { strokeDashoffset: String(off) }], { duration: 1000, easing: 'cubic-bezier(.2,.8,.2,1)' });
      }
      INFO.count(box.querySelector('[data-cnt]'), 0, parseFloat(box.getAttribute('data-ring')) || 0, 1000);
      var host = box.parentElement;
      if (host) Array.prototype.forEach.call(host.querySelectorAll('[data-grow]'), function (bar, i) {
        if (!bar.offsetWidth) return;
        bar.animate([{ transform: 'scaleX(0)' }, { transform: 'none' }], { duration: 800, delay: 200 + i * 80, easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'backwards' });
      });
    },
    change: function (box, a, b) {
      /* 最初の描き（1.0秒）の途中で新しい値が届いたら、その描きはやめて transition（0.5秒）に任せる（古い値で止まってから跳ばない） */
      var host = box.parentElement;
      Array.prototype.forEach.call((host || box).querySelectorAll('[data-draw],[data-grow]'), function (el) { el.getAnimations().forEach(function (x) { try { x.cancel(); } catch (e) {} }); });
      if (REDUCE()) return;
      INFO.count(box.querySelector('[data-cnt]'), a, b, 500);   /* 輪（stroke-dashoffset .5s）・棒（width .5s）と同じ時間で同時に終わる */
      if (b <= a) return;
      box.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.06)' }, { transform: 'scale(1)' }], { duration: 300, easing: 'cubic-bezier(.34,1.56,.64,1)' });
      if (b >= 100) INFO.burst(box);
    },
    /* 数字の文字（最初の文字の部分だけ）を a→b に動かす。動いている間に描き直されて文字が変わったら、そこでやめる（新しい値を優先） */
    count: function (el, a, b, dur) {
      if (!el || !window.requestAnimationFrame) return;
      var node = null; for (var i = 0; i < el.childNodes.length; i++) { if (el.childNodes[i].nodeType === 3 && /\d/.test(el.childNodes[i].nodeValue)) { node = el.childNodes[i]; break; } }
      if (!node) return;
      var tpl = node.nodeValue, t0 = performance.now(), wrote = null;
      var put = function (v) { wrote = tpl.replace(/\d+/, String(v)); node.nodeValue = wrote; };
      put(a);
      (function step(now) {
        if (node.nodeValue !== wrote) return;
        var x = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(1 - x, 3);
        put(Math.round(a + (b - a) * e));
        if (x < 1) requestAnimationFrame(step); else node.nodeValue = tpl;
      })(t0);
    },
    burst: function (box) {
      var hl = getComputedStyle(document.documentElement).getPropertyValue('--hl').trim() || '#FF5A36';
      box.animate([{ boxShadow: '0 0 0 0 ' + hl }, { boxShadow: '0 0 0 22px transparent' }], { duration: 700, easing: 'cubic-bezier(.2,.8,.2,1)' });
      for (var i = 0; i < 10; i++) {
        var d = document.createElement('span'), ang = i / 10 * Math.PI * 2, r = 64 + (i % 2) * 10;
        d.className = 'burst'; d.setAttribute('aria-hidden', 'true'); box.appendChild(d);
        var an = d.animate([{ transform: 'translate(0,0) scale(1)', opacity: 1 }, { transform: 'translate(' + (Math.cos(ang) * r).toFixed(1) + 'px,' + (Math.sin(ang) * r).toFixed(1) + 'px) scale(.4)', opacity: 0 }], { duration: 600, easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'forwards' });
        an.onfinish = (function (el) { return function () { if (el.parentNode) el.parentNode.removeChild(el); }; })(d);
      }
    }
  };
  /* 数字の札：値が変わった時だけ、上がる時は下から・下がる時は上から（0.14em、0.3秒）。最初に出す時・タブを切り替えた時（作り直し）は動かさない */
  function numTick() {
    if (!root) return;
    Array.prototype.forEach.call(root.querySelectorAll('.statchip'), function (chip) {
      var v = chip.querySelector('.v'); if (!v) return;
      var k = chip.getAttribute('data-k'), t = v.textContent;
      if (v.__pk === k && v.__pv != null && v.__pv !== t && v.animate && !REDUCE()) {
        var n0 = parseFloat(String(v.__pv).replace(/[^\d.]/g, '')), n1 = parseFloat(String(t).replace(/[^\d.]/g, ''));
        var dir = isNaN(n0) || isNaN(n1) || n1 >= n0 ? 1 : -1;
        v.animate([{ transform: 'translateY(' + (0.14 * dir) + 'em)', filter: 'blur(0.04em)', opacity: 0.4 }, { transform: 'none', filter: 'none', opacity: 1 }], { duration: 300, easing: 'cubic-bezier(.22,1,.36,1)' });
      }
      v.__pk = k; v.__pv = t;
    });
  }
  function renderNow() { if (!comp) return; queued = false; render(); }

  /* 画面の切り替えを滑らかに（View Transitions。無い端末・動きを減らす設定ではそのまま切り替える） */
  function swapView(fn) {
    var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!document.startViewTransition || reduce) { fn(); return; }
    try { document.startViewTransition(function () { fn(); renderNow(); }); } catch (e) { fn(); }
  }

  /* 大きな見出しが上のバーの下に隠れたら、バーにタブの名前を出す（iPhoneの大きな見出しの縮み） */
  var titleOn = false, titleTick = false;
  function checkTitle() {
    titleTick = false;
    var h = document.querySelector('.tabhead h2'), bar = document.querySelector('.appbar');
    var v = !!(h && bar && h.getBoundingClientRect().bottom < bar.getBoundingClientRect().bottom + 4);
    if (v !== titleOn) { titleOn = v; document.documentElement.classList.toggle('collapsed', v); }
  }
  window.addEventListener('scroll', function () { if (!titleTick) { titleTick = true; (window.requestAnimationFrame || setTimeout)(checkTitle); } }, { passive: true });

  /* ---------------- 通信（GAS） ---------------- */
  function api(action, payload, keepalive) {
    payload = Object.assign({ action: action, session: LS.get('session') }, payload || {});
    if (DEMO) return demoApi(payload);
    if (!CFG.gasUrl) return Promise.reject({ code: 'not_configured' });
    return fetch(CFG.gasUrl, { method: 'POST', body: JSON.stringify(payload), redirect: 'follow', keepalive: !!keepalive })
      .then(function (r) { return r.json(); })
      .then(function (res) { if (!res || !res.ok) throw res || { code: 'bad_response' }; return res; })
      .catch(function (err) {
        /* どの操作で失敗したかも回数だけ残す（err:コード_操作。GASの項目名は40字まで） */
        if (action !== 'logUsage') USAGE.add('err:' + String((err && err.code) || 'network').replace(/[^\w]/g, '').slice(0, 20) + '_' + String(action).replace(/[^\w]/g, '').slice(0, 19));
        throw err;
      });
  }

  /* ログインの控え：localStorage だけが消える時に備え、同じ端末の Cache Storage にも置く（ほかの場所には出さない）。
     ログアウトで消す。DEMO では使わない */
  var AUTH = {
    key: 'auth', cache: 'wagaya-auth',
    save: function (session, email) {
      if (DEMO || !window.caches || !session) return;
      try { caches.open(this.cache).then(function (c) { return c.put(new Request('./__auth'), new Response(JSON.stringify({ s: session, e: email || '', t: Date.now(), g: CFG.gasUrl || '' }))); }).catch(function () {}); } catch (e) {}
    },
    load: function () {
      if (DEMO || !window.caches) return Promise.resolve(null);
      try { return caches.open(this.cache).then(function (c) { return c.match('./__auth'); }).then(function (r) { return r ? r.json() : null; }).catch(function () { return null; }); } catch (e) { return Promise.resolve(null); }
    },
    clear: function () { try { if (window.caches) caches.delete(this.cache); } catch (e) {} }
  };

  /* 通知（Web Push）：ホーム画面のアプリだけ（iPhone は iOS 16.4 以降）。鍵（公開の方）は boot の push.key。
     通知の中身は sw.js が、上のログインの控え（g＝GASのURL）で聞きに行く */
  function b64uBytes(s) { s = String(s).replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '='; var b = atob(s), u = new Uint8Array(b.length); for (var i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; }
  var PUSH = {
    can: function () { return !DEMO && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window; },
    home: function () { return !!(window.navigator.standalone || (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches)); },
    sub: function () { return navigator.serviceWorker.ready.then(function (r) { return r.pushManager.getSubscription().then(function (s) { return { reg: r, sub: s }; }); }); },
    send: function (sub, key) { return api('pushSub', { sub: sub.toJSON() }).then(function () { LS.set('pushEp', sub.endpoint); LS.set('pushKey', key); LS.set('pushAt', Date.now()); }); }
  };

  /* 新しい版があるか確かめる（ホーム画面のアプリは、戻ってきただけでは読み直さないため）。
     新しい版が入ると controllerchange で、入力中でなければ読み直す */
  function checkUpdate() {
    try { if ('serviceWorker' in navigator && !DEMO) navigator.serviceWorker.getRegistration().then(function (r) { if (r) r.update(); }).catch(function () {}); } catch (e) {}
  }

  /* ---------------- 日付の道具 ---------------- */
  var DOWS = ['日', '月', '火', '水', '木', '金', '土'];
  function pad(n) { return ('0' + n).slice(-2); }
  function ymd(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function parseYmd(s) { var p = String(s).split('-'); return new Date(+p[0], +p[1] - 1, +p[2]); }
  /* くり返しの言い方：「火金」→「毎週 火・金」、1日だけなら「毎週 木曜」 */
  function ruleWords(r) {
    r = String(r || '毎日');
    if (r === '毎日' || r === '平日' || r === '土日' || r === '週末') return r;
    var ds = r.split('').filter(function (c) { return DOWS.indexOf(c) >= 0; });
    if (!ds.length) return r;
    return '毎週 ' + (ds.length === 1 ? ds[0] + '曜' : ds.join('・'));
  }
  function hm(m) { return m == null ? 'いつでも' : Math.floor(m / 60) + ':' + pad(m % 60); }
  function whenLabel(ms) {
    var d = new Date(ms), now = new Date();
    var day0 = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    var t = d.getHours() + ':' + pad(d.getMinutes());
    if (d >= day0) return '今日 ' + t;
    if (d >= new Date(day0 - 864e5)) return '昨日 ' + t;
    return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + t;
  }
  function uid(p) { return p + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
  /* ウィキペディアの写真の表示：作者 / ライセンス / Wikimedia Commons（ライセンスの条件どおり） */
  function creditText(c) {
    c = c || {};
    return ['写真：' + (c.artist || '作者不明'), c.license || '', 'Wikimedia Commons'].filter(function (x) { return x; }).join(' / ');
  }
  /* 話題のカードの色（Apple の色をもとに、白い文字が読める濃さ） */
  var TOPIC_TONES = [['#0A6CDA', '#5E5CE6'], ['#E8590C', '#F08C00'], ['#0B8A7A', '#2F9E44'], ['#7048E8', '#AE3EC9'], ['#C2255C', '#E8590C'], ['#1D1D1F', '#495057']];
  function hashIdx(str, n) { var h = 0; str = String(str || ''); for (var i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) | 0; return Math.abs(h) % n; }
  function pexels(id, w) { return 'https://images.pexels.com/photos/' + id + '/pexels-photo-' + id + '.jpeg?auto=compress&cs=tinysrgb&w=' + (w || 900); }
  var MOOD = [5728162, 4262172, 29144275, 6646360];

  /* ---------------- 画面のロジック ---------------- */
  function App() {
    DCLogic.call(this);
    var cached = LS.get('boot');
    this.state = {
      who: LS.get('who') || 'all', day: null, menuWeek: 0, dayAnim: 0, hideBought: false, shopSort: LS.get('shopSort') === 'old' ? 'old' : 'new', now: Date.now(), toast: null, upMsg: null, sheet: false,
      loading: !cached, data: cached, photos: [],
      slideIdx: 0, slideAt: Date.now(), paused: false,
      noteOpen: false, noteMode: 'diary', noteTarget: '', noteTaskId: null, noteDraft: '', listening: false, fixOpen: false, fixFrom: '', fixTo: '',
      notesOpen: false, draft: '', draftTo: null, noteEditId: null,
      mounted: {}, seen: {}, goal: 'all', goalAnim: 0, newsOpen: {},
      needLogin: !DEMO && !LS.get('session'), loginError: '', loggingIn: false,
      accountOpen: false, syncing: false, lastSync: cached ? cached._at : 0, offline: false,
      flowEdit: false, shopEdit: false, editor: null, shopDraft: '', shopQty: '', shopCat: null,
      planPage: null, planPages: null, planBusy: false, fbOpen: false, fbDraft: '', museOpen: false, museDraft: '', museKind: '', museFrom: '', detail: null, replyDraft: '', topicEdit: false, nav: null, expanded: {}
    };
    this.lazyIds = ['diary', 'week', 'shop', 'plan', 'news'];
  }
  App.prototype = Object.create(DCLogic.prototype);

  App.prototype.componentDidMount = function () {
    var self = this;
    USAGE.add('open:app');
    /* 通知から開いた時（?go=…）と、開いている時に通知を押した時（sw.js からの知らせ） */
    try {
      var go0 = new URLSearchParams(location.search).get('go');
      if (go0) { history.replaceState(null, '', location.pathname + location.search.replace(/([?&])go=[^&]*&?/, '$1').replace(/[?&]$/, '') + location.hash); this.goTo(go0); }
      if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', function (e) { if (e.data && e.data.type === 'go') { self.refresh(true); self.goTo(e.data.go); } });
    } catch (e) {}
    setInterval(function () { USAGE.flush(); }, 5 * 60 * 1000);
    document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden') { USAGE.flush(true); self.seeAll(); } else USAGE.add('open:app'); });
    /* どのセクションが見られたか（開くたびに1回ずつ） */
    this.secSeen = {};
    var watch = function () {
      if (typeof IntersectionObserver === 'undefined') return;
      if (!self.secIO) self.secIO = new IntersectionObserver(function (es) {
        es.forEach(function (e) { var k = e.target.getAttribute('data-sec'); if (e.isIntersecting && k && !self.secSeen[k]) { self.secSeen[k] = 1; USAGE.add('sec:' + k); } });
      }, { threshold: 0.35 });
      document.querySelectorAll('[data-sec]').forEach(function (el) { if (!el.__watched) { el.__watched = 1; self.secIO.observe(el); } });
    };
    setInterval(watch, 2000); setTimeout(watch, 300);
    document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') self.secSeen = {}; });
    /* 画面の描き直しは「分が変わった時」と「写真を送る時」だけ（毎秒は描かない） */
    this.timer = setInterval(function () {
      var s = self.state, upd = null;
      if (Math.floor(Date.now() / 60000) !== Math.floor(s.now / 60000)) upd = { now: Date.now() };
      /* 日が変わったら、すぐ読み直す（昨日の流れ・申し送りを出したままにしない）。読み込み中なら次の秒に */
      if (s.data && s.data.today && ymd(new Date()) !== s.data.today && !s.loading && !self.dayRolling && document.visibilityState === 'visible') {
        self.dayRolling = true; setTimeout(function () { self.dayRolling = false; }, 20000); self.refresh(true);
      }
      var n = self.order().length;
      if (n && self.showPhotos() && !s.paused && !s.loading && (Date.now() - s.slideAt) / 1000 >= self.slideDur(s.slideIdx)) { upd = upd || {}; upd.slideIdx = s.slideIdx + 1; upd.slideAt = Date.now(); }
      if (upd) self.setState(upd);
    }, 1000);
    document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') { self.appBadge = null; self.setState({ now: Date.now() }); self.openRefresh(); checkUpdate(); } });   /* 通知で付いたアイコンの数字を、開いたら「あなたの番」の数に直す */
    /* 開いている間は15秒ごとに「変わったか」だけ確かめ、変わった時だけ読み直す（Museや相手の書き込みがすぐ出る）。
       予定（カレンダー）などシートの外のものもあるので、5分ごとには必ず読み直す */
    this.poll = setInterval(function () { if (document.visibilityState === 'visible') self.pollVer(); }, 15000);
    this.handleRedirect().then(function () { return self.restoreLogin(); }).then(function () { if (!self.state.needLogin) self.openRefresh(true); });
    if (this.state.data) { setTimeout(function () { self.attachLazy(); }, 60); this.loadPhotos(this.state.data.photos); }
    this.setupPull();
  };

  /* 画面を下に引っぱって更新（いちばん上にいる時だけ） */
  App.prototype.setupPull = function () {
    var self = this, el = document.getElementById('ptr');
    if (!el) return;
    var label = el.querySelector('span'), y0 = null, dist = 0, TH = 70;
    var show = function (d, txt, spin) {
      el.style.transform = 'translate(-50%, ' + Math.min(d, 90) + 'px)';
      el.style.opacity = d > 8 ? String(Math.min(1, d / TH)) : '0';
      el.classList.toggle('spin', !!spin);
      if (txt) label.textContent = txt;
    };
    var blocked = function () { var s = self.state; return s.needLogin || s.noteOpen || s.notesOpen || s.sheet || s.accountOpen || s.editor || s.fbOpen || s.museOpen || s.detail; };
    document.addEventListener('touchstart', function (e) {
      y0 = (window.scrollY <= 0 && e.touches.length === 1 && !blocked() && !self.pulling) ? e.touches[0].clientY : null;
      dist = 0; el.style.transition = 'none';
    }, { passive: true });
    document.addEventListener('touchmove', function (e) {
      if (y0 === null) return;
      if (window.scrollY > 0) { y0 = null; show(0); return; }
      dist = Math.max(0, (e.touches[0].clientY - y0) * 0.5);
      show(dist, dist >= TH ? '離すと更新' : '引っぱって更新');
    }, { passive: true });
    document.addEventListener('touchend', function () {
      if (y0 === null) return;
      y0 = null; el.style.transition = 'transform .25s, opacity .25s';
      if (dist < TH) { show(0); return; }
      self.pulling = true;
      show(56, '更新しています…', true);
      var t0 = Date.now();
      checkUpdate();
      self.setState({ planPage: null, planPages: null });   /* 引っぱって更新したら、先のページで読んだ予定は捨てて今日のページへ（古いまま残さない） */
      self.refresh(false, true).then(function (ok) {
        setTimeout(function () {
          show(56, ok ? '新しくしました' : '更新できませんでした', false);
          setTimeout(function () { self.pulling = false; show(0); }, 700);
        }, Math.max(0, 400 - (Date.now() - t0)));
      });
    }, { passive: true });
  };

  /* ログイン：Googleの画面へ移動し、戻ってきたらGASで確かめる */
  /* silent：Googleの画面を出さずに確かめる（prompt=none）。だめならログインの画面に戻る */
  App.prototype.login = function (silent) {
    if (!CFG.clientId) { this.setState({ loginError: 'ログインの設定（クライアントID）がまだです。config.js を確かめてください。' }); return; }
    var nonce = uid('n'), hint = LS.get('hint');
    LS.set('nonce', nonce);
    if (silent === true) LS.set('silent', 1); else LS.del('silent');
    var redirect = location.origin + location.pathname;
    var q = 'client_id=' + encodeURIComponent(CFG.clientId) + '&redirect_uri=' + encodeURIComponent(redirect) +
      '&response_type=id_token&scope=' + encodeURIComponent('openid email') + '&nonce=' + encodeURIComponent(nonce) +
      (silent === true ? '&prompt=none' : '&prompt=select_account') + (hint ? '&login_hint=' + encodeURIComponent(hint) : '');
    this.setState({ loggingIn: true });
    location.href = 'https://accounts.google.com/o/oauth2/v2/auth?' + q;
  };
  /* ログインが手元から消えていたら：①同じ端末の控えから戻す ②Googleにまだログインしていれば、画面を出さずに入り直す（1回だけ）。
     どちらでもだめならログインの画面。何が起きたかは「使われ方」に回数だけ残す（原因を調べるため） */
  App.prototype.restoreLogin = function () {
    var self = this;
    if (DEMO || LS.get('session') || LS.get('loggedOut') || /id_token=|error=/.test(location.hash)) return Promise.resolve();
    return AUTH.load().then(function (b) {
      var photosLeft = window.caches ? caches.has('wagaya-photos') : Promise.resolve(false);
      return photosLeft.then(function (hasPhotos) {
        USAGE.add('diag:lost_' + (b ? 'ls_only' : (hasPhotos ? 'ls_and_auth' : 'all')));
        if (b && b.s) {
          LS.set('session', b.s); if (b.e) LS.set('hint', b.e);
          USAGE.add('diag:restored');
          self.setState({ needLogin: false });
          return;
        }
        var tried = false; try { tried = sessionStorage.getItem('silentTried') === '1'; } catch (e) {}
        if (!tried && !self.redirected && navigator.onLine !== false) { try { sessionStorage.setItem('silentTried', '1'); } catch (e) {} self.login(true); }
      });
    });
  };
  App.prototype.handleRedirect = function () {
    var self = this;
    var h = location.hash.replace(/^#/, '');
    if (!/id_token=|error=/.test(h)) return Promise.resolve();
    this.redirected = true;   // Googleから戻った直後は、自動で入り直さない
    var p = {};
    h.split('&').forEach(function (kv) { var i = kv.indexOf('='); p[decodeURIComponent(kv.slice(0, i))] = decodeURIComponent(kv.slice(i + 1)); });
    history.replaceState(null, '', location.pathname + location.search);
    var wasSilent = !!LS.get('silent'); LS.del('silent');
    if (p.error) {
      USAGE.add('diag:' + (wasSilent ? 'silent_ng' : 'login_error'));
      this.setState({ needLogin: true, loggingIn: false, loginError: wasSilent ? '' : 'ログインできませんでした（' + p.error + '）。もう一度お試しください。' });
      return Promise.resolve();
    }
    this.setState({ loggingIn: true });
    return api('login', { idToken: p.id_token, nonce: LS.get('nonce') }).then(function (res) {
      LS.set('session', res.session); LS.del('nonce'); LS.del('loggedOut');
      if (res.me && res.me.email) LS.set('hint', res.me.email);
      AUTH.save(res.session, res.me && res.me.email);
      USAGE.add('diag:' + (wasSilent ? 'silent_ok' : 'login_ok'));
      try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist().then(function (g) { USAGE.add('diag:persist_' + (g ? 'yes' : 'no')); }); } catch (e) {}
      self.setState({ needLogin: false, loginError: '', loggingIn: false });
    }).catch(function (err) {
      var msg = err && err.code === 'not_allowed' ? 'このアカウントは登録されていません。家族のGoogleアカウントでログインしてください。' : 'ログインを確かめられませんでした。時間をおいてもう一度お試しください。';
      self.setState({ needLogin: true, loginError: msg, loggingIn: false });
    });
  };
  App.prototype.logout = function () {
    var self = this;
    this._rsDetailCard = null; this.setState({ rsDetail: null });
    USAGE.flush();
    /* この端末の通知も止める（ログアウトした端末に家族の通知を出さない） */
    var ep = LS.get('pushEp'), bye = function () { return api('logout', {}).catch(function () {}); };
    if (ep) { api('pushUnsub', { endpoint: ep }).catch(function () {}).then(bye); try { PUSH.sub().then(function (x) { if (x.sub) x.sub.unsubscribe(); }).catch(function () {}); } catch (e) {} LS.del('pushEp'); LS.del('pushKey'); }
    else bye();
    AUTH.clear(); LS.set('loggedOut', 1); LS.del('hint');
    LS.del('session'); LS.del('boot'); LS.del('seen'); LS.del('seenPending'); LS.del('usage'); LS.del('usagePending'); LS.del('orderPlain');
    try { if (window.caches) caches.delete('wagaya-photos'); } catch (e) {}
    this.photoKey = null;
    self.setState({ needLogin: true, accountOpen: false, data: null, loading: true, photos: [], health: null });
  };

  /* データの読み込み（キャッシュをすぐ出して、裏で新しくする） */
  /* quiet：右上に「更新中」を出さない。fresh：GAS側のまとめを使わず、シートから読み直す */
  /* 開いた時の読み直し：手元のデータが前の日なら「更新中」を出して読む。起動時と、前に読んでから3分以上たった時は
     Google側のまとめも作り直す（fresh。カレンダー・写真などシートの外の物も新しくする）。それ以外はまとめを使って速く */
  App.prototype.openRefresh = function (start) {
    var D = this.state.data;
    if (!D) return this.refresh(false, !!start);
    var oldDay = !!D.today && D.today !== ymd(new Date());
    var old = Date.now() - (D._at || 0) > 3 * 60000;
    if (!start && !oldDay && this.inflight) return this.inflight;   /* もう読んでいる最中なら重ねない */
    return this.refresh(!oldDay, !!start || old || oldDay);
  };
  App.prototype.refresh = function (quiet, fresh) {
    var self = this;
    if (this.state.needLogin || this.pending > 0) return Promise.resolve(false);
    if (this.inflight) return fresh ? this.inflight.then(function () { return self.refresh(quiet, true); }) : this.inflight;
    if (!quiet) this.setState({ syncing: true });
    var seq0 = this.writeSeq || 0;
    this.inflight = api('boot', { today: ymd(new Date()), fresh: !!fresh }).then(function (res) {
      /* 読み込みの間に書き込みがあったら、この結果は古いので捨て、書き込みが終わってから読み直す */
      if ((self.writeSeq || 0) !== seq0 || self.pending > 0) { self.setState({ syncing: false }); self.afterWrites = true; return true; }
      var data = res.data; data._at = Date.now();
      if (!self.authSaved && data.me) { self.authSaved = true; AUTH.save(LS.get('session'), data.me.email); if (data.me.email) LS.set('hint', data.me.email); }
      if (!DEMO && !(data.api >= API_EXPECTED) && !self.apiWarned) { self.apiWarned = true; setTimeout(function () { self.showToast('Google側の更新がまだのようです（版のずれ）。アプリを管理している人に伝えてください', null); }, 800); }
      LS.set('boot', data);
      self.baseRev = revMapOf(data); if (!self.state.editor) self.revSkip = {};   /* 版（上書きの見張り。API 42）は読み直すたびに新しく。編集中は「版を送らない印」を残す */
      var first = !self.state.data;
      self.setState({ data: data, loading: false, syncing: false, lastSync: data._at, offline: false });
      self.trackMarks(data);
      self.syncPush(data);
      if (first) setTimeout(function () { self.attachLazy(); }, 60);
      if (first && self.pendingGo) { var g0 = self.pendingGo; self.pendingGo = null; setTimeout(function () { self.goTo(g0); }, 200); }
      self.loadPhotos(data.photos);
      return true;
    }).catch(function (err) {
      if (err && (err.code === 'no_session' || err.code === 'not_allowed')) { AUTH.clear(); LS.del('session'); self.setState({ needLogin: true, syncing: false }); return false; }
      self.setState({ syncing: false, offline: true });
      if (!quiet) self.showToast(err && err.code === 'not_configured' ? 'つなぎ先（GASのURL）の設定がまだです' : '新しいデータを取れませんでした。通信を確かめてください', null);
      return false;
    }).then(function (ok) { self.inflight = null; return ok; });
    return this.inflight;
  };
  App.prototype.pollVer = function () {
    var self = this, D = this.state.data;
    if (DEMO || this.state.needLogin || this.pending > 0 || this.inflight || this.verBusy) return;
    if (!D || !D.v || Date.now() - (D._at || 0) > 5 * 60000) { if (!D || D.v || Date.now() - (D._at || 0) > 60000) this.refresh(true); return; }
    this.verBusy = true;
    fetch(CFG.gasUrl, { method: 'POST', body: JSON.stringify({ action: 'ver', session: LS.get('session') }), redirect: 'follow' })
      .then(function (r) { return r.json(); })
      .then(function (res) { if (res && res.ok && res.v && self.state.data && res.v !== self.state.data.v) self.refresh(true); })
      .catch(function () {})
      .then(function () { self.verBusy = false; });
  };
  /* 写真と動画：一覧はbootで受け取る。1コマ目（写真・動画のサムネイル）を1回の通信でまとめて取り、
   * 動画の中身はそのあと1本ずつ取る。どれも端末に保存し、2回目からはすぐ出る */
  App.prototype.loadPhotos = function (list) {
    var self = this;
    list = (list || []).slice(0, 30);
    /* 動画の中身まで取るのは新しい5本だけ（通信を抑える）。残りは1コマで出す */
    var nv = 0; list = list.map(function (p) { if (p.video && !p.big && ++nv > 5) return Object.assign({}, p, { big: true }); return p; });
    var key = list.map(function (p) { return p.id + p.v; }).join('|');
    if (key === this.photoKey) return;
    this.photoKey = key;
    var slots = list.map(function () { return null; });
    var publish = function () { self.setState({ photos: slots.filter(Boolean) }); };
    var cacheP = (window.caches && window.isSecureContext) ? caches.open('wagaya-photos').catch(function () { return null; }) : Promise.resolve(null);
    var url = function (p) { return location.origin + '/__photo/' + p.id + '?v=' + encodeURIComponent(p.v || ''); };
    var vurl = function (p) { return location.origin + '/__video/' + p.id + '?v=' + encodeURIComponent(p.v || ''); };
    var base = function (i) { var p = list[i]; return slots[i] || { id: p.id, video: !!p.video, big: !!p.big, pos: 'center 30%' }; };
    var show = function (i, blob) { slots[i] = Object.assign({}, base(i), { src: URL.createObjectURL(blob) }); publish(); };
    var play = function (i, blob) { slots[i] = Object.assign({}, base(i), { vsrc: URL.createObjectURL(blob) }); publish(); };
    cacheP.then(function (cache) {
      /* 1) 端末に保存してある1コマ目はすぐ出す */
      return Promise.all(list.map(function (p, i) {
        return (cache ? cache.match(url(p)) : Promise.resolve(null)).then(function (hit) { return hit ? hit.blob().then(function (b) { show(i, b); return true; }) : false; }).catch(function () { return false; });
      })).then(function (have) {
        /* 2) 足りない1コマ目だけ、8枚ずつまとめて取る（新しい物から順に出る） */
        var missing = list.filter(function (_, i) { return !have[i]; });
        if (!missing.length || self.state.needLogin) return;
        var chunks = []; for (var c = 0; c < missing.length; c += 8) chunks.push(missing.slice(c, c + 8));
        return chunks.reduce(function (chain, part) {
          return chain.then(function () {
            if (self.state.needLogin) return;
            return api('photosBatch', { ids: part.map(function (p) { return p.id; }) }).then(function (res) {
              return Promise.all(list.map(function (p, i) {
                var src = res.photos && res.photos[p.id];
                if (have[i] || !src || part.indexOf(p) < 0) return null;
                return fetch(src).then(function (r) { return r.blob(); }).then(function (blob) {
                  show(i, blob);
                  if (cache) return cache.put(url(p), new Response(blob, { headers: { 'Content-Type': blob.type || 'image/jpeg' } })).catch(function () {});
                });
              }));
            }).catch(function () {});
          });
        }, Promise.resolve());
      }).then(function () {
        /* 3) 動画の中身を1本ずつ（大きすぎる動画は1コマだけ） */
        return list.reduce(function (chain, p, i) {
          if (!p.video || p.big) return chain;
          return chain.then(function () {
            return (cache ? cache.match(vurl(p)) : Promise.resolve(null)).then(function (hit) {
              if (hit) return hit.blob().then(function (b) { play(i, b); });
              if (self.state.needLogin) return;
              return api('video', { id: p.id }).then(function (res) {
                var bin = atob(res.data), arr = new Uint8Array(bin.length);
                for (var k = 0; k < bin.length; k++) arr[k] = bin.charCodeAt(k);
                var blob = new Blob([arr], { type: res.type || 'video/mp4' });
                play(i, blob);
                if (cache) return cache.put(vurl(p), new Response(blob, { headers: { 'Content-Type': blob.type } })).catch(function () {});
              });
            }).catch(function () {});
          });
        }, Promise.resolve());
      }).then(function () {
        if (!cache) return;
        var keep = {}; list.forEach(function (p) { keep[url(p)] = 1; keep[vurl(p)] = 1; });
        return cache.keys().then(function (reqs) { reqs.forEach(function (r) { if (!keep[r.url]) cache.delete(r); }); });
      }).catch(function () {});
    });
  };

  /* 新しくなったところ：前に見た時の中身（端末に保存）と比べて、相手が足した・変えたものに印を付ける。
     自分の書き込みは印にしない。アプリを閉じた時に「見た」にする */
  function sigsOf(D) {
    var m = {};
    if (!D) return m;
    /* 返信は相手が書いた物だけ数える（自分の返信では「新着」「新しい返信」にしない） */
    var me = D.me && D.me.who;
    var rc = {}; (D.replies || []).forEach(function (r) { if (me && r.who === me) return; rc[r.target] = (rc[r.target] || 0) + 1; });
    var withR = function (k, v) { m[k] = v + (rc[k] ? '#r' + rc[k] : ''); };
    (D.dutiesAll || []).forEach(function (x) { m['flow:' + x.id] = [x.task, x.t, x.who, x.rule, x.date].join('|'); });
    (D.decisions || []).forEach(function (x) { withR('decide:' + x.id, [x.q, x.a1, x.a2, x.state, x.note, x.due].join('|')); });
    (D.deadlines || []).forEach(function (x) { m['deadline:' + x.id] = [x.what, x.due, x.who, x.note].join('|'); });
    (D.topics || []).forEach(function (x) { withR('topics:' + x.id, [x.title, x.url, x.note].join('|')); });
    (D.diary || []).forEach(function (x) { withR('diary:' + x.id, x.text); });
    (D.outings || []).forEach(function (x) { withR('weekend:' + x.id, [x.name, x.like1, x.like2, x.state, x.go].join('|')); });
    /* 申し送りは返信が付いた時だけ（確認の有無は別の印で出す） */
    (D.notes || []).forEach(function (x) { var k = 'notes:' + x.id; if (rc[k]) m[k] = '#r' + rc[k]; });
    ((D.shop && D.shop.groups) || []).forEach(function (g) { (g.items || []).forEach(function (it) { m['shop:' + it[0]] = [it[1], it[2]].join('|'); }); });
    return m;
  }
  /* v107：何が変わったか。{ r: 理由の札の文字, n: 増えたコメントの数 }（相手が足した・変えた物だけ印になる） */
  function markInfo(k, prev, cur) {
    var pr = String(prev == null ? '' : prev).split('#r'), cr = String(cur).split('#r');
    var dn = (parseInt(cr[1], 10) || 0) - (parseInt(pr[1], 10) || 0);
    if (prev == null) return { r: k.indexOf('notes:') === 0 ? '新しい返信' : '新着', n: Math.max(0, dn) };
    var why = [];
    if (dn > 0) why.push(k.indexOf('notes:') === 0 ? '新しい返信' : '新しいコメント');
    if (pr[0] !== cr[0]) {
      if (k.indexOf('decide:') === 0) {
        var a = pr[0].split('|'), b = cr[0].split('|');
        if (a[3] !== b[3] && b[3] === '決まった') why.push('決まった');
        else if (a[1] !== b[1] || a[2] !== b[2]) why.push('答えが入った');
        if (a[0] !== b[0] || a[4] !== b[4] || a[5] !== b[5]) why.push('内容が変わった');
      } else if (k.indexOf('notes:') !== 0) why.push('内容が変わった');
    }
    if (!why.length) why.push('新着');
    return { r: why.slice(0, 2).join('・'), n: Math.max(0, dn) };
  }
  App.prototype.trackMarks = function (data) {
    this.commitSeen(false);
    var cur = sigsOf(data), seen = LS.get('seen'), own = this.ownKeys || {};
    if (!seen || LS.get('seenV') !== 2) { LS.set('seen', cur); LS.set('seenV', 2); return; }   /* 数え方を変えた時は一度だけそろえ直す（自分の返信を数えなくした） */
    var marks = Object.assign({}, this.state.marks || {});
    Object.keys(cur).forEach(function (k) {
      if (cur[k] === seen[k]) return;
      if (own[k]) seen[k] = cur[k]; else marks[k] = markInfo(k, seen[k], cur[k]);
    });
    Object.keys(seen).forEach(function (k) { if (!(k in cur)) delete seen[k]; });
    Object.keys(marks).forEach(function (k) { if (!(k in cur)) delete marks[k]; });
    this.ownKeys = {};
    LS.set('seen', seen);
    this.setState({ marks: marks });
  };
  /* アプリを閉じた時は「見た」の候補として取っておき、15分以上たってから開いた時に確定する
     （子どもを抱っこしてちょっと閉じただけで新着が消えないように） */
  App.prototype.seeAll = function () {
    if (this.reloading) return;   /* 新しい版への読み直しでは「見た」にしない */
    if (this.state.data) LS.set('seenPending', { at: Date.now(), sigs: sigsOf(this.state.data) });
  };
  App.prototype.commitSeen = function (force) {
    var p = LS.get('seenPending');
    if (!p || (!force && Date.now() - p.at < 15 * 60 * 1000)) return false;
    var seen = LS.get('seen') || {};
    Object.keys(p.sigs).forEach(function (k) { seen[k] = p.sigs[k]; });
    LS.set('seen', seen); LS.del('seenPending');
    var marks = Object.assign({}, this.state.marks || {});
    Object.keys(marks).forEach(function (k) { if (p.sigs[k] !== undefined && seen[k] === p.sigs[k]) delete marks[k]; });
    this.setState({ marks: marks });
    return true;
  };

  /* 書き込み：先に画面を変え、失敗したら戻す */
  App.prototype.mutate = function (fn) {
    var d = JSON.parse(JSON.stringify(this.state.data || {}));
    var before = sigsOf(d);
    fn(d);
    var after = sigsOf(d), own = this.ownKeys = this.ownKeys || {}, marks = this.state.marks;
    Object.keys(after).concat(Object.keys(before)).forEach(function (k) { if (before[k] !== after[k]) { own[k] = 1; if (marks && marks[k]) delete marks[k]; } });
    LS.set('boot', d);
    this.setState({ data: d });
  };
  /* 版（API 42）：読んだ時の行の版を「直す」に添え、相手が先に直していたら GAS が stale で断る。
     版は読み直した時の値。自分の直しが通ったら返った版を使う（続けて直しても自分で自分を止めない）。
     版のない操作（済・いいね・状態の切り替えなど）で同じ id を触ったら、次に読み直すまで版を送らない（自分の操作で版が変わるため） */
  var EDIT_REV = { menu: 'menu', duty: 'duty', shop: 'shop', topic: 'topic', deadline: 'deadline', outing: 'outing', stock: 'stock', chore: 'chore' };   /* 編集シートの種類 → 版の鍵 */
  var REV_ACT = { saveDuty: ['duty', 'duty', 'id'], saveMenu: ['menu', 'menu', 'date'], saveShop: ['shop', 'item', 'id'], saveTopic: ['topic', 'topic', 'id'], saveDeadline: ['deadline', 'item', 'id'], saveOuting: ['outing', 'item', 'id'], saveStock: ['stock', 'item', 'id'], saveChore: ['chore', 'item', 'id'] };
  function revMapOf(D) {
    var m = {}, put = function (k, list, idf) { (list || []).forEach(function (x) { if (x && x.rv) m[k + ':' + (idf ? idf(x) : x.id)] = x.rv; }); };
    if (!D) return m;
    put('duty', D.dutiesAll); put('menu', D.menu, function (x) { return x.date; });
    put('topic', D.topics); put('topic', D.topicsArchived); put('deadline', D.deadlines); put('outing', D.outings); put('outing', D.outingsPast);
    put('stock', D.stock); put('chore', D.chores);
    ((D.shop && D.shop.groups) || []).forEach(function (g) { g.items.forEach(function (it) { if (it[3]) m['shop:' + it[0]] = it[3]; }); });
    return m;
  }
  /* 書き込みは1本の列に並べ、前の結果を待ってから次を送る（順番が入れ替わると、取り消しが先に届いて消えるなどが起きる） */
  App.prototype.send = function (action, payload, revert) {
    var self = this;
    this.pending = (this.pending || 0) + 1;
    this.writeSeq = (this.writeSeq || 0) + 1;
    USAGE.add('act:' + action);
    if (!this.baseRev) { this.baseRev = revMapOf(this.state.data); this.revSkip = {}; }
    this.revChain = this.revChain || {}; this.editRev = this.editRev || {};
    var ra = REV_ACT[action], body = ra && payload ? payload[ra[1]] : null, rk = body && body[ra[2]] != null ? ra[0] + ':' + body[ra[2]] : '';
    /* 編集シートで直した時は、シートを開いた時の版（開いている間に相手が保存したら止める）。それ以外は今の版 */
    var rv0 = rk ? (this.editRev[rk] !== undefined ? this.editRev[rk] : this.baseRev[rk]) || '' : '';
    if (rk) delete this.editRev[rk];
    if (!rk && payload) {
      [payload.id, payload.itemId, payload.taskId].forEach(function (x) { if (x != null) self.revSkip[String(x)] = 1; });
      if (action === 'setShop' && payload.checked) this.revSkip['*stock'] = 1;   /* 買ったら同じ品名の在庫が「ある」に変わる */
    }
    var run = function () {
      if (rk) {
        var idp = rk.slice(rk.indexOf(':') + 1), cur = rv0, n0 = 0;
        while (self.revChain[rk + '|' + cur] && n0++ < 30) cur = self.revChain[rk + '|' + cur];   /* 自分の直しが通った後の版へたどる（続けて直しても自分で止めない） */
        if (cur && !self.revSkip[idp] && !(ra[0] === 'stock' && self.revSkip['*stock'])) body.rv = cur; else delete body.rv;
        var sent = cur;
      }
      return api(action, payload).then(function (r) { if (rk && r && r.rv && r.rv !== sent) self.revChain[rk + '|' + sent] = r.rv; return r; }).catch(function (err) {
        if (err && err.code === 'no_session') { AUTH.clear(); LS.del('session'); self.setState({ needLogin: true }); return; }
        if (revert) revert();
        if (err && err.code === 'not_found' && action === 'toggleTodo') { USAGE.add('err:todo_' + String(err.why || 'x').replace(/[^\w]/g, '').slice(0, 10)); self.afterWrites = true; self.showToast('相手がやることを直していました。新しい内容を読み込みます', null); return; }   /* 消された・名前が変わった項目：読み直してそろえる */
        if (err && err.code === 'stale') { self.afterWrites = true; if (!(self._staleAt > Date.now() - 4000)) self.showToast('相手が先に直していました。新しい内容を読み込むので、もう一度直してください', null); self._staleAt = Date.now(); return; }
        var why = { not_agreed: '2人の答えがそろっていないので、まだ決まりにできません', not_both: '2人とも「行きたい」を押すと、行く日を決められます', already_decided: 'もう決まった相談です。変える時は「相談に戻す」を押してください', unknown_action: 'Google側の更新がまだのため、できませんでした', past: 'もう過ぎた日のため、できませんでした', done: '済にした担当は取り消せません', not_yours: '相手が引き受けた担当は、申し送りで「戻してもらえる？」と頼んでください' }[err && err.code];
        self.showToast(why || '保存できませんでした。通信を確かめて、もう一度お試しください', null);
      });
    };
    var p = (this.writeQ || Promise.resolve()).then(run, run);
    this.writeQ = p.then(function () {
      self.pending -= 1;
      if (self.pending === 0 && self.afterWrites) { self.afterWrites = false; self.refresh(true); }
    });
    return p;
  };
  /* 前の日のデータを出したまま書かない（朝いちばんのチェックが前日に入らないように） */
  App.prototype.stale = function () {
    var d = this.state.data;
    if (DEMO || !d || !d.today || d.today === ymd(new Date())) return false;
    this.showToast('今日のデータを読み込んでいます。少し待ってからもう一度押してください', null);
    this.refresh(false);
    return true;
  };

  App.prototype.markLazy = function (key, id) {
    if (this.state[key][id]) return;
    var n = Object.assign({}, this.state[key]); n[id] = true;
    var upd = {}; upd[key] = n;
    if (key === 'seen' && !this.state.mounted[id]) { var m = Object.assign({}, this.state.mounted); m[id] = true; upd.mounted = m; }
    this.setState(upd);
  };
  App.prototype.attachLazy = function () {
    var self = this;
    if (this.ioNear) return;
    var els = this.lazyIds.map(function (id) { return document.getElementById('w-' + id); });
    if (typeof IntersectionObserver === 'undefined' || els.some(function (el) { return !el; })) {
      if (els.some(function (el) { return !el; }) && !this.lazyRetry) { this.lazyRetry = setTimeout(function () { self.lazyRetry = null; self.attachLazy(); }, 300); return; }
      var all = {}; this.lazyIds.forEach(function (id) { all[id] = true; });
      this.setState({ mounted: all, seen: Object.assign({}, all) });
      return;
    }
    this.ioNear = new IntersectionObserver(function (es) {
      es.forEach(function (e) { if (e.isIntersecting) { self.markLazy('mounted', e.target.id.slice(2)); self.ioNear.unobserve(e.target); } });
    }, { rootMargin: '0px 0px 600px 0px' });
    this.ioSeen = new IntersectionObserver(function (es) {
      es.forEach(function (e) { if (e.isIntersecting) { self.markLazy('seen', e.target.id.slice(2)); self.ioSeen.unobserve(e.target); } });
    }, { rootMargin: '0px 0px -10% 0px' });
    els.forEach(function (el) { self.ioNear.observe(el); self.ioSeen.observe(el); });
    var idle = window.requestIdleCallback || function (fn) { return setTimeout(fn, 200); };
    var step = function () {
      var next = self.lazyIds.filter(function (id) { return !self.state.mounted[id]; })[0];
      if (!next) return;
      idle(function () { self.markLazy('mounted', next); self.prefetchTimer = setTimeout(step, 1200); });
    };
    this.prefetchTimer = setTimeout(step, 2000);
  };
  /* 通知 */
  App.prototype.pushState = function () {
    if (DEMO) return 'demo';
    if (!PUSH.home()) return 'needHome';
    if (!PUSH.can()) return 'unsupported';
    if (Notification.permission === 'denied') return 'denied';
    return Notification.permission === 'granted' && LS.get('pushEp') ? 'on' : 'off';
  };
  App.prototype.enablePush = function () {
    var self = this, D = this.state.data || {}, key = D.push && D.push.key;
    if (!key) { this.showToast('Google側の更新がまだです（通知の鍵がありません）', null); return; }
    /* 許可を聞くのは、押したその場で（iPhone は押した操作の中でないと聞けない） */
    var ask = Notification.requestPermission();
    USAGE.add('act:push_on');
    this.setState({ pushBusy: true });
    Promise.resolve(ask).then(function (p) {
      if (p !== 'granted') throw { code: 'denied' };
      return PUSH.sub();
    }).then(function (x) {
      return x.sub || x.reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uBytes(key) });
    }).then(function (sub) {
      AUTH.save(LS.get('session'), D.me && D.me.email);
      return PUSH.send(sub, key);
    }).then(function () { self.setState({ pushBusy: false }); self.showToast('通知をオンにしました。「テスト通知を送る」で確かめられます', null); })
      .catch(function (e) { self.setState({ pushBusy: false }); self.showToast(e && e.code === 'denied' ? '通知が許可されていません。iPhoneの「設定」→「通知」で、このアプリを許可してください' : '通知をオンにできませんでした', null); });
  };
  App.prototype.disablePush = function () {
    var self = this;
    USAGE.add('act:push_off');
    PUSH.sub().then(function (x) {
      var ep = x.sub ? x.sub.endpoint : LS.get('pushEp');
      return (x.sub ? x.sub.unsubscribe() : Promise.resolve()).then(function () { return api('pushUnsub', { endpoint: ep }); });
    }).catch(function () {}).then(function () { LS.del('pushEp'); LS.del('pushKey'); self.setState({ now: Date.now() }); self.showToast('この端末の通知をオフにしました', null); });
  };
  App.prototype.testPush = function () {
    var self = this;
    USAGE.add('act:push_test');
    api('pushTest', {}).then(function (r) {
      var c = (r.last && r.last.codes) || [];
      if (!c.length) self.showToast('この端末の登録が見つかりませんでした。いったんオフにして、もう一度オンにしてください', null);
      else if (c.some(function (x) { return x >= 200 && x < 300; })) self.showToast('テスト通知を送りました。数秒で届きます', null);
      else self.showToast('送れませんでした（' + c.join(',') + '）。いったんオフにして、もう一度オンにしてください', null);
    }).catch(function () { self.showToast('送れませんでした。通信を確かめてください', null); });
  };
  /* 開いた時に、この端末の登録がGAS側とずれていたら直す（鍵が変わった・登録が消えた・7日たった） */
  App.prototype.syncPush = function (D) {
    if (this.pushSynced || !PUSH.can() || !PUSH.home() || Notification.permission !== 'granted' || !D.push || !D.push.key || !LS.get('pushEp')) return;
    this.pushSynced = true;
    var key = D.push.key;
    PUSH.sub().then(function (x) {
      var same = x.sub && LS.get('pushKey') === key;
      if (same && D.push.subs > 0 && x.sub.endpoint === LS.get('pushEp') && Date.now() - (LS.get('pushAt') || 0) < 7 * 864e5) return;
      var p = same ? Promise.resolve(x.sub) : (x.sub ? x.sub.unsubscribe() : Promise.resolve()).then(function () { return x.reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uBytes(key) }); });
      return p.then(function (sub) { return PUSH.send(sub, key); });
    }).catch(function () {});
  };
  /* 通知を押して開いた時：その場所へ（申し送りはシートを開く） */
  App.prototype.goTo = function (go) {
    var self = this;
    if (!go) return;
    if (!this.state.data) { this.pendingGo = go; return; }
    USAGE.add('act:push_open');
    this.jumpSec(go);
  };
  /* そのセクションのタブへ切り替えて、セクションの頭までスクロールする（通知・右上のメニューから） */
  App.prototype.jumpSec = function (go) {
    if (go === 'notes') { this.setState({ notesOpen: true }); return; }
    var t = this.secTabMap && this.secTabMap[go];
    if (!t) return;
    /* タブが変わる時は一気に（前のタブの位置から長く流れないように）、同じタブの中だけ滑らかに */
    var change = this.state.nav !== t;
    if (change) { this.setState({ nav: t }); window.scrollTo(0, 0); }
    var find = function () { return document.querySelector('[data-sec="' + go + '"]'); };
    setTimeout(function () {
      var el = find();
      if (!el) { window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
      el.scrollIntoView({ block: 'start', behavior: change ? 'auto' : 'smooth' });
      /* 読み上げの位置も移った先へ（見出しにフォーカス） */
      var h = el.querySelector('h2, h3');
      if (h) { if (!h.hasAttribute('tabindex')) h.setAttribute('tabindex', '-1'); try { h.focus({ preventScroll: true }); } catch (e) {} }
      /* 遅れて出る部分で高さが変わった時は、もう一度合わせる */
      setTimeout(function () { var e2 = find(); if (e2 && Math.abs(e2.getBoundingClientRect().top - 64) > 8) e2.scrollIntoView({ block: 'start', behavior: 'auto' }); }, change ? 500 : 900);
    }, 120);
  };

  App.prototype.showToast = function (msg, undo) {
    var self = this;
    clearTimeout(this.toastTimer);
    this.setState({ toast: { msg: msg, undo: undo } });
    this.toastTimer = setTimeout(function () { self.setState({ toast: null }); }, 3500);
  };

  /* 下のタブ（画面を切り替える）。どのセクションをどのタブに出すかは「画面」シートの「下のタブ」で変えられる */
  var TAB_ORDER = ['今日', 'ふたりで', 'ごはん', '予定', 'これから', 'ニュース'];
  var TOP_TABS = ['ニュース', 'じぶん', '健康'];   /* v127：じぶん（目標・判断待ち）と健康を分けた（持ち主の希望） */   /* v124：下のタブに出さず、上のバーの右にアイコンで出す（下のタブは2人とも5つまで。Apple の HIG） */
  var TAB_LABEL = { '今日': 'ホーム', 'ふたりで': '相談・連絡' };   /* 人1だけのタブ「じぶん」（今年の目標・判断待ち）と「健康」は v127 で分けた */   /* 最初のタブはホーム（全部を少しずつ）。「ふたりで」は中身（相談・申し送り・期限）が分かる名前で出す。シート上の名前はそのまま */
  var TAB_ID = { '今日': 'today', 'ふたりで': 'two', 'ごはん': 'food', '予定': 'plan', 'これから': 'life', 'ニュース': 'news', '健康': 'health', 'じぶん': 'me' };
  /* ホーム以外のタブでは、そのタブの主役から決まった順で並べる（時刻の並びはホームだけ） */
  var TAB_SEQ = { life: ['life'], two: ['decide', 'deadline'], food: ['week', 'shop'], plan: ['plan', 'weekend', 'topics'], news: ['research', 'news'] };   /* 調べもの（人1だけ）はニュースの上 */
  var DEF_TAB = { photos: '今日', hero: '今日', flow: '今日', diary: '今日', decide: 'ふたりで', deadline: 'ふたりで', week: 'ごはん', shop: 'ごはん', topics: '予定', weekend: '予定', plan: '予定', life: 'これから', news: 'ニュース' };

  /* 2人の呼び名と色は、スプレッドシートの「設定」から届く */
  var DEFAULT_PEOPLE = [{ name: 'とと', ink: '#3046A6' }, { name: 'まま', ink: '#A3355D' }];
  App.prototype.people = function () { var d = this.state.data; return (d && d.people && d.people.length) ? d.people : DEFAULT_PEOPLE; };
  App.prototype.names = function () { return this.people().map(function (p) { return p.name; }); };
  App.prototype.ui = function () { var d = this.state.data; return (d && d.ui) || {}; };
  App.prototype.meWho = function () { var d = this.state.data; return d && d.me ? d.me.who : this.names()[0]; };
  App.prototype.otherWho = function () { var me = this.meWho(), n = this.names(); return n[0] === me ? n[1] : n[0]; };
  App.prototype.showPhotos = function () {
    var secs = this.ui().sections, all = this.state.who === 'all';
    if (!secs) return all;
    var p = secs.filter(function (s) { return s.key === 'photos'; })[0];
    return p ? (all ? p.all : p.person) : all;
  };
  App.prototype.openNoteFor = function (target, taskId, mode, to, date) {
    var upd = { noteOpen: true, noteMode: mode === 'swap' ? 'handover' : (mode || 'diary'), noteTarget: target, noteTaskId: taskId, noteDraft: '', noteAsk: mode === 'swap', noteAskDate: mode === 'swap' ? (date || '') : '', noteBack: false };
    if (mode === 'swap') upd.noteDraft = this.askDraft(target, date);
    if (mode === 'handover') upd.draftTo = to && to !== this.meWho() && to !== '家族' ? to : this.otherWho();
    this.setState(upd);
  };
  App.prototype.closeNote = function () {
    try { if (this.rec) this.rec.stop(); } catch (e) {}
    this.setState({ noteOpen: false, listening: false });
  };
  App.prototype.toggleMic = function () {
    var self = this;
    if (this.state.listening) { try { if (this.rec) this.rec.stop(); } catch (e) {} this.setState({ listening: false }); return; }
    var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) { this.showToast('この画面では音声入力が使えません。キーボードのマイクで話してください', null); return; }
    try {
      var rec = new SR();
      rec.lang = 'ja-JP'; rec.interimResults = true; rec.continuous = false;
      var base = this.state.noteDraft ? this.state.noteDraft + ' ' : '';
      /* iPhone は確定した結果と途中の結果が重なって返ることがあるので、確定分を順に足し、途中の分は最後の1つだけ使う */
      var fixed = '';
      rec.onresult = function (e) {
        var interim = '';
        for (var i = e.resultIndex; i < e.results.length; i++) {
          if (e.results[i].isFinal) fixed += e.results[i][0].transcript; else interim = e.results[i][0].transcript;
        }
        self.setState({ noteDraft: base + fixed + interim });
      };
      rec.onerror = function (ev) {
        var code = String((ev && ev.error) || 'unknown').replace(/[^\w-]/g, '').slice(0, 30);
        USAGE.add('err:mic_' + code);   /* 何が起きたかを回数だけ残す（文章は残さない） */
        self.setState({ listening: false });
        if (code === 'no-speech' || code === 'aborted') { self.showToast('声が聞き取れませんでした。もう一度マイクを押して話してください', null); return; }
        if (code === 'not-allowed') { self.showToast('マイクが許可されていません。iPhoneの設定で、このアプリのマイクと音声入力を許可してください。すぐ使うならキーボードのマイクが確実です', null); return; }
        self.showToast('ホーム画面のアプリでは音声入力が止まることがあります（' + code + '）。キーボードのマイクで話してください', null);
      };
      rec.onend = function () { self.setState({ listening: false }); };
      this.rec = rec; rec.start(); USAGE.add('act:mic_start');
      this.setState({ listening: true });
    } catch (e) {
      this.setState({ listening: false });
      this.showToast('マイクが使えませんでした。キーボードのマイクで話してください', null);
    }
  };
  App.prototype.addNote = function (to, text, taskId, task, ask, askDate) {
    var self = this;
    var note = { id: uid('n'), createdAt: Date.now(), from: this.meWho(), to: to, taskId: taskId || '', task: task || '', text: text, read: false };
    if (ask && taskId) { note.ask = 'swap'; note.askDate = askDate || (this.state.data || {}).today || ymd(new Date()); note.answer = ''; }
    this.mutate(function (d) { d.notes = [note].concat(d.notes || []); });
    var revert = function () { self.mutate(function (d) { d.notes = (d.notes || []).filter(function (x) { return x.id !== note.id; }); }); };
    this.send('addNote', { note: note }, revert);
    var back = !!this.state.noteBack && ask; this.setState({ noteBack: false });
    this.showToast((back ? to + 'に頼みました。返事があるまでは自分の担当のままです' : to + 'に申し送りを送りました') + (this.fxMsg || ''), function () { revert(); self.send('deleteNote', { id: note.id }); self.setState({ toast: null }); });
  };
  App.prototype.saveNote = function () {
    var self = this;
    var text = (this.state.noteDraft || '').trim();
    var handover = this.state.noteMode === 'handover';
    if (!text) { this.showToast(handover ? '申し送りの内容を入力してください' : '気づきの内容を入力してください', null); return; }
    try { if (this.rec) this.rec.stop(); } catch (e) {}
    var fx = FIXES.apply(text); text = fx.text;
    var fxMsg = fx.changes.length ? '（言葉を直した：' + fx.changes.map(function (c) { return c[0] + '→' + (c[1] || '消す'); }).join('、') + '）' : '';
    this.setState({ noteOpen: false, noteDraft: '', listening: false, fixOpen: false });
    this.fxMsg = fxMsg;
    if (handover) { this.addNote(this.state.draftTo || this.otherWho(), text, this.state.noteTaskId, this.state.noteTarget, !!this.state.noteAsk && this.canAskSwap(this.state.noteTaskId, this.state.noteAskDate), this.state.noteAskDate); return; }
    var d0 = new Date();
    var k = { id: uid('k'), date: ymd(d0), time: d0.getHours() + ':' + pad(d0.getMinutes()), by: this.meWho(), text: text, target: this.state.noteTarget || '今日の日記' };
    this.mutate(function (d) { d.diary = (d.diary || []).concat([k]); });
    var revert = function () { self.mutate(function (d) { d.diary = (d.diary || []).filter(function (x) { return x.id !== k.id; }); }); };
    this.send('addDiary', { entry: k }, revert);
    this.showToast('気づきを今日の日記に残しました' + fxMsg, function () { revert(); self.send('deleteDiary', { id: k.id }); self.setState({ toast: null }); });
  };
  App.prototype.setDone = function (d0, val) {
    if (this.stale()) return;
    var self = this;
    this.mutate(function (d) { d.done = d.done || {}; if (val) d.done[d0.id] = true; else delete d.done[d0.id]; });
    this.send('setDone', { date: this.state.data.today, taskId: d0.id, done: val }, function () { self.mutate(function (d) { if (val) delete d.done[d0.id]; else d.done[d0.id] = true; }); });
  };
  /* 大項目と小項目をまとめて済にする・戻す（GAS 17 の setDoneMany。1回の書き込み） */
  App.prototype.setDoneMany = function (ids, val) {
    if (this.stale()) return;
    var self = this, prev = {}, D0 = this.state.data.done || {};
    ids.forEach(function (id) { prev[id] = !!D0[id]; });
    this.mutate(function (d) { d.done = d.done || {}; ids.forEach(function (id) { if (val) d.done[id] = true; else delete d.done[id]; }); });
    this.send('setDoneMany', { date: this.state.data.today, ids: ids, done: val }, function () { self.mutate(function (d) { ids.forEach(function (id) { if (prev[id]) d.done[id] = true; else delete d.done[id]; }); }); });
  };
  App.prototype.privApi = function () { return Number((this.state.data || {}).api || 0) >= 18; };   /* 「Museに出さない」は GAS 18 から */
  App.prototype.dutyApi = function () { return Number((this.state.data || {}).api || 0) >= 17; };   /* 大項目と小項目（担当の「親」）は GAS 17 から */
  App.prototype.setShop = function (x, val) {
    var self = this;
    var week = this.state.data.shop ? this.state.data.shop.week : '';
    var nk = String(x[1] || '').replace(/[\s　]/g, '').toLowerCase(), meW = this.meWho();
    this.mutate(function (d) { d.checked = d.checked || {}; if (val) d.checked[x[0]] = true; else delete d.checked[x[0]];
      if (val) (d.stock || []).forEach(function (k) { if (k.state !== 'ある' && k.name.replace(/[\s　]/g, '').toLowerCase() === nk) { k.state = 'ある'; k.at = ymd(new Date()); k.by = meW; } });   /* 買ったら家にあるかも「ある」に（GAS と同じ。返事を待たない） */
    });
    this.send('setShop', { week: week, itemId: x[0], checked: val }, function () { self.mutate(function (d) { if (val) delete d.checked[x[0]]; else d.checked[x[0]] = true; }); });
  };
  App.prototype.ackNote = function (n, val) {
    var self = this;
    var flip = function (v) { self.mutate(function (d) { (d.notes || []).forEach(function (x) { if (x.id === n.id) x.read = v; }); }); };
    flip(val);
    this.send('ackNote', { id: n.id, read: val }, function () { flip(!val); });
  };

  /* ---------- 担当・買い物の編集（先に画面を変え、失敗したら戻す） ---------- */
  function hhmm(t) { return t != null ? pad(Math.floor(t / 60)) + ':' + pad(t % 60) : ''; }
  function minOf(s) { var m = String(s || '').match(/^(\d{1,2}):(\d{2})/); return m ? Number(m[1]) * 60 + Number(m[2]) : null; }
  function dayMatch(rule, dow) {
    rule = String(rule || '').trim();
    if (!rule || rule === '毎日') return true;
    if (rule === '平日') return dow >= 1 && dow <= 5;
    if (rule === '土日' || rule === '週末') return dow === 0 || dow === 6;
    return rule.indexOf(DOWS[dow]) >= 0;
  }
  function ruleDays(rule) { return DOWS.map(function (_, i) { return dayMatch(rule, i); }); }
  function daysRule(on) {
    var s = DOWS.filter(function (_, i) { return on[i]; }).join('');
    if (s.length === 7) return '毎日';
    if (s === '月火水木金') return '平日';
    if (s === '日土') return '土日';
    return s;
  }
  /* 失敗した時は、画面全体を前に戻さず、シートから読み直してそろえる（ほかの操作まで消さないように） */
  App.prototype.snapshot = function () {
    var self = this;
    return function () { self.afterWrites = true; };
  };
  App.prototype.openDuty = function (d, parentId) {
    var D = this.state.data || {};
    var all = d ? ((D.dutiesAll || []).filter(function (x) { return x.id === d.id; })[0] || d) : null;
    var who = this.state.who !== 'all' && this.names().indexOf(this.state.who) >= 0 ? this.state.who : this.meWho();
    this.setState({ editor: {
      kind: 'duty', isNew: !d, id: d ? d.id : uid('d'), task: d ? d.task : '', time: d ? hhmm(d.t) : pad(Math.min(23, new Date().getHours() + 1)) + ':00',
      who: d ? (all && all.who) || d.who : who, once: all ? !!all.date : true, rule: (all && !all.date && all.rule) || '毎日', date: (all && all.date) || D.today || ymd(new Date()),
      routine: !!(all && !all.date), skipToday: !!(d && D.skipped && D.skipped[d.id]),
      relOn: !!(all && all.rel != null), rel: all && all.rel != null ? String(all.rel) : '',
      parent: (all && all.parent) || parentId || '',
      priv: !!(all && all.priv)
    } });
  };
  App.prototype.editSet = function (k, v) { var e = Object.assign({}, this.state.editor); e[k] = v; this.setState({ editor: e }); };
  App.prototype.saveDuty = function () {
    if (this.stale()) return;
    var self = this, e = this.state.editor, task = (e.task || '').trim();
    if (!task) { this.showToast('やることを入力してください', null); return; }
    var rule = e.once ? '' : (e.rule || '毎日');
    var dep = this.departMin();
    var rel = e.relOn ? Math.max(0, Math.min(600, parseInt(String(e.rel || '0').replace(/[０-９]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 65248); }), 10) || 0)) : null;
    if (rel != null && dep == null) { this.showToast('出発の時刻が決まっていません。先に「出発」の時刻を決めてください', null); return; }
    if (e.parent) {   /* 小項目：時刻・担当・曜日は大項目についていく */
      var D1 = this.state.data || {}, prow = (D1.dutiesAll || []).filter(function (x) { return x.id === e.parent; })[0];
      if (!prow) { this.showToast('大項目が見つかりません。読み直してからもう一度お試しください', null); return; }
      var dc = { id: e.id, task: task, parent: e.parent };
      if (this.privApi()) dc.priv = !!e.priv;
      var revertC = this.snapshot();
      this.mutate(function (D) {
        D.dutiesAll = (D.dutiesAll || []).filter(function (x) { return x.id !== dc.id; }).concat([{ id: dc.id, t: prow.t, rel: prow.rel, task: task, who: prow.who, rule: prow.rule, date: prow.date, parent: dc.parent, priv: !!dc.priv, privAny: !!(dc.priv || prow.priv || prow.privAny) }]);
        var pt = (D.duties || []).filter(function (x) { return x.id === dc.parent; })[0];
        D.duties = (D.duties || []).filter(function (x) { return x.id !== dc.id; });
        if (pt) D.duties.push({ id: dc.id, t: pt.t, rel: pt.rel, task: task, who: pt.who, orig: pt.orig || '', once: !!pt.once, parent: dc.parent });
      });
      this.setState({ editor: null, lastDuty: dc.parent });
      this.send('saveDuty', { duty: dc }, revertC);
      this.showToast('「' + prow.task + '」の小項目「' + task + '」を' + (e.isNew ? '足しました' : '直しました'), null);
      return;
    }
    var d = { id: e.id, task: task, time: rel != null ? hhmm(dep - rel) : e.time, rel: rel, who: e.who, rule: rule, date: e.once ? e.date : '' };
    if (this.dutyApi()) d.parent = '';   /* 小項目から外した時に「親」を消す */
    if (this.privApi()) d.priv = !!e.priv;
    var revert = this.snapshot();
    this.mutate(function (D) {
      var row = { id: d.id, t: rel != null ? dep - rel : minOf(d.time), rel: rel, task: task, who: d.who, rule: rule || '毎日', date: d.date };
      if (e.priv) row.priv = true;
      D.dutiesAll = (D.dutiesAll || []).filter(function (x) { return x.id !== d.id; }).concat([row]);
      var today = parseYmd(D.today || ymd(new Date()));
      var on = d.date ? d.date === D.today : dayMatch(rule, today.getDay());
      D.duties = (D.duties || []).filter(function (x) { return x.id !== d.id; });
      if (on) D.duties.push({ id: d.id, t: row.t, rel: rel, task: task, who: d.who, once: !!d.date });
      /* 小項目は大項目についていく（読み直すまでの間も合わせる） */
      (D.dutiesAll || []).forEach(function (x) { if (x.parent === d.id) { x.t = row.t; x.rel = rel; x.who = d.who; x.rule = row.rule; x.date = d.date; } });
      var kidsAll = (D.dutiesAll || []).filter(function (x) { return x.parent === d.id; });
      D.duties = D.duties.filter(function (x) { return x.parent !== d.id; });
      if (on) kidsAll.forEach(function (x) { D.duties.push({ id: x.id, t: row.t, rel: rel, task: x.task, who: d.who, once: !!d.date, parent: d.id }); });
    });
    this.setState({ editor: null, lastDuty: d.id });   /* 足した担当は、ホームで8件にしぼる時も残す */
    this.send('saveDuty', { duty: d }, revert);
    var when = d.date ? (d.date === (this.state.data || {}).today ? '今日' : parseYmd(d.date).getMonth() + 1 + '/' + parseYmd(d.date).getDate()) + 'だけ' : ruleWords(rule);
    this.showToast('「' + task + '」を' + when + 'で' + (e.isNew ? '足しました' : '直しました'), null);
  };
  /* ---------- 今日だけ担当を替える ---------- */
  App.prototype.todayDuty = function (id) { return ((this.state.data || {}).duties || []).filter(function (x) { return x.id === id; })[0] || null; };
  /* 「代わってほしい」と頼めるのは、今日の自分の担当だけ */
  App.prototype.canAskSwap = function (id, date) {
    var today = (this.state.data || {}).today;
    if (date && date !== today) { var sa = this.swapAhead(id, date); return sa ? sa.who === this.meWho() : this.askDates(id).indexOf(date) >= 0; }
    var d = id && this.todayDuty(id); return !!(d && d.who === this.meWho());
  };
  /* 「この日はお願い」：自分のいつもの担当を、明日から ASK_DAYS 日先までのその担当の日を選んで頼む（GAS は依頼の日にその日の担当替えを書く） */
  var ASK_DAYS = 7;
  App.prototype.dutyRow = function (id) { return ((this.state.data || {}).dutiesAll || []).filter(function (x) { return x.id === id; })[0] || null; };
  App.prototype.askDates = function (id) {
    var D = this.state.data || {}, row = id && this.dutyRow(id), out = [];
    if (!row || row.who !== this.meWho()) return out;
    var t0 = parseYmd(D.today || ymd(new Date()));
    for (var i = 1; i <= ASK_DAYS; i++) {
      var x = new Date(t0.getFullYear(), t0.getMonth(), t0.getDate() + i), k = ymd(x);
      if (row.date ? row.date === k : dayMatch(row.rule, x.getDay())) out.push(k);
    }
    return out;
  };
  /* その日について自分が出した頼みの状態：'' まだ／'asked' 返事待ち／'ok' 代わってもらう（'ng' の後はまた頼める） */
  App.prototype.askState = function (id, date) {
    var me = this.meWho(), D = this.state.data || {}, st0 = '', hasAhead = !!D.swapsAhead;
    if (hasAhead && this.swapAhead(id, date)) return 'ok';
    (D.notes || []).forEach(function (n) {
      if (n.ask !== 'swap' || n.from !== me || n.taskId !== id || n.askDate !== date) return;
      if (n.answer === 'ok' && !hasAhead) st0 = 'ok'; else if (!n.answer && st0 !== 'ok') st0 = 'asked';
    });
    return st0;
  };
  /* 自分から出して返事待ちの頼みがあるか（頼み返しの二重送りを防ぐ） */
  App.prototype.pendingAsk = function (id, date) {
    var me = this.meWho();
    return ((this.state.data || {}).notes || []).some(function (n) { return n.ask === 'swap' && n.from === me && n.taskId === id && n.askDate === date && !n.answer; });
  };
  /* 取り消し（cancelSwap）と先の日の状態（swapsAhead）は GAS 16 から。古い GAS では出さない */
  App.prototype.swapApi = function () { return Number((this.state.data || {}).api || 0) >= 16; };
  /* 引き受けた側から「戻してもらえる？」と頼み返す（一方的には戻さない） */
  App.prototype.askBack = function (id, date, task, orig) {
    this.setState({ editor: null });
    this.openNoteFor(task, id, 'swap', orig, date);
    this.setState({ noteBack: true, noteDraft: this.askDayWord(date).replace(/^明日 /, '') + 'の「' + task + '」、やっぱりむずかしくなりました。戻してもらえる？' });
  };
  /* 先の日の担当替え（GAS 16 から。無ければ null）。今日の分は duties の orig で分かる */
  App.prototype.swapAhead = function (id, date) { return ((this.state.data || {}).swapsAhead || []).filter(function (x) { return x.id === id && x.date === date; })[0] || null; };
  /* 引き受けてもらった担当替えが、今も生きているか（取り消せるか） */
  App.prototype.swapLive = function (id, date) {
    var D = this.state.data || {};
    if (date === D.today) { var d = this.todayDuty(id); return !!(d && d.orig && d.who !== d.orig); }
    return !!this.swapAhead(id, date);
  };
  /* 取り消し：頼んだ人（やっぱり自分でやる）か、引き受けた人（やっぱりむずかしい）。2回押しで */
  App.prototype.tapCancelSwap = function (id, date, task) {
    var self = this, key = date + '|' + id;
    if (this.state.cancelArm === key) { clearTimeout(this.cancelArmTimer); this.setState({ cancelArm: null }); this.cancelSwap(id, date, task); return; }
    this.setState({ cancelArm: key });
    clearTimeout(this.cancelArmTimer);
    this.cancelArmTimer = setTimeout(function () { if (self.state.cancelArm === key) self.setState({ cancelArm: null }); }, 4000);
  };
  App.prototype.cancelSwap = function (id, date, task) {
    if (this.stale()) return;
    var w = this.askDayWord(date);
    var revert = this.snapshot();
    this.mutate(function (X) {
      X.swapsAhead = (X.swapsAhead || []).filter(function (x) { return !(x.id === id && x.date === date); });
      if (date === X.today) (X.duties || []).forEach(function (x) { if (x.id === id && x.orig) { x.who = x.orig; x.orig = ''; } });
    });
    this.setState({ editor: null });
    this.send('cancelSwap', { date: date, id: id }, revert);
    USAGE.add('act:swap_cancel');
    this.showToast(w + 'の「' + task + '」は自分でやります（' + this.otherWho() + 'に申し送りで知らせます）', null);
  };
  App.prototype.askDayWord = function (date) {
    var today = (this.state.data || {}).today || ymd(new Date());
    if (!date || date === today) return '今日';
    var x = parseYmd(date), t0 = parseYmd(today), md = (x.getMonth() + 1) + '/' + x.getDate() + '（' + DOWS[x.getDay()] + '）';
    return Math.round((x - t0) / 864e5) === 1 ? '明日 ' + md : md;
  };
  App.prototype.askDraft = function (task, date) { return this.askDayWord(date).replace(/^明日 /, '') + 'の「' + task + '」、代わってもらえる？'; };
  App.prototype.swapToMe = function (d, take) {
    if (this.stale()) return;
    var self = this, me = this.meWho(), D = this.state.data;
    var revert = this.snapshot();
    this.mutate(function (X) { (X.duties || []).forEach(function (x) {
      if (x.id !== d.id) return;
      if (take) { if (!x.orig) x.orig = x.who; x.who = me; if (x.orig === me) x.orig = ''; }
      else if (x.orig) { x.who = x.orig; x.orig = ''; }
    }); });
    this.setState({ editor: null });
    this.send('swapDuty', { date: D.today, id: d.id, take: !!take }, revert);
    this.showToast(take ? '今日の「' + d.task + '」は自分がやります' : '「' + d.task + '」をいつもの担当に戻しました', null);
  };
  App.prototype.answerSwap = function (n, ok) {
    if (this.stale()) return;
    var self = this, me = this.meWho(), D = this.state.data;
    var revert = this.snapshot();
    this.mutate(function (X) {
      (X.notes || []).forEach(function (x) { if (x.id === n.id) { x.answer = ok ? 'ok' : 'ng'; x.read = true; } });
      if (ok && n.askDate === X.today) (X.duties || []).forEach(function (x) { if (x.id === n.taskId) { if (!x.orig) x.orig = x.who; x.who = me; } });
    });
    this.send('answerSwap', { id: n.id, ok: !!ok }, revert);
    USAGE.add('act:swap_' + (ok ? 'ok' : 'ng'));
    this.showToast(ok ? '「' + n.task + '」を代わりました' : '「むずかしい」と返しました', null);
  };
  App.prototype.openWho = function (d) { this.setState({ editor: { kind: 'who', isNew: false, id: d.id, task: d.task, dutyId: d.id } }); };

  /* 朝の出発時刻（分）。担当の時刻を「出発のN分前」にしておくと、出発を変えた時に一緒にずれる */
  App.prototype.departMin = function () { var u = this.ui(); return u.depart == null ? (u.hasOwnProperty('depart') ? null : 480) : Number(u.depart); };
  App.prototype.openDepart = function () { var m = this.departMin(); this.setState({ editor: { kind: 'depart', isNew: false, id: 'depart', time: hhmm(m == null ? 480 : m) } }); };
  App.prototype.saveDepart = function () {
    if (this.stale()) return;
    var e = this.state.editor, m = minOf(e.time);
    if (m == null || !e.time) { this.showToast('時刻を入れてください', null); return; }
    var revert = this.snapshot();
    this.mutate(function (D) {
      D.ui = Object.assign({}, D.ui, { depart: m });
      (D.duties || []).concat(D.dutiesAll || []).forEach(function (x) { if (x.rel != null) x.t = Math.max(0, m - x.rel); });
    });
    this.setState({ editor: null });
    this.send('setDepart', { time: e.time }, revert);
    var n = ((this.state.data || {}).dutiesAll || []).filter(function (x) { return x.rel != null; }).length;
    this.showToast('家を出る時刻を' + e.time.replace(/^0/, '') + 'にしました' + (n ? '（合わせた担当' + n + '件も動きました）' : ''), null);
  };
  App.prototype.deleteDuty = function () {
    var self = this, e = this.state.editor;
    var revert = this.snapshot();
    var old = (this.state.data.dutiesAll || []).filter(function (x) { return x.id === e.id; })[0];
    var kidRows = (this.state.data.dutiesAll || []).filter(function (x) { return x.parent === e.id; });
    this.mutate(function (D) {   /* 大項目を消すと小項目も消える（GAS も同じ） */
      D.dutiesAll = (D.dutiesAll || []).filter(function (x) { return x.id !== e.id && x.parent !== e.id; });
      D.duties = (D.duties || []).filter(function (x) { return x.id !== e.id && x.parent !== e.id; });
    });
    this.setState({ editor: null });
    this.send('deleteDuty', { id: e.id }, revert);
    this.showToast('「' + e.task + '」を消しました' + (kidRows.length ? '（小項目' + kidRows.length + '件も）' : ''), old ? function () {
      revert();
      self.send('saveDuty', { duty: old.parent ? { id: old.id, task: old.task, parent: old.parent } : { id: old.id, task: old.task, time: hhmm(old.t), rel: old.rel, who: old.who, rule: old.date ? '' : old.rule, date: old.date } });
      kidRows.forEach(function (k) { self.send('saveDuty', { duty: { id: k.id, task: k.task, parent: old.id } }); });
      self.setState({ toast: null });
    } : null);
  };

  /* くり返しの担当を、今日だけ休む（決まりは消さない） */
  App.prototype.skipToday = function (id, val) {
    if (this.stale()) return;
    var self = this, D = this.state.data || {}, row = (D.dutiesAll || []).filter(function (x) { return x.id === id; })[0];
    this.mutate(function (d) {
      d.skipped = d.skipped || {};
      if (val) { d.skipKeep = d.skipKeep || {}; d.skipKeep[id] = (d.duties || []).filter(function (x) { return x.id === id || x.parent === id; }); d.skipped[id] = true; d.duties = (d.duties || []).filter(function (x) { return x.id !== id && x.parent !== id; }); }   /* 戻す時に今日の担当替え（who・orig）ごと戻せるよう、外した行を覚えておく */   /* 大項目を休むと小項目も出さない */
      else {
        delete d.skipped[id];
        var kept = d.skipKeep && d.skipKeep[id];
        if (kept && kept.length) { kept.forEach(function (k) { if (!(d.duties || []).some(function (x) { return x.id === k.id; })) d.duties.push(k); }); delete d.skipKeep[id]; return; }
        var today = parseYmd(d.today || ymd(new Date()));
        var onDay = row && (row.date ? row.date === (d.today || ymd(new Date())) : dayMatch(row.rule, today.getDay()));   /* その日だけの担当も、今日の分なら戻せる */
        if (onDay && !(d.duties || []).some(function (x) { return x.id === id; })) d.duties.push({ id: id, t: row.t, task: row.task, who: row.who, once: !!row.date });
        if (onDay) (d.dutiesAll || []).forEach(function (k) { if (k.parent === id && !(d.duties || []).some(function (x) { return x.id === k.id; })) d.duties.push({ id: k.id, t: row.t, task: k.task, who: row.who, once: !!row.date, parent: id }); });
      }
    });
    this.setState({ editor: null });
    this.send('skipDuty', { date: D.today, id: id, skip: val }, this.snapshot());
    if (row) this.showToast(val ? '「' + row.task + '」は今日はキャンセルにしました（くり返しはそのまま）' : '「' + row.task + '」を今日もやることに戻しました', val ? function () { self.skipToday(id, false); self.setState({ toast: null }); } : null);
  };

  App.prototype.addShopItem = function (name, qty, cat) {
    name = String(name || '').trim();
    if (!name) { this.showToast('品名を入力してください', null); return; }
    var D = this.state.data || {}, groups = (D.shop && D.shop.groups) || [];
    cat = cat || (groups[0] && groups[0].label) || 'その他';
    var key = name.replace(/\s/g, ''), chk = D.checked || {}, dup = null;
    groups.forEach(function (g) { g.items.forEach(function (x) { if (!chk[x[0]] && String(x[1]).replace(/\s/g, '') === key) dup = g.label; }); });
    if (dup) { this.showToast(name + 'はもう「' + dup + '」にあります', null); return false; }   /* まだ買っていない同じ品は足さない（献立から入れる時と同じ） */
    var id = uid('s'), week = (D.shop && D.shop.week) || ymd(new Date());
    var revert = this.snapshot();
    this.mutate(function (d) {
      d.shop = d.shop || { week: week, groups: [] };
      var g = d.shop.groups.filter(function (x) { return x.label === cat; })[0];
      if (!g) { g = { label: cat, items: [] }; d.shop.groups.push(g); }
      g.items.push([id, name, qty || '']);
      d.shopSuggest = (d.shopSuggest || []).filter(function (x) { return x.name !== name; });
    });
    this.send('saveShop', { item: { id: id, name: name, qty: qty || '', cat: cat, week: week } }, revert);
    this.showToast(name + 'をリストに足しました', null);
  };
  App.prototype.addShopFromForm = function () {
    var st = this.state, D = st.data || {}, groups = (D.shop && D.shop.groups) || [];
    var cats = groups.map(function (g) { return g.label; }); if (cats.indexOf('その他') < 0) cats.push('その他');
    var cat = st.shopCat && cats.indexOf(st.shopCat) >= 0 ? st.shopCat : cats[0];
    var name = (st.shopDraft || '').trim();
    if (!name) { this.showToast('品名を入力してください', null); return; }
    if (this.addShopItem(name, (st.shopQty || '').trim(), cat) === false) return;
    this.setState({ shopDraft: '', shopQty: '' });
  };
  App.prototype.openShop = function (x, cat) {
    this.setState({ editor: { kind: 'shop', isNew: false, id: x[0], name: x[1], qty: x[2] || '', cat: cat, once: !!x[4] } });
  };
  App.prototype.saveShopEdit = function () {
    var e = this.state.editor, name = (e.name || '').trim();
    if (!name) { this.showToast('品名を入力してください', null); return; }
    var revert = this.snapshot();
    this.mutate(function (d) {
      var groups = d.shop.groups;
      groups.forEach(function (g) { g.items = g.items.filter(function (x) { return x[0] !== e.id; }); });
      var g = groups.filter(function (x) { return x.label === e.cat; })[0];
      if (!g) { g = { label: e.cat, items: [] }; groups.push(g); }
      g.items.push([e.id, name, e.qty || '', '', e.once ? 1 : 0]);
      d.shop.groups = groups.filter(function (x) { return x.items.length; });
    });
    this.setState({ editor: null });
    this.send('saveShop', { item: { id: e.id, name: name, qty: e.qty || '', cat: e.cat, once: !!e.once } }, revert);
  };
  App.prototype.deleteShop = function () {
    var self = this, e = this.state.editor;
    var revert = this.snapshot();
    this.mutate(function (d) {
      d.shop.groups.forEach(function (g) { g.items = g.items.filter(function (x) { return x[0] !== e.id; }); });
      d.shop.groups = d.shop.groups.filter(function (x) { return x.items.length; });
    });
    this.setState({ editor: null });
    this.send('deleteShop', { id: e.id }, revert);
    var self2 = this, week = this.state.data.shop ? this.state.data.shop.week : '';
    this.showToast(e.name + 'をリストから消しました', function () {
      self2.mutate(function (d) {
        var g = d.shop.groups.filter(function (x) { return x.label === e.cat; })[0];
        if (!g) { g = { label: e.cat, items: [] }; d.shop.groups.push(g); }
        g.items.push([e.id, e.name, e.qty || '']);
      });
      self2.send('saveShop', { item: { id: e.id, name: e.name, qty: e.qty || '', cat: e.cat, week: week } });
      self2.setState({ toast: null });
    });
  };

  App.prototype.sendFeedback = function () {
    var self = this, text = (this.state.fbDraft || '').trim();
    if (!text) { this.showToast('書きたいことを入力してください', null); return; }
    var ua = navigator.userAgent, os = (ua.match(/OS (\d+)_(\d+)/) || []).slice(1).join('.');
    var screen = 'v' + APP_VERSION + ' / タブ:' + (this.state.who === 'all' ? 'みんな' : this.state.who) + ' / ' + (/iPhone/.test(ua) ? 'iPhone iOS' + os : ua.slice(0, 60)) + ' / ' + (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches ? 'ホーム画面' : 'ブラウザ');
    this.setState({ fbOpen: false, fbDraft: '' });
    api('addFeedback', { feedback: { text: text, screen: screen } }).then(function () {
      self.showToast('要望を送りました。次の修正で見ます', null);
    }).catch(function () {
      self.setState({ fbOpen: true, fbDraft: text });
      self.showToast('送れませんでした。通信を確かめて、もう一度お試しください', null);
    });
  };

  /* Museに相談：その項目の文だけを下書きにして見せる。送るのは本人（Museへ自動では送らない）。
     写真・日記・メール・他の項目は入れない。WhatsAppの番号はこの端末だけに覚える */
  App.prototype.openMuse = function (kind, x) {
    var D = this.state.data || {}, me = (D.me && D.me.who) || '';
    var L = ['家族アプリ「Futable（ふたぶる）」のことで相談です。私は「' + me + '」です。', ''];
    if (kind === 'decide') {
      L.push('【ふたりで決めること】' + x.q);
      if (x.options && x.options.length) L.push('選択肢：' + x.options.join(' / '));
      if (x.due) L.push('期限：' + x.due);
      if (x.note) L.push('メモ：' + x.note);
      L.push('', 'どう考えるとよいか、材料や別の案を出してください。');
    } else if (kind === 'outing') {
      L.push('【お出かけの候補】' + x.name);
      [['種類', x.kind], ['日付', x.date], ['場所', x.place], ['リンク', x.url], ['メモ', x.note]].forEach(function (a) { if (a[1]) L.push(a[0] + '：' + a[1]); });
      L.push('', '行くかどうか・いつ行くかを考えたいです。子連れでの注意や、ほかの候補もあれば教えてください。');
    } else if (kind === 'menu') {
      L.push('【今週の献立】');
      (D.menu || []).forEach(function (m) { if (m.dish) L.push(m.date.slice(5).replace('-', '/') + '：' + m.dish); });
      var have = [];
      ((D.shop && D.shop.groups) || []).forEach(function (g) { g.items.forEach(function (it) { if (!(D.checked || {})[it[0]]) have.push(it[1]); }); });
      if (have.length) L.push('', '【買い物リストにある物】' + have.slice(0, 40).join('、'));
      L.push('', 'このあとの献立を一緒に考えてください。決まったら、献立（menu.add）と買い物に入れる案を出してください。');
    } else {
      L.push('（ここに相談したいことを書いてください）');
    }
    L.push('', 'アプリに入れる時は、入れる前に私に確認してください。決めるのは夫婦2人なので、決定扱いにはしないでください。');
    USAGE.add('act:muse_' + kind);
    this.setState({ museOpen: true, museKind: kind, museDraft: L.join('\n'), accountOpen: false });
  };
  /* 入力中の文（申し送り・気づき）を Muse に整えてもらう：音声入力の誤変換と言いよどみだけ直して、アプリに入れてもらう。
   * 送るのは本人（下書きを見せて、コピーか WhatsApp で開く）。担当に付けた申し送り・代わってほしいの頼みは Muse から入れられないので、整えた文を返してもらうだけ */
  /* 「Museに出さない」担当（吸入・薬など）に付けた文は、Muse に渡す入口を出さない（GAS が list から外しているのと同じ線） */
  App.prototype.polishHidden = function () {
    var id = this.state.noteTaskId; if (!id) return false;
    var all = ((this.state.data || {}).dutiesAll || []);
    return all.some(function (d) { return d.id === id && (d.priv || d.privAny); });
  };
  App.prototype.polishMuse = function (from) {
    var list = from === 'notes';   /* 申し送りの一覧の書く欄から（担当には付かない） */
    var st = this.state, text = String((list ? st.draft : st.noteDraft) || '').trim();
    if (!list && this.polishHidden()) return;
    if (!text) { this.showToast('先に文を入れてください（キーボードのマイクで話せます）', null); return; }
    try { if (this.rec) { this.rec.onresult = null; this.rec.stop(); } } catch (e) {}   /* 止めた後に届く結果で下書きがずれないように */
    var me = this.meWho(), handover = list || st.noteMode === 'handover';
    var to = st.draftTo || this.otherWho();
    /* 担当に付けた文・代わってほしいの頼み・「今日の日記」以外に付けた気づきは、Muse からは同じ形で入れられないので、整えた文を返してもらう */
    var viaApp = !list && !!(st.noteTaskId || st.noteAsk || (!handover && st.noteTarget && st.noteTarget !== '今日の日記'));
    var L = ['家族アプリ「Futable（ふたぶる）」へのお願いです。私は「' + me + '」です。', '',
      '次の文は音声入力のままです。誤変換と言いよどみだけ直して整えてください。意味は変えず、内容を足したり削ったりしないでください。', '', '【文】', text, ''];
    if (viaApp) L.push('整えた文だけを返してください。アプリには入れないでください（私がアプリに貼って送ります）。');
    else if (handover) L.push('整えたら、わが家アプリで「' + to + '」への申し送りに入れてください（note.add）。入れたら、入れた文を私に見せてください。');
    else L.push('整えたら、わが家アプリの今日の日記に入れてください（diary.add）。入れたら、入れた文を私に見せてください。');
    USAGE.add('act:muse_polish');
    var upd = { museOpen: true, museKind: viaApp ? 'polishBack' : 'polish', museFrom: list ? 'notes' : 'note', museDraft: L.join('\n'), listening: false };
    upd[list ? 'notesOpen' : 'noteOpen'] = false;
    this.setState(upd);
  };
  /* 整える途中でやめたら、入力の画面に戻す（書いた文は残す） */
  App.prototype.closeMuseSheet = function () {
    var upd = { museOpen: false, museKind: '' };
    if (/^polish/.test(this.state.museKind || '')) upd[this.state.museFrom === 'notes' ? 'notesOpen' : 'noteOpen'] = true;
    this.setState(upd);
  };
  App.prototype.museSend = function (how) {
    var self = this, st = this.state;
    var text = String(st.museDraft || '').trim();
    if (!text) { this.showToast('送る文が空です', null); return; }
    var num = String(LS.get('museWa') || '').replace(/[^\d]/g, ''), wa = how === 'wa' && !!num;
    var kind = st.museKind || '', list = st.museFrom === 'notes', orig = list ? st.draft : st.noteDraft;
    /* 元の下書きに戻す（コピーできなかった時・トーストの「元に戻す」） */
    var restore = function () { self.setState(list ? { draft: orig, notesOpen: true, toast: null } : { noteDraft: orig, noteOpen: true, toast: null }); };
    var copied = null;
    try { if (navigator.clipboard) copied = navigator.clipboard.writeText(text); } catch (e) {}
    if (copied && copied.catch) copied.catch(function () {
      /* コピーできなかった：Museに貼れないので、整える時は下書きを戻して知らせる（WhatsApp は文を入れて開くので、そのまま） */
      if (wa) return;
      if (kind === 'polish') restore();
      self.showToast('文をコピーできませんでした。もう一度押すか、文を長押ししてコピーしてください', null);
    });
    if (wa) window.open('https://wa.me/' + num + '?text=' + encodeURIComponent(text), '_blank', 'noopener');
    else window.open('https://muse.ai/', '_blank', 'noopener');
    USAGE.add('act:muse_' + (wa ? 'wa' : 'copy'));
    if (kind === 'polish') {
      /* 整えて入れてもらう：こちらの下書きは消す（二重に入らないように）。「元に戻す」で戻せる。一覧から来た時は一覧に戻る */
      this.setState(list ? { museOpen: false, museKind: '', draft: '', notesOpen: true } : { museOpen: false, museKind: '', noteDraft: '' });
      this.showToast(wa ? 'WhatsAppで送ると、Museが整えてアプリに入れます' : '文をコピーしました。Museに貼って送ると、整えてアプリに入れます', restore);
    } else if (kind === 'polishBack') {
      /* 返してもらうだけ：入力の画面に戻す（今の文と入れ替えて送る） */
      this.setState({ museOpen: false, museKind: '', noteOpen: true });
      this.showToast((wa ? '' : '文をコピーしました。') + 'Museが返した文に入れ替えて、ここから送ってください', null);
    } else {
      this.setState({ museOpen: false, museKind: '' });
      if (!wa) this.showToast('文をコピーしました。Museに貼って送ってください', null);
    }
  };

  /* 詳細を見る・コメント：話題・相談・日記・お出かけ・ニュースの全文と、ふたりのやりとり */
  App.prototype.openDetail = function (kind, id) {
    USAGE.add('act:detail_' + kind);
    this.setState({ detail: { kind: kind, id: id }, replyDraft: '' });
  };
  App.prototype.sendReply = function () {
    var dt = this.state.detail, text = String(this.state.replyDraft || '').trim();
    if (!dt || !text) return;
    if (this.addReplyTo(dt.kind, dt.id, text, this.state.replyTo && this.state.replyTo.id)) this.setState({ replyDraft: '', replyTo: null });
  };
  App.prototype.addReplyTo = function (kind, id, text, parent) {
    if (this.stale()) return false;
    var r = { id: uid('r'), target: kind + ':' + id, text: text, parent: parent || '' }, me = this.meWho(), revert = this.snapshot();
    this.mutate(function (d) { d.replies = (d.replies || []).concat([{ id: r.id, target: r.target, who: me, at: Date.now(), text: text, parent: r.parent }]); });
    this.send('addReply', { reply: r }, revert);
    return true;
  };
  /* 写真を足す：iPhoneの写真から選ぶ → 写真は長い辺1600pxのJPEGに縮めて送る（動画は15MBまでそのまま）。1枚ずつ順に */
  function shrinkImage(file) {
    var MAX = 1600;
    var draw = function (src, w, h) {
      var k = Math.min(1, MAX / Math.max(w, h)), c = document.createElement('canvas');
      c.width = Math.round(w * k); c.height = Math.round(h * k);
      c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
      return c.toDataURL('image/jpeg', 0.85).split(',')[1];
    };
    var viaImg = function () {
      return new Promise(function (ok, ng) {
        var url = URL.createObjectURL(file), img = new Image();
        img.onload = function () { try { ok(draw(img, img.naturalWidth, img.naturalHeight)); } catch (e) { ng(e); } URL.revokeObjectURL(url); };
        img.onerror = function () { URL.revokeObjectURL(url); ng(new Error('decode')); };
        img.src = url;
      });
    };
    return (window.createImageBitmap ? createImageBitmap(file).then(function (b) { var d = draw(b, b.width, b.height); if (b.close) b.close(); return d; }).catch(viaImg) : viaImg());
  }
  function readBase64(file) {
    return new Promise(function (ok, ng) { var r = new FileReader(); r.onload = function () { ok(String(r.result).split(',')[1] || ''); }; r.onerror = ng; r.readAsDataURL(file); });
  }
  App.prototype.pickPhotos = function () { var el = document.getElementById('photo-pick'); if (el) el.click(); };
  App.prototype.uploadPhotos = function (e) {
    var self = this, files = Array.prototype.slice.call((e && e.target && e.target.files) || [], 0, 20);
    if (e && e.target) e.target.value = '';
    if (!files.length) return;
    USAGE.add('act:photo_add');
    var done = 0, ng = 0, big = 0, n = files.length;
    var step = function (i) {
      if (i >= n) {
        self.setState({ upMsg: null });
        self.showToast(done ? '写真を' + done + '件足しました' + (ng || big ? '（' + [big ? big + '件は大きすぎ' : '', ng ? ng + '件は失敗' : ''].filter(String).join('、') + '）' : '') : (big ? '大きすぎて送れませんでした（動画は15MBまで）' : '送れませんでした。電波のよい所でもう一度'), null);
        if (done) self.refresh(true, true);
        return;
      }
      var f = files[i], isVideo = /^video\//.test(f.type || '');
      self.setState({ upMsg: '写真を送っています ' + (i + 1) + ' / ' + n });
      if (isVideo && f.size > 15 * 1048576) { big++; step(i + 1); return; }
      var prep = isVideo ? readBase64(f).then(function (d) { return { mime: f.type === 'video/quicktime' ? 'video/quicktime' : 'video/mp4', data: d }; })
        : shrinkImage(f).then(function (d) { return { mime: 'image/jpeg', data: d }; });
      prep.then(function (x) { return api('addPhoto', x); })
        .then(function () { done++; }, function (err) { if (err && err.code === 'too_big') big++; else ng++; })
        .then(function () { step(i + 1); });
    };
    step(0);
  };

  /* 相談のカードのコメント1件ぶんの表示。長い文は3行で切り「続きを読む」で全文。返信（1段だけ）を下に並べる */
  /* 新しく付いたコメント（相手が書いた物の新しい順に、増えた数だけ） */
  App.prototype.newCommentIds = function (target) {
    var mk = (this.state.marks || {})[target], n = mk && mk.n ? mk.n : 0, ids = {};
    if (!n) return ids;
    var me = this.meWho();
    ((this.state.data || {}).replies || []).filter(function (r) { return r.target === target && r.who !== me; }).sort(function (a, b) { return b.at - a.at; }).slice(0, n).forEach(function (r) { ids[r.id] = 1; });
    return ids;
  };
  App.prototype.commentVM = function (r, children, qid) {
    var self = this, st = this.state;
    var base = 'margin: 0; font-size: var(--t-sub); line-height: 1.6; white-space: pre-wrap; overflow-wrap: anywhere; color: var(--label); ';
    var newIds = this.newCommentIds('decide:' + qid);
    var one = function (c, isChild) {
      var o = !!(st.cmOpen || {})[c.id], lg = String(c.text).length > 60 || String(c.text).split('\n').length > 3;
      return { who: c.who, time: whenLabel(c.at), text: c.text, badgeStyle: self.badge(c.who), long: lg, isNew: !!newIds[c.id],
        textStyle: base + (lg && !o ? 'display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; overflow: hidden' : ''),
        expandLabel: o ? '閉じる ⌃' : 'さらに見る ⌄',
        toggle: function () { var m = Object.assign({}, self.state.cmOpen || {}); if (m[c.id]) delete m[c.id]; else m[c.id] = true; self.setState({ cmOpen: m }); },
        mine: c.who === self.meWho(), canEdit: c.who === self.meWho() && self.replyEditOk(), edit: function () { self.openReplyEdit(c.id, c.text); }, del: function () { self.tapDeleteReply(c.id); }, delLabel: self.delLabelOf(c.id),
        style: 'display: flex; flex-direction: column; gap: 4px; padding: 8px 12px; border-radius: var(--r-btn); background: ' + (isChild ? 'var(--card); margin-left: 16px; border-left: 3px solid var(--sep)' : 'var(--card2)') };
    };
    var vm = one(r, false);
    vm.replies = children.map(function (c) { return one(c, true); });
    vm.reply = function () { self.setState({ decCommentId: qid, decCommentDraft: '', decReplyTo: { id: r.id, who: r.who } }); setTimeout(function () { var el = document.getElementById('dec-comment-input'); if (el) el.focus(); }, 60); };
    return vm;
  };
  /* 申し送りへの返信。自分宛てで未確認なら、返信した時に確認済みにもする */
  App.prototype.replyNote = function (n) {
    var text = String(this.state.noteReplyDraft || '').trim();
    if (!text) { this.showToast('返信の内容を入力してください', null); return; }
    if (!this.addReplyTo('notes', n.id, text)) return;
    USAGE.add('act:note_reply');
    if (!n.read && n.to === this.meWho()) this.ackNote(n, true);
    this.setState({ noteReplyId: null, noteReplyDraft: '' });
    this.showToast('返信しました', null);
  };
  /* 申し送りを閉じたら、返信の新着は見たことにする */
  App.prototype.seeNotes = function () {
    var marks = Object.assign({}, this.state.marks || {}), seen = LS.get('seen') || {}, cur = sigsOf(this.state.data), hit = false;
    Object.keys(marks).forEach(function (k) { if (k.indexOf('notes:') === 0) { delete marks[k]; if (cur[k] !== undefined) seen[k] = cur[k]; hit = true; } });
    if (hit) { LS.set('seen', seen); this.setState({ marks: marks }); }
  };
  /* コメントの削除は2回押し（1回目で「もう一度で削除」、4秒で元に戻る） */
  App.prototype.tapDeleteReply = function (id) {
    var self = this;
    if (this.state.delArm === id) { clearTimeout(this.delArmTimer); this.setState({ delArm: null }); this.deleteReply(id); return; }
    this.setState({ delArm: id });
    clearTimeout(this.delArmTimer);
    this.delArmTimer = setTimeout(function () { if (self.state.delArm === id) self.setState({ delArm: null }); }, 4000);
  };
  App.prototype.delLabelOf = function (id) { return this.state.delArm === id ? 'もう一度で削除' : '削除'; };
  /* 相談・申し送りの「消す」も2回押し（コメントと同じ：1回目で「もう一度で削除」、4秒で戻る） */
  App.prototype.tapDelete = function (key, fn) {
    var self = this;
    if (this.state.delArm === key) { clearTimeout(this.delArmTimer); this.setState({ delArm: null }); fn(); return; }
    this.setState({ delArm: key });
    clearTimeout(this.delArmTimer);
    this.delArmTimer = setTimeout(function () { if (self.state.delArm === key) self.setState({ delArm: null }); }, 4000);
  };
  /* 「アーカイブ」ボタン（消すより穏やかな灰色。onColor＝色付きカードの上） */
  App.prototype.archBtnStyle = function (onColor) { return 'min-height: 44px; padding: 0 18px; border: none; border-radius: var(--r-btn); font-size: var(--t-sub); font-weight: 700; cursor: pointer; ' + (onColor ? 'background: rgba(255,255,255,.22); color: #FFFFFF' : 'background: var(--fill); color: var(--label)'); };
  App.prototype.delLabelOf2 = function (key) { return this.state.delArm === key ? 'もう一度で消す' : '消す'; };
  /* 「消す」はボタンの形（薄い赤）。1回押すと濃い赤に変わる */
  App.prototype.delBtnStyle = function (key, onColor) { return 'min-height: 44px; padding: 0 18px; border: none; border-radius: var(--r-btn); font-size: var(--t-sub); font-weight: 700; cursor: pointer; ' + (this.state.delArm === key ? 'background: var(--danger); color: #FFFFFF' : (onColor ? 'background: rgba(255,255,255,.24); color: #FFFFFF' : 'background: var(--danger-soft); color: var(--danger)')); };   /* onColor＝色つきのカードの上（半透明の白） */
  /* 日記を直す（GAS 32 から） */
  App.prototype.diaryEditOk = function () { return DEMO || Number((this.state.data || {}).api || 0) >= 32; };
  App.prototype.openDiaryEdit = function (k) { this.setState({ editor: { kind: 'diary', isNew: false, id: k.id, note: k.text || '' } }); };
  App.prototype.saveDiaryEdit = function () {
    var E = this.state.editor; if (!E) return;
    var text = String(E.note || '').trim().slice(0, 1000);
    if (!text) { this.showToast('文を空にはできません', null); return; }
    var revert = this.snapshot(), id = E.id;
    this.setState({ editor: null });
    this.mutate(function (d) { (d.diary || []).concat(d.diaryPast || []).forEach(function (x) { if (x.id === id) x.text = text; }); });
    this.send('updateDiary', { id: id, text: text }, revert);
    this.showToast('日記を直しました', null);
  };
  App.prototype.noteEditOk = function () { return DEMO || Number((this.state.data || {}).api || 0) >= 22; };   /* 申し送りを直すのは GAS 22 から */
  App.prototype.updateNoteById = function (id, text) {
    var revert = this.snapshot();
    this.mutate(function (d) { (d.notes || []).forEach(function (x) { if (x.id === id) x.text = text; }); });
    this.send('updateNote', { id: id, text: text }, revert);
    this.showToast('申し送りを直しました', null);
  };
  /* ニュースのピン留め（気になる印）。GAS 26 から。ピンは7日たっても過去へ回らない。外すと、7日より古ければ過去へ戻る */
  App.prototype.decTypesOk = function () { return DEMO || Number((this.state.data || {}).api || 0) >= 27; };   /* 相談のタイプはGASの版27から。古いGASでは選ぶだけ */
  App.prototype.pinNewsOk = function () { return DEMO || Number((this.state.data || {}).api || 0) >= 26; };
  App.prototype.pinNewsById = function (id, on) {
    var revert = this.snapshot(), cut = ymd(new Date(Date.now() - 7 * 864e5)), cut90 = ymd(new Date(Date.now() - 90 * 864e5));
    this.mutate(function (d) {
      var a = d.news || [], b = d.newsPast || [], it = a.filter(function (x) { return x.id === id; })[0] || b.filter(function (x) { return x.id === id; })[0];
      if (!it) return;
      it.pin = !!on;
      var old = !!(it.nd && it.nd < cut);
      d.news = a.filter(function (x) { return x.id !== id; }); d.newsPast = b.filter(function (x) { return x.id !== id; });
      if (on) d.news.unshift(it); else if (it.nd && it.nd < cut90) { /* 90日より古い物は、どちらにも出ない（GAS と同じ） */ } else if (old) d.newsPast.unshift(it); else d.news.push(it);
      d.news = d.news.filter(function (x) { return x.pin; }).concat(d.news.filter(function (x) { return !x.pin; }));
    });
    this.send('pinNews', { id: id, pin: !!on }, revert);
    this.showToast(on ? 'ピン留めしました' : 'ピン留めを外しました', null);
    USAGE.add('act:news_pin');
  };
  /* 相談・申し送り・お出かけのアーカイブ（消さずに「過去」へ。GAS 28から）。on=false で戻す。トーストの「元に戻す」でも戻せる */
  App.prototype.archiveOk = function () { return DEMO || Number((this.state.data || {}).api || 0) >= 28; };
  App.prototype.archiveItem = function (kind, id, on, label) {
    var self = this, revert = this.snapshot();
    this.applyArchive(kind, id, on);
    this.send('archiveItem', { kind: kind, id: id, on: !!on }, revert);
    this.showToast(on ? label + 'をアーカイブに入れました' : label + 'を戻しました', function () { var rv = self.snapshot(); self.applyArchive(kind, id, !on); self.send('archiveItem', { kind: kind, id: id, on: !on }, rv); });
  };
  App.prototype.applyArchive = function (kind, id, on) {
    this.mutate(function (d) {
      if (kind === 'decision') (d.decisions || []).forEach(function (x) { if (x.id === id) x.arch = !!on; });
      else {
        var live = kind === 'note' ? 'notes' : 'outings', past = kind === 'note' ? 'notesPast' : 'outingsPast';
        d[live] = d[live] || []; d[past] = d[past] || [];
        var from = on ? d[live] : d[past], to = on ? d[past] : d[live], i = -1;
        from.forEach(function (x, k) { if (x.id === id) i = k; });
        if (i >= 0) { var it = from.splice(i, 1)[0]; it.arch = !!on; if (on) to.unshift(it); else to.push(it); }
      }
    });
  };
  App.prototype.deleteNoteById = function (id) {
    var revert = this.snapshot();
    if (this.state.noteEditId === id) this.setState({ noteEditId: null, draft: '' });
    this.mutate(function (d) { d.notes = (d.notes || []).filter(function (x) { return x.id !== id; }); d.replies = (d.replies || []).filter(function (x) { return x.target !== 'notes:' + id; }); });
    this.send('deleteNote', { id: id }, revert);
    this.showToast('申し送りを消しました', null);
  };
  /* 自分のコメントを直す（GAS 32 から）。直しても相手に通知は出さない（もう読んだ人を呼び戻さない） */
  App.prototype.replyEditOk = function () { return DEMO || Number((this.state.data || {}).api || 0) >= 32; };
  App.prototype.openReplyEdit = function (id, text) { this.setState({ editor: { kind: 'reply', isNew: false, id: id, note: text || '' } }); };
  App.prototype.saveReplyEdit = function () {
    var E = this.state.editor; if (!E) return;
    var text = String(E.note || '').trim().slice(0, 1000);
    if (!text) { this.showToast('文を空にはできません（消す時は「削除」）', null); return; }
    var revert = this.snapshot(), id = E.id;
    this.setState({ editor: null });
    this.mutate(function (d) { (d.replies || []).forEach(function (x) { if (x.id === id) x.text = text; }); });
    this.send('editReply', { id: id, text: text }, revert);
    this.showToast('コメントを直しました', null);
  };
  App.prototype.deleteReply = function (id) {
    var revert = this.snapshot();
    this.mutate(function (d) { d.replies = (d.replies || []).filter(function (x) { return x.id !== id; }); });
    this.send('deleteReply', { id: id }, revert);
    this.showToast('コメントを削除しました', null);
  };

  /* 話題（旅のしおりなどのリンク） */
  App.prototype.openTopic = function (t) {
    this.setState({ editor: { kind: 'topic', isNew: !t, id: t ? t.id : uid('t'), title: t ? t.title : '', url: t ? t.url : '', note: t ? t.note : '', high: t ? !!t.high : false } });
  };
  /* やることの塊の見た目（v143。UXデザイナー役の P1 入り）：カード（色の上の白い文字）は3件まで・補足1行、残りは詳細で。詳細のシート（白い地）は全件・補足は全部。
     済は薄く（.72）だけ（打ち消し線なし、純正のメモと同じ）。済の丸は白で塗り、チェックはカードの濃い方の色 */
  App.prototype.todoVM = function (kind, x, sheet, pale, more) {
    var light = sheet || pale;   /* 白い地（詳細のシート・決まった相談の薄い灰のカード）の色。件数の切り方は sheet だけで決める */
    var self = this, td = parseTodo(x.note), n = td.items.length;
    if (!n) return { has: false, items: [], rest: td.rest };
    var LIM = sheet ? n : 3, dn = td.items.filter(function (t) { return t.done; }).length, all = dn === n;
    var tone = TOPIC_TONES[hashIdx(x.id || x.title || x.q, TOPIC_TONES.length)][0];
    return {
      has: true, rest: td.rest, head: all ? 'やること 済' : 'やること', count: dn + '/' + n, aria: 'やること ' + n + '件のうち ' + dn + '件済',
      trackStyle: 'width: 64px; height: 4px; border-radius: 2px; overflow: hidden; background: ' + (light ? 'var(--fill)' : 'rgba(255,255,255,.28)'),
      barStyle: 'display: block; height: 100%; border-radius: 2px; transform-origin: left center; transition: transform .3s cubic-bezier(.2,.8,.2,1); transform: scaleX(' + (dn / n).toFixed(3) + '); background: ' + (light ? (all ? 'var(--done)' : 'var(--accent)') : '#FFFFFF'),
      items: td.items.slice(0, LIM).map(function (t) {
        return {
          label: t.label, done: t.done, pressed: t.done ? 'true' : 'false', aria: t.label + '、' + (t.done ? '済' : 'まだ'), hasSub: !!t.sub.length, sub: t.sub.join('\n'),
          labelStyle: 'font-size: var(--t-sub); font-weight: 600; line-height: 1.4; overflow-wrap: anywhere; ' + (t.done ? 'opacity: .72' : ''),
          subStyle: 'font-size: var(--t-foot); line-height: 1.5; opacity: .85; white-space: pre-line; overflow-wrap: anywhere; ' + (sheet ? '' : 'display: -webkit-box; -webkit-line-clamp: 1; -webkit-box-orient: vertical; overflow: hidden'),   /* v145 持ち主「詳細が見えない」：詳細では補足を全部出す（カードは1行） */
          markStyle: 'flex-shrink: 0; width: 22px; height: 22px; margin-top: 1px; border-radius: 50%; box-sizing: border-box; display: flex; align-items: center; justify-content: center; ' +
            (light ? (t.done ? 'background: var(--accent-bg); --tick: var(--on-accent)' : 'border: 2px solid var(--label3)') : (t.done ? 'background: #FFFFFF; --tick: ' + tone : 'border: 2px solid #FFFFFF; background: rgba(255,255,255,.18)')),
          toggle: function () { self.toggleTodo(kind, x.id, t.line, t.label); }
        };
      }),
      hasMore: !sheet && (n > LIM || td.items.some(function (t) { return t.sub.length; })), moreLabel: n > LIM ? 'ほか ' + (n - LIM) + ' 件と、それぞれの詳細を見る' : 'それぞれの詳細を見る', moreGo: more || function () {}   /* v147 持ち主の言葉。補足がカードで1行に切れている時も出す */   /* v144 持ち主「ほか N 件が押せない」：押すと詳細で全件 */
    };
  };
  App.prototype.toggleTodo = function (kind, id, line, label) {
    if (this.stale()) return;
    var D = this.state.data || {}, list = kind === 'decide' ? (D.decisions || []) : (D.topics || []), x = list.filter(function (y) { return y.id === id; })[0];
    if (!x) return;
    var note = toggleTodoLine(x.note, line, label); if (note == null) return;
    var done = parseTodo(note).items.filter(function (t) { return t.line === line; })[0].done;
    var apiOk = DEMO || (D.api || 0) >= 45;
    if (!apiOk && kind === 'decide') { this.showToast('Google側の更新（版45）の後で押せます', null); return; }   /* 古い GAS では相談全体を送るしかなく、相手の直しを古い文で上書きしてしまう */
    var revert = this.snapshot();
    this.mutate(function (d) { (kind === 'decide' ? d.decisions : d.topics).forEach(function (y) { if (y.id === id) y.note = note; }); });
    /* その1行だけを GAS がシートの今の文の上で書き換える（相手が別の行を押していても消えない。問い・答えには触らない）。
       押した丸がその場で変わるので、トーストは出さない（失敗した時だけ send が知らせる） */
    if (apiOk) this.send('toggleTodo', { kind: kind, id: id, line: line, label: label, done: done }, revert);
    else this.send('saveTopic', { topic: { id: x.id, title: x.title, url: x.url || '', note: note, high: !!x.high } }, revert);
  };
  App.prototype.saveTopic = function () {
    var e = this.state.editor, title = (e.title || '').trim(), url = (e.url || '').trim();
    if (url && !/^https?:\/\//.test(url)) url = 'https://' + url;
    if (/^http:\/\//.test(url)) url = url.replace(/^http:/, 'https:');
    if (!title) { this.showToast('見出しを入力してください', null); return; }
    if (url && !/^https:\/\/\S+$/.test(url)) { this.showToast('リンクは https:// から始まるものを入れてください', null); return; }
    var t = { id: e.id, title: title, url: url, note: (e.note || '').trim(), high: !!e.high };
    if (e.isNew && e.toArchive) {   /* リンク集に直接入れる */
      t.show = false;
      var rv0 = this.snapshot(), now0 = new Date();
      this.mutate(function (d) { d.topicsArchived = [Object.assign({ date: (now0.getMonth() + 1) + '/' + now0.getDate() }, t)].concat(d.topicsArchived || []); });
      this.setState({ editor: null, linksOpen: true });
      this.send('saveTopic', { topic: t }, rv0);
      this.showToast('アーカイブに「' + title + '」を入れました', null);
      return;
    }
    var revert = this.snapshot();
    this.mutate(function (d) {
      var now = new Date(), list = (d.topics || []).filter(function (x) { return x.id !== t.id; });
      d.topics = e.isNew ? [Object.assign({ date: (now.getMonth() + 1) + '/' + now.getDate() }, t)].concat(list) : (d.topics || []).map(function (x) { return x.id === t.id ? Object.assign({}, x, t) : x; });
    });
    this.setState({ editor: null });
    this.send('saveTopic', { topic: t }, revert);
    this.showToast(e.isNew ? '話題に「' + title + '」を足しました' : '話題を直しました', null);
  };
  /* リンク集（アーカイブ）へしまう・話題に戻す。消さずに残しておき、いつでも見られる */
  App.prototype.archiveTopic = function (t, toArchive) {
    if (this.stale()) return;
    var nt = { id: t.id, title: t.title, url: t.url || '', note: t.note || '', show: !toArchive };
    var revert = this.snapshot();
    this.mutate(function (d) {
      var x = (d.topics || []).concat(d.topicsArchived || []).filter(function (y) { return y.id === t.id; })[0] || t;
      d.topics = (d.topics || []).filter(function (y) { return y.id !== t.id; });
      d.topicsArchived = (d.topicsArchived || []).filter(function (y) { return y.id !== t.id; });
      if (toArchive) d.topicsArchived = [Object.assign({}, x, { high: false })].concat(d.topicsArchived); else d.topics = [x].concat(d.topics);
    });
    this.setState({ editor: null });
    this.send('saveTopic', { topic: nt }, revert);
    var self = this;
    this.showToast(toArchive ? '「' + t.title + '」をアーカイブに入れました' : '「' + t.title + '」を話題に戻しました', function () { self.archiveTopic(t, !toArchive); self.setState({ toast: null }); });
  };
  /* 話題の優先度：高くすると色が変わって一番前に来る */
  App.prototype.toggleTopicHigh = function (t) {
    if (this.stale()) return;
    var on = !t.high, nt = { id: t.id, title: t.title, url: t.url || '', note: t.note || '', high: on };
    var revert = this.snapshot();
    this.mutate(function (d) { (d.topics || []).forEach(function (x) { if (x.id === t.id) x.high = on; }); });
    this.send('saveTopic', { topic: nt }, revert);
    setTimeout(function () { var el = document.querySelector('section[aria-labelledby="sec-topics"] .strip'); if (el && el.scrollTo) el.scrollTo({ left: 0, behavior: 'smooth' }); }, 60);
    this.showToast(on ? '「' + t.title + '」を優先度高にしました' : '「' + t.title + '」の優先度を戻しました', null);
  };
  App.prototype.deleteTopic = function () {
    var e = this.state.editor, revert = this.snapshot();
    this.mutate(function (d) { d.topics = (d.topics || []).filter(function (x) { return x.id !== e.id; }); });
    this.setState({ editor: null });
    this.send('deleteTopic', { id: e.id }, revert);
    var self2 = this;
    this.showToast('話題から消しました', function () {
      var t = { id: e.id, title: e.title, url: e.url, note: e.note };
      self2.mutate(function (d) { d.topics = [t].concat(d.topics || []); });
      self2.send('saveTopic', { topic: t });
      self2.setState({ toast: null });
    });
  };

  /* ---------- ふたりで決めること ---------- */
  App.prototype.openDecision = function (x) {
    this.setState({ editor: { kind: 'decide', isNew: !x, type: x ? (x.type || 'choose') : (this.decTypesOk() ? '' : 'choose'), id: x ? x.id : uid('q'), q: x ? x.q : '', options: x ? x.options.join('\n') : '', due: x ? x.due : '', note: x ? x.note : '', files: x ? (x.files || []).slice() : [], files0: x ? (x.files || []).map(function (f) { return f.id; }) : [] } });
  };
  App.prototype.saveDecision = function () {
    var e = this.state.editor, q = (e.q || '').trim();
    if (!q) { this.showToast('相談したいことを入力してください', null); return; }
    if (e.uploading) {   /* 送信は先に通す：画面を閉じて下に「送っています」を出し、添付が終わったら自動で保存する */
      this.setState({ editor: Object.assign({}, e, { hidden: true, saveAfter: true }), upMsg: '添付を送っています…（終わると相談を保存します）' }); return;
    }
    var opts = String(e.options || '').split(/\n/).map(function (x) { return x.trim(); }).filter(String).slice(0, 6);
    var isW = e.type === 'write'; if (isW) opts = [];
    var item = { id: e.id, q: q, type: isW ? 'write' : 'choose', options: opts, due: e.due || '', note: (e.note || '').trim().slice(0, this.decNoteMax()), files: (e.files || []).slice(0, this.attachMax()).map(function (f) { return { id: f.id, t: f.t, n: f.n || '' }; }), files0: (e.files0 || []).slice() };
    var cleared = false, senderC = ((this.state.data || {}).api >= 31) ? (this.names()[0] === this.meWho() ? '1' : '2') : '';   /* GAS が古い間は仮置きしない（画面だけ先に決められると出て、断られるのを防ぐ） */
    this.mutate(function (d) {
      var list = d.decisions || [], old = list.filter(function (x) { return x.id === item.id; })[0];
      if (old) {
        if (old.q !== item.q || (!isW && (old.options || []).join('\n') !== opts.join('\n'))) {
          if (old.a1 || old.a2 || old.state === '決まった') cleared = true;
          old.a1 = ''; old.a2 = ''; old.n1 = ''; old.n2 = ''; old.state = '相談中'; old.decided = '';
        }
        Object.assign(old, item);
      } else list.push(Object.assign({ state: '相談中', a1: '', a2: '', n1: '', n2: '', decided: '', c: senderC, created: ymd(new Date()) }, item));   /* 足した直後も左（新しい順）に出す */
      d.decisions = list;
    });
    this.setState({ editor: null });
    this.send('saveDecision', { item: item }, this.snapshot());
    this.showToast(e.isNew ? '相談を足しました' : (cleared ? '相談を直しました。問いか選択肢が変わったので、2人とも答えをもう一度お願いします' : '相談を直しました'), null);
  };
  App.prototype.deleteDecision = function () {
    var e = this.state.editor;
    this.setState({ editor: null });
    this.deleteDecisionById(e.id);
  };
  App.prototype.deleteDecisionById = function (id) {
    var revert = this.snapshot();
    this.mutate(function (d) { d.decisions = (d.decisions || []).filter(function (x) { return x.id !== id; }); });
    this.send('deleteDecision', { id: id }, revert);
    this.showToast('相談を消しました', null);
  };
  /* 相談の添付（画像・PDF）。置き場は写真のスライドとは別。一覧には id・種類・名前だけ入り、中身は見る時に取って端末に保存する（ログアウトで消える） */
  var BLANK_IMG = 'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22/%3E';
  function b64ToBlob(b64, type) { var bin = atob(b64), a = new Uint8Array(bin.length); for (var i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i); return new Blob([a], { type: type }); }
  App.prototype.attachMax = function () { return !DEMO && Number((this.state.data || {}).api || 0) < 21 ? 3 : 10; };   /* GAS 20 までは3つ、21 から10 */
  App.prototype.decNoteMax = function () { return DEMO || Number((this.state.data || {}).api || 0) >= 23 ? 2000 : 300; };   /* 相談の説明の長さは GAS 23 から 2000字 */
  App.prototype.attachOk = function () { return DEMO || Number((this.state.data || {}).api || 0) >= 20; };   /* 添付は GAS 20 から */
  App.prototype.attachSrc = function (f) {
    var m = this.attachUrls || (this.attachUrls = {});
    if (m[f.id] !== undefined) return m[f.id];
    m[f.id] = '';
    this.loadAttach(f);
    return '';
  };
  App.prototype.loadAttach = function (f, done) {
    var self = this, m = this.attachUrls || (this.attachUrls = {}), key = location.origin + '/__attach/' + f.id;
    var cacheP = (window.caches && window.isSecureContext) ? caches.open('wagaya-photos').catch(function () { return null; }) : Promise.resolve(null);
    cacheP.then(function (cache) {
      return (cache ? cache.match(key).catch(function () { return null; }) : Promise.resolve(null)).then(function (hit) {
        if (hit) return hit.blob();
        if (DEMO || self.state.needLogin) throw new Error('no');
        return api('attachData', { id: f.id }).then(function (res) {
          if (!res || !res.ok) throw new Error('fail');
          var blob = b64ToBlob(res.data, res.type);
          if (cache) cache.put(key, new Response(blob, { headers: { 'Content-Type': res.type } })).catch(function () {});
          return blob;
        });
      });
    }).then(function (blob) {
      m[f.id] = URL.createObjectURL(blob);
      self.setState({ attachTick: Date.now() });
      if (done) done(m[f.id]);
    }, function () { delete m[f.id]; if (done) self.showToast('添付を読み込めませんでした。少し待ってからもう一度お願いします', null); });
  };
  App.prototype.openAttach = function (f) {
    var self = this, m = this.attachUrls || (this.attachUrls = {}), pdf = f.t === 'p';
    USAGE.add('act:attach_open');
    var show = function (src) { self.setState({ viewer: { src: src, name: f.n || (pdf ? 'PDF' : '画像'), pdf: pdf } }); };
    if (m[f.id]) { show(m[f.id]); return; }
    this.showToast('読み込んでいます', null);
    this.loadAttach(f, show);
  };
  App.prototype.pickAttach = function () { var el = document.getElementById('attach-pick'); if (el) el.click(); };
  App.prototype.uploadAttach = function (e) {
    var self = this, ed0 = this.state.editor, max = this.attachMax(), left = ed0 ? max - (ed0.files || []).length : 0;
    var picked = Array.prototype.slice.call((e && e.target && e.target.files) || []), files = picked.slice(0, Math.max(0, left));
    if (e && e.target) e.target.value = '';
    if (picked.length > files.length) this.showToast('添付は' + max + 'つまでです。先の' + files.length + '件だけ送ります', null);
    if (!ed0 || !files.length) return;
    USAGE.add('act:attach_add');
    var eid = ed0.id, ng = 0, big = 0, m = this.attachUrls || (this.attachUrls = {});
    var setEd = function (fn) { var cur = self.state.editor; if (cur && cur.id === eid) self.setState({ editor: fn(cur) }); };
    setEd(function (c) { return Object.assign({}, c, { uploading: true }); });
    var step = function (i) {
      if (i >= files.length) {
        setEd(function (c) { return Object.assign({}, c, { uploading: false }); });
        var cur = self.state.editor;
        if (cur && cur.id === eid && cur.saveAfter) { self.setState({ upMsg: null }); self.saveDecision(); }
        if (ng || big) self.showToast((big ? big + '件は大きすぎます（PDFは5MBまで）' : '') + (big && ng ? '。' : '') + (ng ? ng + '件は送れませんでした' : ''), null);
        return;
      }
      var cur0 = self.state.editor; if (cur0 && cur0.id === eid && cur0.saveAfter) self.setState({ upMsg: '添付を送っています ' + (i + 1) + ' / ' + files.length });
      var f = files[i], pdf = f.type === 'application/pdf' || (!f.type && /\.pdf$/i.test(f.name || ''));
      if (!pdf && !/^image\//.test(f.type || '')) { ng++; step(i + 1); return; }
      if (pdf && f.size > 5 * 1048576) { big++; step(i + 1); return; }
      var prep = pdf ? readBase64(f).then(function (d) { return { mime: 'application/pdf', data: d }; }) : shrinkImage(f).then(function (d) { return { mime: 'image/jpeg', data: d }; });
      prep.then(function (x) {
        return api('addAttachment', x).then(function (res) {
          if (!res || !res.ok || !res.id) throw res || new Error('fail');
          m[res.id] = pdf ? URL.createObjectURL(f) : URL.createObjectURL(b64ToBlob(x.data, 'image/jpeg'));
          var nf = { id: res.id, t: pdf ? 'p' : 'i', n: pdf ? String(f.name || 'PDF').slice(0, 40) : '' };
          setEd(function (c) { return Object.assign({}, c, { files: (c.files || []).concat([nf]).slice(0, max) }); });
        });
      }).then(null, function (err) { if (err && err.code === 'too_big') big++; else ng++; }).then(function () { step(i + 1); });
    };
    step(0);
  };
  App.prototype.removeAttach = function (f) {
    var cur = this.state.editor;
    if (cur) this.setState({ editor: Object.assign({}, cur, { files: (cur.files || []).filter(function (x) { return x.id !== f.id; }) }) });
  };
  /* 画面に出す形。画像は小さな四角、PDFは名前つきの札。タップで拡大／開く */
  App.prototype.attachVM = function (files) {
    var self = this;
    return (files || []).map(function (f) {
      var img = f.t === 'i', src = img ? self.attachSrc(f) : '';
      return { id: f.id, isImg: img, isPdf: !img, src: src || BLANK_IMG, name: f.n || (img ? '画像' : 'PDF'), label: (img ? '画像を開く' : 'PDFを開く') + (f.n ? '：' + f.n : ''),
        open: function () { self.openAttach(f); }, remove: function () { self.removeAttach(f); },
        style: 'flex-shrink: 0; box-sizing: border-box; height: 72px; padding: 0; border: 1px solid var(--sep); border-radius: 12px; overflow: hidden; background: var(--card); color: var(--label); cursor: pointer; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 2px; ' + (img ? 'width: 72px' : 'min-width: 72px; max-width: 150px; padding: 0 12px') };
    });
  };
  /* 決められるか：送った側（x.c＝'1'か'2'）は答えなくてよい。相手の答えがあれば決まりにできる（送った側が答えていて食い違う時は決めない）。送った側が分からない古い相談は、2人の答えがそろった時だけ（v103） */
  App.prototype.decideAns = function (x) {
    var a1 = x.a1 || '', a2 = x.a2 || '', c = x.c;
    if (x.type === 'write') return !c ? (a1 && a2 ? 'ok' : '') : ((c === '1' ? a2 : a1) ? 'ok' : '');
    if (!c) return a1 && a1 === a2 && a1 !== '話したい' ? a1 : '';
    var other = c === '1' ? a2 : a1, mine = c === '1' ? a1 : a2;
    return other && other !== '話したい' && (!mine || mine === other) ? other : '';
  };
  App.prototype.answer = function (x, opt) {
    var me1 = this.names()[0] === this.meWho(), key = me1 ? 'a1' : 'a2', nk = me1 ? 'n1' : 'n2';
    var val = x[key] === opt ? '' : opt;
    this.mutate(function (d) { (d.decisions || []).forEach(function (y) { if (y.id === x.id) { y[key] = val; if (!val) y[nk] = ''; } }); });
    this.send('answerDecision', { id: x.id, answer: val }, this.snapshot());
  };
  /* 選ぶ：ひとこと（任意）を答えに添える。書いて答える：自分の文章を送る（空で送ると消える） */
  App.prototype.answerText = function (x, text, asNote) {
    var me1 = this.names()[0] === this.meWho(), key = me1 ? 'a1' : 'a2', nk = me1 ? 'n1' : 'n2', self = this;
    var t = String(text || '').trim().slice(0, asNote ? 200 : 1000);
    if (asNote) {
      if (!x[key]) { this.showToast('先に選択肢を選んでください', null); return; }
      this.mutate(function (d) { (d.decisions || []).forEach(function (y) { if (y.id === x.id) y[nk] = t; }); });
      this.send('answerDecision', { id: x.id, answer: x[key], note: t }, this.snapshot());
    } else {
      if (!t) { this.showToast('書いてから送ってください', null); return; }
      this.mutate(function (d) { (d.decisions || []).forEach(function (y) { if (y.id === x.id) y[key] = t; }); });
      this.send('answerDecision', { id: x.id, answer: t }, this.snapshot());
    }
    var m = Object.assign({}, this.state.decDraft || {}); delete m[(asNote ? 'n:' : 'w:') + x.id]; this.setState({ decDraft: m });
    this.showToast(asNote ? 'ひとことを送りました' : '送りました', null);
  };
  /* 口頭で決まった（v109・GAS 33）：相手の答えが無くても、決まったことを一言書いて決まりにできる。印が付き、相手に通知が行く。「相談に戻す」で戻せる */
  App.prototype.verbalOk = function () { return DEMO || Number((this.state.data || {}).api || 0) >= 33; };
  App.prototype.viaLabel = function (x) {
    var v = x && x.via; if (!v || x.state !== '決まった') return '';
    var m = String(v.date || '').match(/^\d+-(\d+)-(\d+)$/);
    return '口頭で決めた' + (m ? '（' + Number(m[1]) + '/' + Number(m[2]) + (v.by ? '・' + v.by : '') + '）' : '');
  };
  App.prototype.openVerbal = function (x) { this.setState({ editor: { kind: 'verbal', isNew: false, id: x.id, q: x.q, note: '' } }); };
  App.prototype.saveVerbal = function () {
    var E = this.state.editor; if (!E) return;
    var dt = String(E.note || '').replace(/\s+/g, ' ').trim().slice(0, 200), self = this, id = E.id;
    if (!dt) { this.showToast('決まったことを一言書いてください', null); return; }
    var me = this.meWho(), today = (this.state.data || {}).today || ymd(new Date()), revert = this.snapshot();
    this.setState({ editor: null });
    this.mutate(function (d) { (d.decisions || []).forEach(function (y) { if (y.id === id) { y.state = '決まった'; y.decided = dt; y.via = { how: '口頭', date: today, by: me }; } }); });
    this.send('decide', { id: id, verbal: true, decided: dt }, revert);
    this.showToast('口頭で決まりにしました（相手に知らせました）', function () { var dx = ((self.state.data || {}).decisions || []).filter(function (y) { return y.id === id; })[0]; if (dx) self.decideNow(dx, true); self.setState({ toast: null }); });
  };
  App.prototype.decideNow = function (x, reopen, text) {
    var self = this, w = x.type === 'write', dt = w ? String(text || '').replace(/\s+/g, ' ').trim().slice(0, 200) : (this.decideAns(x) || x.a1);
    if (!reopen && w && !dt) { this.showToast('決まったことを一言書いてください', null); return; }
    this.mutate(function (d) { (d.decisions || []).forEach(function (y) { if (y.id === x.id) { y.state = reopen ? '相談中' : '決まった'; y.decided = reopen ? '' : dt; y.via = null; } }); });
    this.send('decide', { id: x.id, reopen: !!reopen, decided: reopen ? '' : dt }, this.snapshot());
    if (!reopen && w) { var m = Object.assign({}, this.state.decDraft || {}); delete m['d:' + x.id]; this.setState({ decDraft: m }); }
    this.showToast(reopen ? '相談に戻しました' : '「' + dt + '」で決まりにしました', reopen ? null : function () { self.decideNow(x, true); self.setState({ toast: null }); });
  };

  /* ---------- 期限があるもの ---------- */
  /* ---------- 家にあるか（在庫。API 42）：数は持たず、ない・そろそろ・ある の3つ ---------- */
  var STOCK_STATES = ['ない', 'そろそろ', 'ある'];
  App.prototype.setStock = function (x, state) {
    if (x.state === state || this.stale()) return;
    var self = this, revert = this.snapshot(), was = x.state;
    this.mutate(function (d) { (d.stock || []).forEach(function (k) { if (k.id === x.id) { k.state = state; k.at = ymd(new Date()); k.by = self.meWho(); } }); });
    if (state === 'ない' && was !== 'ない') this.afterWrites = true;   /* 買い物リストに足されることがあるので、書いた後に読み直す */
    var undo = function () { self.setStock(Object.assign({}, x, { state: state }), was); self.setState({ toast: null }); };
    var p = this.send('setStock', { id: x.id, state: state }, revert);
    if (state !== 'ない' || was === 'ない') { this.showToast(x.name + 'を「' + state + '」にしました', undo); return; }
    p.then(function (r) { if (!r) return; self.showToast(r.added && r.added.length ? x.name + 'を買い物リストに足しました' : x.name + 'を「ない」にしました（買い物リストにはもうあります）', undo); });
  };
  App.prototype.openStock = function (x) {
    this.setState({ editor: { kind: 'stock', isNew: !x, id: x ? x.id : uid('k'), name: x ? x.name : '', cat: x ? x.cat : '', note: x ? x.note : '', state: x ? x.state : 'ある' } });
  };
  App.prototype.saveStock = function () {
    var e = this.state.editor, name = (e.name || '').replace(/\s+/g, ' ').trim(), D = this.state.data || {};
    if (!name) { this.showToast('品名を入力してください', null); return; }
    if ((D.stock || []).some(function (k) { return k.id !== e.id && k.name.replace(/\s/g, '') === name.replace(/\s/g, ''); })) { this.showToast(name + 'はもうあります', null); return; }
    var self = this, revert = this.snapshot(), item = { id: e.id, name: name, cat: e.cat || '', note: (e.note || '').trim() };
    if (e.isNew) item.state = e.state || 'ある';
    this.mutate(function (d) {
      var list = d.stock = d.stock || [], old = list.filter(function (k) { return k.id === e.id; })[0];
      if (old) Object.assign(old, item); else list.push(Object.assign({ at: ymd(new Date()), by: self.meWho() }, item));
    });
    if (item.state === 'ない') this.afterWrites = true;
    this.setState({ editor: null });
    this.send('saveStock', { item: item }, revert);
    this.showToast(e.isNew ? name + 'を足しました' : name + 'を直しました', null);
  };
  App.prototype.deleteStock = function () {
    var e = this.state.editor, revert = this.snapshot();
    this.mutate(function (d) { d.stock = (d.stock || []).filter(function (k) { return k.id !== e.id; }); });
    this.setState({ editor: null });
    this.send('deleteStock', { id: e.id }, revert);
    this.showToast((e.name || '') + 'を消しました', null);
  };

  /* ---------- たまの家事（API 42）：目安は期限ではない。過ぎた・近い物を先に、先の物は畳む ---------- */
  var CHORE_EVERY = ['2週', '1か月', '2か月', '3か月', '半年', '1年'];
  function everyDaysOf(t) {   /* GAS の everyDays と同じ読み方 */
    t = String(t || '').replace(/[０-９]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xFEE0); });
    if (/半年/.test(t)) return 182;
    var m = t.match(/(\d+(?:\.\d+)?)\s*(日|週|か月|ヶ月|カ月|ケ月|ヵ月|月|年)?/);
    if (!m) return /毎年|年/.test(t) ? 365 : /毎月|月/.test(t) ? 30 : /毎週|週/.test(t) ? 7 : 30;
    var n = Number(m[1]), u = m[2] || '日', d = u === '日' ? n : u === '週' ? n * 7 : u === '年' ? n * 365 : n * 30;
    return Math.max(1, Math.min(1100, Math.round(d)));
  }
  function choreDue(c, today) {
    if (!c.last) { c.next = ''; c.left = null; return c; }
    var t0 = parseYmd(c.last); t0.setDate(t0.getDate() + (c.every || 30));
    c.next = ymd(t0); c.left = Math.round((t0 - parseYmd(today)) / 864e5); return c;
  }
  App.prototype.doneChore = function (x) {
    if (this.stale()) return;
    var self = this, revert = this.snapshot(), today = ymd(new Date());
    this.mutate(function (d) { (d.chores || []).forEach(function (c) { if (c.id === x.id) { c.last = today; c.lastBy = self.meWho(); choreDue(c, today); } }); });
    this.send('doneChore', { id: x.id, date: today }, revert);
    var undo = function () {   /* 前の「最後」に戻す */
      self.mutate(function (d) { (d.chores || []).forEach(function (c) { if (c.id === x.id) { c.last = x.last; c.lastBy = x.lastBy; choreDue(c, today); } }); });
      self.send('saveChore', { item: { id: x.id, task: x.task, every: x.everyLabel, who: x.who || '', note: x.note || '', last: x.last || '' } });
      self.setState({ toast: null });
    };
    this.showToast('「' + x.task + '」を今日やったにしました', undo);
  };
  App.prototype.openChore = function (x) {
    this.setState({ editor: { kind: 'chore', isNew: !x, id: x ? x.id : uid('c'), task: x ? x.task : '', every: x ? x.everyLabel : '1か月', who: x ? x.who : '', note: x ? x.note : '', last: x ? x.last : '' } });
  };
  App.prototype.saveChore = function () {
    var e = this.state.editor, task = (e.task || '').trim();
    if (!task) { this.showToast('やることを入力してください', null); return; }
    var revert = this.snapshot(), today = ymd(new Date()), every = (e.every || '1か月').trim();
    var item = { id: e.id, task: task, every: every, who: e.who || '', note: (e.note || '').trim(), last: e.last || '' };
    this.mutate(function (d) {
      var list = d.chores = d.chores || [], old = list.filter(function (c) { return c.id === e.id; })[0], o = old || { id: e.id, lastBy: '' };
      Object.assign(o, { task: task, everyLabel: every, every: everyDaysOf(every), who: item.who, note: item.note, last: item.last });
      choreDue(o, today); if (!old) list.push(o);
    });
    this.setState({ editor: null });
    this.send('saveChore', { item: item }, revert);
    this.showToast(e.isNew ? '「' + task + '」を足しました' : '「' + task + '」を直しました', null);
  };
  App.prototype.deleteChore = function () {
    var e = this.state.editor, revert = this.snapshot();
    this.mutate(function (d) { d.chores = (d.chores || []).filter(function (c) { return c.id !== e.id; }); });
    this.setState({ editor: null });
    this.send('deleteChore', { id: e.id }, revert);
    this.showToast('「' + (e.task || '') + '」を消しました', null);
  };

  App.prototype.openDeadline = function (x) {
    var D = this.state.data || {};
    this.setState({ editor: { kind: 'deadline', isNew: !x, id: x ? x.id : uid('k'), what: x ? x.what : '', due: x ? x.due : (D.today || ymd(new Date())), who: x ? x.who : this.meWho(), url: x ? x.url : '', note: x ? x.note : '' } });
  };
  App.prototype.saveDeadline = function () {
    var e = this.state.editor, what = (e.what || '').trim();
    if (!what) { this.showToast('内容を入力してください', null); return; }
    var url = (e.url || '').trim(); if (url && !/^https?:\/\//.test(url)) url = 'https://' + url; url = url.replace(/^http:/, 'https:');
    var item = { id: e.id, what: what, due: e.due || '', who: e.who, url: url, note: (e.note || '').trim() };
    this.mutate(function (d) {
      var list = d.deadlines || [], old = list.filter(function (x) { return x.id === item.id; })[0];
      if (old) Object.assign(old, item); else list.push(Object.assign({ done: false }, item));
      d.deadlines = list;
    });
    this.setState({ editor: null });
    this.send('saveDeadline', { item: item }, this.snapshot());
    this.showToast(e.isNew ? '期限を足しました' : '期限を直しました', null);
  };
  App.prototype.deleteDeadline = function () {
    var e = this.state.editor;
    this.mutate(function (d) { d.deadlines = (d.deadlines || []).filter(function (x) { return x.id !== e.id; }); });
    this.setState({ editor: null });
    this.send('deleteDeadline', { id: e.id }, this.snapshot());
    this.showToast('期限を消しました', null);
  };
  App.prototype.toggleDeadline = function (x) {
    var self = this, v = !x.done;
    this.mutate(function (d) { (d.deadlines || []).forEach(function (y) { if (y.id === x.id) y.done = v; }); });
    this.send('doneDeadline', { id: x.id, done: v }, this.snapshot());
    this.showToast(v ? '「' + x.what + '」を済にしました' : '「' + x.what + '」を戻しました', function () { self.toggleDeadline(Object.assign({}, x, { done: v })); self.setState({ toast: null }); });
  };

  /* ---------- これから（ライフイベント。2人とも） ---------- */
  App.prototype.openLife = function (x, kind, parent) {
    var D = this.state.data || {}, t = new Date(), nm = ymd(new Date(t.getFullYear(), t.getMonth() + 1, 1)).slice(0, 7);
    kind = x ? x.kind : (kind || 'イベント');
    this.setState({ editor: { kind: 'life', lkind: kind, isNew: !x, id: x ? x.id : uid('lf'), what: x ? x.what : '', ym: x ? x.ym : (parent ? (parent.ym > ymd(t).slice(0, 7) ? ymd(t).slice(0, 7) : parent.ym) : nm),
      who: x ? x.who : (kind === '準備' ? this.meWho() : ''), note: x ? x.note : '', from: x ? x.from : '', parent: x ? x.parent : (parent ? parent.id : ''), parentWhat: parent ? parent.what : (x && x.parent ? ((D.lifeEvents || []).filter(function (y) { return y.id === x.parent; })[0] || {}).what || '' : '') } });
  };
  App.prototype.saveLife = function () {
    var e = this.state.editor, what = (e.what || '').trim(), ym = String(e.ym || '').slice(0, 7);
    if (!what) { this.showToast('内容を入力してください', null); return; }
    if (!/^\d{4}-\d{2}$/.test(ym)) { this.showToast('年月を選んでください', null); return; }
    var item = { id: e.id, kind: e.lkind, parent: e.lkind === '準備' ? e.parent : '', ym: ym, what: what, who: e.lkind === '準備' ? (e.who || '') : '', note: (e.note || '').trim(), from: (e.from || '').trim() };
    this.mutate(function (d) {
      var list = d.lifeEvents || [], old = list.filter(function (x) { return x.id === item.id; })[0];
      if (old) Object.assign(old, item); else list.push(Object.assign({ done: false, sure: '', src: '', cat: '', by: '' }, item));
      d.lifeEvents = list;
    });
    this.setState({ editor: null });
    this.send('saveLife', { item: item }, this.snapshot());
    this.showToast(e.isNew ? (e.lkind === '準備' ? '準備を足しました' : 'イベントを足しました') : '直しました', null);
  };
  App.prototype.deleteLife = function () {
    var e = this.state.editor, kids = ((this.state.data || {}).lifeEvents || []).filter(function (x) { return x.parent === e.id; });
    if (kids.length) { this.showToast('準備が' + kids.length + '件あるので消せません。先に準備を消してください', null); return; }
    this.mutate(function (d) { d.lifeEvents = (d.lifeEvents || []).filter(function (x) { return x.id !== e.id; }); });
    this.setState({ editor: null });
    this.send('deleteLife', { id: e.id }, this.snapshot());
    this.showToast('消しました', null);
  };
  App.prototype.toggleLife = function (x) {
    var self = this, v = !x.done;
    this.mutate(function (d) { (d.lifeEvents || []).forEach(function (y) { if (y.id === x.id) y.done = v; }); });
    this.send('doneLife', { id: x.id, done: v }, this.snapshot());
    this.showToast(v ? '「' + x.what + '」を済にしました' : '「' + x.what + '」を戻しました', function () { self.toggleLife(Object.assign({}, x, { done: v })); self.setState({ toast: null }); });
  };

  /* ---------- 今週末（お出かけ） ---------- */
  App.prototype.openOuting = function (x) {
    this.setState({ editor: { kind: 'outing', isNew: !x, id: x ? x.id : uid('o'), name: x ? x.name : '', okind: x ? x.kind : '公園', date: x ? x.date : '', place: x ? x.place : '', url: x ? x.url : '', note: x ? x.note : '' } });
  };
  App.prototype.saveOuting = function () {
    var e = this.state.editor, name = (e.name || '').trim();
    if (!name) { this.showToast('行き先を入力してください', null); return; }
    var url = (e.url || '').trim(); if (url && !/^https?:\/\//.test(url)) url = 'https://' + url; url = url.replace(/^http:/, 'https:');
    var item = { id: e.id, name: name, kind: e.okind || '', date: e.date || '', place: (e.place || '').trim(), url: url, note: (e.note || '').trim() };
    this.mutate(function (d) {
      var list = d.outings || [], old = list.filter(function (x) { return x.id === item.id; })[0];
      if (old) Object.assign(old, item); else list.push(Object.assign({ like1: false, like2: false, state: '候補', go: '' }, item));
      d.outings = list;
    });
    this.setState({ editor: null });
    this.send('saveOuting', { item: item }, this.snapshot());
    this.showToast(e.isNew ? '候補に「' + name + '」を足しました' : '候補を直しました', null);
  };
  App.prototype.deleteOuting = function () {
    var e = this.state.editor;
    this.mutate(function (d) { d.outings = (d.outings || []).filter(function (x) { return x.id !== e.id; }); });
    this.setState({ editor: null });
    this.send('deleteOuting', { id: e.id }, this.snapshot());
    this.showToast('候補を消しました', null);
  };
  App.prototype.likeOuting = function (x) {
    var key = this.names()[0] === this.meWho() ? 'like1' : 'like2', v = !x[key];
    this.mutate(function (d) { (d.outings || []).forEach(function (y) { if (y.id === x.id) y[key] = v; }); });
    this.send('likeOuting', { id: x.id, like: v }, this.snapshot());
  };
  /* 行った（v149・API 47、持ち主「行ったボタンを付けて、行った所は過去のお出かけで、そこに飛べるように」）：今週末から過去のお出かけの先頭へ移し、
     画面は動かさず、次にリストを開いた時にその行を少し光らせる。元に戻すで今週末の候補に戻す */
  App.prototype.wentOuting = function (x, went) {
    if (this.stale()) return;
    var self = this, revert = this.snapshot(), at = (this.state.data.outings || []).map(function (y) { return y.id; }).indexOf(x.id);
    this.mutate(function (d) {
      if (went) {
        d.outings = (d.outings || []).filter(function (y) { return y.id !== x.id; });
        d.outingsPast = [Object.assign({}, x, { state: '行った' })].concat((d.outingsPast || []).filter(function (y) { return y.id !== x.id; }));
      } else {
        d.outingsPast = (d.outingsPast || []).filter(function (y) { return y.id !== x.id; });
        var keep = x.go && x.go >= (d.today || ''), back = Object.assign({}, x, { state: keep ? '決めた' : '候補', go: keep ? x.go : '', arch: false });
        var list = (d.outings || []).filter(function (y) { return y.id !== x.id; }), pos = x._at != null && x._at >= 0 ? Math.min(x._at, list.length) : list.length;
        list.splice(pos, 0, back); d.outings = list;   /* 元の場所に戻す（押しても並びが動かない、と同じ考え） */
      }
    });
    this.send('wentOuting', { id: x.id, went: !!went }, revert);
    if (!went) this.afterWrites = true;   /* 戻した後はシートから読み直してそろえる（並び・予定） */
    if (went) {
      /* UX：画面は動かさず、リストも開かない（純正のリマインダーと同じ）。次にリストを開いた時だけ、その行を少し光らせる */
      this.setState({ outingFlash: x.id });
      if (this.state.outingsPastOpen) setTimeout(function () { if (self.state.outingFlash === x.id) self.setState({ outingFlash: null }); }, 1200);
      this.showToast('過去のお出かけに移しました', function () { self.wentOuting(Object.assign({}, x, { _at: at }), false); });
    }
  };
  App.prototype.planOuting = function (x, date) {
    var self = this;
    var label = 'おでかけ：' + x.name;
    this.mutate(function (d) {
      (d.outings || []).forEach(function (y) { if (y.id === x.id) { y.state = date ? '決めた' : '候補'; y.go = date || ''; } });
      d.plans = (d.plans || []).filter(function (p) { return p.what !== label; });
      if (date) d.plans.push({ date: date, time: '', what: label, who: '家族' });
    });
    this.send('planOuting', { id: x.id, date: date || '' }, this.snapshot());
    if (date) {
      var dd = parseYmd(date), n0 = new Date(), weekEnd = new Date(n0.getFullYear(), n0.getMonth(), n0.getDate() + 6);
      var other = this.names()[0] === this.meWho() ? x.like2 : x.like1, otherName = this.names()[0] === this.meWho() ? this.names()[1] : this.names()[0];
      this.showToast((dd.getMonth() + 1) + '/' + dd.getDate() + '（' + DOWS[dd.getDay()] + '）に「' + x.name + '」へ。' + (dd > weekEnd ? '先の予定に入れました' : '予定にも入れました') + (other ? '' : '（' + otherName + 'はまだ「行きたい」を押していません）'), null);
    } else this.showToast('「' + x.name + '」に行くのをやめました。予定からも外しました', null);
  };

  /* ---------- 献立の材料を買い物リストへ ---------- */
  /* ---------- 献立（アプリから入れる・直す） ---------- */
  function ingLines(list) { return (list || []).map(function (x) { return x[0] + (x[1] ? ' ' + x[1] : ''); }).join('\n'); }
  function parseIngLines(t) {
    return String(t || '').split(/\n+/).map(function (l) { return l.trim(); }).filter(String).map(function (l) {
      var m = l.match(/^(.+?)\s*[:：]\s*(.*)$/) || l.match(/^(.+?)[\s　]+(\S.*)$/);
      return m ? { name: m[1].trim(), qty: m[2].trim() } : { name: l, qty: '' };
    });
  }
  App.prototype.openMenu = function (date, m) {
    var d = parseYmd(date), lbl = (d.getMonth() + 1) + '/' + d.getDate() + '（' + DOWS[d.getDay()] + '）';
    this.setState({ editor: { kind: 'menu', isNew: !m, id: date, date: date, dateLabel: lbl, dish: m ? m.dish : '', servings: m ? m.servings || '' : '', hotcook: m ? !!m.hotcook : false, note: m ? m.note || '' : '', ings: m ? ingLines(m.ingredients) : '', how: m ? m.how || '' : '' } });
  };
  App.prototype.saveMenu = function () {
    if (this.stale()) return;
    var e = this.state.editor, dish = (e.dish || '').trim();
    if (!dish) { this.showToast('料理の名前を入れてください', null); return; }
    var ings = parseIngLines(e.ings);
    var m = { date: e.date, dish: dish, servings: String(e.servings || '').replace(/[^0-9０-９]/g, '').replace(/[０-９]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 65248); }).slice(0, 2), hotcook: !!e.hotcook, note: (e.note || '').trim(), ingredients: ings, how: (e.how || '').trim() };
    var revert = this.snapshot();
    this.mutate(function (d) {
      var row = { date: m.date, dish: m.dish, servings: m.servings, hotcook: m.hotcook, note: m.note, ingredients: ings.map(function (x) { return [x.name, x.qty]; }), how: m.how, photo: '' };
      var old = (d.menu || []).filter(function (x) { return x.date === m.date; })[0];
      if (old) row.photo = old.photo || '';
      d.menu = (d.menu || []).filter(function (x) { return x.date !== m.date; }).concat([row]);
    });
    this.setState({ editor: null });
    this.send('saveMenu', { menu: m }, revert);
    this.showToast(e.dateLabel + 'の献立を' + (e.isNew ? '入れました' : '直しました'), null);
  };
  App.prototype.deleteMenu = function () {
    if (this.stale()) return;
    var e = this.state.editor, revert = this.snapshot();
    this.mutate(function (d) { d.menu = (d.menu || []).filter(function (x) { return x.date !== e.date; }); });
    this.setState({ editor: null });
    this.send('deleteMenu', { date: e.date }, revert);
    this.showToast(e.dateLabel + 'の献立を消しました', null);
  };
  /* 献立の材料を買い物リストへ：先にシートを開き、材料ごとに行き先（買い物リストの分類／家にある）を選んでから、まとめて送る。
   * すでにリストにある物（まだ買っていない）は「リストにある」で選べない。既定は前回その品を入れた分類、分からなければお店 */
  var AT_HOME = '家にある';
  function shopKey(n) { return String(n || '').replace(/[\s　]/g, '').toLowerCase(); }   /* GAS の normName と同じ */
  App.prototype.shopCatList = function () {
    var D = this.state.data || {}, out = [];
    ((D.shop && D.shop.groups) || []).forEach(function (g) { if (out.indexOf(g.label) < 0) out.push(g.label); });
    (D.shopCats || []).forEach(function (c) { if (c && out.indexOf(c) < 0) out.push(c); });
    if (!out.length) out.push('その他');
    return out.slice(0, 5);
  };
  App.prototype.shopHave = function () {
    var D = this.state.data || {}, chk = D.checked || {}, have = {};
    ((D.shop && D.shop.groups) || []).forEach(function (g) { g.items.forEach(function (x) { if (!chk[x[0]]) have[shopKey(x[1])] = 1; }); });
    return have;
  };
  App.prototype.menuToShop = function (dm) {
    if (this.stale()) return;
    var D = this.state.data || {}, cats = this.shopCatList(), last = D.shopLastCat || {}, have = this.shopHave();
    var shopCat = cats.filter(function (c) { return /店/.test(c); })[0] || cats[0];
    var seen = {};
    var rows = (dm.ingredients || []).filter(function (x) { var k = shopKey(x.name); if (!k || seen[k]) return false; seen[k] = 1; return true; }).map(function (x) {
      var k = shopKey(x.name), prev = last[k];
      return { name: x.name, qty: x.qty || '', onList: !!have[k], cat: prev && cats.indexOf(prev) >= 0 ? prev : shopCat };
    });
    if (!rows.length) return;
    var d = parseYmd(dm.date || ymd(new Date()));
    USAGE.add('act:toShopOpen');
    this.setState({ editor: { kind: 'toShop', isNew: true, dish: dm.dish, dateLabel: (d.getMonth() + 1) + '/' + d.getDate() + '（' + DOWS[d.getDay()] + '）', rows: rows } });
  };
  App.prototype.setToShopCat = function (i, cat) {
    var e = this.state.editor; if (!e || e.kind !== 'toShop') return;
    var rows = e.rows.map(function (r, j) { return j === i ? Object.assign({}, r, { cat: cat }) : r; });
    this.editSet('rows', rows);
  };
  App.prototype.sendToShop = function () {
    if (this.stale()) return;
    var e = this.state.editor, D = this.state.data || {}, week = (D.shop && D.shop.week) || ymd(new Date());
    var have = this.shopHave();   /* シートを開いている間にリストが変わっていても、ここでもう一度確かめる */
    var items = e.rows.filter(function (r) { return !r.onList && r.cat !== AT_HOME && !have[shopKey(r.name)]; })
      .map(function (r) { return { id: uid('s'), name: r.name, qty: r.qty || '', cat: r.cat, week: week }; });
    var homeN = e.rows.filter(function (r) { return !r.onList && r.cat === AT_HOME; }).length;
    this.setState({ editor: null });
    if (!items.length) { this.showToast(homeN ? '送る物はありませんでした（家にある ' + homeN + '品）' : '材料はもう全部リストにあります', null); return; }
    this.mutate(function (d) {
      d.shop = d.shop || { week: week, groups: [] };
      items.forEach(function (x) {
        var g = d.shop.groups.filter(function (y) { return y.label === x.cat; })[0];
        if (!g) { g = { label: x.cat, items: [] }; d.shop.groups.push(g); }
        g.items.push([x.id, x.name, x.qty]);
      });
      d.shopSuggest = (d.shopSuggest || []).filter(function (s) { return !items.some(function (x) { return shopKey(x.name) === shopKey(s.name); }); });
    });
    this.send('addShopMany', { items: items }, this.snapshot());
    var by = {}; items.forEach(function (x) { var k = shortCat(x.cat); by[k] = (by[k] || 0) + 1; });
    this.showToast(e.dish + 'の材料を' + items.length + '品、買い物リストに足しました（' + Object.keys(by).map(function (k) { return k + ' ' + by[k]; }).join('・') + (homeN ? '。家にある ' + homeN + '品は送っていません' : '') + '）', null);
  };
  /* 分類の名前は短く出す（「WEBで頼む（冷凍・重いもの）」→「WEBで頼む」） */
  function shortCat(c) { return String(c || '').replace(/[（(][^）)]*[）)]/g, '').trim() || String(c || ''); }

  /* 写真のスライド */
  App.prototype.media = function () {
    return (this.state.photos || []).filter(function (p) { return p.src || p.vsrc; }).map(function (p) {
      if (p.vsrc) return { type: 'video', src: p.vsrc, poster: p.src || '', dur: 12, pos: p.pos || 'center 30%', id: p.id };
      return { type: 'photo', src: p.src, dur: 5, pos: p.pos || 'center 30%', id: p.id, video: !!p.video, big: !!p.big };
    });
  };
  App.prototype.order = function () {
    var m = this.media();
    if (!m.length) return m;
    var d = new Date();
    var dayNum = Math.floor((new Date(d.getFullYear(), d.getMonth(), d.getDate()) - new Date(d.getFullYear(), 0, 1)) / 86400000);
    var start = dayNum % m.length;
    return m.map(function (_, i) { return m[(start + i) % m.length]; });
  };
  App.prototype.slideDur = function (idx) { var o = this.order(); return o.length ? o[idx % o.length].dur : 5; };
  /* 色コードから、薄い背景色を作る（白に88%寄せる） */
  function tintOf(hex) {
    var m = String(hex || '').match(/^#?([0-9a-f]{6})$/i);
    if (!m) return '#E0EEE7';
    var n = parseInt(m[1], 16), r = n >> 16 & 255, g = n >> 8 & 255, b = n & 255;
    var mix = function (c) { return Math.round(c + (255 - c) * 0.86); };
    return 'rgb(' + mix(r) + ',' + mix(g) + ',' + mix(b) + ')';
  }
  App.prototype.person = function (who) {
    var p = this.people().filter(function (x) { return x.name === who; })[0];
    var d = this.state.data;
    var ink = p ? p.ink : ((d && d.family && d.family.ink) || '#2C6B52');
    if (!/^#[0-9a-f]{6}$/i.test(ink)) ink = p ? (p === this.people()[0] ? '#3046A6' : '#A3355D') : '#2C6B52';
    return { ink: ink, tint: tintOf(ink) };
  };
  App.prototype.badge = function (who) {
    var c = this.person(who);
    return 'flex-shrink: 0; font-size: var(--t-cap); font-weight: 600; color: ' + c.ink + '; color: color-mix(in srgb, ' + c.ink + ' var(--pc-ink), #FFFFFF); background: ' + c.tint + '; background: color-mix(in srgb, ' + c.ink + ' var(--pc-tint), transparent); border-radius: var(--r-chip); padding: 4px 12px; white-space: nowrap';
  };

  /* 人の色：ダークモードでは白に寄せて読みやすくする（--pc-ink・--pc-tint） */
  function inkText(ink) { return 'color-mix(in srgb, ' + ink + ' var(--pc-ink), #FFFFFF)'; }
  function inkTint(ink) { return 'color-mix(in srgb, ' + ink + ' var(--pc-tint), transparent)'; }
  /* 選ぶ札：選んだ物は塗り、ほかは薄い灰色。人の札だけ人の色（ダークでは明るく寄せる） */
  function pill(on, ink) {
    return 'flex-shrink: 0; min-height: 44px; padding: 0 16px; border-radius: var(--r-chip); border: none; font-size: var(--t-sub); font-weight: 600; cursor: pointer; transition: background-color .2s, color .2s; background: ' + (on ? (ink || 'var(--accent-bg)') : 'var(--fill)') + '; color: ' + (on ? '#FFFFFF' : (ink ? 'color-mix(in srgb, ' + ink + ' var(--pc-ink), #FFFFFF)' : 'var(--label)'));
  }
  var SHEET_POS = 'position: fixed; left: 0; right: 0; bottom: 0; width: 100%; max-width: 480px; margin: 0 auto; box-sizing: border-box; ';
  var SHEET_PAD = 'padding: 12px 16px calc(24px + env(safe-area-inset-bottom)); ';
  function backdrop(open) { return 'position: fixed; inset: 0; width: 100%; border: none; padding: 0; background: var(--scrim); z-index: 30; transition: opacity .3s; ' + (open ? 'opacity: 1' : 'opacity: 0; pointer-events: none'); }
  function sheetStyle(open, extra, ease) {
    return SHEET_POS + extra + 'background: var(--card); border-radius: var(--r-sheet) var(--r-sheet) 0 0; box-shadow: 0 -1px 0 var(--sep), 0 120px 0 0 var(--card); ' + SHEET_PAD + 'display: flex; flex-direction: column; gap: 12px; z-index: 40; transition: transform ' + (ease || '.5s var(--ease-sheet)') + '; ' + (open ? 'transform: translateY(0)' : 'transform: translateY(105%); visibility: hidden');
  }

  /* やることのチェック（v143、持ち主「Todoにしたかったのにならない」。docs/talk.md）：相談・話題の説明の「- [ ] 名前」「- [x] 名前」の行を押せるチェック欄にする。
     すぐ下の字下げした行（「  - …」）はその項目の補足。それ以外の文は今まで通り説明に出す。押すと説明の文の [ ]↔[x] だけを書き換えて保存する */
  var TODO_RE = /^\s*[-*]\s*\[( |x|X)\]\s*(.*)$/;
  function parseTodo(note) {
    var lines = String(note || '').replace(/\r/g, '').split('\n'), items = [], rest = [], cur = null;
    lines.forEach(function (ln, i) {
      var m = ln.match(TODO_RE);
      if (m) { cur = { line: i, done: m[1] !== ' ', label: m[2].trim(), sub: [] }; items.push(cur); return; }
      if (cur && /^\s{2,}\S/.test(ln)) { cur.sub.push(ln.trim().replace(/^[-*]\s+/, '')); return; }
      cur = null; rest.push(ln);
    });
    return { items: items, rest: items.length ? rest.join('\n').replace(/\n{3,}/g, '\n\n').trim() : String(note || '') };
  }
  /* やることだけの相談（v148、持ち主「賛成・反対・話したいはいらない。右の Todo と同じ形に」）：選ぶ相談で選択肢が空（既定の賛成・反対）、説明に - [ ] がある物。
     選ぶボタンとひとことを出さず、「あなたの番」の数にも入れない（答える所が無いので） */
  function todoOnly(x) { return x.type !== 'write' && !(x.options || []).length && parseTodo(x.note).items.length > 0; }
  function toggleTodoLine(note, line, label) {
    var lines = String(note || '').replace(/\r/g, '').split('\n'), ln = lines[line] || '', m = ln.match(TODO_RE);
    if (!m || (label != null && m[2].trim() !== label)) return null;   /* 読み直しで行がずれていたら押さない */
    lines[line] = ln.replace(/\[( |x|X)\]/, m[1] === ' ' ? '[x]' : '[ ]');
    return lines.join('\n');
  }
  App.prototype.focusSheet = function () { setTimeout(function () { var b = document.querySelector('.actsheet .pmitem'); if (b) b.focus(); }, 60); };   /* 開いたらシートの最初のボタンへ（読み上げ向け） */
  App.prototype.renderVals = function () {
    if (!this._actL) {   /* 「…」の操作：Esc とスクロールでも閉じる（v152、UX） */
      var selfL = this; this._actL = true;
      var shut = function () { if (selfL.state.photoMenu || selfL.state.decMenuId) selfL.setState({ photoMenu: false, decMenuId: null }); };
      document.addEventListener('keydown', function (e) { if (e.key === 'Escape') shut(); });
      window.addEventListener('scroll', function () { if (Date.now() - (selfL._actAt || 0) > 600) shut(); }, { passive: true });   /* 開いた直後のスクロール（押した所へ寄せる動き）では閉じない */
    }
    var marks = this.state.marks || {};
    var self = this;
    var st = this.state;
    var D = st.data || {};
    var now = new Date(st.now);
    var nowMin = now.getHours() * 60 + now.getMinutes();
    var dows = DOWS;
    var todayIdx = now.getDay();
    /* 献立の7日は「今日が一番左」。選んだ日は「窓の中の位置」なので、日付が変わったら選びを捨てて今日に戻す（夜をまたいで開いたままでも別の日を指さない） */
    var selStale = !!st.dayYmd && st.dayYmd !== ymd(now);
    var selDay = selStale ? null : st.day, selWeek = selStale ? 0 : (st.menuWeek || 0);
    var today0 = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    var menuWeeks = D.menuTo && Math.round((parseYmd(D.menuTo) - today0) / 864e5) >= 13 ? 2 : 1;
    var wkOff = Math.max(0, Math.min(menuWeeks - 1, selWeek));
    var dayIdx = selDay === null ? 0 : selDay;
    var done = D.done || {}, checked = D.checked || {}, notesAll = D.notes || [], diaryAll = (D.diary || []).filter(function (k) { return k.date === ymd(now); });
    var meWho = this.meWho();
    var names = this.names(), ui = this.ui();
    var whoSel = st.who === 'all' || names.indexOf(st.who) >= 0 ? st.who : 'all';

    var whoTabs = [['all', 'みんな']].concat(names.map(function (n) { return [n, n]; })).map(function (t) {
      var on = whoSel === t[0];
      return {
        label: t[1], pressed: on ? 'true' : 'false',
        pick: function () { LS.set('who', t[0]); USAGE.add('tab:' + (t[0] === 'all' ? 'all' : (names.indexOf(t[0]) === 0 ? 'p1' : 'p2'))); self.setState({ who: t[0] }); },
      };
    });

    var tOrd = function (x) { return x.t == null ? 99999 : x.t; };
    /* 小項目（parent あり）は大項目の行の中に並べる。数・つぎの担当・タイムラインは大項目だけで数える */
    var kidsOf = {};
    (D.duties || []).forEach(function (x) { if (x.parent) (kidsOf[x.parent] = kidsOf[x.parent] || []).push(x); });
    /* v105：今日の担当替えを頼んで、まだ返事がない物は、頼んだ相手の名前で出す（「頼み中」）。「むずかしい」の返事（answer=ng）が付けば元の名前に戻る。シートの値は変えない（見せ方だけ） */
    var pendTo = {};
    (D.notes || []).forEach(function (n) { if (n.ask === 'swap' && !n.answer && n.askDate === (D.today || ymd(new Date())) && n.taskId && n.to && n.from) pendTo[n.taskId] = n; });
    var duties = (D.duties || []).filter(function (x) { return !x.parent || !(D.duties || []).some(function (y) { return y.id === x.parent; }); }).map(function (x) { var pn = pendTo[x.id]; return pn && x.who === pn.from ? Object.assign({}, x, { who: pn.to, tent: true, tentFrom: pn.from }) : x; }).sort(function (a, b) { return tOrd(a) - tOrd(b); });
    /* 大項目の済は「小項目が全部済」。行・見出しの数・つぎの担当・タイムラインを同じ決まりで数える */
    done = Object.assign({}, done);
    Object.keys(kidsOf).forEach(function (pid) { var ks = kidsOf[pid]; if (ks.length) { if (ks.every(function (k) { return done[k.id]; })) done[pid] = true; else delete done[pid]; } });
    var tS = ui.timeStart || 360, tE = ui.timeEnd > tS ? ui.timeEnd : 1260;
    function pct(m) { return Math.max(0, Math.min(100, (m - tS) / (tE - tS) * 100)); }
    var mine = duties.filter(function (d) { return whoSel === 'all' || d.who === whoSel || d.who === '家族'; });
    /* 今日キャンセルした担当（チェックの種類「休み」）。今日の流れの下に、線を引いて並べ、「戻す」で戻せる */
    var skDay = D.today || ymd(now), skDow = parseYmd(skDay).getDay();
    var flowSkip = (D.dutiesAll || []).filter(function (x) { return !x.parent && D.skipped && D.skipped[x.id] && (x.date ? x.date === skDay : dayMatch(x.rule, skDow)) && (function (w) { return whoSel === 'all' || w === whoSel || w === '家族'; })((((D.skipKeep || {})[x.id] || [])[0] || x).who); })
      .sort(function (a, b) { return tOrd(a) - tOrd(b); })
      .map(function (x) { return { time: hm(x.t), task: x.task, aria: '「' + x.task + '」を今日もやることに戻す', undo: function () { self.skipToday(x.id, false); } }; });

    var next = null;
    for (var i = 0; i < mine.length; i++) { if (!done[mine[i].id] && mine[i].t != null && mine[i].t >= nowMin) { next = mine[i]; break; } }
    var hero;
    if (next) {
      var diff = Math.max(0, next.t - nowMin);
      var cd = diff <= 0 ? 'いまから' : 'あと' + (diff >= 60 ? Math.floor(diff / 60) + '時間' : '') + (diff % 60 ? (diff % 60) + '分' : '');
      hero = { kicker: 'つぎの担当', time: hm(next.t), countdown: cd, task: next.task, who: next.who, color: this.person(next.who).ink };
    } else {
      var left0 = mine.filter(function (d) { return !done[d.id]; });
      if (!mine.length) hero = { kicker: '今日の担当', time: '—', countdown: '', task: '今日の担当はありません', who: '—', color: this.person('家族').ink };
      else if (left0.length) { var lastL = left0.filter(function (d) { return d.t != null; }).pop() || left0[left0.length - 1];   /* いちばん最近の、終わっていない担当 */
        hero = { kicker: 'まだ終わっていない担当（' + left0.length + '件）', time: hm(lastL.t), countdown: '時間は過ぎています', task: lastL.task, who: lastL.who, color: this.person(lastL.who).ink }; }
      else hero = { kicker: '今日の担当', time: 'おしまい', countdown: 'おつかれさま', task: '今日の担当は全部終わりました', who: whoSel === 'all' ? 'みんな' : whoSel, color: this.person('家族').ink };
    }
    /* つぎの担当：白いカード。人の色は左の細い印と名札だけ */
    hero.bandStyle = 'margin: 4px 16px 0; padding: 16px 16px 12px 20px; border-radius: var(--r-card); background: var(--card); color: var(--label); box-shadow: inset 4px 0 0 ' + hero.color + '; display: flex; flex-direction: column; gap: 8px; animation: heroIn .6s var(--ease) both';
    hero.whoStyle = this.badge(hero.who);
    hero.marks = [tS, 720, 1080, tE].filter(function (m, k, a) { return (k === 0 || k === a.length - 1 || (m > tS + 90 && m < tE - 90)); }).map(function (m, k, a) {
      var p0 = pct(m);
      return { label: hm(m), style: 'position: absolute; top: 0; ' + (k === 0 ? 'left: 0' : (k === a.length - 1 ? 'right: 0' : 'left: ' + p0 + '%; transform: translateX(-50%)')) };
    });
    hero.passedStyle = 'position: absolute; left: 0; top: 13px; height: 2px; width: ' + pct(nowMin) + '%; background: var(--accent); border-radius: 2px';
    hero.nowStyle = 'position: absolute; top: 4px; left: calc(' + pct(nowMin) + '% - 1px); width: 2px; height: 20px; background: var(--accent); border-radius: 2px; animation: breathe 2.4s ease-in-out infinite';
    var timeline = mine.filter(function (d) { return d.t != null; }).map(function (d) {
      var isNext = next && d.id === next.id;
      var size = isNext ? 14 : 8;
      var fill = done[d.id] || d.t < nowMin ? 'var(--accent)' : 'var(--card)';
      return { dotStyle: 'position: absolute; top: ' + (14 - size / 2) + 'px; left: calc(' + pct(d.t) + '% - ' + size / 2 + 'px); width: ' + size + 'px; height: ' + size + 'px; border-radius: 50%; box-sizing: border-box; border: 2px solid ' + (fill === 'var(--card)' ? 'var(--label3)' : 'var(--accent)') + '; background: ' + fill };
    });

    /* 今日の流れの並び（v105）：まだの物を朝から時刻順 → 済んだ物は下。時刻を過ぎていても、まだの物は上に残す（今日を見ている時だけ。同じ組の中は時刻順） */
    var flowSrc = mine;
    if (selDay === null || (wkOff === 0 && selDay === 0)) {
      /* v135：済にした物は0.6秒その場で待ってから下へ動く（UXデザイナー役。リマインダーのように）。待つ間にもう1つ押したら、待ちを延ばして1回にまとめる。
         全部済んだ時（紙吹雪）と、動きを減らす設定の時は待たずに並べ替え、動きも付けない */
      var fPrev = self._fPrev, fHold = self._fHold || (self._fHold = {}), fNew = false, fNow = {};
      var fReduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      var fAll = mine.length > 0 && mine.every(function (d) { return !!done[d.id]; });
      mine.forEach(function (d) {
        var dn = !!done[d.id]; fNow[d.id] = dn;
        if (!dn) delete fHold[d.id];
        else if (fPrev && fPrev[d.id] === false && !fReduce && !fAll) { fHold[d.id] = 1; fNew = true; }
      });
      if (fAll) self._fHold = fHold = {};
      self._fPrev = fNow;
      if (fNew) {
        clearTimeout(self._fT);
        self._fT = setTimeout(function () {
          var go = function () { self._fHold = {}; self._fFade = null; FLIP.arm(); self.setState({ fTick: (self.state.fTick || 0) + 1 }); };
          /* ホームで一覧から外れる時だけ、先に0.15秒で薄くしてから外す（UXデザイナー役 P2。リマインダーのように） */
          if (!self._fTrim) { go(); return; }
          self._fFade = Object.assign({}, self._fHold); self.setState({ fTick: (self.state.fTick || 0) + 1 });
          self._fT = setTimeout(go, 150);
        }, 600);
      }
      var grp = function (d) { return done[d.id] && !fHold[d.id] ? 1 : 0; };
      flowSrc = mine.map(function (d, k) { return { d: d, k: k, g: grp(d) }; }).sort(function (x, y) { return x.g - y.g || x.k - y.k; }).map(function (x) { return x.d; });
    }
    var flow = flowSrc.map(function (d) {
      var kids = kidsOf[d.id] || [];
      var kidsDone = kids.filter(function (k) { return !!done[k.id]; }).length;
      var isDone = kids.length ? kidsDone === kids.length : !!done[d.id];
      var past = d.t != null && d.t < nowMin;
      var c = self.person(d.who);
      /* 今日の流れに出す申し送りは「今日のもの」だけ（今日書いた物と、今日の担当についての頼み）。前の日の物は申し送りの一覧で見る */
      var todayStr = D.today || ymd(now);
      /* ふつうの申し送りは今日書いた物。前の日の物は、昨日のこの担当の時刻より後に書いて、まだ確認していない物だけ
         （夜に書いた明日の朝の分は朝に出す。確認済みの昨日の物＝「雨のためスキップ」などは出さない）。時刻のない担当は今日書いた物だけ */
      var t0d = parseYmd(todayStr).getTime(), since = d.t != null ? t0d - 864e5 + d.t * 60000 : t0d;
      var tnotes = notesAll.filter(function (n) { return n.taskId === d.id && (n.ask === 'swap' ? n.askDate === todayStr : (n.createdAt >= t0d || (!n.read && n.createdAt >= since))); });
      return {
        id: d.id, time: hm(d.t), task: d.task, who: d.who, done: isDone, held: !!(self._fHold && self._fHold[d.id]), once: !!d.once, isNew: !!marks['flow:' + d.id],
        toggle: function () {
          var v = !isDone;
          if (kids.length) {   /* 大項目を押すと小項目も全部 */
            var ids = [d.id].concat(kids.map(function (k) { return k.id; }));
            var before = ids.filter(function (id) { return !!done[id]; });
            self.setDoneMany(ids, v);
            self.showToast(v ? '「' + d.task + '」を小項目もまとめて終わりにしました' : '「' + d.task + '」を小項目もまとめて未完了に戻しました', function () {
              self.setDoneMany(ids, !v); if (before.length && v) self.setDoneMany(before, true); self.setState({ toast: null }); });   /* 全部済にしたのを戻す時は、前から済だった小項目は済のまま */
            return;
          }
          self.setDone(d, v);
          self.showToast(v ? '「' + d.task + '」を終わりにしました' : '「' + d.task + '」を未完了に戻しました', function () { self.setDone(d, !v); self.setState({ toast: null }); });
        },
        hasSubs: kids.length > 0,
        subCount: kids.length ? kidsDone + ' / ' + kids.length : '',
        subs: kids.map(function (k) {
          var kd = !!done[k.id];
          return { id: k.id, task: k.task, done: kd ? 'true' : 'false', isDone: kd,
            toggle: function () {
              var v2 = !kd, after = kids.filter(function (x) { return x.id === k.id ? v2 : !!done[x.id]; }).length === kids.length;
              var ids2 = [k.id]; if (!!done[d.id] !== after) ids2.push(d.id);   /* 全部そろったら大項目も済に、1つ外したら大項目も戻す */
              if (ids2.length > 1) self.setDoneMany(ids2, v2); else self.setDone(k, v2);   /* 大項目が変わる時は、必ず小項目と同じ向き */
            },
            markStyle: 'width: 20px; height: 20px; flex-shrink: 0; border-radius: 6px; box-sizing: border-box; display: flex; align-items: center; justify-content: center; transition: background .15s; border: 2px solid ' + inkText(c.ink) + '; background: ' + (kd ? inkText(c.ink) : 'transparent'),
            taskStyle: 'font-size: var(--t-sub); font-weight: 600; line-height: 1.45; overflow-wrap: anywhere; ' + (kd ? 'color: var(--label2); text-decoration: line-through' : '') };
        }),
        wrapStyle: 'border-radius: var(--r-card); transition: background .3s, opacity ' + (self._fFade && self._fFade[d.id] ? '.15s' : '.3s') + '; background: ' + (isDone ? 'var(--card2)' : 'var(--card)') + ';' + (self._fFade && self._fFade[d.id] ? ' opacity: 0;' : ''),
        notes: tnotes.map(function (n) {
          return {
            text: n.text,
            meta: n.from + 'から' + n.to + 'へ　' + whenLabel(n.createdAt).replace('今日 ', '') + (n.read ? '　確認済み' : '　未確認'),
            bubbleStyle: 'margin: 0 12px 12px 72px; padding: 8px 12px; border-radius: 12px 12px 12px 4px; font-size: var(--t-foot); line-height: 1.6; transition: background .3s; animation: rise .35s cubic-bezier(.2,.8,.2,1) both; background: ' + (n.read ? 'var(--card2)' : 'var(--attn-soft)')
          };
        }),
        hasNotes: tnotes.some(function (n) { return !n.read; }),
        noteCount: tnotes.filter(function (n) { return !n.read; }).length,
        noteLabel: '「' + d.task + '」の申し送りを書く',
        openNote: function () { self.openNoteFor(d.task, d.id, 'handover', d.who); },
        noteBtnStyle: 'position: relative; width: 44px; min-height: 52px; margin-right: 4px; flex-shrink: 0; border-radius: var(--r-btn); border: none; background: transparent; color: var(--label3); display: flex; flex-direction: column; gap: 4px; align-items: center; justify-content: center; cursor: pointer',
        markStyle: 'width: 24px; height: 24px; flex-shrink: 0; border-radius: 50%; box-sizing: border-box; display: flex; align-items: center; justify-content: center; transition: background .15s; border: 2px solid ' + inkText(c.ink) + '; background: ' + (isDone ? inkText(c.ink) : 'transparent'),
        taskStyle: 'display: inline; font-size: var(--t-body); font-weight: 600; line-height: 1.45; overflow-wrap: anywhere; -webkit-box-decoration-break: clone; box-decoration-break: clone; background-image: linear-gradient(currentColor, currentColor); background-repeat: no-repeat; background-position: 0 55%; transition: background-size .35s cubic-bezier(.2,.8,.2,1), color .3s; background-size: ' + (isDone ? '100% 1.5px; color: var(--label2)' : '0% 1.5px'),
        badgeStyle: self.badge(d.who),
        whoLabel: d.who, swapped: !!d.orig, tent: !!d.tent, swapNote: '',
        whoAria: '担当：' + d.who + (d.tent ? '（' + d.tentFrom + 'から頼み中。返事待ち）' : '') + (d.orig ? '（今日の担当。いつもは' + d.orig + '）' : '') + '。押すと担当を替えられます',
        openWho: function () { self.openWho(d); }
      };
    });

    /* 担当の編集：くり返しも「その日だけ」も全部並べる */
    function ruleLabel(x) {
      if (x.date) { var dd = parseYmd(x.date); return (x.date === D.today ? '今日' : (dd.getMonth() + 1) + '/' + dd.getDate()) + 'だけ'; }
      return ruleWords(x.rule || '毎日');
    }
    var allRows = (D.dutiesAll || []).filter(function (d) { return whoSel === 'all' || d.who === whoSel || d.who === '家族'; });
    var hasRow = {}; allRows.forEach(function (d) { hasRow[d.id] = d; });
    var flowEditRows = [];
    allRows.filter(function (d) { return !d.parent || !hasRow[d.parent]; }).sort(function (a, b) { return tOrd(a) - tOrd(b); }).forEach(function (d) {
      flowEditRows.push({ time: hm(d.t), task: d.task, who: d.who, rule: ruleLabel(d), badgeStyle: self.badge(d.who), open: function () { self.openDuty(d); } });
      allRows.filter(function (k) { return k.parent === d.id; }).forEach(function (k) {   /* 小項目は大項目の下に字下げで */
        flowEditRows.push({ time: '', task: '└ ' + k.task, who: k.who, rule: '「' + d.task + '」の小項目', badgeStyle: self.badge(k.who), open: function () { self.openDuty(k); } });
      });
    });

    /* 今週のごはん（来週へも送れる。来週の献立は GAS が menuTo まで返す。古い GAS なら今週だけ） */
    var start0 = new Date(now.getFullYear(), now.getMonth(), now.getDate() - todayIdx);
    /* 7日の窓は今日が一番左（今日〜6日先）。「その先」は7日先から。GAS が14日先まで返す時（menuTo が今日+13日以降）だけ出す */
    var start = new Date(today0.getFullYear(), today0.getMonth(), today0.getDate() + 7 * wkOff);
    var todayInWeek = wkOff === 0 ? 0 : -1;
    var todayStrM = D.today || ymd(now);
    var menuMap = {};
    (D.menu || []).forEach(function (m) { menuMap[m.date] = m; });
    var menuByDow = dows.map(function (_, i) {
      var dt = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
      return menuMap[ymd(dt)] || { dish: ui.noMenuDish || 'まだ決まっていません', hotcook: false, note: ui.noMenuNote || '', ingredients: [], how: '', photo: '' };
    });
    var todayMenu = menuMap[ymd(now)];
    var mdLabel = function (dt) { return (dt.getMonth() + 1) + '/' + dt.getDate(); };
    var weekNav = menuWeeks < 2 ? [] : [[0, '今日から'], [1, 'その先']].map(function (w) {
      var on = w[0] === wkOff;
      return { label: w[1], pressed: on ? 'true' : 'false', style: '',
        pick: function () { if (wkOff === w[0]) return; USAGE.add('act:menuWeek'); self.setState({ menuWeek: w[0], day: null, dayYmd: ymd(new Date()), dayAnim: self.state.dayAnim + 1 }); } };
    });
    var weekEnd = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 6);
    var weekRange = mdLabel(start) + '（' + DOWS[start.getDay()] + '）〜' + mdLabel(weekEnd) + '（' + DOWS[weekEnd.getDay()] + '）';
    var week = dows.map(function (_, i) {
      var dt = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i), d = DOWS[dt.getDay()];
      var on = i === dayIdx;
      var isToday = i === todayInWeek;
      return {
        dow: isToday ? '今日' : d, date: dt.getDate(), pressed: on ? 'true' : 'false',
        pick: function () { self.setState({ day: i, menuWeek: wkOff, dayYmd: ymd(new Date()), dayAnim: self.state.dayAnim + 1 }); },
        style: 'flex: 1 1 0; min-width: 44px; min-height: 72px; border-radius: 14px; border: ' + (isToday && !on ? '2px solid var(--label3)' : '2px solid transparent') + '; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 2px; cursor: pointer; transition: background .2s, color .2s; ' + (on ? 'background: var(--accent-soft); color: var(--accent)' : 'background: var(--card); color: var(--label)'),   /* 青の塗りは「材料と作り方を見る」だけに（v152） */
        aria: (isToday ? '今日' : d + '曜') + ' ' + dt.getDate() + '日、' + (menuMap[ymd(dt)] ? (menuByDow[i].hotcook ? 'ホットクックの献立あり' : '献立あり') : '献立なし'),
        dotStyle: 'width: 6px; height: 6px; border-radius: 50%; box-sizing: border-box; ' + (!menuMap[ymd(dt)] ? 'background: transparent' : (menuByDow[i].hotcook ? 'border: 1.5px solid var(--label2); background: transparent' : 'background: var(--label2)'))
      };
    });
    var dm = menuByDow[dayIdx];
    var dmDate = ymd(new Date(start.getFullYear(), start.getMonth(), start.getDate() + dayIdx)), dmReal = menuMap[dmDate] || null;
    var dayOfYear = Math.floor((new Date(start.getFullYear(), start.getMonth(), start.getDate() + dayIdx) - new Date(now.getFullYear(), 0, 1)) / 86400000);
    var dayMenu = {
      label: dayIdx === todayInWeek ? '今日' : DOWS[new Date(start.getFullYear(), start.getMonth(), start.getDate() + dayIdx).getDay()] + '曜（' + mdLabel(new Date(start.getFullYear(), start.getMonth(), start.getDate() + dayIdx)) + '）', servingsLabel: dm.servings ? '・' + dm.servings + '人分' : '', dish: dm.dish, hotcook: !!dm.hotcook, note: dm.note || '',
      ingredients: (dm.ingredients || []).map(function (x) { return { name: x[0], qty: x[1] }; }), how: dm.how || '',
      photo: dm.photo || pexels(MOOD[((dayOfYear % MOOD.length) + MOOD.length) % MOOD.length]),
      photoAlt: dm.photo ? (dm.photoBy === 'wiki' ? dm.dish + 'に近い料理の写真（ウィキペディア「' + (dm.photoTitle || '') + '」）' : dm.dish + 'の写真') : '食卓を囲むイメージ写真',
      photoCredit: dm.photo ? (dm.photoBy === 'wiki' ? creditText(dm.photoCredit) : '') : 'イメージ写真（Pexels）',
      photoLink: dm.photo ? (dm.photoBy === 'wiki' && dm.photoCredit && /^https:\/\/commons\.wikimedia\.org\//.test(dm.photoCredit.page || '') ? dm.photoCredit.page : '') : 'https://www.pexels.com/',
      hasPhotoLink: !!(dm.photo ? (dm.photoBy === 'wiki' && dm.photoCredit && dm.photoCredit.page) : true),
      photoLicenseLink: dm.photoBy === 'wiki' && dm.photoCredit && /^https:\/\//.test(dm.photoCredit.licenseUrl || '') ? dm.photoCredit.licenseUrl : '',
      photoStyle: 'display: block; width: 100%; height: 100%; object-fit: cover; animation: ' + (st.dayAnim % 2 ? 'slideA' : 'slideB') + ' .5s cubic-bezier(.2,.8,.2,1) both'
    };

    /* Muse の予定の転記：最後の報告から12時間以上たったら小さく知らせる（止まっても誰にも通知が行かないため）。まだ一度も報告が無ければ出さない */
    var cs = D.calSync, calSyncWarn = { on: false, text: '' };
    if (cs && cs.ms && st.now - cs.ms > 12 * 36e5) {
      var hrs = Math.floor((st.now - cs.ms) / 36e5);
      calSyncWarn = { on: true, text: '予定の転記（' + (cs.src || 'TimeTree') + '→Googleカレンダー）が' + (hrs >= 48 ? Math.floor(hrs / 24) + '日' : hrs + '時間') + '以上、報告がありません。止まっているかもしれません（最後 ' + cs.at.slice(5).replace('-', '/') + '）' };
    }

    /* 買い物 */
    var groups = (D.shop && D.shop.groups) || [];
    var total = 0, got = 0;
    /* どの献立の材料か：今日から先（今週・来週）の献立の材料と品名を、画面の側で突き合わせる（シートの列は増やさない） */
    var ingKey = function (n) { var t = String(n || ''); try { t = t.normalize('NFKC'); } catch (e) { /* 古い端末 */ } return t.replace(/[（(][^）)]*[）)]/g, '').replace(/[\s　]/g, '').toLowerCase(); };
    var forMenu = {};
    (D.menu || []).filter(function (m) { return m.date >= todayStrM && m.dish; }).sort(function (a, b) { return a.date < b.date ? -1 : 1; }).forEach(function (m) {
      (m.ingredients || []).forEach(function (x) { var k = ingKey(x[0]); if (!k) return; var l = forMenu[k] = forMenu[k] || []; if (!l.some(function (y) { return y.date === m.date; })) l.push({ date: m.date, dish: m.dish }); });
    });
    var nextWeek0 = ymd(new Date(start0.getFullYear(), start0.getMonth(), start0.getDate() + 7));
    var dayWord = function (date) { var w = DOWS[parseYmd(date).getDay()]; return date === todayStrM ? '今日' : w; };
    var forMenuOf = function (name) {
      var l = forMenu[ingKey(name)]; if (!l) return null;
      if (l.length === 1) return { text: (l[0].date >= nextWeek0 ? '来週' : '') + dayWord(l[0].date) + '：' + l[0].dish, aria: dayWord(l[0].date) + '（' + l[0].date.slice(5).replace('-', '/') + '）の' + l[0].dish + 'の材料' };
      var a = l.filter(function (x) { return x.date < nextWeek0; }).map(function (x) { return dayWord(x.date); }), b = l.filter(function (x) { return x.date >= nextWeek0; }).map(function (x) { return dayWord(x.date); });
      return { text: a.concat(b.length ? ['来週' + b.join('・')] : []).join('・'), aria: l.map(function (x) { return x.date.slice(5).replace('-', '/') + 'の' + x.dish; }).join('、') + 'の材料' };
    };
    var shop = groups.map(function (g) {
      var items = [];
      /* 並びは、足した順（シートの行の順）の逆＝新しいものが上（既定）。「古い順」で足した順に。端末に覚える */
      (st.shopSort === 'old' ? g.items : g.items.slice().reverse()).forEach(function (x) {
        var on = !!checked[x[0]], fm = forMenuOf(x[1]);
        total += 1; if (on) got += 1;
        if (st.hideBought && on) return;
        items.push({
          name: x[1], qty: x[2], checked: on, editing: !!st.shopEdit, isNew: !!marks['shop:' + x[0]],
          forMenu: fm ? fm.text : '', forMenuAria: fm ? fm.aria : '',
          toggle: function () {
            if (self.state.shopEdit) { self.openShop(x, g.label); return; }
            var v = !on;
            self.setShop(x, v);
            var c2 = Object.assign({}, checked); if (v) c2[x[0]] = true; else delete c2[x[0]];
            var allNow = groups.every(function (gg) { return gg.items.every(function (y) { return c2[y[0]]; }); });
            self.showToast(allNow ? '全部そろいました。おつかれさま' : (v ? x[1] + 'を買いました' : x[1] + 'をリストに戻しました'), function () { self.setShop(x, !v); self.setState({ toast: null }); });
          },
          boxStyle: 'width: 24px; height: 24px; flex-shrink: 0; border-radius: 8px; box-sizing: border-box; display: flex; align-items: center; justify-content: center; transition: background .2s; border: 2px solid #2C6B52; background: ' + (on ? '#2C6B52' : 'transparent'),
          nameStyle: 'font-size: 16px; background-image: linear-gradient(currentColor, currentColor); background-repeat: no-repeat; background-position: 0 55%; transition: background-size .35s cubic-bezier(.2,.8,.2,1), color .3s; background-size: ' + (on ? '100% 1.5px; color: #55605A' : '0% 1.5px')
        });
      });
      return { label: g.label, items: items, empty: items.length === 0 };
    });
    var shopCats = groups.map(function (g) { return g.label; });
    if (shopCats.indexOf('その他') < 0) shopCats.push('その他');
    var shopCatSel = st.shopCat && shopCats.indexOf(st.shopCat) >= 0 ? st.shopCat : shopCats[0];
    /* 選ぶ札は見た目の決まり（pill）にそろえる。人の色以外の色は使わない */
    function chip(on) { return pill(on); }
    var shopSuggest = (D.shopSuggest || []).map(function (x) {
      return { name: x.name, note: x.note || '', due: !!x.due, add: function () { self.addShopItem(x.name, x.qty, x.cat && shopCats.indexOf(x.cat) >= 0 ? x.cat : (x.cat || shopCatSel)); },
        style: 'flex-shrink: 0; display: flex; flex-direction: column; align-items: flex-start; gap: 2px; min-height: 52px; padding: 8px 12px; border-radius: 14px; border: 1.5px dashed ' + (x.due ? '#C99A1E' : '#B9C3B5') + '; background: ' + (x.due ? '#FFF6E8' : '#FFFFFF') + '; color: #17201B; cursor: pointer; text-align: left' };
    });

    /* 話題 */
    /* 長い文は5行まで。全文とコメントは「詳細を見る」の画面で */
    var rCount = {}; (D.replies || []).forEach(function (r) { rCount[r.target] = (rCount[r.target] || 0) + 1; });
    var clamp = function (n, extra) { return 'display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: ' + n + '; overflow: hidden; overflow-wrap: anywhere; ' + (extra || ''); };
    var moreOf = function (kind, id) {
      var n = rCount[kind + ':' + id] || 0;
      return { label: n ? '詳細を見る（コメント' + n + '件）' : '詳細を見る', go: function () { self.openDetail(kind, id); },
        style: 'align-self: flex-start; min-height: 44px; padding: 0; border: none; background: transparent; color: var(--accent); font-size: var(--t-sub); font-weight: 600; cursor: pointer' };   /* ボタンではなく文字のリンク（デザインの見直し） */
    };
    var arch = D.topicsArchived || [];
    var linksArchive = {
      show: arch.length > 0, open: !!st.linksOpen, expanded: st.linksOpen ? 'true' : 'false',
      label: st.linksOpen ? 'アーカイブを閉じる ⌃' : 'アーカイブ（' + arch.length + '件）⌄',
      toggle: function () { self.setState({ linksOpen: !self.state.linksOpen }); USAGE.add('act:links_archive'); },
      items: arch.map(function (t) {
        return { title: t.title, note: t.note || '', hasNote: !!t.note, url: t.url, hasUrl: !!t.url, noUrl: !t.url, date: t.date || '',
          host: (function () { try { var h = new URL(t.url).hostname; return h === 'claude.ai' ? 'Claude' : h.replace(/^www\./, ''); } catch (e) { return ''; } })(),
          restore: function () { self.archiveTopic(t, false); } };
      })
    };
    var topics = (D.topics || []).filter(function (t) { return t.high; }).concat((D.topics || []).filter(function (t) { return !t.high; })).map(function (t) {
      return { isNew: !!marks['topics:' + t.id], newLabel: (marks['topics:' + t.id] || {}).r || '新着', title: t.title, note: self.todoVM('topics', t).rest, todo: self.todoVM('topics', t, false, false, moreOf('topics', t.id).go), more: moreOf('topics', t.id), titleStyle: clamp(2, 'font-size: var(--t-body); font-weight: 700; line-height: 1.4'), noteStyle: clamp(parseTodo(t.note).items.length ? 2 : 5, 'font-size: var(--t-foot); color: var(--label); line-height: 1.6'), url: t.url, hasUrl: !!t.url, date: t.date || '', editing: !!st.topicEdit, open: function () { self.openTopic(t); },
        archive: function () { self.archiveTopic(t, true); },
        high: !!t.high, highLabel: t.high ? '優先度 高' : '優先度を高く', highPressed: t.high ? 'true' : 'false', toggleHigh: function () { self.toggleTopicHigh(t); },
        highBtnStyle: 'flex-shrink: 0; min-height: 44px; padding: 0 10px; border-radius: var(--r-chip); border: none; cursor: pointer; font-size: var(--t-cap); font-weight: 700; ' + (t.high ? 'background: #FFFFFF; color: #1D1D1F' : 'background: rgba(255,255,255,.22); color: #FFFFFF'),
        /* Apple Store・Amazon のような横スライドのカード：幅をそろえて次のカードを少し見せ、1枚ずつ止まる */
        /* カードごとに色（Apple Store・Amazon のカルーセル風）。色は話題ごとに決まる（id から）。文字は白 */
        cardStyle: 'flex-shrink: 0; width: var(--w-slide); min-height: 176px; box-sizing: border-box; scroll-snap-align: start; display: flex; flex-direction: column; gap: 8px; padding: 18px; border-radius: var(--r-card); color: #FFFFFF; box-shadow: var(--shadow-card); background: linear-gradient(150deg, ' + TOPIC_TONES[hashIdx(t.id || t.title, TOPIC_TONES.length)].join(', ') + ')',
        host: (function () { try { var h = new URL(t.url).hostname; return h === 'claude.ai' ? 'Claude' : h.replace(/^www\./, ''); } catch (e) { return ''; } })() };
    });

    /* ふたりで決めること */
    var me1 = names[0] === meWho;
    var dueLabel = function (due) {
      if (!due) return '';
      var n = Math.round((parseYmd(due) - parseYmd(todayStr0)) / 864e5), dd = parseYmd(due), md = (dd.getMonth() + 1) + '/' + dd.getDate();
      return n < 0 ? md + '（' + (-n) + '日過ぎ）' : n === 0 ? md + '（今日）' : n === 1 ? md + '（明日）' : md + '（あと' + n + '日）';
    };
    var todayStr0 = ymd(now);
    var myTurnOf = function (x) { return x.state !== '決まった' && !todoOnly(x) && !(me1 ? x.a1 : x.a2) && x.c !== (me1 ? '1' : '2') ? 0 : 1; };
    /* 並び（v144、持ち主「新しいやつを左に」）：決まった物は後ろ、それ以外は新しい順（作った日が新しい物が左。同じ日はシートの下の行＝後から作った物が先） */
    var decOrder = {}; (D.decisions || []).forEach(function (x, i) { decOrder[x.id] = i; });
    var decSheet = null;
    if (self._turnSnapNav !== st.nav) { self._turnSnapNav = st.nav; self._turnSnap = {}; (D.decisions || []).forEach(function (x) { self._turnSnap[x.id] = myTurnOf(x); }); }   /* 並びは画面に入った時の「あなたの番」で決め、答えた直後はカードを動かさない（v152、開発担当） */
    var turnSortOf = function (x) { return x.id in self._turnSnap ? self._turnSnap[x.id] : myTurnOf(x); };
    var decisions = (D.decisions || []).slice().sort(function (a, b) { return (a.state === '決まった') - (b.state === '決まった') || turnSortOf(a) - turnSortOf(b) || String(b.created || '').localeCompare(String(a.created || '')) || decOrder[b.id] - decOrder[a.id]; }).map(function (x) {
      var decided = x.state === '決まった';
      var tdv = self.todoVM('decide', x, false, decided, function () { self.openDetail('decide', x.id); }), tdRest = String(tdv.rest || ''), tdLong = tdv.has ? (tdRest.length > 40 || tdRest.split('\n').length > 2) : (tdRest.length > 70 || tdRest.split('\n').length > 3);   /* やることがある時は説明を2行に（v143、UX） */
      var tone = myTurnOf(x) === 0 && !x.arch ? ['#0A6CDA', '#5E5CE6'] : ['#495057', '#6C757D'];   /* 色は意味で（v152）：あなたの番＝青、それ以外＝灰。順番に回る色はやめた */
      var mine = me1 ? x.a1 : x.a2;
      var both = !!x.a1 && x.a1 === x.a2 && x.a1 !== '話したい', mineIsSender = x.c === (me1 ? '1' : '2'), canDec = !!self.decideAns(x);
      var base = x.type === 'write' ? [] : (x.options || []).filter(function (o) { return o && o !== '話したい'; });   /* シートに「話したい」があっても2つ出さない */
      var opts = x.type === 'write' ? [] : (base.length ? base : ['賛成', '反対']).concat(['話したい']).map(function (o) {
        var picks = [];
        if (x.a1 === o) picks.push({ label: names[0], style: self.badge(names[0]) });
        if (x.a2 === o) picks.push({ label: names[1], style: self.badge(names[1]) });
        var on = mine === o;
        return { label: (on ? '✓ ' : '') + o, picks: picks, pressed: on ? 'true' : 'false', pick: function () { self.answer(x, o); },
          style: 'display: flex; align-items: center; justify-content: space-between; gap: 8px; min-height: 48px; padding: 0 12px; border-radius: var(--r-btn); text-align: left; cursor: pointer; font-size: var(--t-sub); font-weight: 600; border: none; color: ' + (on ? '#1D1D1F' : '#FFFFFF') + '; background: ' + (on ? 'rgba(255,255,255,.96)' : 'rgba(255,255,255,.2)') + '; box-shadow: none' };
      });
      var other = me1 ? x.a2 : x.a1, otherName = me1 ? names[1] : names[0];
      var waiting = !mine && !other ? 'まだ2人とも答えていません。あなたから答えられます'
        : !mine ? 'あなたの番です（' + otherName + 'は答えました）'
        : !other ? otherName + 'の答え待ち'
        : (mine === '話したい' || other === '話したい') ? (other === '話したい' ? otherName + 'が話したいそうです' : '話したい、と伝えています')
        : both ? '答えがそろいました' : '答えが分かれています。話して決めましょう';
      if (mineIsSender && !mine && !decided) waiting = !other ? otherName + 'の答え待ちです。あなたは答えなくても決められます' : other === '話したい' ? otherName + 'が話したいそうです。コメントで話しましょう' : canDec ? otherName + 'が答えました。このまま決められます' : otherName + 'の答え待ちです';
      var isW = x.type === 'write', dr = st.decDraft || {};
      var myTxt = mine || '', myNote = me1 ? x.n1 : x.n2;
      var wDraft = dr['w:' + x.id] !== undefined ? dr['w:' + x.id] : myTxt;
      var nDraft = dr['n:' + x.id] !== undefined ? dr['n:' + x.id] : (myNote || '');
      var bothW = canDec;
      if (isW && mineIsSender && !mine && !decided) waiting = !other ? otherName + 'が書くのを待っています。やり取りはコメントでできます' : otherName + 'が書きました。コメントで話して、決まったことを書きましょう';
      else if (isW) waiting = !mine && !other ? 'まだ2人とも書いていません。あなたから書けます' : !mine ? 'あなたの番です（' + otherName + 'は書きました）' : !other ? otherName + 'が書くのを待っています' : '2人とも書きました。話して、決まったことを書きましょう';
      var skipMine = isW && mineIsSender && !mine && !decided;   /* 送った人の書く欄は出さない（やり取りはコメントで。v104） */
      var wRows = [[names[0], x.a1, 0], [names[1], x.a2, 1]].filter(function (r) { return !(skipMine && r[2] === (me1 ? 0 : 1)); }).map(function (r) { return { who: r[0], badgeStyle: self.badge(r[0]), has: !!r[1], text: r[1] || 'まだ書いていません', textStyle: 'margin: 0; font-size: var(--t-foot); line-height: 1.6; white-space: pre-wrap; overflow-wrap: anywhere; color: ' + (r[1] ? '#1D1D1F' : 'rgba(60,60,67,.6)') }; });
      var nRows = [[names[0], x.n1], [names[1], x.n2]].filter(function (r) { return r[1]; }).map(function (r) { return { who: r[0], text: r[1], badgeStyle: self.badge(r[0]) }; });
      return { arch: !!x.arch, isWrite: isW, wInput: !skipMine, isChoose: !isW && !todoOnly(x), wRows: wRows, nRows: nRows, hasNRows: nRows.length > 0 && !todoOnly(x), canNote: !isW && !todoOnly(x) && !!mine && self.decTypesOk(), canWriteDecide: isW && bothW && !decided,
        wDraft: wDraft, setW: function (ev) { var m = Object.assign({}, self.state.decDraft || {}); m['w:' + x.id] = ev.target.value; self.setState({ decDraft: m }); },
        wLabel: myTxt ? '書き直して送る' : '送る', wSend: function () { self.answerText(x, wDraft, false); }, wAria: '「' + x.q + '」への' + (mine ? '自分の答えを書き直す' : '答え'), qAria: '「' + x.q + '」',
        nDraft: nDraft, setN: function (ev) { var m = Object.assign({}, self.state.decDraft || {}); m['n:' + x.id] = ev.target.value; self.setState({ decDraft: m }); },
        nSend: function () { self.answerText(x, nDraft, true); }, nChanged: nDraft.trim() !== (myNote || ''),
        dDraft: dr['d:' + x.id] || '', setD: function (ev) { var m = Object.assign({}, self.state.decDraft || {}); m['d:' + x.id] = ev.target.value; self.setState({ decDraft: m }); },
        decideW: function () { self.decideNow(x, false, dr['d:' + x.id]); },
        turn: myTurnOf(x) === 0 && !x.arch,   /* 「あなたの番」の数に入る相談（タブの数字・ホームの「あなたの番」と同じ決め方） */
        isNew: !!marks['decide:' + x.id], showNew: !!marks['decide:' + x.id] && !(myTurnOf(x) === 0 && !x.arch), newFlag: marks['decide:' + x.id] ? '1' : '0', newLabel: (marks['decide:' + x.id] || {}).r || '新着', more: Object.assign(moreOf('decide', x.id), { label: '詳細を見る' }), qStyle: clamp(2, 'font-size: var(--t-body); font-weight: 700; line-height: 1.45'), noteStyle: (function () { var lg = tdLong, o = !!(st.decNoteOpen || {})[x.id]; return lg && !o ? clamp(tdv.has ? 2 : 3, 'margin: 0; font-size: var(--t-foot); color: var(--label); line-height: 1.6; white-space: pre-wrap') : 'margin: 0; font-size: var(--t-foot); color: var(--label); line-height: 1.6; white-space: pre-wrap; overflow-wrap: anywhere'; })(), noteOpenAria: (st.decNoteOpen || {})[x.id] ? 'true' : 'false', noteLong: tdLong, noteLabel: (st.decNoteOpen || {})[x.id] ? '閉じる ⌃' : '説明を全部読む ⌄', noteToggle: function () { var m = Object.assign({}, self.state.decNoteOpen || {}); if (m[x.id]) delete m[x.id]; else m[x.id] = true; self.setState({ decNoteOpen: m }); }, q: x.q, note: tdRest, todo: tdv, hasNote: !!tdRest.trim(), due: dueLabel(x.due), hasDue: !!x.due && !decided, decided: decided, open: !decided, decidedText: x.decided, viaLabel: self.viaLabel(x), opts: opts, waiting: todoOnly(x) && !decided ? '' : waiting,   /* やることだけの相談は、説明文を出さない（v152） */
        comments: (function () {
          var all = (D.replies || []).filter(function (r) { return r.target === 'decide:' + x.id; }).sort(function (a, b) { return a.at - b.at; });
          var tops = all.filter(function (r) { return !r.parent || !all.some(function (p) { return p.id === r.parent; }); });
          var showAll = !!(st.decAllOpen || {})[x.id];
          var disp = tops.slice().reverse();   /* 新しい順（最新が一番上。v103） */
          return (showAll ? disp : disp.slice(0, 2)).map(function (r) { return self.commentVM(r, all.filter(function (c) { return c.parent === r.id; }), x.id); });
        })(),
        moreComments: (function () {
          var all = (D.replies || []).filter(function (r) { return r.target === 'decide:' + x.id; });
          var tops = all.filter(function (r) { return !r.parent || !all.some(function (p) { return p.id === r.parent; }); }).length;
          if (tops <= 2) return '';
          return (st.decAllOpen || {})[x.id] ? '古いコメントを閉じる ⌃' : '古いコメントをさらに見る（' + (tops - 2) + '件）⌄';
        })(),
        toggleAll: function () { var m = Object.assign({}, self.state.decAllOpen || {}); if (m[x.id]) delete m[x.id]; else m[x.id] = true; self.setState({ decAllOpen: m }); },
        commentOpen: st.decCommentId === x.id, commentLabel: st.decCommentId === x.id ? 'やめる' : 'コメントする',
        /* コメントはふだん畳んでおく（カードを短く）。「コメント N件 ⌄」で開く。書いている間は開いたまま */
        threadOpen: !!((st.decThreadOpen || {})[x.id] || st.decCommentId === x.id),
        hasThread: (D.replies || []).some(function (r) { return r.target === 'decide:' + x.id; }),
        threadLabel: (function () { var n = (D.replies || []).filter(function (r) { return r.target === 'decide:' + x.id; }).length; return ((st.decThreadOpen || {})[x.id] || st.decCommentId === x.id) ? 'コメントを閉じる ⌃' : 'コメント ' + n + '件 ⌄'; })(),
        threadExpanded: ((st.decThreadOpen || {})[x.id] || st.decCommentId === x.id) ? 'true' : 'false',
        showCommentBtn: !(D.replies || []).some(function (r) { return r.target === 'decide:' + x.id; }) || !!((st.decThreadOpen || {})[x.id] || st.decCommentId === x.id),   /* コメントがある時は、開いてから書く */
        toggleThread: function () { var m = Object.assign({}, self.state.decThreadOpen || {}); if (m[x.id] || self.state.decCommentId === x.id) { delete m[x.id]; self.setState({ decThreadOpen: m, decCommentId: self.state.decCommentId === x.id ? null : self.state.decCommentId }); } else { m[x.id] = true; self.setState({ decThreadOpen: m }); } },
        commentExpanded: st.decCommentId === x.id ? 'true' : 'false',
        replyToLabel: st.decCommentId === x.id && st.decReplyTo ? st.decReplyTo.who + 'のコメントへの返信' : '',
        cancelReplyTo: function () { self.setState({ decReplyTo: null }); },
        toggleComment: function () { self.setState({ decCommentId: self.state.decCommentId === x.id ? null : x.id, decCommentDraft: '', decReplyTo: null }); setTimeout(function () { var el = document.getElementById('dec-comment-input'); if (el) el.focus(); }, 60); },
        sendComment: function () {
          var text = String(self.state.decCommentDraft || '').trim();
          if (!text) { self.showToast('コメントを入力してください', null); return; }
          if (self.addReplyTo('decide', x.id, text, self.state.decReplyTo && self.state.decReplyTo.id)) { USAGE.add('act:decide_comment'); var m = Object.assign({}, self.state.decThreadOpen || {}); m[x.id] = true; self.setState({ decCommentId: null, decCommentDraft: '', decReplyTo: null, decThreadOpen: m }); }   /* 書いた後は開いたまま（自分のコメントが見える） */
        },
        openAll: function () { self.openDetail('decide', x.id); },
        del: function () { if (self.archiveOk()) self.archiveItem('decision', x.id, true, '相談'); else self.tapDelete('dq:' + x.id, function () { self.deleteDecisionById(x.id); }); }, delLabel: self.archiveOk() ? 'アーカイブ' : self.delLabelOf2('dq:' + x.id), delStyle: self.archiveOk() ? self.archBtnStyle(true) : self.delBtnStyle('dq:' + x.id, true),
        files: self.attachVM((x.files || []).slice(0, (x.files || []).length > 3 ? 2 : 3)), hasFiles: !!(x.files && x.files.length), moreFiles: (x.files || []).length > 3 ? '＋' + ((x.files || []).length - 2) : '', hasMoreFiles: (x.files || []).length > 3,   /* カードの幅は3マス：4つ以上なら、2つ＋「＋N」 */
        menuBuild: (function () {   /* 開いている相談の「…」の中身を decSheet に入れる（テンプレートでは使わない） */ if (st.decMenuId !== x.id) return false; var it = []; if (!decided && self.verbalOk()) it.push({ label: '口頭で決まった', go: function () { self.setState({ decMenuId: null }); self.openVerbal(x); } }); it.push({ label: 'Museに相談', go: function () { self.setState({ decMenuId: null }); self.openMuse('decide', x); } }); it.push({ label: '編集', go: function () { self.setState({ decMenuId: null }); self.openDecision(x); } }); it.push({ label: self.archiveOk() ? 'アーカイブ' : self.delLabelOf2('dq:' + x.id), style: self.archiveOk() ? '' : 'color: var(--danger)', go: function () { if (self.archiveOk()) self.setState({ decMenuId: null }); if (self.archiveOk()) self.archiveItem('decision', x.id, true, '相談'); else self.tapDelete('dq:' + x.id, function () { self.setState({ decMenuId: null }); self.deleteDecisionById(x.id); }); } }); decSheet = { title: x.q, items: it }; return true; })(), menuExpanded: st.decMenuId === x.id ? 'true' : 'false', menuAria: '「' + x.q + '」の操作', toggleMenu: function () { self._actAt = Date.now(); self.setState({ decMenuId: self.state.decMenuId === x.id ? null : x.id }); self.focusSheet(); },
        muse: function () { self.setState({ decMenuId: null }); self.openMuse('decide', x); }, canVerbal: !decided && self.verbalOk(), verbal: function () { self.setState({ decMenuId: null }); self.openVerbal(x); }, canDecide: !isW && canDec && !decided, decide: function () { self.decideNow(x, false); }, reopen: function () { self.decideNow(x, true); }, edit: function () { self.setState({ decMenuId: null }); self.openDecision(x); },
        /* 話題と同じ横スライドのカード。上の質問の帯だけ相談ごとの色（TOPIC_TONES）、答える所は白で読みやすく */
        cardStyle: 'flex-shrink: 0; width: var(--w-slide); box-sizing: border-box; scroll-snap-align: start; display: flex; flex-direction: column; gap: 8px; padding: 0 16px 8px; overflow: hidden; border-radius: var(--r-card); ' + (decided ? 'box-shadow: none; background: var(--card2)' : 'color: #FFFFFF; box-shadow: var(--shadow-card); background: linear-gradient(150deg, ' + tone.join(', ') + ')'),
        headStyle: 'display: flex; flex-direction: column-reverse; justify-content: flex-end; gap: 4px; align-items: flex-start; margin: 0 -16px 4px; padding: 16px 16px 4px; box-sizing: border-box; color: #FFFFFF; background: ' + (decided ? 'linear-gradient(150deg, ' + tone.join(', ') + ')' : 'transparent') };
    });

    /* 決まった相談はアーカイブへ。一覧には決まっていないものだけ出し、下の「決まったこと」で広げる（新しく決まった順＝シートの下から） */
    var decDone = (D.decisions || []).filter(function (x) { return x.state === '決まった' || x.arch; }).reverse();
    var decArchiveOpen = !!st.decArchiveOpen;
    var decArchive = {
      show: decDone.length > 0, open: decArchiveOpen, expanded: decArchiveOpen ? 'true' : 'false',
      label: decArchiveOpen ? '過去の相談を閉じる ⌃' : '過去の相談（決まったこと・アーカイブ ' + decDone.length + '件）⌄',
      toggle: function () { self.setState({ decArchiveOpen: !self.state.decArchiveOpen }); USAGE.add('act:decide_archive'); },
      items: decDone.map(function (x, i) {   /* 番号は決まった順（古い=1）。新しく決まるほど大きくなり、ずれない */
        var no = decDone.length - i;
        return { no: String(no), noLabel: '決まったこと ' + no + '番', showDel: !!x.arch && x.state !== '決まった' && self.archiveOk(), restoreLabel: '「' + x.q + '」を過去から戻す', del: function () { self.archiveItem('decision', x.id, false, '相談'); }, delLabel: '過去から戻す', delStyle: self.archBtnStyle(false), isArch: !!x.arch, decidedFlag: x.state === '決まった', statusLabel: x.state === '決まった' ? '✓ 決まった' : 'アーカイブ（まだ決まっていません）', showReopen: x.state === '決まった',  q: x.q, viaLabel: self.viaLabel(x), decidedText: x.state === '決まった' ? String(x.decided || '').replace(/^決まった[：:]\s*/, '') : (x.type === 'write' ? '書いて答える相談' : '選ぶ相談'), qStyle: clamp(3, 'flex: 1; min-width: 0; font-size: var(--t-body); font-weight: 700; line-height: 1.45; color: var(--label)'),
          more: moreOf('decide', x.id),
          reopen: function () { self.decideNow(x, true); }, edit: function () { self.openDecision(x); } };
      })
    };
    decisions = decisions.filter(function (x) { return !x.decided && !x.arch; });

    /* 期限があるもの */
    var deadlines = (D.deadlines || []).filter(function (x) { return whoSel === 'all' || !x.who || x.who === whoSel || x.who === '家族'; }).sort(function (a, b) { return (a.done - b.done) || ((a.due || '9999') < (b.due || '9999') ? -1 : (a.due || '9999') > (b.due || '9999') ? 1 : 0); }).map(function (x) {
      var n = x.due ? Math.round((parseYmd(x.due) - parseYmd(todayStr0)) / 864e5) : 99;
      var col = x.done ? 'var(--label2)' : (n < 0 ? 'var(--danger)' : 'var(--label)');   /* 近い期限もオレンジにしない（v152） */
      return { isNew: !!marks['deadline:' + x.id], what: x.what, due: x.due ? dueLabel(x.due) : '期限なし', who: x.who, done: !!x.done, url: x.url, hasUrl: !!x.url, note: x.note,
        toggle: function () { self.toggleDeadline(x); }, edit: function () { self.openDeadline(x); }, badgeStyle: self.badge(x.who),
        dueStyle: 'font-size: var(--t-foot); font-weight: 700; color: ' + col,
        boxStyle: 'width: 26px; height: 26px; flex-shrink: 0; border-radius: 50%; box-sizing: border-box; display: flex; align-items: center; justify-content: center; border: 2px solid ' + (x.done ? 'var(--done)' : 'var(--label3)') + '; background: ' + (x.done ? 'var(--done)' : 'transparent'),
        textStyle: 'font-size: var(--t-sub); font-weight: 700; ' + (x.done ? 'text-decoration: line-through; color: var(--label2)' : '') };
    });

    /* 今週末 */
    var sat = new Date(now.getFullYear(), now.getMonth(), now.getDate() + ((6 - now.getDay() + 7) % 7));
    var sun = now.getDay() === 0 ? new Date(now.getFullYear(), now.getMonth(), now.getDate()) : new Date(sat.getFullYear(), sat.getMonth(), sat.getDate() + 1);
    var wkDays = (now.getDay() === 0 ? [sun] : [sat, sun]).map(function (d) { return { ymd: ymd(d), label: (d.getMonth() + 1) + '/' + d.getDate() + '（' + DOWS[d.getDay()] + '）' }; });
    var apiWent = DEMO || (D.api || 0) >= 47;   /* 行ったボタン（GAS 47 から） */
    var outingsPastVM = {
      show: (D.outingsPast || []).length > 0, open: !!st.outingsPastOpen, expanded: st.outingsPastOpen ? 'true' : 'false',
      label: st.outingsPastOpen ? '過去のお出かけを閉じる ⌃' : '過去のお出かけ（' + (D.outingsPast || []).length + '件）⌄',
      toggle: function () { var op = !self.state.outingsPastOpen, fl = self.state.outingFlash; self.setState({ outingsPastOpen: op }); if (op && fl) { setTimeout(function () { var el = document.querySelector('[data-past-id="' + String(fl).replace(/["\\]/g, '') + '"]'); if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest', behavior: REDUCE() ? 'auto' : 'smooth' }); }, 60); setTimeout(function () { self.setState({ outingFlash: null }); }, 1200); } },   /* 読み直すとシートの順になるので、光らせる行まで動かす */
      items: (D.outingsPast || []).map(function (x) {
        return { name: x.name, meta: [x.arch ? 'アーカイブ' : (x.state === '行った' ? '行った' : x.state === 'やめた' ? 'やめた' : '日が過ぎた'), x.place, x.go || x.date].filter(String).join('・'), canRestore: !!x.arch && self.archiveOk() && x.state !== '行った' && x.state !== 'やめた' && !(x.date && x.date < D.today) && !(x.go && x.go < D.today), restoreLabel: '「' + x.name + '」を戻す', restore: function () { self.archiveItem('outing', x.id, false, 'お出かけ'); },
          id: x.id, canUnwent: x.state === '行った' && !x.arch && apiWent && !(x.date && x.date < D.today), unwentLabel: '「' + x.name + '」を今週末の候補に戻す', unwent: function () { self.wentOuting(x, false); },
          open: function () { self.openDetail('weekend', x.id); }, openLabel: x.name + 'の詳細を見る',
          rowStyle: 'display: flex; align-items: center; gap: 12px; padding: 12px 16px; border-bottom: 1px solid var(--sep); transition: background 1s ease-out; ' + (st.outingFlash === x.id ? 'background: var(--accent-soft)' : '') };
      })
    };
    var outings = (D.outings || []).slice().map(function (x) {   /* 押しても並びが動かないよう、シートの順のまま */
      var mineLike = me1 ? x.like1 : x.like2, likes = [];
      if (x.like1) likes.push({ label: names[0], style: self.badge(names[0]) });
      if (x.like2) likes.push({ label: names[1], style: self.badge(names[1]) });
      var planned = x.state === '決めた' && x.go;
      var gd = planned ? parseYmd(x.go) : null;
      return { isNew: !!marks['weekend:' + x.id], more: moreOf('weekend', x.id), noteStyle: clamp(5, 'font-size: var(--t-foot); color: var(--label); line-height: 1.6'), name: x.name, kind: x.kind, meta: [x.date ? dueLabel(x.date).replace(/（.*）/, '') + 'のイベント' : '', x.place].filter(String).join('・'), note: x.note, url: x.url, hasUrl: !!x.url,
        likes: likes, likeLabel: mineLike ? '行きたい（取り消す）' : '行きたい', like: function () { self.likeOuting(x); }, canWent: apiWent, went: function () { self.wentOuting(x, true); }, wentAria: '「' + x.name + '」に行った',
        planned: !!planned, notPlanned: !planned && x.like1 && x.like2, needBoth: !planned && !(x.like1 && x.like2),
        needText: (x.like1 || x.like2) ? (x.like1 ? names[1] : names[0]) + 'も「行きたい」を押すと、行く日を決められます' : '2人とも「行きたい」を押すと、行く日を決められます',
        goLabel: planned ? (gd.getMonth() + 1) + '/' + gd.getDate() + '（' + DOWS[gd.getDay()] + '）に行く' : '',
        days: wkDays.map(function (w) { return { label: w.label + 'に行く', pick: function () { self.planOuting(x, w.ymd); } }; }),
        unplan: function () { self.planOuting(x, ''); }, edit: function () { self.openOuting(x); }, muse: function () { self.openMuse('outing', x); },
        likeStyle: 'min-height: 44px; padding: 0 16px; border-radius: var(--r-btn); font-size: var(--t-sub); font-weight: 700; cursor: pointer; border: none; ' + (mineLike ? 'background: var(--accent-bg); color: var(--on-accent)' : 'background: var(--accent-soft); color: var(--accent)'),
        cardStyle: 'flex-shrink: 0; width: var(--w-slide); scroll-snap-align: start; box-sizing: border-box; display: flex; flex-direction: column; gap: 8px; padding: 16px; border-radius: var(--r-card); background: ' + (planned ? 'var(--done-soft)' : 'var(--card)') };
    });

    /* 編集シート（担当・買い物・話題） */
    var E = st.editor;
    (function () {   /* 編集シートを開いた時の版を覚える（API 42。保存する時に送る） */
      var ek = E && EDIT_REV[E.kind] && !E.isNew ? EDIT_REV[E.kind] + ':' + E.id : '';
      if (ek === self._edKey) return;
      self._edKey = ek;
      if (ek) { self.editRev = self.editRev || {}; self.editRev[ek] = (self.baseRev || (self.baseRev = revMapOf(D)))[ek] || ''; }
    })();
    var ed = { open: !!E, showSave: !(E && E.kind === 'who'), whoSheet: !!E && E.kind === 'who', duty: !!E && E.kind === 'duty', depart: !!E && E.kind === 'depart', shop: !!E && E.kind === 'shop', topic: !!E && E.kind === 'topic', decide: !!E && E.kind === 'decide', deadline: !!E && E.kind === 'deadline', life: !!E && E.kind === 'life', goal: !!E && E.kind === 'goal', wish: !!E && E.kind === 'wish', outing: !!E && E.kind === 'outing', menu: !!E && E.kind === 'menu', stock: !!E && E.kind === 'stock', chore: !!E && E.kind === 'chore', toshop: !!E && E.kind === 'toShop', textEdit: !!E && (E.kind === 'reply' || E.kind === 'diary' || E.kind === 'verbal'), isNew: !!(E && E.isNew), canDelete: !!(E && !E.isNew && E.kind !== 'depart' && E.kind !== 'who' && E.kind !== 'reply' && E.kind !== 'diary' && E.kind !== 'verbal'), saveLabel: '保存する' };
    if (E) {
      var HEAD = { wish: ['やりたいことを足す', 'やりたいことを直す'], stock: ['家にあるかを足す', '家にあるかを直す'], chore: ['たまの家事を足す', 'たまの家事を直す'], who: ['担当を替える・キャンセル', '担当を替える・キャンセル'], depart: ['家を出る時刻', '家を出る時刻'], duty: ['担当を足す', '担当を直す'], shop: ['買い物を直す', '買い物を直す'], topic: ['話題を足す', '話題を直す'], decide: ['相談を足す', '相談を直す'], deadline: ['期限を足す', '期限を直す'], life: ['イベントを足す', 'イベントを直す'], goal: ['目標を足す', '目標を直す'], outing: ['お出かけの候補を足す', 'お出かけの候補を直す'], menu: ['献立を入れる', '献立を直す'], toShop: ['材料を買い物リストへ', '材料を買い物リストへ'], verbal: ['口頭で決まったこと', '口頭で決まったこと'], reply: ['コメントを直す', 'コメントを直す'], diary: ['日記を直す', '日記を直す'] };
      ed.heading = HEAD[E.kind][E.isNew ? 0 : 1];
      var FIELDS = ['task', 'time', 'rel', 'name', 'qty', 'title', 'url', 'note', 'q', 'options', 'due', 'what', 'place', 'date', 'dish', 'ings', 'how', 'servings', 'ym', 'from', 'next', 'every'];
      FIELDS.forEach(function (k) { ed[k] = E[k] || ''; });
      ed.set = {};
      FIELDS.forEach(function (k) { ed.set[k] = function (ev) { self.editSet(k, ev.target.value); }; });
      ed.cancel = function () { self.setState({ editor: null }); };
      if (E.kind === 'duty') {
        ed.whoChips = names.concat(['家族']).map(function (n) { var on = E.who === n; return { label: n, pressed: on ? 'true' : 'false', style: pill(on, self.person(n).ink), pick: function () { self.editSet('who', n); } }; });
        ed.showKind = !E.routine || E.isNew;
        ed.isRoutine = !!E.routine && !E.isNew;
        ed.skipLabel = E.skipToday ? '今日もやる（キャンセルをやめる）' : '今日はキャンセル（くり返しはそのまま）';
        ed.toggleSkip = function () { self.skipToday(E.id, !E.skipToday); };
        ed.once = !!E.once;
        ed.date = E.date || '';
        ed.set.date = function (ev) { self.editSet('date', ev.target.value); };
        var tdy = (self.state.data || {}).today || ymd(new Date()), tmr = (function () { var x = parseYmd(tdy); x.setDate(x.getDate() + 1); return ymd(x); })();
        ed.dateChips = [[tdy, '今日'], [tmr, '明日']].map(function (x) { var on = E.date === x[0]; return { label: x[1], pressed: on ? 'true' : 'false', style: pill(on), pick: function () { self.editSet('date', x[0]); } }; });
        ed.kindChips = [['once', '日にちを決める'], ['repeat', 'くり返し']].map(function (k) { var on = (k[0] === 'once') === !!E.once; return { label: k[1], pressed: on ? 'true' : 'false', style: pill(on), pick: function () { self.editSet('once', k[0] === 'once'); } }; });
        ed.repeat = !E.once;
        var days = ruleDays(E.rule || '毎日');
        ed.dayChips = DOWS.map(function (dn, i) { return { label: dn, pressed: days[i] ? 'true' : 'false', style: pill(days[i]) + '; flex: 1; min-width: 0; padding: 0', pick: function () {
          var cur = self.state.editor.rule || '毎日', on2 = ruleDays(cur);
          if (cur === '毎日') { on2 = DOWS.map(function (_, k) { return k === i; }); }   /* 「毎日」から曜日を押したら、その曜日だけにする */
          else { on2[i] = !on2[i]; if (!on2.some(Boolean)) return; }
          self.editSet('rule', daysRule(on2));
        } }; });
        ed.ruleText = ruleWords(E.rule || '毎日');
        ed.rulePresets = [['毎日', '毎日'], ['平日', '平日'], ['土日', '土日']].map(function (r) { var on = (E.rule || '毎日') === r[0]; return { label: r[1], pressed: on ? 'true' : 'false', style: pill(on), pick: function () { self.editSet('rule', r[0]); } }; });
        ed.save = function () { self.saveDuty(); }; ed.del = function () { self.deleteDuty(); };
        /* 大項目と小項目（GAS 17 から） */
        var allD = (self.state.data || {}).dutiesAll || [];
        var myKids = allD.filter(function (x) { return x.parent === E.id; });
        var prow0 = E.parent ? allD.filter(function (x) { return x.id === E.parent; })[0] : null;
        ed.isChild = !!E.parent; ed.notChild = !E.parent;
        ed.childHint = prow0 ? '時刻・担当・曜日は大項目「' + prow0.task + '」と同じです。大項目を済にすると、小項目も全部済になります。' : '';
        ed.showParent = self.dutyApi() && !myKids.length;
        var tops = allD.filter(function (x) { return !x.parent && x.id !== E.id; }).sort(function (a, b) { return (a.t == null ? 99999 : a.t) - (b.t == null ? 99999 : b.t); });
        ed.parentChips = [{ id: '', label: 'なし（ふつうの担当）' }].concat(tops.map(function (x) { return { id: x.id, label: (x.t != null ? hm(x.t) + ' ' : '') + x.task }; })).map(function (x) {
          var on = (E.parent || '') === x.id;
          return { label: x.label, pressed: on ? 'true' : 'false', style: pill(on), pick: function () { self.editSet('parent', x.id); } };
        });
        ed.hasKids = myKids.length > 0;
        ed.kidsText = myKids.length ? '小項目：' + myKids.map(function (x) { return x.task; }).join('、') : '';
        ed.canAddChild = self.dutyApi() && !E.isNew && !E.parent;
        /* Museに渡さない（健康に近い担当など。Muse の一覧・履歴に出さない） */
        var privByParent = !!(prow0 && prow0.priv);
        ed.showPriv = self.privApi();
        ed.privPressed = (E.priv || privByParent) ? 'true' : 'false';
        ed.privStyle = pill(!!(E.priv || privByParent)) + (privByParent ? '; opacity: .6' : '');
        ed.privLabel = privByParent ? 'Museに渡さない（大項目と同じ）' : 'Museに渡さない';
        ed.togglePriv = function () { if (!privByParent) self.editSet('priv', !E.priv); };
        ed.addChild = function () { self.setState({ editor: null }); setTimeout(function () { self.openDuty(null, E.id); }, 0); };
        ed.canAskOther = !E.isNew && !E.parent && self.askDates(E.id).length > 0;
        ed.askOther = function () { self.setState({ editor: { kind: 'who', isNew: false, id: E.id, task: E.task, dutyId: E.id } }); };
        /* 出発に合わせる：時刻の代わりに「出発のN分前」で持つ */
        var dep0 = self.departMin();
        ed.showTime = !E.relOn;
        ed.relOn = !!E.relOn; ed.relPressed = E.relOn ? 'true' : 'false';
        ed.relStyle = pill(!!E.relOn) + '; align-self: flex-start';
        ed.toggleRel = function () {
          var cur = self.state.editor, on = !cur.relOn, e2 = Object.assign({}, cur, { relOn: on });
          if (on && (cur.rel === '' || cur.rel == null)) { var tm0 = minOf(cur.time); e2.rel = String(dep0 != null && tm0 != null && tm0 <= dep0 ? dep0 - tm0 : 0); }
          if (!on && dep0 != null) e2.time = hhmm(Math.max(0, dep0 - (parseInt(cur.rel, 10) || 0)));
          self.setState({ editor: e2 });
        };
        var relN = parseInt(String(E.rel || '0'), 10) || 0;
        ed.relHint = dep0 == null ? '家を出る時刻が決まっていません' : '家を出る ' + hhmm(dep0).replace(/^0/, '') + ' → この担当は ' + hhmm(Math.max(0, dep0 - relN)).replace(/^0/, '') + '。家を出る時刻を変えると、一緒にずれます（0分前＝出発ちょうど）';
      } else if (E.kind === 'who') {
        var wd = self.todayDuty(E.dutyId), me0 = self.meWho(), acts = [];
        ed.save = function () {}; ed.del = function () {};
        if (wd) {
          ed.whoNow = '今日の担当：' + wd.who + (wd.orig ? '（いつもは' + wd.orig + '）' : '');
          if (wd.who !== me0) acts.push({ label: '今日は自分がやる', sub: '今日の担当を' + me0 + 'にします。いつもの担当はそのまま', go: function () { self.swapToMe(wd, true); }, primary: true });
          if (wd.who === me0 && !wd.orig) acts.push({ label: '代わってほしいと頼む', sub: '申し送りで' + self.otherWho() + 'に頼みます。「代わる」を押してもらえたら替わります', go: function () { self.setState({ editor: null }); self.openNoteFor(wd.task, wd.id, 'swap', wd.who); }, primary: true });
          if (wd.orig) {
            var askedOk = ((self.state.data || {}).notes || []).some(function (n) { return n.ask === 'swap' && n.answer === 'ok' && n.taskId === wd.id && n.askDate === (self.state.data || {}).today && n.to === wd.who; });
            var doneT = !!((self.state.data || {}).done || {})[wd.id];
            if (wd.orig === me0 && self.swapApi() && !doneT) acts.push({ label: 'やっぱり自分でやる', sub: wd.who + 'に申し送りで知らせて、今日の担当を' + me0 + 'に戻します', go: function () { self.cancelSwap(wd.id, (self.state.data || {}).today, wd.task); } });
            else if (wd.who === me0 && askedOk && self.pendingAsk(wd.id, (self.state.data || {}).today)) acts.push({ label: '戻してもらえるか頼んであります', sub: wd.orig + 'の返事があるまでは、今日の担当は' + me0 + 'のままです', go: function () {} });
            else if (wd.who === me0 && askedOk) acts.push({ label: '戻してもらえる？と頼む', sub: '頼まれて引き受けた担当です。' + wd.orig + 'に申し送りで頼みます', go: function () { self.askBack(wd.id, (self.state.data || {}).today, wd.task, wd.orig); } });
            else if (!doneT) acts.push({ label: 'いつもの担当に戻す', sub: '今日の入れ替えをやめて、' + wd.orig + 'に戻します', go: function () { self.swapToMe(wd, false); } });
          }
          if (!((self.state.data || {}).done || {})[wd.id] && (wd.who === me0 || wd.who === '家族')) acts.push({ label: '今日はキャンセル', sub: '雨などで今日はやらない時に。今日の流れの下に移り、「戻す」で戻せます（くり返しはそのまま）', go: function () { self.skipToday(wd.id, true); } });
          acts.push({ label: 'いつもの担当を変える', sub: 'くり返しの決まりを変えます（明日からも）', go: function () { var x = wd; self.setState({ editor: null }); setTimeout(function () { self.openDuty(x); }, 0); } });
        } else { ed.whoNow = '今日はこの担当の日ではありません'; }
        var row0 = self.dutyRow(E.dutyId);
        ed.askDays = self.askDates(E.dutyId).map(function (k) {
          var s0 = self.askState(E.dutyId, k), w = self.askDayWord(k);
          var armed = self.state.cancelArm === k + '|' + E.dutyId;
          return { label: w, sub: armed ? 'もう一度で自分でやる' : s0 === 'ok' ? '代わってもらう' : s0 === 'asked' ? '返事待ち' : '頼む', pressed: s0 ? 'true' : 'false',
            style: pill(!!s0) + '; display: flex; flex-direction: column; align-items: center; gap: 0; min-height: 52px; line-height: 1.3' + (s0 === 'asked' ? '; opacity: .6' : '') + (armed ? '; background: var(--danger); color: #FFFFFF' : ''),
            go: function () {
              if (s0 === 'ok' && self.swapApi() && self.swapAhead(E.dutyId, k)) { self.tapCancelSwap(E.dutyId, k, E.task); return; }
              if (s0) { self.showToast(s0 === 'ok' ? w + 'は' + self.otherWho() + 'が代わってくれます' : w + 'はもう頼んであります（返事待ち）', null); return; }
              self.setState({ editor: null }); self.openNoteFor(E.task, E.dutyId, 'swap', self.otherWho(), k); } };
        });
        ed.hasAskDays = ed.askDays.length > 0;
        ed.askDaysHint = '日を押すと、' + self.otherWho() + 'への申し送りで頼めます。「代わる」を押してもらえたら、その日だけ替わります' + (row0 && !row0.date ? '（いつもの担当はそのまま）' : '') + (self.swapApi() && ed.askDays.some(function (c) { return c.sub === '代わってもらう'; }) ? '。「代わってもらう」の日は、2回押すと自分でやるに戻せます' : '');
        ed.whoActs = acts.map(function (a) { return { label: a.label, sub: a.sub, go: a.go, cls: a.primary ? 'btn btn-fill' : 'btn btn-gray' }; });
      } else if (E.kind === 'topic') {
        ed.highPressed = E.high ? 'true' : 'false'; ed.highStyle = pill(!!E.high) + '; align-self: flex-start';
        ed.toggleHigh = function () { self.editSet('high', !self.state.editor.high); };
        ed.topicNew = !!E.isNew; ed.topicOld = !E.isNew; ed.topicNoteMax = (DEMO || ((self.state.data || {}).api || 0) >= 45) ? 2000 : 200;   /* GAS 45 から説明は2000字 */
        ed.toArchivePressed = E.toArchive ? 'true' : 'false'; ed.toArchiveStyle = pill(!!E.toArchive) + '; align-self: flex-start';
        ed.toggleToArchive = function () { self.editSet('toArchive', !self.state.editor.toArchive); };
        ed.archiveNow = function () { var tt = ((self.state.data || {}).topics || []).filter(function (x) { return x.id === E.id; })[0]; if (tt) self.archiveTopic(tt, true); };
        ed.save = function () { self.saveTopic(); }; ed.del = function () { self.deleteTopic(); };   /* 直下の「消す」は下で「アーカイブする」に差し替える */
      } else if (E.kind === 'depart') {
        ed.save = function () { self.saveDepart(); }; ed.del = function () {};
        var nRel = ((self.state.data || {}).dutiesAll || []).filter(function (x) { return x.rel != null; }).length;
        ed.departHint = nRel ? '「家を出る時刻に合わせる」にした担当（' + nRel + '件）も、一緒にずれます。' : '担当を「家を出る時刻に合わせる」にすると、ここを変えた時に一緒にずれます。';
      } else if (E.kind === 'verbal') {
        ed.save = function () { self.saveVerbal(); }; ed.del = function () {};
        ed.noteAria = '決まったこと（一言）'; ed.saveLabel = '口頭で決まりにする'; ed.notePh = '例：○日に見学に行く'; ed.noteMax = 200;
        ed.textHint = '「' + E.q + '」を、口頭で合意したこととして決まりにします。相手に通知が行きます。違っていたら「相談に戻す」で戻せます。';
      } else if (E.kind === 'reply' || E.kind === 'diary') {
        ed.save = function () { if (self.state.editor.kind === 'reply') self.saveReplyEdit(); else self.saveDiaryEdit(); }; ed.del = function () {};
        ed.noteAria = E.kind === 'reply' ? 'コメントの文' : '日記の文'; ed.noteMax = 1000; ed.textHint = '直しても相手には通知しません。';
      } else if (E.kind === 'shop') {
        ed.catChips = shopCats.map(function (c) { var on = E.cat === c; return { label: c, pressed: on ? 'true' : 'false', style: chip(on, '#2C6B52'), pick: function () { self.editSet('cat', c); } }; });
        ed.save = function () { self.saveShopEdit(); }; ed.del = function () { self.deleteShop(); };
        ed.oncePressed = E.once ? 'true' : 'false'; ed.onceStyle = chip(!!E.once, '#2C6B52') + '; align-self: flex-start';
        ed.toggleOnce = function () { self.editSet('once', !self.state.editor.once); };
      } else if (E.kind === 'stock') {
        ed.catChips = shopCats.map(function (c) { var on = E.cat === c; return { label: c, pressed: on ? 'true' : 'false', style: chip(on, '#2C6B52'), pick: function () { self.editSet('cat', on ? '' : c); } }; });
        ed.stockNew = !!E.isNew;
        ed.stateChips = STOCK_STATES.map(function (v) { var on = (E.state || 'ある') === v; return { label: v, pressed: on ? 'true' : 'false', style: pill(on, 'var(--accent)'), pick: function () { self.editSet('state', v); } }; });
        ed.save = function () { self.saveStock(); }; ed.del = function () { self.deleteStock(); };
      } else if (E.kind === 'chore') {
        ed.everyChips = CHORE_EVERY.map(function (v) { var on = (E.every || '1か月') === v; return { label: v, pressed: on ? 'true' : 'false', style: pill(on, 'var(--accent)'), pick: function () { self.editSet('every', v); } }; });
        ed.whoChips = [''].concat(names).map(function (n) { var on = (E.who || '') === n; return { label: n || 'どちらでも', pressed: on ? 'true' : 'false', style: pill(on, n ? self.person(n).ink : 'var(--accent)'), pick: function () { self.editSet('who', n); } }; });
        ed.last = E.last || ''; ed.set.last = function (ev) { self.editSet('last', ev.target.value); };
        ed.save = function () { self.saveChore(); }; ed.del = function () { self.deleteChore(); };
      } else if (E.kind === 'decide') {
        ed.save = function () { self.saveDecision(); }; ed.del = function () { self.deleteDecision(); };
        ed.typePick = !!E.isNew && !E.type; ed.decFields = !ed.typePick; ed.isChoose = E.type !== 'write'; ed.showSave = !ed.typePick;
        ed.typeChips = [['choose', '選ぶ', '選択肢から選んで答える（ひとこと付き）'], ['write', '書いて答える', 'ふたりが文章で答える。「どう思う？」など']].map(function (t) { return { label: t[1], sub: t[2], pick: function () { self.editSet('type', t[0]); } }; });
        ed.noteHint = ed.isChoose ? '2人の答えがそろった時だけ「決まり」にできます。「話したい」は決まりになりません。' : '2人が書いたあと、決まったことを一言書いて「決まり」にします。';
        ed.noteMax = self.decNoteMax(); ed.noteLabel = '説明（長くてもOK・' + ed.noteMax + '字まで）'; if (E.isNew && E.type) ed.heading = E.type === 'write' ? '相談を足す（書いて答える）' : '相談を足す（選ぶ）';
        (function () { var q0 = String(E.q || ''), m = q0.match(/[\n　。]| {1,}/); ed.canSplit = q0.length > 24 && !!m && m.index > 0 && m.index < q0.length - 1 && !String(E.note || '').trim(); ed.splitQ = function () { var q1 = String(self.state.editor.q || ''), m1 = q1.match(/[\n　。]| {1,}/); if (!m1) return; var cut = m1[0] === '。' ? m1.index + 1 : m1.index; self.setState({ editor: Object.assign({}, self.state.editor, { q: q1.slice(0, cut).trim(), note: q1.slice(cut + (m1[0] === '。' ? 0 : m1[0].length)).trim() }) }); }; })();
        ed.resetHint = !E.isNew && ((self.state.data || {}).decisions || []).some(function (x) { return x.id === E.id && (x.a1 || x.a2 || x.state === '決まった'); }); ed.attachOk = self.attachOk(); ed.files = self.attachVM(E.files); ed.canAddFile = (E.files || []).length < self.attachMax() && !E.uploading; ed.attachLabel = '参考の画像・PDF（' + self.attachMax() + 'つまで）'; ed.uploading = !!E.uploading;
        ed.files.forEach(function (ef) { ef.removeLabel = (ef.name || '') + 'を外す'; }); ed.pickFile = function () { self.pickAttach(); };
      } else if (E.kind === 'goal') {
        ed.heading = E.gkind + (E.isNew ? 'を足す' : 'を直す'); ed.goalSmall = E.gkind === '小目標';
        ed.gstateChips = ['進行中', '済', '遅れ'].map(function (v) { var on = (E.gstate || '進行中') === v; return { label: v, pressed: on ? 'true' : 'false', style: pill(on, 'var(--accent)'), pick: function () { self.editSet('gstate', v); } }; });
        ed.save = function () { self.saveGoal(); }; ed.del = function () { self.deleteGoal(); };
      } else if (E.kind === 'wish') {
        ed.heading = E.isNew ? 'やりたいことを足す' : 'やりたいことを直す';
        ed.wmonthChips = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map(function (m) { var on = E.wmonth === m; return { label: m + '月', pressed: on ? 'true' : 'false', style: pill(on, 'var(--accent)') + '; min-width: 0; padding: 0 4px', pick: function () { self.editSet('wmonth', m); } }; });
        ed.wcatChips = ['家族', 'お出かけ', '自分', '仕事', '家'].map(function (c) { var on = E.wcat === c; return { label: c, pressed: on ? 'true' : 'false', style: pill(on, 'var(--accent)'), pick: function () { self.editSet('wcat', on ? '' : c); } }; });
        ed.save = function () { self.saveWish(); }; ed.del = function () { self.deleteWish(); };
      } else if (E.kind === 'life') {
        var lPrepEd = E.lkind === '準備';
        if (lPrepEd) ed.heading = E.isNew ? '準備を足す' : '準備を直す';
        ed.lifePrep = lPrepEd; ed.lifeEvent = !lPrepEd; ed.lifeParent = E.parentWhat ? '「' + E.parentWhat + '」の準備' : ''; ed.hasLifeParent = !!E.parentWhat;
        ed.whoChips = names.concat(['家族']).map(function (n) { var on = E.who === n; return { label: n, pressed: on ? 'true' : 'false', style: pill(on, self.person(n).ink), pick: function () { self.editSet('who', n); } }; });
        ed.save = function () { self.saveLife(); }; ed.del = function () { self.deleteLife(); };
      } else if (E.kind === 'deadline') {
        ed.whoChips = names.concat(['家族']).map(function (n) { var on = E.who === n; return { label: n, pressed: on ? 'true' : 'false', style: pill(on, self.person(n).ink), pick: function () { self.editSet('who', n); } }; });
        ed.save = function () { self.saveDeadline(); }; ed.del = function () { self.deleteDeadline(); };
      } else if (E.kind === 'menu') {
        ed.heading += '　' + E.dateLabel;
        ed.hotcookPressed = E.hotcook ? 'true' : 'false';
        ed.hotcookStyle = chip(!!E.hotcook, '#8A6A0E') + '; align-self: flex-start';
        ed.toggleHotcook = function () { self.editSet('hotcook', !self.state.editor.hotcook); };
        ed.save = function () { self.saveMenu(); }; ed.del = function () { self.deleteMenu(); };
      } else if (E.kind === 'toShop') {
        /* 材料ごとに行き先を選ぶ：買い物リストの分類＋「家にある」。リストにある物は選べない */
        var tsCats = self.shopCatList().concat([AT_HOME]), nSend = 0;
        ed.dish = E.dish; ed.dateLabel = E.dateLabel;
        ed.tsRows = E.rows.map(function (r, i) {
          if (!r.onList && r.cat !== AT_HOME) nSend += 1;
          return { name: r.name, qty: r.qty, onList: r.onList, canPick: !r.onList,
            aria: r.name + 'をどこで買うか',
            chips: r.onList ? [] : tsCats.map(function (c) { var on = r.cat === c; return { label: shortCat(c), aria: c, pressed: on ? 'true' : 'false', style: chip(on, c === AT_HOME ? '#55605A' : '#2C6B52'), pick: function () { self.setToShopCat(i, c); } }; }) };
        });
        ed.tsNote = E.rows.some(function (r) { return r.onList; }) ? '「リストにある」品は、まだ買っていない物がリストに入っているので送りません。' : '';
        ed.saveLabel = nSend ? nSend + '品をまとめて送る' : '送る物はありません';
        ed.save = function () { self.sendToShop(); }; ed.del = function () {};
      } else if (E.kind === 'outing') {
        ed.okindChips = ['公園', '行くところ', 'イベント'].map(function (k) { var on = E.okind === k; return { label: k, pressed: on ? 'true' : 'false', style: pill(on), pick: function () { self.editSet('okind', k); } }; });
        ed.save = function () { self.saveOuting(); }; ed.del = function () { self.deleteOuting(); };
      } else {
        ed.save = function () { self.saveTopic(); }; ed.del = function () { self.deleteTopic(); };
      }
      ed.close = function () { self.setState({ editor: null }); };
      ed.noTimeOn = E.kind === 'duty' && !E.time;
      ed.noTime = ed.noTimeOn ? 'true' : 'false';
      ed.noTimeStyle = pill(ed.noTimeOn) + '; flex-shrink: 0; min-height: 48px';
      ed.toggleNoTime = function () { var e2 = self.state.editor; self.editSet('time', e2.time ? '' : (e2.lastTime || pad(Math.min(23, new Date().getHours() + 1)) + ':00')); if (e2.time) self.editSet('lastTime', e2.time); };
      /* 消すは2回押し：1回目で「本当に消す」に変わる */
      var del0 = ed.del;
      var kidsN = E.kind === 'duty' ? (((self.state.data || {}).dutiesAll || []).filter(function (x) { return x.parent === E.id; }).length) : 0;
      ed.delLabel = E.confirmDel ? '本当に消す（もう一度押す）' : (kidsN ? '消す（小項目' + kidsN + '件も）' : '消す');
      ed.delStyle = 'min-height: 48px; border-radius: var(--r-btn); font-size: var(--t-sub); font-weight: 700; cursor: pointer; ' + (E.confirmDel ? 'border: none; background: var(--danger); color: #FFFFFF' : 'border: none; background: var(--danger-soft); color: var(--danger)');
      ed.del = function () {
        if (self.state.editor && self.state.editor.confirmDel) { del0(); return; }
        self.editSet('confirmDel', true);
        clearTimeout(self.delTimer);
        self.delTimer = setTimeout(function () { if (self.state.editor && self.state.editor.confirmDel) self.editSet('confirmDel', false); }, 4000);
      };
      /* 話題は消さずにアーカイブへ（2回押しは要らない。トーストの「元に戻す」で戻せる） */
      if (E.kind === 'topic') {
        ed.delLabel = 'アーカイブする';
        ed.delStyle = 'min-height: 48px; border-radius: var(--r-btn); font-size: var(--t-sub); font-weight: 700; cursor: pointer; border: none; background: var(--fill); color: var(--label)';
        ed.del = function () { ed.archiveNow(); };
      }
      /* お出かけ・相談も消さずにアーカイブへ（GAS 28から。古いGASでは今まで通り消す） */
      if ((E.kind === 'outing' || E.kind === 'decide') && !E.isNew && self.archiveOk()) {
        ed.delLabel = 'アーカイブする';
        ed.delStyle = 'min-height: 48px; border-radius: var(--r-btn); font-size: var(--t-sub); font-weight: 700; cursor: pointer; border: none; background: var(--fill); color: var(--label)';
        ed.del = function () { var id = E.id; self.setState({ editor: null }); self.archiveItem(E.kind === 'outing' ? 'outing' : 'decision', id, true, E.kind === 'outing' ? 'お出かけ' : '相談'); };
      }
    }

    var lazy = {};
    var skelH = { diary: 260, week: 540, shop: 520, plan: 400, news: 520 };
    this.lazyIds.forEach(function (id) {
      var m = !!st.mounted[id], s = !!st.seen[id];
      lazy[id] = {
        on: m, off: !m,
        wrapStyle: 'transition: opacity .8s cubic-bezier(.2,.8,.2,1), transform .8s cubic-bezier(.2,.8,.2,1); ' + (s ? 'opacity: 1; transform: none' : 'opacity: 0; transform: translateY(32px)'),
        skelStyle: 'margin: 24px 16px 8px; height: ' + skelH[id] + 'px; border-radius: var(--r-card); background: linear-gradient(90deg, var(--fill) 0%, var(--card2) 50%, var(--fill) 100%); background-size: 780px 100%; animation: shimmer 1.4s linear infinite'
      };
    });

    /* 健康（見るだけ）：直近7日の歩数と、犬の散歩。中身は health API（人1の鍵だけ）から、タブを開いた時に読む */
    var H0 = st.health, hl = { ok: false, hasMsg: false, msg: '', cards: [], cols: [], insight: [], insightSrc: '', hero: { stats: [] }, ranges: [], chart: {}, records: [], weekday: [], walkRows: [], years: [], note: '', loading: false, skel: [], reload: function () { self.loadHealth(false, true); } };
    if (D.canHealth) {
      var HD = H0 && H0.data;
      hl.loading = !H0; hl.skel = [150, 110, 300].map(function (h, i) { return { style: 'margin: 0 16px; height: ' + h + 'px; border-radius: var(--r-card); background: linear-gradient(90deg, var(--fill) 0%, var(--card2) 50%, var(--fill) 100%); background-size: 780px 100%; animation: shimmer 1.4s linear ' + (i * 0.12) + 's infinite' }; });
      hl.msg = !H0 ? '' : H0.st === 'cfg' ? 'まだ歩数のシートにつながっていません。' : H0.st === 'err' ? '読み込めませんでした。右上の「更新」でもう一度。' : '';
      hl.hasMsg = !!hl.msg;
      if (HD && HD.days && H0.st !== 'cfg') {
        /* 計算と図づくりは、中身・期間・ダークかどうか・時（文の切り替え）が変わった時だけ（描き直しのたびに作らない） */
        var hvKey = [H0.at, st.hlRange, !!st.hlMore, !!st.hlNote, window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches, new Date().getHours(), ymd(new Date())].join('|');
        if (self._hvKey !== hvKey || !self._hv) { if (self._hvKey) requestAnimationFrame(function () { hlTip.hide(); }); self._hv = self.healthView(HD); self._hvKey = hvKey; }   /* 描き直したら古い吹き出しは消す */
        hl = Object.assign(hl, self._hv); hl.ok = true;
      }
    }

    /* ピックアップニュース */
    var goals = [{ id: 'all', label: 'すべて' }].concat(D.goals || []);
    /* 調べもの（人1だけ。見るだけ）：夜の調べものとテーマのニュースの「見出しと要点」。中身は research API（人1の鍵だけ）から読む。
       アクション（次の一手）のある物を上に出し、未読の印と下のタブの数字はそれだけに付ける。テーマの情報は下に小さく。8日より前は「過去の分」へ */
    var R0 = st.research, rs = { ok: false, hasMsg: false, msg: '', updatedLabel: '', hasChips: false, chips: [], acts: [], infos: [], picks: [], hasPicks: false, hasActs: false, hasInfos: false, hasUnread: false, unread: 0, asks: [], hasAsks: false, waiting: 0, askHead: '',
      infoMore: { show: false, label: '', go: function () {} }, past: { show: false, open: false, expanded: 'false', label: '', items: [], toggle: function () {}, more: { show: false, label: '', go: function () {} } }, reload: function () {}, readAll: function () {} };
    self._rsDetailCard = null;   /* 判断の材料のシート：今の一覧に残っているカードだけを開く（消えた物・前の人の物を残さない） */
    if (D.canResearch) {
      rs.reload = function () { if (!self._rsRun) self.loadResearch(true); USAGE.add('act:research_reload'); };
      /* 判断待ち（種類「判断」）：夜の見直しが出した「やる？」を、やる／やらない／保留＋一言で返す。ほかの一覧には混ぜない */
      var rThemeLabel0 = function (t) { return String(t || '').replace(/^\s*\d+\s*/, '') || String(t || ''); };
      var rRaw = (R0 && R0.data && R0.data.items) || [], rIsAsk = function (x) { return x.kind === '判断'; };
      var rAll = rRaw.filter(function (x) { return !rIsAsk(x); }), rSeen = self.researchSeen(), rOpen = st.rsOpen || {};
      var rNow = new Date(), rCut = ymd(new Date(rNow.getFullYear(), rNow.getMonth(), rNow.getDate() - 7));
      var rRecent = function (x) { return !x.date || x.date >= rCut; };
      var rUnread = function (x) { return !!x.act && !rSeen[x.id]; };
      rs.ok = !!(R0 && R0.data);
      rs.unread = rAll.filter(rUnread).length;
      /* 返事：GAS の answers に、送ったばかりの返事（rsAns）を重ねる */
      var rAns = Object.assign({}, (R0 && R0.data && R0.data.answers) || {}, st.rsAns || {}), rEdit = st.rsAskEdit || {}, rNotes = st.rsAskNote || {};
      var rAskCut = ymd(new Date(rNow.getFullYear(), rNow.getMonth(), rNow.getDate() - 13));
      var rCanAns = !!(R0 && R0.data && R0.data.answers);   /* 古い GAS（API 38）は answers を返さない。その時は判断のボタンを出さない */
      var rAsk = (rCanAns ? rRaw.filter(rIsAsk) : []).filter(function (x) { var an = rAns[x.id]; return an && an.a ? (an.at || '').slice(0, 10) >= rCut : (!x.date || x.date >= rAskCut); });
      var rWait = rAsk.filter(function (x) { return !(rAns[x.id] && rAns[x.id].a); });
      rs.waiting = rWait.length;
      rAsk = rWait.concat(rAsk.filter(function (x) { return rAns[x.id] && rAns[x.id].a; }));
      rs.asks = rAsk.map(function (x) {
        var an = rAns[x.id] || {}, done = !!an.a && !rEdit[x.id], open = !!rOpen[x.id];
        var md = x.date ? Number(x.date.slice(5, 7)) + '/' + Number(x.date.slice(8, 10)) : '';
        var act = String(x.act || '').replace(/（AI案[^）]*）\s*$/, '');
        var send = function (a) {
          if (self.stale()) return;
          var note = String((self.state.rsAskNote || {})[x.id] != null ? self.state.rsAskNote[x.id] : (an.note || '')).trim().slice(0, 200);
          var prev = (self.state.rsAns || {})[x.id], m = Object.assign({}, self.state.rsAns || {}); m[x.id] = { a: a, note: note, at: ymd(new Date()) };
          var e = Object.assign({}, self.state.rsAskEdit || {}); delete e[x.id];
          self.setState({ rsAns: m, rsAskEdit: e });
          /* 失敗したら、画面だけ戻さずシートから読み直してそろえる。成功したら GAS の返した中身で置き換える */
          self.send('answerResearch', { id: x.id, date: x.date, kind: x.kind, theme: x.theme, title: x.title, from: x.from, answer: a, note: note }, function () {
            var b = Object.assign({}, self.state.rsAns || {}); delete b[x.id]; self.setState({ rsAns: b }); if (!self._rsRun) self.loadResearch(true);
          }).then(function (r) {
            if (!r || !r.ok) return;
            if (r.answer) { var b = Object.assign({}, self.state.rsAns || {}); b[x.id] = r.answer; self.setState({ rsAns: b }); }
            if (r.life) { self.refresh(true); self.showToast('「これから」に準備として入れました', null); }   /* 「準備：」に「やる」：ライフイベントに準備が入った */
            if (r.exported === false && !self._rsExpWarned) { self._rsExpWarned = true; self.showToast(r.why === 'drive' ? '返事は保存しました。夜の見直しへのファイルに写せませんでした（次の返事の時にもう一度写します）' : '返事は保存しました。夜の見直しへの受け渡しはまだつながっていません（設定「判断の返事の共有先」）', null); }
          });
          USAGE.add('act:ask_' + ({ 'やる': 'do', 'やらない': 'no', '保留': 'hold' }[a] || 'x'));
        };
        var btn = function (a, main) { var on = an.a === a; return { label: a, go: function () { send(a); }, pressed: on ? 'true' : 'false',
          style: 'flex: 1; min-height: 44px; border-radius: var(--r-btn); border: none; font-size: var(--t-sub); font-weight: 700; cursor: pointer; ' + (main ? 'background: var(--accent-bg); color: var(--on-accent)' : 'background: var(--fill); color: var(--label)') }; };
        if (st.rsDetail === x.id) self._rsDetailCard = { x: x, btn: btn, an: an, meta: [rThemeLabel0(x.theme), md].filter(String).join('・') };
        return { id: x.id, title: x.title, meta: [rThemeLabel0(x.theme), md].filter(String).join('・'), act: act, hasAct: !!act, body: x.body, hasBody: !!x.body,
          hasDetail: !!x.detail, openDetail: function () { self.setState({ rsDetail: x.id }); USAGE.add('act:ask_detail'); },
          url: /^https:\/\//.test(x.url || '') ? x.url : '', hasUrl: /^https:\/\//.test(x.url || ''),
          wait: !done, done: done, ansLabel: an.a ? an.a + (an.at ? '・' + Number(String(an.at).slice(5, 7)) + '/' + Number(String(an.at).slice(8, 10)) : '') : '', ansNote: an.note || '', hasAnsNote: !!an.note,
          open: open, expanded: open ? 'true' : 'false', moreLabel: open ? '閉じる' : (x.detail ? 'ひとことを書く' : (x.body ? '詳細とひとこと' : 'ひとことを書く')),
          more: function () { var o = Object.assign({}, self.state.rsOpen || {}); if (o[x.id]) delete o[x.id]; else o[x.id] = 1; self.setState({ rsOpen: o }); },
          note: rNotes[x.id] != null ? rNotes[x.id] : (an.note || ''),
          setNote: function (ev) { var n = Object.assign({}, self.state.rsAskNote || {}); n[x.id] = ev.target.value; self.setState({ rsAskNote: n }); },
          change: function () { var e = Object.assign({}, self.state.rsAskEdit || {}); e[x.id] = 1; self.setState({ rsAskEdit: e }); USAGE.add('act:ask_change'); },
          bDo: btn('やる', true), bNo: btn('やらない', false), bHold: btn('保留', false) };
      });
      rs.hasAsks = rs.asks.length > 0;
      rs.askHead = rs.waiting ? '判断待ち ' + rs.waiting + '件' : '判断待ち（返事済み）';
      if (!R0) rs.msg = '読み込み中…';
      else if (R0.st === 'cfg') rs.msg = 'まだつながっていません。設定シートの「調べものシートのID」に、調べもののスプレッドシートのIDを入れると出ます。';
      else if (R0.st === 'err') rs.msg = R0.data ? '読み直せませんでした。前に読んだ物を出しています。' : R0.why === 'head' ? 'シートの1行目に「日付」と「見出し」の列が見つかりませんでした。列の名前を確かめてください。' : '読み込めませんでした。シートの共有と、設定のIDを確かめてください。右上のボタンで読み直せます。';
      else if (!rRaw.length) rs.msg = 'まだありません。夜の調べものが入ると、ここに出ます。';
      rs.hasMsg = !!rs.msg;
      rs.noAsks = !rs.hasAsks; rs.askEmpty = (R0 && R0.data && R0.st !== 'cfg') ? '今はありません。夜の見直しが案を出すと、ここに並びます。' : (rs.msg || '読み込み中…');   /* 読み込み中・失敗を「今はありません」に見せない */
      if (R0 && R0.okAt) { var rAt = new Date(R0.okAt); rs.updatedLabel = (rs.unread ? '未読 ' + rs.unread + '件・' : '') + rAt.getHours() + ':' + ('0' + rAt.getMinutes()).slice(-2) + ' 更新'; }
      /* テーマの切り替え：シートにあるテーマだけ（頭の数字の順）。数は、過去の分を除いた件数 */
      var rLive = function (x) { return rRecent(x) || rUnread(x); };
      var rThemes = []; rAll.forEach(function (x) { if (x.theme && rThemes.indexOf(x.theme) < 0) rThemes.push(x.theme); });
      var rNum = function (t) { var m = String(t).match(/^\s*(\d+)/); return m ? Number(m[1]) : 999; };
      rThemes.sort(function (a, b) { return (rNum(a) - rNum(b)) || (a < b ? -1 : a > b ? 1 : 0); });
      /* ピックアップ（v131。2026-12-19 持ち主の判断）：Muse が足すニュース（WAGAYA DB の「ニュース」）も、調べものの中の1つの区切りとして出す。
         別のセクション「ニュース」は人1には出さない。押すと今までどおりニュースの詳細（コメント・ピン留め）が開く */
      var rPicks = D.news || [];
      var rTheme = st.rsTheme === '_pick' && rPicks.length ? '_pick' : rThemes.indexOf(st.rsTheme) >= 0 ? st.rsTheme : 'all';
      /* v120（デザイナー役の見直し）：札の名前は頭の数字を外す。数は「未読のアクション」だけ（0 は出さない）。この1週間の物が無いテーマは字を薄く */
      var rThemeLabel = function (t) { return String(t || '').replace(/^\s*\d+\s*/, '') || String(t || ''); };
      rs.hasChips = rThemes.length + (rPicks.length ? 1 : 0) > 1;
      rs.chips = [{ id: 'all', label: 'すべて' }].concat(rThemes.map(function (t) { return { id: t, label: rThemeLabel(t) }; }), rPicks.length ? [{ id: '_pick', label: 'ピックアップ' }] : []).map(function (c) {
        var on = c.id === rTheme, inT = function (x) { return c.id === 'all' || x.theme === c.id; };
        var cnt = rAll.filter(function (x) { return inT(x) && rUnread(x); }).length, live = c.id === '_pick' || rAll.some(function (x) { return inT(x) && rLive(x); });
        return { label: c.label, count: cnt, hasCount: cnt > 0, pressed: on ? 'true' : 'false', aria: c.label + (cnt ? '（未読 ' + cnt + '件）' : ''),
          pick: function () { self.setState({ rsTheme: c.id, rsOpen: {}, rsInfoAll: false, rsPastOpen: false, rsPastAll: false }); USAGE.add('act:research_theme'); },
          style: 'flex-shrink: 0; display: flex; align-items: center; gap: 8px; min-height: 44px; padding: 0 16px; border-radius: var(--r-chip); border: none; font-size: var(--t-sub); font-weight: 700; cursor: pointer; transition: background .2s, color .2s; ' + (on ? 'background: var(--accent-bg); color: var(--on-accent)' : 'background: var(--card); color: ' + (live ? 'var(--label)' : 'var(--label2)')),
          countStyle: 'min-width: 20px; height: 20px; padding: 0 4px; box-sizing: border-box; border-radius: var(--r-btn); display: inline-flex; align-items: center; justify-content: center; font-size: var(--t-cap); ' + (on ? 'background: rgba(255,255,255,.2)' : 'background: var(--accent-soft); color: var(--accent)') };
      });
      var rFl = rTheme === 'all' ? rAll : rAll.filter(function (x) { return x.theme === rTheme; });
      /* カード（アクションあり）：主役は「次の一手」の文。もとの見出しは下に小さく。「（AI案）」は文の末尾から外して札にする。
         行（テーマの情報・過去の分）：1枚の中に線で区切って並べ、行を押すと開く */
      var rVM = function (x, i) {
        var url = /^https:\/\//.test(x.url || '') ? x.url : '';   /* GAS も https だけ返すが、画面でも確かめる */
        var more = !!(x.body || url) || rCanAns, open = more && !!rOpen[x.id], un = rUnread(x);
        var rowMore = more || !!x.act || rCanAns, rowOpen = rowMore && !!rOpen[x.id];   /* 取り込むボタンは開いた中にあるので、中身が無い行も開ける */
        var md = x.date ? Number(x.date.slice(5, 7)) + '/' + Number(x.date.slice(8, 10)) : '';
        var ai = /（AI案[^）]*）\s*$/.test(x.act || ''), act = String(x.act || '').replace(/（AI案[^）]*）\s*$/, '');
        var kind = x.kind && x.kind !== '調べもの' ? x.kind : '', meta = [rThemeLabel(x.theme), md].filter(String).join('・');
        var mark = function () { if (x.act) self.markResearch([x.id]); };   /* 既読は端末に id だけ覚える */
        var flip = function () { var o = Object.assign({}, self.state.rsOpen || {}); if (o[x.id]) delete o[x.id]; else { o[x.id] = 1; mark(); } self.setState({ rsOpen: o, rsTick: (self.state.rsTick || 0) + 1 }); USAGE.add('act:research_open'); };
        /* 取り込む（v128。2026-12-17 持ち主の決定）：いいと思った案を、返事「やる」＋ひとことで判断の返事に入れる（GAS は変えない）。
           毎晩2:31の取り込みが、種類が「判断」でない「やる」を、そのテーマの受け取り箱へ届ける。取り消しは返事を空にする */
        var tan = rAns[x.id] || {}, took = tan.a === 'やる';
        var tSend = function (a2) {
          if (self.stale()) return;
          var note = a2 ? String((self.state.rsAskNote || {})[x.id] != null ? self.state.rsAskNote[x.id] : (tan.note || '')).trim().slice(0, 200) : '';
          var m = Object.assign({}, self.state.rsAns || {}); m[x.id] = { a: a2, note: note, at: ymd(new Date()) };
          self.setState({ rsAns: m });
          if (a2) mark();
          self.send('answerResearch', { id: x.id, date: x.date, kind: x.kind || '調べもの', theme: x.theme, title: x.title, from: x.from, answer: a2, note: note }, function () {
            var b = Object.assign({}, self.state.rsAns || {}); delete b[x.id]; self.setState({ rsAns: b }); if (!self._rsRun) self.loadResearch(true);
          }).then(function (r) {
            if (!r || !r.ok) return;
            if (r.answer) { var b = Object.assign({}, self.state.rsAns || {}); b[x.id] = r.answer; self.setState({ rsAns: b }); }
            if (r.exported === false && !self._rsExpWarned) { self._rsExpWarned = true; self.showToast('保存しました。夜の見直しへの受け渡しに写せませんでした（次の時にもう一度写します）', null); }
            else if (a2) self.showToast('取り込みました。今夜、テーマの受け取り箱に入ります', null);
          });
          USAGE.add(a2 ? 'act:research_take' : 'act:research_untake');
        };
        var tAt = took && tan.at ? Number(String(tan.at).slice(5, 7)) + '/' + Number(String(tan.at).slice(8, 10)) : '';
        var takeVM = { canTake: rCanAns, notTaken: rCanAns && !took, took: rCanAns && took, tookLabel: '取り込み済み' + (tAt ? '・' + tAt : ''), tookNote: took ? (tan.note || '') : '', hasTookNote: took && !!tan.note,
          note: rNotes[x.id] != null ? rNotes[x.id] : '', noteAria: x.title + '：どう使いたいか（任意）',
          setNote: function (ev) { var n = Object.assign({}, self.state.rsAskNote || {}); n[x.id] = ev.target.value; self.setState({ rsAskNote: n }); },
          take: function () { tSend('やる'); }, untake: function () { tSend(''); } };
        return Object.assign(takeVM, { title: x.title, act: act, hasAct: !!x.act, ai: ai, tag: kind, hasTag: !!kind, body: x.body, hasBody: !!x.body, url: url, hasUrl: !!url,
          meta: meta, metaLine: [meta, kind].filter(String).join('・'), unread: un,
          hasMore: more, open: open, expanded: open ? 'true' : 'false', btn: open ? '閉じる' : '詳細を見る',
          rowMore: rowMore, rowPlain: !rowMore, rowOpen: rowOpen, rowExpanded: rowOpen ? 'true' : 'false',
          actStyle: 'font-size: var(--t-body); line-height: 1.5; overflow-wrap: anywhere; font-weight: ' + (un ? '700' : '400'),
          rowStyle: 'display: flex; flex-direction: column' + (i > 0 ? '; border-top: 1px solid var(--sep)' : ''),
          chevStyle: 'flex-shrink: 0; color: var(--label3); transition: transform .2s; transform: rotate(' + (rowOpen ? '180deg' : '0deg') + ')',
          tap: flip,
          read: function () { mark(); self.setState({ rsTick: (self.state.rsTick || 0) + 1 }); USAGE.add('act:research_read'); } });
      };
      var rActs = rFl.filter(function (x) { return x.act && rLive(x); });
      /* 未読を先に（それぞれ新しい順）。並びは読み込んだ時の既読で決める（開いた・「読んだ」を押したカードが、その場で下へ動かないように） */
      var rSeen0 = (R0 && R0.seen0) || rSeen, rUnread0 = function (x) { return !!x.act && !rSeen0[x.id]; };
      rActs = rActs.filter(rUnread0).concat(rActs.filter(function (x) { return !rUnread0(x); }));
      var rInfos = rFl.filter(function (x) { return !x.act && rRecent(x); }), rPast = rFl.filter(function (x) { return !rLive(x); });
      rs.acts = rActs.map(rVM); rs.hasActs = rActs.length > 0;
      rs.hasUnread = rActs.some(rUnread);
      rs.readAll = function () { self.markResearch(rActs.filter(rUnread).map(function (x) { return x.id; })); self.setState({ rsTick: (self.state.rsTick || 0) + 1 }); USAGE.add('act:research_readall'); };
      rs.infos = (st.rsInfoAll ? rInfos : rInfos.slice(0, 8)).map(rVM); rs.hasInfos = rInfos.length > 0;
      rs.infoMore = { show: !st.rsInfoAll && rInfos.length > 8, label: 'テーマの情報をすべて見る（' + rInfos.length + '件）', go: function () { self.setState({ rsInfoAll: true }); } };
      var rPickOk = self.pinNewsOk(), rPickList = rTheme === '_pick' ? rPicks.concat(D.newsPast || []) : rTheme === 'all' ? rPicks : [];   /* 「ピックアップ」を選んだ時だけ過去のニュースも */
      rs.picks = rPickList.map(function (n, i) {
        var md = (function (d) { var m = String(d || '').match(/^\d{4}-(\d{2})-(\d{2})/); return m ? Number(m[1]) + '/' + Number(m[2]) : String(n.date || ''); })(n.nd);
        var cm = rCount['news:' + n.id];
        return { title: n.title, metaLine: [n.from, md, cm ? 'コメント' + cm + '件' : ''].filter(String).join('・'), aria: n.title + '（詳細を開く）',
          tap: function () { self.openDetail('news', n.id); USAGE.add('act:research_pick'); },
          canPin: rPickOk, pinPressed: n.pin ? 'true' : 'false', pinLabel: (n.pin ? 'ピン留めを外す：' : 'ピン留めする：') + n.title, pinFill: n.pin ? 'currentColor' : 'none',
          pin: function () { self.pinNewsById(n.id, !n.pin); },
          wrapStyle: 'display: flex; align-items: center' + (i > 0 ? '; border-top: 1px solid var(--sep)' : ''),
          rowStyle: 'display: flex; align-items: center; gap: 12px; width: 100%; min-height: 44px; padding: 12px 16px; border: none; background: transparent; text-align: left; cursor: pointer; color: var(--label); font: inherit; flex: 1; min-width: 0' };
      });
      rs.hasPicks = rs.picks.length > 0;
      rs.empty = rs.ok && rAll.length > 0 && !rActs.length && !rInfos.length && !rs.hasPicks && rTheme !== '_pick';
      rs.emptyMsg = rPast.length ? 'この1週間の新しい物はありません。' : 'このテーマの物は、まだありません。';
      var rPastOpen = !!st.rsPastOpen, rPastN = st.rsPastAll ? rPast.length : Math.min(rPast.length, 20);
      rs.past = { show: rPast.length > 0, open: rPastOpen, expanded: rPastOpen ? 'true' : 'false', label: rPastOpen ? '過去の分を閉じる ⌃' : '過去の分（' + rPast.length + '件）⌄',
        toggle: function () { self.setState({ rsPastOpen: !self.state.rsPastOpen }); USAGE.add('act:research_archive'); }, items: rPastOpen ? rPast.slice(0, rPastN).map(rVM) : [],
        more: { show: rPastOpen && rPast.length > rPastN, label: 'さらに見る（残り' + (rPast.length - rPastN) + '件）', go: function () { self.setState({ rsPastAll: true }); } } };   /* 過去の分は20件ずつ（長い一覧を一度に出さない） */
    }
    /* これから（ライフイベント。2人とも）：今月から12か月のイベントと、その準備。過ぎた月でも済んでいない準備があるイベントは残す。もっと先は「もっと先」で */
    var lifeAll = D.lifeEvents, life = { has: Array.isArray(lifeAll), years: [], next: { items: [], has: false, none: true, more: '', hasMore: false }, empty: false, add: function () { self.openLife(null, 'イベント'); } };
    if (life.has) {
      var lNow = todayStr0.slice(0, 7), lEnd = (function () { var d0 = parseYmd(todayStr0); return ymd(new Date(d0.getFullYear() + 1, d0.getMonth(), 1)).slice(0, 7); })();
      var lYm = function (ym) { var m = String(ym || '').match(/^(\d{4})-(\d{2})$/); return m ? m[1] + '年' + Number(m[2]) + '月' : ''; };
      var lEv = lifeAll.filter(function (x) { return x.kind !== '準備'; }).sort(function (a, b) { return a.ym < b.ym ? -1 : a.ym > b.ym ? 1 : 0; }), lKids = {}, lIds = {};
      lEv.forEach(function (x) { lIds[x.id] = 1; });
      lifeAll.filter(function (x) { return x.kind === '準備'; }).forEach(function (x) { var k = lIds[x.parent] ? x.parent : '_'; (lKids[k] = lKids[k] || []).push(x); });
      var lPrep = function (x) {
        return { what: x.what, ym: lYm(x.ym), who: x.who, hasWho: !!x.who, done: !!x.done, badgeStyle: self.badge(x.who || '家族'),
          late: !x.done && !!x.ym && x.ym < lNow, toggle: function () { self.toggleLife(x); }, edit: function () { self.openLife(x); },
          ymStyle: 'font-size: var(--t-cap); font-weight: 700; color: ' + (!x.done && x.ym && x.ym < lNow ? 'var(--danger)' : 'var(--label2)'),
          boxStyle: 'width: 24px; height: 24px; flex-shrink: 0; border-radius: 50%; box-sizing: border-box; display: flex; align-items: center; justify-content: center; border: 2px solid ' + (x.done ? 'var(--done)' : 'var(--label3)') + '; background: ' + (x.done ? 'var(--done)' : 'transparent'),
          textStyle: 'font-size: var(--t-sub); font-weight: 600; line-height: 1.45; overflow-wrap: anywhere; ' + (x.done ? 'text-decoration: line-through; color: var(--label2)' : '') };
      };
      var lOpen = function (x) { return (lKids[x.id] || []).some(function (k) { return !k.done && k.ym < lEnd; }); };   /* 先のイベントでも、1年以内の済んでいない準備があれば出す */
      var lNear = lEv.filter(function (x) { return (x.ym >= lNow && x.ym < lEnd) || (x.ym < lEnd && lOpen(x)) || (x.ym < lNow && !x.done && x.ym >= ymd(new Date(parseYmd(todayStr0).getFullYear(), parseYmd(todayStr0).getMonth() - 1, 1)).slice(0, 7)); });
      var lFar = lEv.filter(function (x) { return lNear.indexOf(x) < 0 && x.ym >= lEnd; });
      /* v124 見直し（UIデザイナーの案）：一番上に「次にやること」（強調はここだけ）。下は年ごとの区切り＋双子の年齢。担当は文字。済みはたたむ。先の年はたたむ */
      var lMon = function (ym) { var m = String(ym || '').match(/^(\d{4})-(\d{2})$/); return m ? Number(m[1]) * 12 + Number(m[2]) - 1 : null; };
      var lNowM = lMon(lNow);
      var lSpan = function (n) { return n >= 12 ? Math.floor(n / 12) + '年' + (n % 12 ? n % 12 + 'か月' : '') : n + 'か月'; };
      var lDue = function (ym) { var d = lMon(ym); if (d == null) return ''; d -= lNowM; return d === 0 ? '今月まで' : d > 0 ? 'あと' + lSpan(d) : lSpan(-d) + '過ぎ'; };
      var lAway = function (ym) { var d = lMon(ym); if (d == null) return ''; d -= lNowM; return d === 0 ? '今月' : d > 0 ? 'あと' + lSpan(d) : lSpan(-d) + '前'; };
      var lWhoOn = whoSel === 'all';   /* 人で絞っている時は担当を書かない（言わなくても分かる） */
      var lMine = function (x) { return whoSel === 'all' || !x.who || x.who === whoSel; };
      var lEvOf = {}; lEv.forEach(function (x) { lEvOf[x.id] = x; });
      var lSubStyle = function (x) { var d = lMon(x.ym), late = !x.done && d != null && d < lNowM, now0 = !x.done && d === lNowM;
        return 'font-size: var(--t-foot); font-weight: ' + (late || now0 ? 700 : 400) + '; color: ' + (late ? '#FF3B30' : now0 ? 'var(--accent)' : 'var(--label2)'); };
      var lRow = function (x, withEvent) {
        var parts = [];
        if (withEvent && lEvOf[x.parent]) parts.push(lEvOf[x.parent].what.replace(/^見本：/, ''));
        parts.push(x.done ? '済み' : (lYm(x.ym) ? lDue(x.ym) : ''));
        if (lWhoOn && x.who) parts.push(x.who);
        return { what: x.what, sub: parts.filter(String).join(' · '), subStyle: lSubStyle(x), done: !!x.done,
          toggle: function () { self.toggleLife(x); }, edit: function () { self.openLife(x); },
          boxStyle: 'width: 24px; height: 24px; flex-shrink: 0; border-radius: 50%; box-sizing: border-box; display: flex; align-items: center; justify-content: center; border: 2px solid ' + (x.done ? 'var(--done)' : 'var(--label3)') + '; background: ' + (x.done ? 'var(--done)' : 'transparent'),
          textStyle: 'font-size: var(--t-sub); font-weight: 600; line-height: 1.45; overflow-wrap: anywhere; color: ' + (x.done ? 'var(--label2)' : 'var(--label)') };
      };
      /* 次にやること：済んでいない準備を、過ぎた物→今月→近い順に3件まで（行事をまたぐ。人で絞った時は同じ条件で） */
      var lOpenAll = lifeAll.filter(function (x) { return x.kind === '準備' && !x.done && lMine(x); }).sort(function (a, b) {
        return (a.ym || '9999') < (b.ym || '9999') ? -1 : (a.ym || '9999') > (b.ym || '9999') ? 1 : ((lEvOf[a.parent] || {}).ym || '') < ((lEvOf[b.parent] || {}).ym || '') ? -1 : 1; });
      life.next = { items: lOpenAll.slice(0, 3).map(function (x) { return lRow(x, true); }), more: lOpenAll.length > 3 ? 'ほか ' + (lOpenAll.length - 3) + '件' : '' };
      life.next.has = life.next.items.length > 0; life.next.none = !life.next.has; life.next.hasMore = !!life.next.more;
      /* 年ごとの区切り。双子の年齢（その年の1月と12月の時点） */
      var lBirth = /^\d{4}-\d{2}-\d{2}$/.test(ui.kidsBirth || '') ? parseYmd(ui.kidsBirth) : null;
      var lAge = function (y) {
        var nb = lBirth; if (!nb) return '';
        var by = nb.getFullYear(), bm = nb.getMonth() + 1, a = function (m) { return y - by - (m < bm ? 1 : 0); }, a1 = Math.max(0, a(1)), a2 = a(12);
        return a2 < 0 ? '' : a1 === a2 ? a1 + '歳' : a1 + '〜' + a2 + '歳';
      };
      var lOpenY = st.lifeYears || {};
      var lEvent = function (x) {
        var kids = (lKids[x.id] || []).slice().sort(function (a, b) { return a.ym < b.ym ? -1 : a.ym > b.ym ? 1 : 0; });
        var open = kids.filter(function (k) { return !k.done; }), done = kids.filter(function (k) { return k.done; }), dOpen = !!(st.lifeDoneOpen || {})[x.id];
        var m = String(x.ym || '').match(/^\d{4}-(\d{2})$/);
        return { what: x.what, mon: m ? Number(m[1]) + '月' : '', away: lAway(x.ym), info: kids.length ? '準備 ' + done.length + '/' + kids.length : '', hasInfo: kids.length > 0,
          allDone: kids.length > 0 && !open.length, preps: open.map(function (k) { return lRow(k, false); }).concat(dOpen ? done.map(function (k) { return lRow(k, false); }) : []),
          hasDone: done.length > 0, doneLabel: dOpen ? '済みをたたむ' : '済み ' + done.length + '件 ›', doneExpanded: dOpen ? 'true' : 'false',
          toggleDone: function () { var o = Object.assign({}, self.state.lifeDoneOpen || {}); if (o[x.id]) delete o[x.id]; else o[x.id] = 1; self.setState({ lifeDoneOpen: o }); },
          edit: function () { self.openLife(x); }, addPrep: function () { self.openLife(null, '準備', x); },
          addText: kids.length ? '準備を足す' : '準備はまだ · 足す', addLabel: x.what + 'の準備を足す' };
      };
      var lYears = [], lYi = {};
      var lPush = function (x, far) {
        var y = Number(String(x.ym).slice(0, 4)) || 0, k = y + (far ? 'f' : 'n');
        if (lYi[k] == null) { lYi[k] = lYears.length; lYears.push({ y: y, far: far, list: [] }); }
        lYears[lYi[k]].list.push(x);
      };
      lNear.forEach(function (x) { lPush(x, false); });
      lFar.forEach(function (x) { lPush(x, true); });
      life.years = lYears.map(function (g) {
        var open = !g.far || !!lOpenY[g.y];
        return { label: g.y + '年', age: lAge(g.y), hasAge: !!lAge(g.y), far: g.far, open: open, events: open ? g.list.map(lEvent) : [],
          countLabel: g.list.length + '件 ' + (open ? '⌃' : '›'), expanded: open ? 'true' : 'false', fold: g.far, plain: !g.far,
          toggle: function () { var o = Object.assign({}, self.state.lifeYears || {}); if (o[g.y]) delete o[g.y]; else o[g.y] = 1; self.setState({ lifeYears: o }); } };
      });
      if (lKids._ && lKids._.length) life.years.push({ label: 'そのほかの準備', age: '', hasAge: false, far: false, open: true, fold: false, plain: true, countLabel: '', expanded: 'true', toggle: function () {},
        events: [{ what: '行事に結びついていない準備', mon: '', away: '', info: '', hasInfo: false, allDone: false, preps: lKids._.map(function (k) { return lRow(k, false); }), hasDone: false, doneLabel: '', doneExpanded: 'false', toggleDone: function () {},
          edit: function () {}, addPrep: function () { self.openLife(null, '準備'); }, addText: '準備を足す', addLabel: '準備を足す' }] });
      life.empty = lEv.length === 0 && !(lKids._ && lKids._.length);
    }
    /* 今年の目標（人1だけ。v123）：大目標1つ・小目標・週の振り返り（日曜の3つの問い） */
    var G0 = st.goals, gl = { noBig: false, ok: !!(G0 && G0.data), loading: !G0 || (!G0.data && G0.st !== 'err'), err: !!(G0 && G0.st === 'err' && !G0.data), big: null, hasBig: false, smalls: [], hasSmalls: false, canAddSmall: true, wish: { has: false, need: false, bars: [], items: [] },
      addBig: function () { self.openGoal(null, '大目標'); }, addSmall: function () { self.openGoal(null, '小目標'); }, reload: function () { if (!self._glRun) self.loadGoals(); } };
    var gWeek = (function () { var d0 = parseYmd(todayStr0); d0.setDate(d0.getDate() - ((d0.getDay() + 6) % 7)); return ymd(d0); })();
    var gStateStyle = function (v) { return 'flex-shrink: 0; padding: 2px 10px; border-radius: 999px; font-size: var(--t-cap); font-weight: 700; ' + (v === '遅れ' ? 'background: var(--fill); color: var(--danger)' : v === '済' ? 'background: var(--fill); color: var(--label2)' : 'background: var(--fill); color: var(--label)'); };   /* 強調色は使わない（目立たせるのは遅れだけ） */
    if (gl.ok) {
      var gItems = G0.data.items || [];
      var gb = gItems.filter(function (x) { return x.kind === '大目標'; })[0];
      if (gb) { gl.big = { what: gb.what, edit: function () { self.openGoal(gb); } }; gl.hasBig = true; }
      gl.smalls = gItems.filter(function (x) { return x.kind !== '大目標'; }).map(function (x, i) {
        return { no: '小目標' + (i + 1), what: x.what, due: x.due ? '期日：' + x.due : '期日なし', state: x.state || '進行中', stateStyle: gStateStyle(x.state || '進行中'), next: x.next, hasNext: !!x.next, done: x.state === '済', edit: function () { self.openGoal(x); } };
      });
      gl.noBig = !gl.hasBig; gl.hasSmalls = gl.smalls.length > 0; gl.canAddSmall = gl.smalls.length < 3;
      var gChecks = G0.data.checks || [], gThis = gChecks.filter(function (c) { return c.week === gWeek; })[0] || { week: gWeek, fun: 0, push: '', rest: '', note: '' };
      var gPick = function (v, cur, patch, label) { var on = cur === v; return { label: label || String(v), pressed: on ? 'true' : 'false', go: function () { self.saveCheck(gWeek, patch); },
        style: 'flex: 1; min-height: 44px; border-radius: var(--r-btn); border: none; font-size: var(--t-sub); font-weight: 700; cursor: pointer; ' + (on ? 'background: var(--accent-bg); color: var(--on-accent)' : 'background: var(--fill); color: var(--label)') }; };
      gl.check = { title: '今週の振り返り（' + Number(gWeek.slice(5, 7)) + '/' + Number(gWeek.slice(8, 10)) + 'の週）',
        funs: [1, 2, 3, 4, 5].map(function (n) { return gPick(n, gThis.fun, { fun: n }); }),
        push: ['はい', 'いいえ'].map(function (v) { return gPick(v, gThis.push, { push: v }); }),
        rest: ['はい', 'いいえ'].map(function (v) { return gPick(v, gThis.rest, { rest: v }); }),
        done: !!(gThis.fun && gThis.push && gThis.rest) };
      /* 直近8週の「楽しく働けたか」：点の高さで並べる（数字が主役。色は強調色1つ） */
      var gPast = gChecks.slice(-8);
      gl.trend = gPast.map(function (c) { return { label: Number(c.week.slice(5, 7)) + '/' + Number(c.week.slice(8, 10)), fun: c.fun || '–', aria: c.week + 'の週：楽しく働けたか ' + (c.fun || 'なし') + '・追い詰めていない ' + (c.push || 'なし') + '・休めた ' + (c.rest || 'なし'),
        barStyle: 'width: 100%; border-radius: 4px 4px 0 0; background: ' + (c.week === gWeek ? 'var(--accent)' : 'var(--label3)') + '; height: ' + Math.max(4, (c.fun || 0) * 12) + 'px' }; });
      gl.hasTrend = gl.trend.length >= 2;
      /* 年間のやりたいこと（v151・GAS 48。docs/health.md）：12月は来年、1月からはその年。月を選ぶ図（今月を最初に選ぶ、年の前なら1月）と、選んだ月の項目。輪は使わない（じぶんの輪は歩数だけ。UX） */
      /* 年：ふだんは今年。12月だけ来年も選べる（今年に項目があれば今年、無ければ来年を最初に出す。開発担当 P1：12月に今年の項目が見えなくならないように） */
      var wNow = parseYmd(todayStr0), wY0 = wNow.getFullYear(), wDec = wNow.getMonth() === 11, wHas = Array.isArray(G0.data.wishes);
      var wYear = st.wishYear === wY0 || (wDec && st.wishYear === wY0 + 1) ? st.wishYear : (wDec && !(G0.data.wishes || []).some(function (w) { return w.year === wY0; }) ? wY0 + 1 : wY0);
      var wCur = wY0 === wYear ? wNow.getMonth() + 1 : 1;
      var wAll = (G0.data.wishes || []).filter(function (w) { return w.year === wYear && w.month >= 1; });
      var wSel = st.wishMonth >= 1 && st.wishMonth <= 12 ? st.wishMonth : wCur;
      var wDn = wAll.filter(function (w) { return w.done; }).length, wN = wAll.length;
      var WEX = { 1: '初詣に行く', 2: '節分の豆まき', 3: '春の服を出す', 4: 'お花見に行く', 5: '公園でピクニック', 6: '雨の日に遊べる所を探す', 7: '水遊びの道具をそろえる', 8: '夏祭りに行く', 9: '防災の備えを見直す', 10: '家族でハイキング（涼しくなる）', 11: '紅葉を見に行く', 12: '大掃除の分担を決める' };
      var setWm = function (m) { self.setState({ wishMonth: m }); if (!REDUCE()) setTimeout(function () { var el = document.querySelector('[data-wish-list]'); if (el && el.animate) el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, easing: 'cubic-bezier(.2,.8,.2,1)' }); }, 0); };
      var wMonth = function (m) { var l = wAll.filter(function (w) { return w.month === m; }); return { list: l, n: l.length, dn: l.filter(function (w) { return w.done; }).length }; };
      var wS = wMonth(wSel);
      gl.wish = {
        has: wHas, need: !wHas, title: wYear + '年のやりたいこと', canYear: wDec, yearLabel: (wYear === wY0 ? wY0 + 1 : wY0) + '年へ', yearGo: function () { self.setState({ wishYear: wYear === wY0 ? wY0 + 1 : wY0, wishMonth: null }); },
        pct: wN ? Math.round(wDn / wN * 100) + '%' : '0%', count: wDn + ' / ' + wN + ' 件済', aria: wYear + '年 ' + wN + '件のうち ' + wDn + '件済',
        bars: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map(function (m) {
          var o = wMonth(m), pc = o.n ? o.dn / o.n : 0, on = m === wSel;
          return { label: String(m), pressed: on ? 'true' : 'false', aria: m + '月 ' + (o.n ? o.n + '件のうち' + o.dn + '件済' : 'まだ無し'), pick: function () { setWm(m); },
            full: o.n > 0 && o.dn === o.n,
            barStyle: 'display: block; width: 12px; border-radius: 4px; transition: height .3s cubic-bezier(.2,.8,.2,1); height: ' + (o.n ? Math.max(4, Math.round(pc * 96)) : 2) + 'px; background: ' + (on ? 'var(--accent)' : 'var(--label3)'),
            labelStyle: 'font-size: var(--t-cap); font-weight: ' + (on ? 700 : 400) + '; color: ' + (on ? 'var(--accent)' : 'var(--label2)') };
        }),
        selLabel: wSel + '月', selCount: wS.n ? wS.dn + ' / ' + wS.n : 'まだ無し',
        prev: function () { setWm(wSel === 1 ? 12 : wSel - 1); }, next: function () { setWm(wSel === 12 ? 1 : wSel + 1); },
        items: wS.list.slice().sort(function (a, b) { return (a.done ? 1 : 0) - (b.done ? 1 : 0) || (a.order || 0) - (b.order || 0); }).map(function (w) {
          return { what: w.what, cat: w.cat, hasCat: !!w.cat, done: w.done, pressed: w.done ? 'true' : 'false', aria: w.what + '、' + (w.done ? '済' : 'まだ'),
            markStyle: 'flex-shrink: 0; width: 22px; height: 22px; border-radius: 50%; box-sizing: border-box; display: flex; align-items: center; justify-content: center; ' + (w.done ? 'background: var(--accent-bg); --tick: var(--on-accent)' : 'border: 2px solid var(--label3)'),
            whatStyle: 'flex: 1; min-width: 0; font-size: var(--t-sub); font-weight: 600; line-height: 1.4; overflow-wrap: anywhere; ' + (w.done ? 'opacity: .72' : ''),
            toggle: function () { self.doneWish(w, !w.done); }, edit: function () { self.openWish(w); }, editAria: w.what + 'を直す' };
        }),
        empty: !wS.n, exText: '例：' + WEX[wSel], useEx: function () { self.openWish(null, wSel, WEX[wSel], wYear); },
        canAdd: wS.n < 8, full: wS.n >= 8, addLabel: '＋ ' + wSel + '月に足す', add: function () { self.openWish(null, wSel, '', wYear); }
      };
      gl.homeText = [gl.hasSmalls ? '小目標 済' + gl.smalls.filter(function (x) { return x.done; }).length + '/' + gl.smalls.length : '', rs.waiting ? '判断待ち ' + rs.waiting + '件' : '', (!gl.check.done && [0, 6].indexOf(parseYmd(todayStr0).getDay()) >= 0) ? '今週の振り返りがまだ' : ''   /* 土日だけ促す */].filter(String).join('・') || '今年の目標を見る';
    }
    /* ホームの入口（v123）：人1は「じぶん」へ、2人とも「これから」の次の準備へ。1行ずつ */
    var homeLinks = [];
    if (D.canGoals) homeLinks.push({ key: 'goals', ic_goal: true, title: 'じぶん', text: gl.ok ? gl.homeText : (rs.waiting ? '判断待ち ' + rs.waiting + '件' : '今年の目標を見る'), go: function () { self.jumpSec('goals'); USAGE.add('nav:home_goals'); } });
    if (life.has) {
      var lNext = (D.lifeEvents || []).filter(function (x) { return x.kind === '準備' && !x.done && x.ym; }).sort(function (a, b) { return a.ym < b.ym ? -1 : a.ym > b.ym ? 1 : 0; })[0];
      if (lNext) homeLinks.push({ key: 'life', ic_life: true, title: 'これから', text: Number(lNext.ym.slice(5, 7)) + '月：' + lNext.what, go: function () { self.jumpSec('life'); USAGE.add('nav:home_life'); } });
    }
    var newsRaw = D.news || [];
    var goalId = st.goal || 'all';
    var curGoal = goals.filter(function (g) { return g.id === goalId; })[0] || goals[0];
    var goalChips = goals.map(function (g) {
      var on = g.id === goalId;
      var cnt = g.id === 'all' ? newsRaw.length : newsRaw.filter(function (n) { return n.goals.indexOf(g.id) >= 0; }).length;
      return {
        label: g.label, count: cnt, pressed: on ? 'true' : 'false',
        pick: function () { self.setState({ goal: g.id, newsOpen: {}, goalAnim: (self.state.goalAnim || 0) + 1 }); },
        style: 'flex-shrink: 0; display: flex; align-items: center; gap: 8px; min-height: 44px; padding: 0 16px; border-radius: var(--r-chip); border: none; font-size: var(--t-sub); font-weight: 700; cursor: pointer; transition: background .2s, color .2s; ' + (on ? 'background: var(--accent-bg); color: var(--on-accent)' : 'background: var(--card); color: var(--label)'),
        countStyle: 'min-width: 20px; height: 20px; padding: 0 4px; box-sizing: border-box; border-radius: var(--r-btn); display: inline-flex; align-items: center; justify-content: center; font-size: var(--t-cap); ' + (on ? 'background: rgba(255,255,255,.2)' : 'background: var(--fill); color: var(--label2)')
      };
    });
    var pinOk = self.pinNewsOk();
    var pinVM = function (n) {
      var on = !!n.pin;
      return { canPin: pinOk, pinLabel: on ? 'ピン留めを外す' : 'ピン留めする', pinPressed: on ? 'true' : 'false', pinOn: on, pin: function () { self.pinNewsById(n.id, !on); },
        pinStyle: 'margin-left: auto; width: 44px; height: 44px; margin-top: -10px; margin-right: -10px; display: inline-flex; align-items: center; justify-content: center; border: none; border-radius: var(--r-btn); background: transparent; cursor: pointer; color: ' + (on ? '#FFFFFF' : 'rgba(255,255,255,.7)'),
        pinFill: on ? 'currentColor' : 'none' };
    };
    var pastRaw = (D.newsPast || []).filter(function (n) { return goalId === 'all' || n.goals.indexOf(goalId) >= 0; }), pastOpen = !!st.newsPastOpen;
    var newsPast = {
      show: pastRaw.length > 0, open: pastOpen, expanded: pastOpen ? 'true' : 'false',
      label: pastOpen ? '過去のニュースを閉じる ⌃' : '過去のニュース（' + pastRaw.length + '件）⌄',
      toggle: function () { self.setState({ newsPastOpen: !self.state.newsPastOpen }); USAGE.add('act:news_archive'); },
      items: pastRaw.map(function (n) {
        var pv = pinVM(n);
        return Object.assign({ title: n.title, why: n.why, url: n.url, meta: [n.from, n.date].filter(String).join('　'), more: (rCount['news:' + n.id] ? '詳細を見る（コメント' + rCount['news:' + n.id] + '件）' : '詳細を見る'), toggle: function () { self.openDetail('news', n.id); } }, pv,
          { pinStyle: 'width: 44px; height: 44px; flex-shrink: 0; display: inline-flex; align-items: center; justify-content: center; border: none; border-radius: var(--r-btn); background: transparent; cursor: pointer; color: var(--label2)' });
      })
    };
    var news = newsRaw.filter(function (n) { return goalId === 'all' || n.goals.indexOf(goalId) >= 0; }).map(function (n) {
      var open = !!st.newsOpen[n.id];
      return Object.assign(pinVM(n), {
        title: n.title, why: n.why, body: n.body, url: n.url, src: n.src, meta: n.from + (n.date ? '（' + n.date + '）' : ''),
        open: false, expanded: 'false', more: (rCount['news:' + n.id] ? '詳細を見る（コメント' + rCount['news:' + n.id] + '件）' : '詳細を見る'),
        toggle: function () { self.openDetail('news', n.id); },
        srcStyle: 'padding: 4px 8px; border-radius: var(--r-btn); font-size: var(--t-cap); font-weight: 700; background: rgba(255,255,255,.22); color: #FFFFFF',
        cardStyle: 'flex-shrink: 0; width: var(--w-slide); box-sizing: border-box; scroll-snap-align: start; display: flex; flex-direction: column; gap: 8px; min-height: 200px; padding: 18px; border-radius: var(--r-card); color: #FFFFFF; box-shadow: var(--shadow-card); background: linear-gradient(150deg, ' + TOPIC_TONES[hashIdx(n.id || n.title, TOPIC_TONES.length)].join(', ') + '); animation: ' + ((st.goalAnim || 0) % 2 ? 'slideA' : 'slideB') + ' .4s cubic-bezier(.2,.8,.2,1) both'
      });
    });

    /* 予定：今日から4週間（GAS 18 までは2週間）を、押さなくても見えるように。上は週ごとのカレンダー（何日も続く予定は帯。ホームでは2週間ぶん）、下は日ごとの一覧。
       カレンダーの上の ‹ › で先へ・戻る（予定のタブは4週間ずつ、ホームは2週間ずつ＝unit。先の分は plansMore で4週間ごとに読む。今日より前へは戻らない。タブを移ると今日のページに戻る） */
    var planBuild = function (unit) {
    var today0 = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    var pgs = st.planPages && st.planPages.base === D.plansTo ? st.planPages.pages : {};
    var chunkOf = function (n) { return Math.floor(n * unit / 28); };   /* 読んだ予定は4週間（28日）ごとのかたまり。0＝boot の分、1〜＝plansMore の分 */
    var pg = st.planPage && (chunkOf(st.planPage.n) === 0 || pgs[chunkOf(st.planPage.n)]) ? st.planPage.n : 0;   /* 0＝今日から */
    var chunk = chunkOf(pg), ck = chunk ? pgs[chunk] : null, off = pg * unit;
    var pStart = new Date(today0.getFullYear(), today0.getMonth(), today0.getDate() + off);
    var t0i = pg ? -999 : 0;   /* このページの中での「今日」の位置（先のページには無い） */
    var dayOf = function (s) { return Math.round((parseYmd(s) - pStart) / 864e5); };
    var chunkEnd = ck ? ck.to : D.plansTo;
    var planN = chunkEnd ? Math.max(1, Math.min(unit, dayOf(chunkEnd) + 1)) : 7;
    var plansRaw = ((ck ? ck.plans : D.plans) || []).map(function (p) { return Object.assign({}, p, { d: dayOf(p.date) }); }).filter(function (p) { return p.d >= 0 && p.d < planN && (whoSel === 'all' || p.who === whoSel || p.who === '家族'); });
    var md = function (s) { var x = parseYmd(s); return (x.getMonth() + 1) + '/' + x.getDate(); };
    var byTime = function (a, b) { var ta = /^\d/.test(a.time || '') ? a.time.replace(/^(\d):/, '0$1:') : '99'; var tb = /^\d/.test(b.time || '') ? b.time.replace(/^(\d):/, '0$1:') : '99'; return ta < tb ? -1 : (ta > tb ? 1 : 0); };
    /* 続く予定をまとめる（key ごと）。帯の段（レーン）を、始まりが早い・長い順に詰めて決める */
    var spans = {}, spanList = [];
    plansRaw.forEach(function (p) {
      if (!p.key) return;
      var g = spans[p.key];
      if (!g) { g = spans[p.key] = { key: p.key, what: p.what, who: p.who, from: p.from, to: p.to, d0: p.d, d1: p.d, time: '' }; spanList.push(g); }
      g.d0 = Math.min(g.d0, p.d); g.d1 = Math.max(g.d1, p.d);
      if (p.date === p.from && /^\d/.test(p.time || '')) g.time = p.time;
    });
    spanList.sort(function (a, b) { return a.d0 - b.d0 || (b.d1 - b.d0) - (a.d1 - a.d0); });
    var laneEnd = [], PLAN_LANES = 2;
    spanList.forEach(function (g) {
      var l = 0; while (l < laneEnd.length && laneEnd[l] >= g.d0) l++;
      g.lane = l; laneEnd[l] = g.d1;
    });
    var singles = plansRaw.filter(function (p) { return !p.key; });
    var planWeeks = [0, 1, 2, 3].filter(function (w) { return w * 7 < planN; }).map(function (w) {
      var lanes = 0;
      spanList.forEach(function (g) { if (g.lane < PLAN_LANES && g.d1 >= w * 7 && g.d0 <= w * 7 + 6) lanes = Math.max(lanes, g.lane + 1); });
      var cells = [], chips = [], bands = [];
      for (var c = 0; c < 7; c++) {
        var i = w * 7 + c;
        var dt = new Date(pStart.getFullYear(), pStart.getMonth(), pStart.getDate() + i), dw = dt.getDay(), dstr = ymd(dt);
        var off = i >= planN;
        var mine = singles.filter(function (p) { return p.d === i; }).sort(byTime);
        var extra = spanList.filter(function (g) { return g.lane >= PLAN_LANES && g.d0 <= i && g.d1 >= i; });
        var shown = mine.slice(0, 3);
        var more = mine.length - shown.length + extra.length;
        var col = c + 1;
        var ink = dw === 0 || dw === 6 ? 'var(--label2)' : 'var(--label)';   /* 赤は「相手が待っている」時だけ（v152）。土日は灰 */
        cells.push({
          dow: i === t0i ? '今日' : DOWS[dw], date: dt.getDate() === 1 || c === 0 ? (dt.getMonth() + 1) + '/' + dt.getDate() : String(dt.getDate()),
          aria: (i === t0i ? '今日 ' : '') + (dt.getMonth() + 1) + '月' + dt.getDate() + '日' + DOWS[dw] + '曜、予定' + (mine.length + spanList.filter(function (g) { return g.d0 <= i && g.d1 >= i; }).length) + '件',
          go: (function (day) { return function () { self.planJump(day); }; })(dstr),
          style: 'grid-column: ' + col + '; grid-row: 1 / -1; border: none; padding: 0; margin: 0; font: inherit; cursor: pointer; border-radius: var(--r-btn); min-width: 0; ' + (i === t0i ? 'background: var(--accent-bg); ' : (dw === 0 || dw === 6 ? 'background: var(--card2); ' : 'background: var(--card); ')) + (off ? 'opacity: .35; ' : '') + 'display: flex; flex-direction: column; align-items: stretch; justify-content: flex-start',
          headStyle: 'display: flex; flex-direction: column; align-items: center; padding: 8px 0 4px; line-height: 1.15; color: ' + (i === t0i ? '#FFFFFF' : ink),
        });
        chips.push({
          style: 'grid-column: ' + col + '; grid-row: ' + (lanes + 2) + '; pointer-events: none; min-width: 0; display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 3px; padding: 4px 2px 8px',   /* マスには人の色の点だけ（v152、純正カレンダーの月表示と同じ）。名前は下の一覧で */
          list: shown.map(function (p) {
            var pc = self.person(p.who);
            return { text: '', style: 'width: 6px; height: 6px; border-radius: 50%; flex-shrink: 0; background: ' + (i === t0i ? '#FFFFFF' : pc.ink) };
          }),
          more: more > 0 ? '+' + more : '', moreStyle: 'font-size: var(--t-cap); font-weight: 700; line-height: 1; color: ' + (i === t0i ? '#FFFFFF' : 'var(--label2)')
        });
      }
      spanList.forEach(function (g) {
        if (g.lane >= PLAN_LANES || g.d1 < w * 7 || g.d0 > w * 7 + 6) return;
        var c0 = Math.max(g.d0, w * 7) - w * 7, c1 = Math.min(g.d1, w * 7 + 6) - w * 7;
        var pc = self.person(g.who);
        var dayStr = function (n) { return ymd(new Date(pStart.getFullYear(), pStart.getMonth(), pStart.getDate() + n)); };
        var openL = g.d0 < w * 7 || g.from < dayStr(g.d0), openR = g.d1 > w * 7 + 6 || g.to > dayStr(g.d1);
        var rl = openL ? '0' : '8px', rr = openR ? '0' : '8px';
        bands.push({
          text: (openL ? '… ' : '') + g.what,
          style: 'grid-column: ' + (c0 + 1) + ' / ' + (c1 + 2) + '; grid-row: ' + (g.lane + 2) + '; pointer-events: none; margin: 1px ' + (openR && c1 < 6 ? '-3px' : (openR ? '0' : '2px')) + ' 1px ' + (openL ? '0' : '2px') + '; height: 16px; box-sizing: border-box; border-radius: ' + rl + ' ' + rr + ' ' + rr + ' ' + rl + '; padding: 0 8px; font-size: var(--t-cap); line-height: 16px; font-weight: 700; white-space: nowrap; overflow: hidden; color: #FFFFFF; background: ' + pc.ink
        });
      });
      return { cells: cells, chips: chips, bands: bands, gridStyle: 'display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); grid-template-rows: 40px' + (lanes ? ' repeat(' + lanes + ', 18px)' : '') + ' minmax(20px, auto); column-gap: 4px' };
    });
    /* 下の一覧：予定のある日だけ。続く予定は、見えている最初の日に「11/26〜12/3」で1回だけ */
    var planList = [];
    var planDay = function (i, rows) {
      var dt = new Date(pStart.getFullYear(), pStart.getMonth(), pStart.getDate() + i), dw = dt.getDay();
      rows.sort(function (a, b) { return byTime({ time: a.t }, { time: b.t }); });
      return {
        id: 'plan-d-' + ymd(dt),
        label: (i === t0i ? '今日 ' : (i === t0i + 1 ? '明日 ' : '')) + (dt.getFullYear() !== today0.getFullYear() ? dt.getFullYear() + '/' : '') + (dt.getMonth() + 1) + '/' + dt.getDate() + '（' + DOWS[dw] + '）',
        labelStyle: 'margin: 0; padding: 12px 0 2px; font-size: var(--t-foot); font-weight: 700; color: ' + (i === t0i ? 'var(--accent)' : 'var(--label2)'),
        rows: rows.map(function (r) { return { time: r.time, what: r.what, sub: r.sub, hasSub: !!r.sub, who: r.who, badgeStyle: self.badge(r.who) }; })
      };
    };
    for (var pi = 0; pi < planN; pi++) {
      var pdt = new Date(pStart.getFullYear(), pStart.getMonth(), pStart.getDate() + pi), pds = ymd(pdt);
      var rows = singles.filter(function (p) { return p.d === pi; }).map(function (p) { return { time: p.time || '終日', what: p.what, who: p.who, sub: '' , t: p.time }; });
      spanList.forEach(function (g) {
        if (g.d0 !== pi) return;
        var started = g.from < pds;
        rows.push({ time: started ? 'つづき' : (g.time || '終日'), what: g.what, who: g.who, sub: started ? md(g.to) + 'まで' : md(g.from) + '〜' + md(g.to), t: started ? '' : g.time });
      });
      if (!rows.length) continue;
      planList.push(planDay(pi, rows));
    }
    var planTotal = singles.length + spanList.length;
    var pEnd = new Date(pStart.getFullYear(), pStart.getMonth(), pStart.getDate() + planN - 1);
    var pSpan = (pStart.getMonth() + 1) + '/' + pStart.getDate() + '〜' + (pEnd.getMonth() + 1) + '/' + pEnd.getDate();
    var planRangeLabel = pg ? pSpan : (planN >= 28 ? '4週間' : (planN >= 14 ? '2週間' : planN + '日'));
    /* ‹ ›：unit 日ずつ。先を読むのは GAS 19 から（plansMore）。最後のかたまり（今日から400日）の終わりでは › を止める */
    var unitLabel = unit === 14 ? '2週間' : '4週間';
    var moreInChunk = !!chunkEnd && dayOf(chunkEnd) + 1 > unit;
    var canNext = !!D.plansTo && Number(D.api || 0) >= 19 && (moreInChunk || !(ck && ck.last));
    var navBtn = function (on) { return 'flex-shrink: 0; width: 44px; height: 44px; display: inline-flex; align-items: center; justify-content: center; border: none; border-radius: 50%; background: var(--fill); color: var(--accent); cursor: pointer; ' + (on ? '' : 'opacity: .3; cursor: default; '); };
    var planNav = {
      can: !!D.plansTo && Number(D.api || 0) >= 19, show: false,
      label: st.planBusy ? '読み込み中…' : (pg ? pSpan : '今日から' + planRangeLabel), busy: st.planBusy ? 'true' : 'false',
      groupAria: 'カレンダーを' + unitLabel + 'ずつ送る', prevAria: '前の' + unitLabel + 'へ', nextAria: '次の' + unitLabel + 'へ',
      prev: function () { self.planGo(-1); }, prevOff: pg === 0 ? 'true' : 'false', prevStyle: navBtn(pg > 0),
      next: function () { self.planGo(1); }, nextOff: canNext ? 'false' : 'true', nextStyle: navBtn(canNext),
      bottom: canNext && unit === 28, nextLabel: '次の' + unitLabel + 'へ ›',   /* 一覧の下の入口は予定のタブだけ */
      away: pg > 0, home: function () { self.planGo(0); }
    };
    return { planTotal: planTotal, planRangeLabel: planRangeLabel, planList: planList, planWeeks: planWeeks, planNav: planNav, pg: pg };
    };

    var notesSorted = notesAll.slice().sort(function (a, b) { return (a.read === b.read) ? b.createdAt - a.createdAt : (a.read ? 1 : -1); });
    var myUnread = notesAll.filter(function (n) { return !n.read && n.to === meWho; });
    var unreadAll = notesAll.filter(function (n) { return !n.read; });
    var newReplies = notesAll.filter(function (n) { return marks['notes:' + n.id]; });
    var o = this.order();
    var cur = o.length ? st.slideIdx % o.length : 0;
    var syncLabel = st.syncing ? '更新中…' : (st.offline ? 'オフライン' : meWho);
    var nb = /^\d{4}-\d{2}-\d{2}$/.test(ui.kidsBirth || '') ? parseYmd(ui.kidsBirth) : null;

    /* セクションの見出し・表示・順番（スプレッドシートの「画面」） */
    var SEC_DEF = [['photos', '写真'], ['hero', 'つぎの担当'], ['flow', '今日の流れ'], ['decide', 'ふたりで決めること'], ['deadline', '期限があるもの'], ['topics', '話題'], ['diary', '今日の日記'], ['week', '今週のごはん'], ['shop', '買い物リスト'], ['weekend', '今週末'], ['plan', 'これからの予定'], ['life', 'これから'], ['news', 'ピックアップニュース']];
    var todayStr = ymd(now);
    var travel = !!(ui.tripFrom && ui.tripTo && todayStr >= ui.tripFrom && todayStr <= ui.tripTo);
    /* 時刻で並びを変える：朝（朝の並びにする時刻〜終える時刻）・日中（ふだんの順番）・夜（夜の並びにする時刻〜）。
       時刻の欄が空ならその並びは使わない（古いGASは eveningFrom だけ送ってくる） */
    var tm = function (v, dflt) { return v === undefined ? dflt : (v === null || v === '' ? null : Number(v)); };
    var mFrom = tm(ui.morningFrom, null), mTo = tm(ui.morningTo, null), eFrom = tm(ui.eveningFrom, 1080);
    var morning = mFrom != null && mTo != null && nowMin >= mFrom && nowMin < mTo;
    var evening = !morning && eFrom != null && nowMin >= eFrom;
    /* 「いつもの並びにする」を押したら、その並び（朝・夜・旅行）が終わるまでふだんの並び */
    var modeKey = travel ? 'travel:' + ui.tripFrom + '~' + ui.tripTo : morning ? 'morning:' + todayStr : evening ? 'evening:' + todayStr : '';
    var plain = !!modeKey && LS.get('orderPlain') === modeKey;
    var modeName = travel ? '旅行中' : morning ? '朝' : evening ? '夜' : '';
    if (plain) { travel = false; morning = false; evening = false; }
    var hhmmOf = function (m) { return Math.floor(m / 60) + ':' + pad(m % 60); };
    var orderBanner = !modeKey ? { show: false } : {
      show: true,
      text: plain ? 'いつもの並びで出しています（' + modeName + 'の並びを止めています）'
        : travel ? '旅行中なので、旅行に関係するところだけ出しています（' + (function (t) { var x = parseYmd(t); return (x.getMonth() + 1) + '/' + x.getDate(); })(ui.tripTo) + 'まで）'
        : morning ? '朝の並びです（' + hhmmOf(mTo) + 'まで）'
        : '夜の並びです（' + hhmmOf(eFrom) + 'から）',
      btn: plain ? modeName + 'の並びに戻す' : 'いつもの並びにする',
      toggle: function () {
        if (plain) LS.del('orderPlain'); else LS.set('orderPlain', modeKey);
        USAGE.add('act:order_' + (plain ? 'auto' : 'plain'));
        self.setState({ orderTick: Date.now() });
      },
      style: 'display: flex; align-items: center; gap: 12px; margin: 0 16px 12px; padding: 8px 8px 8px 16px; border-radius: var(--r-btn); font-size: var(--t-foot); font-weight: 700; line-height: 1.5; ' + (travel ? 'background: var(--accent-soft); color: var(--accent)' : 'background: var(--card2); color: var(--label)')
    };
    var secCfg = ui.sections && ui.sections.length ? ui.sections : SEC_DEF.map(function (x, k) { return { key: x[0], title: x[1], all: true, person: x[0] !== 'photos', order: k }; });
    var secByKey = {}; secCfg.forEach(function (c) { secByKey[c.key] = c; });
    var title = {}, sections = [];
    SEC_DEF.forEach(function (x) { title[x[0]] = (secByKey[x[0]] && secByKey[x[0]].title) || x[1]; });
    if (wkOff && /今週/.test(title.week)) title.week = title.week.replace('今週', 'その先');   /* 「その先」を見ている時は見出しも変える */
    var secAll = secCfg.concat(SEC_DEF.filter(function (x) { return !secByKey[x[0]]; }).map(function (x, k) { return { key: x[0], title: x[1], all: true, person: true, order: 50 + k, evening: 50 + k, travel: true }; }));
    /* 健康：boot の旗 canHealth（GASが人1の鍵にだけ付ける）がある時だけ、下のタブ「健康」を足す。画面シートの設定行は使わない（人2の画面には、タブも入口も無い） */
    title.health = '健康';
    if (D.canHealth) secAll.push({ key: 'health', title: '健康', all: true, person: true, order: 99, evening: 99, morning: 99, travel: true, tab: '健康', viewer: meWho });
    /* じぶん（人1だけ。v123）：今年の目標と、判断待ち（調べものから移した）。妻の画面には何も無い */
    title.goals = '今年の目標'; title.asks = '判断待ち';
    if (D.canGoals) secAll.push({ key: 'goals', title: '今年の目標', all: true, person: true, order: 97, evening: 97, morning: 97, travel: true, tab: 'じぶん', viewer: meWho });
    if (D.canResearch && D.canHealth) secAll.push({ key: 'asks', title: '判断待ち', all: true, person: true, order: 98, evening: 98, morning: 98, travel: true, tab: 'じぶん', viewer: meWho });
    /* 調べもの：boot の旗 canResearch（人1の鍵にだけ付く）がある時だけ、ニュースと同じ下のタブに、ニュースのすぐ上へ足す（人2の画面には、見出しも入口も無い） */
    title.research = '調べもの';
    var rsCfg = null;
    if (D.canResearch) { var nsec = secByKey.news || {}, nUp = function (v, d) { return (v != null ? v : d) - 0.5; };
      rsCfg = { key: 'research', title: '調べもの', all: true, person: true, order: nUp(nsec.order, 8), evening: nsec.evening != null ? nsec.evening - 0.5 : null, morning: nsec.morning != null ? nsec.morning - 0.5 : null, travel: nsec.travel, tab: nsec.tab || DEF_TAB.news, viewer: meWho };
      secAll.push(rsCfg); }
    /* 夜（設定の時刻から）は「夜の順番」、旅行中は話題を一番上に */
    var ordOf = function (c) {
      if (c.key === 'photos') return -2;   /* 写真は見出しなので、いつも一番上 */
      if (travel && c.key === 'topics') return -1;
      if (morning && c.morning != null) return c.morning;
      if (evening && c.evening != null) return c.evening;
      return c.order != null ? c.order : 99;
    };
    /* 下のタブ：セクションごとに「画面」の「下のタブ」。旅行中は話題を最初のタブへ */
    var tabOf = function (c) { if (travel && c.key === 'topics') return TAB_ORDER[0]; if (c.key === 'life') return 'これから'; return c.tab || DEF_TAB[c.key] || TAB_ORDER[0]; };   /* これからは画面シートの「下のタブ」（初期値「予定」）より専用のタブを優先する（v124） */
    var shown = [], tabHas = {};
    secAll.slice().sort(function (a, b) { return ordOf(a) - ordOf(b); }).forEach(function (c) {
      var vis = whoSel === 'all' ? c.all !== false : c.person !== false;
      if (c.viewer && c.viewer !== meWho) vis = false;        /* 見る人が決まっているセクションは、その人がログインした時だけ */
      if (travel && c.travel === false) vis = false;           /* 旅行中は印のあるセクションだけ */
      if (vis) tabHas[tabOf(c)] = true;
      shown.push({ c: c, vis: vis });
    });
    var tabNames = TAB_ORDER.filter(function (t) { return tabHas[t]; });
    secAll.forEach(function (c) { var t = tabOf(c); if (tabHas[t] && tabNames.indexOf(t) < 0) tabNames.push(t); });
    var curTab = tabNames.indexOf(st.nav) >= 0 ? st.nav : tabNames[0];
    var isHome = curTab === tabNames[0];
    if (curTab === 'これから') title.life = '次にやること';  if (curTab === '健康') title.health = '歩数と散歩';   /* 上の大きな題「健康」と同じ見出しを2回出さない（v127） */   /* タブの名前と同じ見出しを2回出さない（v124） */   /* ホーム（最初のタブ）は全部のセクションを出し、長い一覧は少しだけ */
    /* 健康のタブを開いている時だけ health を読む（最初と、5分たった後。失敗した時は「更新」ボタンで） */
    if (D.canHealth && curTab === '健康' && !this._healthRun && (!st.health || (st.health.st === 'ok' && Date.now() - st.health.at > (this._healthSeen ? 300000 : 60000)))) { this._healthRun = true; this._healthSeen = true; setTimeout(function () { self.loadHealth(); }, 0); }   /* 先に読んだ物が1分より古ければ、タブを開いた時に読み直す（今日の歩数が古く出ないように） */
    else if (D.canHealth && curTab === '健康') this._healthSeen = true;
    else if (D.canHealth && !st.health && !this._healthRun && !this._healthPre) { this._healthPre = true; setTimeout(function () { if (!self.state.health && !self._healthRun) self.loadHealth(); }, 2500); }   /* 人1だけ：起動して少し後に先に読んでおく（健康タブを開いた時に待たない）。中身は画面の中だけ */   /* ホーム（最初のタブ）は全部のセクションを出し、長い一覧は少しだけ */
    /* 調べもの：そのタブを開いた時（最初と、5分たった後）に読む。人1の端末だけ、起動して少し後に先に読んでおく（下のタブの未読の数字を出すため）。中身は画面の中だけ */
    var rsTab = rsCfg ? tabOf(rsCfg) : '';
    if (D.canGoals && curTab === 'じぶん' && !this._glRun && (!st.goals || Date.now() - st.goals.at > 300000)) { this._glRun = true; setTimeout(function () { self.loadGoals(); }, 0); }
    else if (D.canGoals && !st.goals && !this._glRun && !this._glPre) { this._glPre = true; setTimeout(function () { if (!self.state.goals && !self._glRun) self.loadGoals(); }, 3400); }   /* ホームの入口に状態を出すため、少し後に先に読む */
    if (rsCfg && (curTab === rsTab || curTab === 'じぶん') && !isHome && !this._rsRun && (!st.research || (st.research.st === 'ok' && Date.now() - st.research.at > 300000) || (st.research.st === 'err' && Date.now() - st.research.at > 60000))) { this._rsRun = true; setTimeout(function () { self.loadResearch(); }, 0); }   /* 失敗の後は、1分たってから画面が動いた時に読み直す（続けては読まない） */
    else if (rsCfg && !st.research && !this._rsRun && !this._rsPre) { this._rsPre = true; setTimeout(function () { if (!self.state.research && !self._rsRun) self.loadResearch(); }, 3200); }
    /* 予定：ホームは2週間ずつ、予定のタブ（とホームで広げた時）は4週間ずつ */
    this.planUnit = isHome && !(st.expanded && st.expanded.plan) ? 14 : 28;
    var PL = planBuild(this.planUnit);
    var planTotal = PL.planTotal, planRangeLabel = PL.planRangeLabel, planList = PL.planList, planWeeks = PL.planWeeks, planNav = PL.planNav;
    var secTab = {}; secAll.forEach(function (c) { secTab[c.key] = tabOf(c); });
    this.secTabMap = secTab;
    /* 右上のメニューの「移動」：タブごとに、いま見えるセクションを並べる（写真・見出しは除く）。押すとそのタブのそのセクションへ */
    /* 右上のメニューの「移動」：いま見えるセクション（写真・見出しは除く）をアイコン付きのタイルで2列に。下の小さな字は、どのタブか */
    var NAV_ICON = {
      flow: 'M5 12.5l4 4 10-10', diary: 'M4 20h4L19 9l-4-4L4 16v4z', notes: 'M3 6h18v12H3zM3 6l9 7 9-7',
      decide: 'M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6v.4M12 16.8v.2M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z', deadline: 'M12 7v5l3 2M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z',
      week: 'M4 11h16a8 8 0 0 1-16 0zM9 7c0-1 1-1.5 1-2.5M14 7c0-1 1-1.5 1-2.5', shop: 'M3 4h2l2.5 11h10L20 7H6.5M9 20h.01M17 20h.01',
      plan: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4', weekend: 'M12 4v2M12 18v2M4 12h2M18 12h2M6.3 6.3l1.4 1.4M16.3 16.3l1.4 1.4M6.3 17.7l1.4-1.4M16.3 7.7l1.4-1.4M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z',
      topics: 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1', news: 'M4 5h13v14H6a2 2 0 0 1-2-2zM17 9h3v8a2 2 0 0 1-2 2M7 9h7M7 13h7M7 16h4', health: 'M3 12h4l2-5 4 10 2-5h6'
    };
    /* タイルの上の絵：料理は今日の献立の写真、ほかはセクションごとの色のアイコン画像（アプリのアイコン風） */
    var NAV_GRAD = { flow: '#34C759,#30B0C7', diary: '#FF9F0A,#FF6B3D', notes: '#5E5CE6,#BF5AF2', decide: '#FF375F,#FF9F0A', deadline: '#FF3B30,#FF7A6E',
      week: '#FF9F0A,#FFCC00', shop: '#32ADE6,#0A84FF', plan: '#0A84FF,#5E5CE6', weekend: '#FFCC00,#FF9F0A', topics: '#64D2FF,#5E5CE6', news: '#8E8E93,#48484A' };
    var todayYmd = D.today || ymd(new Date());
    var todayMenu = (D.menu || []).filter(function (m) { return m.date === todayYmd && m.dish; })[0];
    var navPhoto = { week: todayMenu && todayMenu.photo ? todayMenu.photo : pexels(MOOD[0], 400) };
    /* 中身の一言（押す前に何があるか分かるように） */
    var chk0 = D.checked || {}, done0 = D.done || {};
    var hintOf = function (key) {
      if (key === 'flow') { var left = mine.filter(function (d) { return !done[d.id]; }).length; return left ? 'のこり' + left + '件' : 'ぜんぶ済み'; }
      if (key === 'diary') return diaryAll.length ? '今日 ' + diaryAll.length + '件' : 'まだ書いていない';
      if (key === 'notes') return myNotes ? '未確認 ' + myNotes + '件' : '新しいものなし';
      if (key === 'decide') { var od = (D.decisions || []).filter(function (x) { return x.state !== '決まった' && !x.arch; }).length; return od ? od + '件の相談' : '相談なし'; }
      if (key === 'deadline') { var nx = (D.deadlines || []).filter(function (x) { return !x.done && x.due; }).sort(function (a, b) { return a.due < b.due ? -1 : 1; })[0]; return nx ? '次：' + Number(nx.due.slice(5, 7)) + '/' + Number(nx.due.slice(8, 10)) : '期限なし'; }
      if (key === 'week') return todayMenu ? '今日：' + todayMenu.dish : '今日の献立はまだ';
      if (key === 'shop') { var nb = 0; ((D.shop && D.shop.groups) || []).forEach(function (g) { g.items.forEach(function (it) { if (!chk0[it[0]]) nb++; }); }); return nb ? 'まだ買っていない ' + nb + '品' : 'ぜんぶ買った'; }
      if (key === 'plan') { var tp = (D.plans || []).filter(function (p) { return p.date === todayYmd; }).length; return tp ? '今日 ' + tp + '件' : '今日の予定なし'; }
      if (key === 'topics') { var nt = (D.topics || []).length; return nt ? nt + '件' : ''; }
      if (key === 'health') { var ht = st.health && st.health.data && st.health.data.days && st.health.data.days[6]; return ht && ht.steps != null ? '今日 ' + ht.steps.toLocaleString('ja-JP') + '歩' : ''; }
      if (key === 'news') { var nn = (D.news || []).length; return nn ? nn + '本' : ''; }
      if (key === 'research') return rs.unread ? '未読のアクション ' + rs.unread + '件' : '';
      if (key === 'asks') return rs.waiting ? '判断待ち ' + rs.waiting + '件' : '';
      return '';
    };
    /* 落ち着いた見た目（UIデザイナーの見直し）：色は青1色。アイコンは小さな角丸の枠に。料理だけ同じ大きさの写真 */
    var tileVisual = function (key) {
      var ph = navPhoto[key];
      if (ph) return 'width: 36px; height: 36px; border-radius: 10px; flex-shrink: 0; background: var(--fill) url(\'' + ph.replace(/'/g, '%27') + '\') center / cover no-repeat';
      return 'width: 36px; height: 36px; border-radius: 10px; flex-shrink: 0; display: flex; align-items: center; justify-content: center; background: var(--accent-soft)';
    };
    var navGo = function (key) { return function () { self.setState({ accountOpen: false }); USAGE.add('act:menu_nav'); setTimeout(function () { self.jumpSec(key); }, 60); }; };
    var myNotes = (D.notes || []).filter(function (n) { return n.to === meWho && !n.read; }).length;
    var navTiles = [];
    tabNames.forEach(function (t) {
      var seq = TAB_SEQ[TAB_ID[t]] || [], tl = TAB_LABEL[t] || t, here = t === curTab;
      var secs = shown.filter(function (x) { return x.vis && tabOf(x.c) === t && x.c.key !== 'photos' && x.c.key !== 'hero'; })
        .sort(function (a, b) { var ia = seq.indexOf(a.c.key), ib = seq.indexOf(b.c.key); return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib); });
      var keys = secs.map(function (x) { return x.c.key; });
      if (TAB_ID[t] === 'two') keys.unshift('notes');
      keys.forEach(function (key) {
        var name = key === 'notes' ? '申し送り' : (title[key] || key);
        var hint = hintOf(key);
        navTiles.push({ key: key, label: name, hint: hint, hasHint: !!hint, sub: tl + (here ? '・いまここ' : ''), icon: NAV_ICON[key] || 'M12 11.5h.01', visual: tileVisual(key), isPhoto: !!navPhoto[key], noPhoto: !navPhoto[key], badge: key === 'notes' ? myNotes : 0, hasBadge: key === 'notes' && myNotes > 0,
          aria: name + '（' + tl + '）' + (key === 'notes' && myNotes ? '、未確認 ' + myNotes + '件' : ''), go: navGo(key),
          style: 'position: relative; display: flex; flex-direction: column; align-items: flex-start; gap: 8px; min-height: 96px; padding: 12px; border-radius: var(--r-card); border: none; background: ' + (here ? 'var(--accent-soft)' : 'var(--card)') + '; color: var(--label); text-align: left; font-family: inherit; cursor: pointer' });
      });
    });
    /* 申し送りは、相談・期限が見えないタブ構成でも行けるように */
    if (!navTiles.some(function (x) { return x.key === 'notes'; })) navTiles.unshift({ key: 'notes', label: '申し送り', hint: hintOf('notes'), hasHint: true, sub: '相談・連絡', icon: NAV_ICON.notes, visual: tileVisual('notes'), isPhoto: false, noPhoto: true, badge: myNotes, hasBadge: myNotes > 0, aria: '申し送り', go: navGo('notes'),
      style: 'position: relative; display: flex; flex-direction: column; align-items: flex-start; gap: 8px; min-height: 96px; padding: 12px; border-radius: var(--r-card); border: none; background: var(--card); color: var(--label); text-align: left; font-family: inherit; cursor: pointer' });
    /* 並びは CSS の order で変える（DOM の順は変えない。入れ替えると描き直しで要素が使い回されて崩れるため） */
    var seq0 = !isHome && TAB_SEQ[TAB_ID[curTab]];
    var rankOf = {};
    shown.map(function (x, i) { return [x.c.key, i]; }).sort(function (a, b) {
      var ra = seq0 ? (seq0.indexOf(a[0]) < 0 ? 50 : seq0.indexOf(a[0])) : 0, rb = seq0 ? (seq0.indexOf(b[0]) < 0 ? 50 : seq0.indexOf(b[0])) : 0;
      return (ra - rb) || (a[1] - b[1]);
    }).forEach(function (a, i) { rankOf[a[0]] = i; });
    var visOf = {}; shown.forEach(function (x) { visOf[x.c.key] = x.vis && !(x.c.key === 'life' && !life.has) && ((isHome && x.c.key !== 'health' && x.c.key !== 'research' && x.c.key !== 'life' && x.c.key !== 'goals' && x.c.key !== 'asks') || (tabOf(x.c) === curTab && !(isHome && x.c.key === 'research'))); });   /* 健康はホームには出さず、自分のタブだけ */
    if (D.canResearch && 'news' in visOf) visOf.news = false;   /* v131：人1はニュースを調べものの「ピックアップ」で見る（同じ物を2か所に出さない） */
    SEC_DEF.map(function (d) { return d[0]; }).concat(shown.map(function (x) { return x.c.key; }).filter(function (k) { return !SEC_DEF.some(function (d) { return d[0] === k; }); })).forEach(function (k) {
      if (!(k in visOf)) return;
      var o2 = { key: k, vis: !!visOf[k], wrapStyle: visOf[k] ? 'order: ' + rankOf[k] : 'display: none' };
      SEC_DEF.forEach(function (d) { o2['is_' + d[0]] = d[0] === k; });
      o2.is_health = k === 'health'; o2.is_research = k === 'research'; o2.is_goals = k === 'goals'; o2.is_asks = k === 'asks';
      sections.push(o2);
    });
    /* ホーム以外のタブは短いので、遅れて出す仕組みを使わずにすぐ出す（並べ替えで見張りが外れても空白にならない） */
    if (!isHome) Object.keys(lazy).forEach(function (id) { lazy[id].on = true; lazy[id].off = false; lazy[id].wrapStyle = 'opacity: 1; transform: none'; });
    /* 自分の番：自分宛ての未確認の申し送りと、まだ答えていない相談 */
    var myTurnDecide = (D.decisions || []).filter(function (x) { return x.state !== '決まった' && !x.arch && !todoOnly(x) && !(me1 ? x.a1 : x.a2) && x.c !== (me1 ? '1' : '2'); }).length;
    var twoTab = tabOf(secByKey.decide || { key: 'decide' });
    /* ホーム画面のアイコンの数字：あなたの番（自分宛ての未確認・相手からの新しい返信・まだ答えていない相談） */
    var appBadge = myUnread.length + newReplies.length + myTurnDecide;
    if (!DEMO && appBadge !== this.appBadge) { this.appBadge = appBadge; setTimeout(function () { try { if (appBadge && navigator.setAppBadge) navigator.setAppBadge(appBadge).catch(function () {}); else if (!appBadge && navigator.clearAppBadge) navigator.clearAppBadge().catch(function () {}); } catch (e) {} }, 0); }
    var navTabs = tabNames.filter(function (t) { return TOP_TABS.indexOf(t) < 0; }).map(function (t) {   /* ニュース・じぶんは上のバー（topBtns） */
      var rsN = (t === rsTab ? rs.unread : 0) + (t === 'じぶん' && D.canHealth ? rs.waiting : 0), turnN = t === twoTab ? myUnread.length + newReplies.length + myTurnDecide : 0;   /* 調べもの：未読のアクションの数（人1だけ） */
      var badge = turnN + rsN;
      var on = t === curTab;
      return {
        label: TAB_LABEL[t] || t, ic_today: TAB_ID[t] === 'today' || !TAB_ID[t], ic_two: TAB_ID[t] === 'two', ic_food: TAB_ID[t] === 'food', ic_plan: TAB_ID[t] === 'plan', ic_news: TAB_ID[t] === 'news', ic_health: TAB_ID[t] === 'health', ic_life: TAB_ID[t] === 'life', current: on ? 'page' : 'false', badge: badge, hasBadge: badge > 0,
        aria: (TAB_LABEL[t] || t) + (turnN ? '（あなたの番 ' + turnN + '件）' : '') + (t === 'じぶん' && rs.waiting ? '（判断待ち ' + rs.waiting + '件）' : '') + (t === rsTab && rs.unread ? '（未読のアクション ' + rs.unread + '件）' : ''),
        go: function () {
          if (on) { window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
          USAGE.add('nav:' + (TAB_ID[t] || 'n' + tabNames.indexOf(t)));
          swapView(function () { self.setState({ nav: t }); window.scrollTo(0, 0); });
        }
      };
    });
    /* 上のバーの右：ニュース（2人）・じぶん（人1だけ）。数字は出さず、知らせがある時だけ小さな点。左上のロゴはホームへの近道 */
    var topBtns = TOP_TABS.filter(function (t) { return tabNames.indexOf(t) >= 0; }).map(function (t) {
      var on = t === curTab, n = (t === rsTab ? rs.unread : 0) + (t === 'じぶん' && D.canHealth ? rs.waiting : 0);
      return { label: TAB_LABEL[t] || t, ic_news: TAB_ID[t] === 'news', ic_me: TAB_ID[t] === 'me', ic_health: TAB_ID[t] === 'health', dot: n > 0,   /* v152：知らせがある時だけ青い点（赤は相談・連絡の数字だけのまま） */ current: on ? 'page' : 'false',
        aria: (TAB_LABEL[t] || t) + (t === 'じぶん' && rs.waiting ? '（判断待ち ' + rs.waiting + '件）' : '') + (t === rsTab && rs.unread ? '（未読のアクション ' + rs.unread + '件）' : ''),
        style: 'color: ' + (on ? 'var(--accent)' : 'var(--label2)'),
        go: function () {
          if (on) { window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
          USAGE.add('nav:' + (TAB_ID[t] || 'top'));
          swapView(function () { self.setState({ nav: t }); window.scrollTo(0, 0); });
        } };
    });
    var goHome = function () {
      if (isHome) { window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
      USAGE.add('nav:logo');
      swapView(function () { self.setState({ nav: tabNames[0] }); window.scrollTo(0, 0); });
    };
    /* 上の見出し（ファーストビュー）：時間帯で色とあいさつを変え、今日の進み具合・自分の番・旅行までの日数・新着を出す */
    var hdr = (function () {
      var h = Math.floor(nowMin / 60);
      var tod = h < 5 ? 'night' : h < 10 ? 'morning' : h < 17 ? 'day' : 'night';
      var tripNow = !!(ui.tripFrom && ui.tripTo && todayStr >= ui.tripFrom && todayStr <= ui.tripTo);
      var bg = tripNow ? 'linear-gradient(135deg, #0E7C86 0%, #14527A 100%)'
        : tod === 'morning' ? 'linear-gradient(135deg, #F2A33A 0%, #D9573B 100%)'
        : tod === 'day' ? 'linear-gradient(135deg, #2C6B52 0%, #17402F 100%)'
        : 'linear-gradient(135deg, #2B3A7A 0%, #1B1F3B 100%)';
      var greet = (tod === 'morning' ? 'おはよう、' : tod === 'day' ? 'こんにちは、' : 'おつかれさま、') + meWho;
      var tot = mine.length, dn = mine.filter(function (d) { return done[d.id]; }).length;
      var turn = myUnread.length + newReplies.length + myTurnDecide;   /* タブの数字と同じ数にする */
      var chip = function (on) { return on ? '1' : '0'; };   /* 札の見た目は CSS（.statchip）。on は数字を色で強める */
      var chips = [];
      chips.push({ k: '今日の担当', v: tot ? dn + ' / ' + tot : 'なし', sub: tot && dn === tot ? 'ぜんぶ終わり' : '', on: chip(false),
        go: function () { if (curTab !== tabNames[0]) self.setState({ nav: tabNames[0] }); setTimeout(function () { var el = document.querySelector('[data-sec="flow"]'); if (el) el.scrollIntoView({ block: 'start', behavior: 'smooth' }); }, 80); } });
      chips.push({ k: 'あなたの番', v: turn ? turn + '件' : 'なし', sub: '', on: chip(turn > 0),
        go: function () { self.setState({ nav: twoTab }); window.scrollTo(0, 0);   /* 申し送りが無く相談だけなら、相談まで動く */
          if (!myUnread.length && !newReplies.length && myTurnDecide) setTimeout(function () { var el = document.querySelector('[data-sec="decide"]'); if (el) el.scrollIntoView({ block: 'start', behavior: 'smooth' }); }, 80); } });
      var newChip = function (n) { return { k: '新着', v: n + '件', sub: '', on: chip(true),
        go: function () { if (curTab !== tabNames[0]) self.setState({ nav: tabNames[0] }); setTimeout(function () { var el = document.querySelector('[data-new="1"]'); if (el) el.scrollIntoView({ block: 'center', behavior: 'smooth' }); }, 80); } }; };
      var goFlow = chips[0].go;
      var goTrip = function () {
        var pt = tabOf(secByKey.plan || { key: 'plan' }), day = tripNow ? todayStr : ui.tripFrom;
        if (curTab !== pt) self.setState({ nav: pt });
        setTimeout(function () { self.planJump(day); }, 120);
      };
      if (ui.tripFrom && ui.tripTo) {
        var dTo = Math.round((parseYmd(ui.tripFrom) - parseYmd(todayStr)) / 864e5);
        if (tripNow) chips.push({ k: '旅行', v: (Math.round((parseYmd(todayStr) - parseYmd(ui.tripFrom)) / 864e5) + 1) + '日目', sub: '', on: chip(false), go: goTrip });
        else if (dTo > 0 && dTo <= 120) chips.push({ k: '旅行まで', v: 'あと' + dTo + '日', sub: '', on: chip(false), go: goTrip });
      }
      var streak = D.streak || 0;
      if (streak >= 2) chips.splice(1, 0, { k: '全部できた日', v: '連続' + streak + '日', sub: '', on: chip(false), go: goFlow });
      var W = D.weather, wx = null;
      if (W && W.max != null && W.min != null) {
        var c = W.code, kind = c === 0 ? ['晴れ', 'sun'] : c <= 2 ? ['晴れときどき曇り', 'part'] : c === 3 ? ['曇り', 'cloud'] : c <= 48 ? ['霧', 'cloud'] : c <= 67 || (c >= 80 && c <= 82) ? ['雨', 'rain'] : c <= 77 || c === 85 || c === 86 ? ['雪', 'snow'] : ['雷雨', 'rain'];
        wx = { label: (W.place && tripNow ? W.place + '　' : '') + kind[0], temp: W.max + '° / ' + W.min + '°', pop: W.pop != null ? '雨 ' + W.pop + '%' : '', place: W.place || '', kind: kind[0], max: W.max + '°', minPop: '最低' + W.min + '°' + (W.pop != null ? '・雨' + W.pop + '%' : ''),
          sun: kind[1] === 'sun', part: kind[1] === 'part', cloud: kind[1] === 'cloud', rain: kind[1] === 'rain', snow: kind[1] === 'snow' };
      }
      var dd = now;
      /* ホーム以外は、そのタブの目的に合わせた短い見出し */
      var tid = TAB_ID[curTab] || '';
      var soon = (D.deadlines || []).filter(function (x) { return !x.done && x.due && Math.round((parseYmd(x.due) - parseYmd(todayStr)) / 864e5) <= 3; }).length;
      var sum = tid === 'two' ? [turn ? 'あなたの番 ' + turn + '件' : 'あなたの番はありません', soon ? '3日以内の期限 ' + soon + '件' : '']
        : tid === 'food' ? ['今日：' + (todayMenu ? todayMenu.dish : (ui.noMenuDish || 'まだ決まっていません')), total ? '買い物 のこり' + (total - got) + '品' : '']
        : tid === 'plan' ? [planTotal ? planRangeLabel + 'の予定 ' + planTotal + '件' : planRangeLabel + 'の予定はまだありません', (ui.tripFrom && !tripNow && Math.round((parseYmd(ui.tripFrom) - parseYmd(todayStr)) / 864e5) > 0) ? '旅行まで あと' + Math.round((parseYmd(ui.tripFrom) - parseYmd(todayStr)) / 864e5) + '日' : '']
        : tid === 'news' ? ['いまのやることに関係するニュース', ''] : ['', ''];
      var isHomeTab = curTab === tabNames[0];
      var photoHero = isHomeTab && sections.some(function (x) { return x.key === 'photos' && x.vis; });
      return {
        big: isHomeTab && !photoHero, small: !isHomeTab, inPhoto: photoHero, newChip: newChip,
        tot: tot, dn: dn, turn: turn, streak: D.streak || 0, twoTab: twoTab, showWho: tid !== 'food' && tid !== 'news',   /* 人で絞っても変わらないタブには出さない */
        smallTitle: TAB_LABEL[curTab] || curTab, barTitle: isHomeTab ? '' : (TAB_LABEL[curTab] || curTab), smallSum: sum.filter(String).join('　・　'),
        wx: wx, hasWx: !!wx,
        style: 'position: relative; overflow: hidden; margin: 8px 16px 0; padding: 16px; border-radius: var(--r-card); color: #FFFFFF; display: flex; flex-direction: column; gap: 16px; box-shadow: 0 14px 34px rgba(0,0,0,0.22); background: ' + bg,
        greet: greet,
        date: (dd.getMonth() + 1) + '月' + dd.getDate() + '日（' + DOWS[dd.getDay()] + '）',
        chips: chips
      };
    })();
    var notesHere = curTab === twoTab || (isHome && myUnread.length > 0);

    /* 家にあるか・たまの家事（API 42）：ホームには出さない（ホームの見直しは持ち主の判断待ち）。タブの中だけ */
    var stockOn = !isHome && Array.isArray(D.stock), choresOn = !isHome && Array.isArray(D.chores);
    var dayAgo = function (d) { if (!d) return ''; var n0 = Math.round((parseYmd(todayStr) - parseYmd(d)) / 864e5); return n0 <= 0 ? '今日' : n0 === 1 ? '昨日' : n0 + '日前'; };
    var stockVM = (D.stock || []).map(function (k) {
      return { name: k.name, sub: [k.state === 'ある' ? '' : dayAgo(k.at) + (k.by ? '・' + k.by : ''), k.note].filter(String).join('　'),
        edit: function () { self.openStock(k); }, editAria: k.name + 'を直す',
        seg: STOCK_STATES.map(function (v) { var on = k.state === v; return { label: v, pressed: on ? 'true' : 'false', aria: k.name + 'を「' + v + '」にする', pick: function () { self.setStock(k, v); },
          style: 'min-width: 40px; height: 32px; padding: 0 4px; border: none; border-radius: 7px; font-family: inherit; font-size: 13px; cursor: pointer; ' + (on ? 'background: var(--card); color: var(--label); font-weight: 700; box-shadow: 0 1px 2px rgba(0,0,0,.12)' : 'background: transparent; color: var(--label2); font-weight: 500') }; }) };   /* 選んだ所はどの状態でも同じ見た目（色を付けない。iOS の切り替えと同じ） */
    });
    var stockNeed = (D.stock || []).filter(function (k) { return k.state !== 'ある'; }).length;
    var choreRow = function (c) {
      var due = c.left == null ? 'まだ記録なし' : c.left < 0 ? '目安を' + (-c.left) + '日すぎ' : c.left === 0 ? '今日が目安' : 'あと' + c.left + '日';
      var hot = c.left != null && c.left <= 7;   /* 過ぎた・近い物だけ文字を濃く（色は増やさない） */
      return { task: c.task, due: due, meta: c.everyLabel + 'ごと',
        dueStyle: 'font-size: 13px; ' + (hot ? 'font-weight: 700; color: var(--label)' : 'font-weight: 500; color: var(--label2)'),
        done: function () { self.doneChore(c); }, doneAria: c.task + 'をやった', edit: function () { self.openChore(c); }, editAria: c.task + 'を直す' };
    };
    var choresSorted = (D.chores || []).slice().sort(function (a, b) { return (a.left == null ? -9999 : a.left) - (b.left == null ? -9999 : b.left); });
    var choresHot = choresSorted.filter(function (c) { return c.left == null || c.left <= 7; }), choresLater = choresSorted.filter(function (c) { return !(c.left == null || c.left <= 7); });

    var R = {
      stockOn: stockOn, stock: stockVM, stockEmpty: stockOn && stockVM.length === 0, stockCount: stockNeed ? '足りない・そろそろ ' + stockNeed + '品' : '',
      addStock: function () { self.openStock(null); },
      choresOn: choresOn, choresHot: choresHot.map(choreRow), choresHotEmpty: choresOn && choresSorted.length > 0 && choresHot.length === 0, choresEmpty: choresOn && choresSorted.length === 0,
      choresLater: st.choresOpen ? choresLater.map(choreRow) : [], hasChoresLater: choresLater.length > 0,
      choresLaterLabel: st.choresOpen ? 'たたむ' : '先の物 ' + choresLater.length + '件', choresLaterOpen: st.choresOpen ? 'true' : 'false', choresChevron: st.choresOpen ? 'transform: rotate(180deg)' : '', toggleChoresLater: function () { self.setState({ choresOpen: !self.state.choresOpen }); },
      addChore: function () { self.openChore(null); },
      sections: sections, title: title, planNote: '', travelOn: travel, orderBanner: orderBanner,
      hdr: hdr, seeAll: function () { self.seeAll(); },
      topBtns: topBtns, goHome: goHome, navTabs: navTabs, navStyle: 'grid-template-columns: repeat(' + Math.max(1, navTabs.length) + ', minmax(0, 1fr))',
      notesHere: notesHere,
      notesCardText: myUnread.length || newReplies.length ? [myUnread.length ? 'あなた宛てが ' + myUnread.length + '件' : '', newReplies.length ? '新しい返信が ' + newReplies.length + '件' : ''].filter(String).join('、') + 'あります' : (unreadAll.length ? '未確認が ' + unreadAll.length + '件（相手の確認待ち）' : '未確認はありません'),
      notesCardStyle: 'display: flex; align-items: center; gap: 12px; width: calc(100% - 32px); margin: 0 16px 16px; box-sizing: border-box; min-height: 64px; padding: 12px 16px; border-radius: var(--r-card); text-align: left; cursor: pointer; color: var(--label); border: none; background: var(--card)',
      notesIconColor: myUnread.length || newReplies.length ? 'var(--label2)' : 'var(--label3)',   /* オレンジは「あなたの番」と「頼み中」だけに（v152） */   /* 注意の色は枠ではなくアイコンで */
      travelText: travel ? '旅行中なので、旅行に関係するところだけ出しています（' + (function (t) { var x = parseYmd(t); return (x.getMonth() + 1) + '/' + x.getDate(); })(ui.tripTo) + 'まで）' : '',
      decTurn: myTurnDecide ? 'あなたが答える相談 ' + myTurnDecide + '件（「あなたの番」の札）' : '', hasDecTurn: myTurnDecide > 0,
      decisions: decisions, decisionsEmpty: decisions.length === 0, decArchive: decArchive, addDecision: function () { self.openDecision(null); },
      deadlines: deadlines, deadlinesEmpty: deadlines.length === 0, addDeadline: function () { self.openDeadline(null); },
      life: life, gl: gl, homeLinksAll: homeLinks,
      outings: outings, outingsPast: outingsPastVM, outingsEmpty: outings.length === 0, addOuting: function () { self.openOuting(null); },
      menuToShop: function () { self.menuToShop({ dish: dayMenu.dish, date: dmDate, ingredients: dayMenu.ingredients }); },
      editMenu: function () { self.openMenu(dmDate, dmReal); }, editMenuLabel: dmReal ? '献立を直す' : '献立を入れる', hasMenu: !!dmReal, hasIngredients: dayMenu.ingredients.length > 0 && dmDate >= todayStrM,   /* 過ぎた日の材料は送らない */
      weekNav: weekNav, hasWeekNav: weekNav.length > 0, weekRange: weekRange,
      flowEdit: !!st.flowEdit, flowNormal: !st.flowEdit, flowEditRows: flowEditRows, flowEditEmpty: flowEditRows.length === 0,
      flowEditLabel: st.flowEdit ? '完了' : '直す',
      openDepart: function () { self.openDepart(); },
      departLabel: (function () { var m = self.departMin(); if (m == null) return '家を出る時刻：未定'; var left = m - nowMin, wd = now.getDay() >= 1 && now.getDay() <= 5; var hm0 = hhmm(m).replace(/^0/, ''); return wd && left > 0 && left <= 180 ? '家を出る ' + hm0 + '（あと' + left + '分）' : '家を出る ' + hm0; })(),
      departAria: (function () { var m = self.departMin(); return '朝、家を出る時刻' + (m == null ? '（未定）' : ' ' + hhmm(m)) + '。押すと変えられます'; })(),
      toggleFlowEdit: function () { self.setState({ flowEdit: !self.state.flowEdit }); },
      addDuty: function () { self.openDuty(null); },
      shopEdit: !!st.shopEdit, shopEditLabel: st.shopEdit ? '完了' : '直す・消す',
      toggleShopEdit: function () { self.setState({ shopEdit: !self.state.shopEdit }); },
      shopDraft: st.shopDraft, shopQty: st.shopQty,
      setShopDraft: function (e) { self.setState({ shopDraft: e.target.value }); },
      setShopQty: function (e) { self.setState({ shopQty: e.target.value }); },
      shopKey: function (e) { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); self.addShopFromForm(); } },
      addShop: function () { self.addShopFromForm(); },
      shopCatChips: shopCats.map(function (c) { var on = c === shopCatSel; return { label: c, pressed: on ? 'true' : 'false', style: chip(on, '#2C6B52'), pick: function () { self.setState({ shopCat: c }); } }; }),
      shopSuggest: shopSuggest, hasSuggest: shopSuggest.length > 0,
      topics: topics, topicsEmpty: topics.length === 0, linksArchive: linksArchive, topicEdit: !!st.topicEdit, topicEditLabel: st.topicEdit ? '完了' : '直す',
      toggleTopicEdit: function () { self.setState({ topicEdit: !self.state.topicEdit }); },
      addTopic: function () { self.openTopic(null); },
      ed: ed, edBackdropStyle: backdrop(!!E && !E.hidden), edSheetStyle: sheetStyle(!!E && !E.hidden, 'max-height: 88vh; overflow-y: auto; '),
      fbDraft: st.fbDraft, setFbDraft: function (e) { self.setState({ fbDraft: e.target.value }); },
      openFb: function () { self.setState({ fbOpen: true, accountOpen: false }); },
      closeFb: function () { self.setState({ fbOpen: false }); },
      sendFb: function () { self.sendFeedback(); },
      fbBackdropStyle: backdrop(st.fbOpen), fbSheetStyle: sheetStyle(st.fbOpen, ''),
      /* 判断の材料（API 44 の「詳細」）：カードの「判断の材料を読む」で全画面に近いシートで読み、その場で返事もできる */
      rd: (function () {
        var c = st.rsDetail && self._rsDetailCard && self._rsDetailCard.x.id === st.rsDetail ? self._rsDetailCard : null, x = c ? c.x : null;
        var blocks = [];
        if (x) String(x.detail || '').split(/\r?\n/).forEach(function (ln) {
          var t = ln.replace(/\s+$/, ''); if (!t.trim()) return;
          var h = /^#{1,3}\s+/.test(t), li = /^\s*[-・*]\s+/.test(t), tx = t.replace(/^#{1,3}\s+/, '').replace(/^\s*[-・*]\s+/, '');
          var url = /^https:\/\/\S+$/.test(tx.trim()) ? tx.trim() : '';
          blocks.push({ isH: h, isLi: li && !url, isP: !h && !li && !url, isUrl: !!url, text: tx, url: url });
        });
        var an = c ? (c.an || {}) : {};
        /* 返事をしたら、押した状態を少し見せてから閉じる（動きを減らす時はすぐ） */
        var shut = function (b) { var go = b.go; b.go = function () { go(); setTimeout(function () { self.setState({ rsDetail: null }); }, REDUCE() ? 0 : 300); }; return b; };
        return { open: !!x, title: x ? x.title : '', meta: x ? c.meta : '', blocks: blocks,
          hasUrl: !!(x && /^https:\/\//.test(x.url || '')), url: x && /^https:\/\//.test(x.url || '') ? x.url : '',
          answered: !!an.a, ansLabel: an.a ? '返事：' + an.a : '',
          bDo: x ? shut(c.btn('やる', true)) : null, bNo: x ? shut(c.btn('やらない', false)) : null, bHold: x ? shut(c.btn('保留', false)) : null,
          close: function () { self.setState({ rsDetail: null }); } };
      })(),
      rdBackdropStyle: backdrop(!!(st.rsDetail && self._rsDetailCard)), rdSheetStyle: sheetStyle(!!(st.rsDetail && self._rsDetailCard), 'max-height: 92vh; overflow-y: auto; '),
      dt: (function () {
        var x = st.detail;
        if (!x) return { open: false, todo: { has: false, items: [] }, title: '', body: '', meta: '', kindLabel: '', hasUrl: false, url: '', lines: [], files: [], hasFiles: false, replies: [], empty: true, canReply: false, ctaLabel: '', hasCta: false, cta: function () {} };
        var KL = { topics: '話題', decide: 'ふたりで決めること', diary: '今日の日記', weekend: 'お出かけの候補', news: 'ニュース', deadline: '期限があるもの' };
        var find = function (list) { return (list || []).filter(function (y) { return String(y.id) === String(x.id); })[0]; };
        var it = null, title = '', body = '', meta = '', url = '', lines = [], cta = null, dfiles = [], dtodo = { has: false, items: [] };
        if (x.kind === 'topics' && (it = find(D.topics))) { title = it.title; body = parseTodo(it.note).rest; dtodo = self.todoVM('topics', it, true); url = it.url; meta = it.date || ''; cta = ['直す・消す', function () { self.setState({ detail: null }); self.openTopic(it); }]; }
        if (x.kind === 'decide' && (it = find(D.decisions))) {
          title = it.q; body = parseTodo(it.note).rest; dtodo = self.todoVM('decide', it, true); meta = it.due ? dueLabel(it.due) + 'まで' : '';
          lines = it.type === 'write' ? [names[0] + '：' + (it.a1 || 'まだ書いていません'), names[1] + '：' + (it.a2 || 'まだ書いていません')] : (it.options && it.options.length ? it.options : ['賛成', '反対']).map(function (o) { var w = []; if (it.a1 === o) w.push(names[0]); if (it.a2 === o) w.push(names[1]); return o + (w.length ? '　← ' + w.join('・') : ''); });
          if (it.state === '決まった') lines.push('決まった：' + it.decided);
          dfiles = self.attachVM(it.files);
          cta = ['閉じて、カードで答える', function () { self.setState({ detail: null }); }];
        }
        if (x.kind === 'diary' && (it = find(D.diary))) { title = (it.by || '') + 'の日記'; body = it.text; meta = it.time || ''; }
        if (x.kind === 'weekend' && (it = find(D.outings) || find(D.outingsPast))) { title = it.name; body = it.note; url = it.url; meta = [it.kind, it.date, it.place].filter(String).join('・'); cta = ['直す・消す', function () { self.setState({ detail: null }); self.openOuting(it); }]; }
        if (x.kind === 'news' && (it = find(D.news) || find(D.newsPast))) { title = it.title; body = [it.why, it.body].filter(String).join('\n\n'); url = it.url; meta = it.from + (it.date ? '（' + it.date + '）' : ''); }
        var tgt = x.kind + ':' + x.id;
        var all0 = (D.replies || []).filter(function (r) { return r.target === tgt; }).sort(function (a, b) { return a.at - b.at; });
        var tops0 = all0.filter(function (r) { return !r.parent || !all0.some(function (p) { return p.id === r.parent; }); });
        var ordered = []; tops0.slice().reverse().forEach(function (t0) { ordered.push(t0); all0.forEach(function (c) { if (c.parent === t0.id) ordered.push(c); }); });
        var newIds0 = self.newCommentIds(tgt);
        var rs = ordered.map(function (r) {
          var d0 = new Date(r.at || 0), mine = r.who === meWho, child = !!(r.parent && all0.some(function (p) { return p.id === r.parent; }));
          var parentWho = child ? all0.filter(function (p) { return p.id === r.parent; })[0].who : '';
          return { isNew: !!newIds0[r.id], who: r.who, text: r.text, time: r.at ? (d0.getMonth() + 1) + '/' + d0.getDate() + ' ' + d0.getHours() + ':' + pad(d0.getMinutes()) : '', badgeStyle: self.badge(r.who), mine: mine, canEdit: !!mine && self.replyEditOk(), edit: function () { self.openReplyEdit(r.id, r.text); }, del: function () { self.tapDeleteReply(r.id); }, delLabel: self.delLabelOf(r.id),
            isChild: child, reLabel: child ? '↳ ' + parentWho + 'への返信' : '', canReply: !child,
            reply: function () { self.setState({ replyTo: { id: r.id, who: r.who } }); setTimeout(function () { var el = document.getElementById('reply-input'); if (el) { el.focus(); el.scrollIntoView({ block: 'center' }); } }, 60); },
            style: 'display: flex; flex-direction: column; gap: 4px; padding: 12px 16px; border-radius: var(--r-card); ' + (child ? 'margin-left: 24px; border-left: 3px solid var(--sep); ' : '') + (mine ? 'background: var(--fill)' : 'background: var(--attn-soft)') };
        });
        return { open: true, todo: dtodo, kindLabel: KL[x.kind] || '', title: it ? title : '（見つかりません。消されたかもしれません）', body: body || '', hasBody: !!body, meta: meta, hasMeta: !!meta, url: url || '', hasUrl: !!url,
          lines: lines.map(function (l) { return { text: l }; }), hasLines: lines.length > 0, files: dfiles, hasFiles: dfiles.length > 0, replies: rs, empty: rs.length === 0, canReply: !!it,
          hasCta: !!cta, ctaLabel: cta ? cta[0] : '', cta: cta ? cta[1] : function () {} };
      })(),
      replyDraft: st.replyDraft, setReplyDraft: function (e) { self.setState({ replyDraft: e.target.value }); },
      replyToLabel: st.replyTo ? st.replyTo.who + 'のコメントへの返信' : '', cancelReplyTo: function () { self.setState({ replyTo: null }); },
      sendReply: function () { self.sendReply(); }, closeDetail: function () { self.setState({ detail: null, replyDraft: '', replyTo: null }); },
      detailBackdropStyle: backdrop(!!st.detail), detailSheetStyle: sheetStyle(!!st.detail, 'max-height: 88vh; overflow-y: auto; '),
      museDraft: st.museDraft, setMuseDraft: function (e) { self.setState({ museDraft: e.target.value }); },
      closeMuse: function () { self.closeMuseSheet(); },
      museTitle: /^polish/.test(st.museKind || '') ? 'Museに整えてもらう' : 'Museに相談',
      museLead: /^polish/.test(st.museKind || '') ? 'Museに渡すのは、下の文だけです（いま書いた文が入っています）。送った文はMuse（Meta）側に残ることがあります。残したくない話は、やめて、そのままアプリに入れてください。送るのは自分で、アプリからは自動で送りません。' : 'Museに渡すのは、下の文だけです（写真・日記・メールは入りません）。消したいところは消してから送ってください。送るのは自分で、アプリからは自動で送りません。',
      polishMuse: function () { self.polishMuse(); }, showPolish: !self.polishHidden(), polishMuseNotes: function () { self.polishMuse('notes'); },
      museCopy: function () { self.museSend('copy'); }, museWa: function () { self.museSend('wa'); },
      hasMuseWa: !!String(LS.get('museWa') || '').replace(/[^\d]/g, ''), museWaNum: LS.get('museWa') || '',
      setMuseWaNum: function (e) { LS.set('museWa', e.target.value); self.setState({ museWaAt: Date.now() }); },
      openMuseAny: function () { self.openMuse('any'); }, openMuseMenu: function () { self.openMuse('menu'); },
      museBackdropStyle: backdrop(st.museOpen), museSheetStyle: sheetStyle(st.museOpen, 'max-height: 90vh; overflow-y: auto; '),
      appVersion: 'v' + APP_VERSION,
      lazy: lazy, hl: hl, rs: rs, goalChips: goalChips, news: news, newsPast: newsPast, newsCount: news.length, newsEmpty: news.length === 0,
      goalOn: goalId !== 'all', goalNext: curGoal.next || '', goalDue: curGoal.due || '',
      goalCardStyle: 'margin: 0 16px; padding: 12px 16px; border-radius: var(--r-card); background: var(--done-soft); display: flex; flex-direction: column; gap: 4px; animation: rise .35s cubic-bezier(.2,.8,.2,1) both',
      planWeeks: planWeeks, planNoLimit: PL.pg > 0,   /* 先のページでは、ホームでも一覧をしぼらない（「すべて見る」は今日のページの話なので） */
      planList: planList, plansEmpty: planTotal === 0, planTotal: planTotal, planRange: planRangeLabel, planNav: planNav,
      planGridAria: planRangeLabel + 'のカレンダー。日を押すと下の一覧のその日へ',
      planCardStyle: 'margin-top: 4px; background: var(--card); border-radius: var(--r-card); padding: 2px 16px 12px; display: flex; flex-direction: column',
      whoTabs: whoTabs, whoSegI: Math.max(0, whoTabs.map(function (t) { return t.pressed; }).indexOf('true')), hero: hero, timeline: timeline, flow: flow, flowEmpty: flow.length === 0 && !flowSkip.length, flowSkip: flowSkip, flowSkipHas: flowSkip.length > 0,
      prog: (function () {
        var tot = mine.length;
        var dn = mine.filter(function (d) { return done[d.id]; }).length;
        var p = tot ? Math.round(dn / tot * 100) : 0;
        var circ = 2 * Math.PI * 44;
        var ring = self.person(whoSel === 'all' ? '家族' : whoSel).ink;
        var msg = tot === 0 ? '今日の担当はありません' : (dn === 0 ? (now.getHours() < 12 ? '今日もはじめよう' : 'あと' + tot + '件') : (dn === tot ? '今日もおつかれさま' : (tot - dn === 1 ? 'あと1つ' : (p >= 50 ? 'いい調子。あと' + (tot - dn) + '件' : 'あと' + (tot - dn) + '件'))));
        var people = names.filter(function (nm) { return whoSel === 'all' || nm === whoSel; }).map(function (nm) {
          var list = duties.filter(function (d) { return d.who === nm; });
          var c = list.filter(function (d) { return done[d.id]; }).length;
          var col = self.person(nm).ink;
          return {
            name: nm, count: c + ' / ' + list.length, nameStyle: 'color: ' + inkText(col),
            barStyle: 'height: 100%; border-radius: var(--r-chip); background: ' + col + '; transition: width .5s cubic-bezier(.2,.8,.2,1); width: ' + (list.length ? c / list.length * 100 : 0) + '%'
          };
        });
        return {
          pct: p, count: dn + ' / ' + tot, message: msg,
          aria: '今日の担当 ' + tot + '件のうち ' + dn + '件完了（' + p + '%）',
          ringStyle: 'stroke: ' + ring + '; stroke-width: 11; stroke-linecap: round; stroke-dasharray: ' + circ.toFixed(2) + '; stroke-dashoffset: ' + (circ * (1 - p / 100)).toFixed(2) + '; transition: stroke-dashoffset .5s cubic-bezier(.2,.8,.2,1), stroke .4s',
          people: people
        };
      })(),
      diary: diaryAll.slice().reverse().map(function (k, i) {
        return { canEdit: k.by === self.meWho() && self.diaryEditOk(), edit: function () { self.openDiaryEdit(k); }, isNew: !!marks['diary:' + k.id], newLabel: (marks['diary:' + k.id] || {}).r || '新着', time: k.time + (k.by ? '　' + k.by : ''), text: k.text, more: moreOf('diary', k.id), textStyle: clamp(5, 'margin: 0; font-size: var(--t-sub); line-height: 1.7'), cardStyle: 'flex-shrink: 0; width: 240px; box-sizing: border-box; background: var(--attn-soft); border-radius: var(--r-card); padding: 16px 16px; display: flex; flex-direction: column; gap: 8px; animation: rise .45s cubic-bezier(.2,.8,.2,1) ' + (i * 60) + 'ms both' };
      }),
      diaryArchive: (function () {
        var past = (D.diaryPast || []), open = !!st.diaryArchiveOpen, groups = [], gi = {};
        past.forEach(function (k) {
          if (!(k.date in gi)) { var dt = parseYmd(k.date); gi[k.date] = groups.length; groups.push({ date: k.date, label: (dt.getMonth() + 1) + '/' + dt.getDate() + '（' + DOWS[dt.getDay()] + '）', items: [] }); }
          var o = !!(st.diaryPastOpen || {})[k.id], lg = String(k.text).length > 80 || String(k.text).split('\n').length > 3;
          groups[gi[k.date]].items.push({ canEdit: k.by === self.meWho() && self.diaryEditOk(), edit: function () { self.openDiaryEdit(k); }, time: (k.time ? k.time + '　' : '') + (k.by || ''), text: k.text, long: lg, expandLabel: o ? '閉じる ⌃' : '続きを読む ⌄',
            textStyle: 'margin: 0; font-size: var(--t-sub); line-height: 1.7; white-space: pre-wrap; overflow-wrap: anywhere' + (lg && !o ? '; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; overflow: hidden' : ''),
            toggle: function () { var m = Object.assign({}, self.state.diaryPastOpen || {}); if (m[k.id]) delete m[k.id]; else m[k.id] = true; self.setState({ diaryPastOpen: m }); } });
        });
        return { show: past.length > 0, open: open, expanded: open ? 'true' : 'false', groups: groups,
          label: open ? '過去の日記を閉じる ⌃' : '過去の日記（アーカイブ ' + past.length + '件）⌄',
          toggle: function () { self.setState({ diaryArchiveOpen: !self.state.diaryArchiveOpen }); USAGE.add('act:diary_archive'); } };
      })(),
      diaryCount: diaryAll.length ? diaryAll.length + '件' : '',
      diaryEmpty: diaryAll.length === 0,
      openDiaryNote: function () { self.openNoteFor('今日の日記', null); },
      pickPhotos: function () { self.pickPhotos(); }, uploadPhotos: function (e) { self.uploadPhotos(e); }, uploadAttach: function (e) { self.uploadAttach(e); },
      viewer: st.viewer ? { open: true, src: st.viewer.src, name: st.viewer.name, isPdf: !!st.viewer.pdf, isImg: !st.viewer.pdf, close: function () { self.setState({ viewer: null }); }, stop: function (e) { if (e && e.stopPropagation) e.stopPropagation(); } } : { open: false, src: '', name: '', isPdf: false, isImg: false, close: function () {}, stop: function () {} },
      noteTarget: st.noteTarget, noteDraft: st.noteDraft,
      isHandover: st.noteMode === 'handover',
      canAsk: st.noteMode === 'handover' && self.canAskSwap(st.noteTaskId, st.noteAskDate),
      askBtnLabel: self.askDayWord(st.noteAskDate) + 'の担当を代わってほしい',
      askPressed: st.noteAsk ? 'true' : 'false', askStyle: pill(!!st.noteAsk) + '; align-self: flex-start',
      toggleAsk: function () { var on = !self.state.noteAsk, u = { noteAsk: on }; if (on && !String(self.state.noteDraft || '').trim()) u.noteDraft = self.askDraft(self.state.noteTarget, self.state.noteAskDate); self.setState(u); },
      sheetKicker: st.noteMode === 'handover' ? '申し送りを書く' : '気づきを残す',
      sheetLabel: st.noteMode === 'handover' ? '伝えたいこと' : '気づいたこと',
      sheetPlaceholder: st.noteMode === 'handover' ? '例：お迎えのとき、上履きを持ち帰ってください' : '例：今日はお風呂を嫌がらずに入れた',
      saveLabel: st.noteMode === 'handover' ? '送る' : '日記に残す',
      setNoteDraft: function (e) { self.setState({ noteDraft: e.target.value }); },
      fixOpen: !!st.fixOpen, fixFrom: st.fixFrom || '', fixTo: st.fixTo || '',
      fixToggle: function () { self.setState({ fixOpen: !st.fixOpen }); },
      fixToggleLabel: '言い間違いの辞書（' + FIXES.get().length + '件）' + (st.fixOpen ? ' ▲' : ' ▼'),
      setFixFrom: function (e) { self.setState({ fixFrom: e.target.value }); },
      setFixTo: function (e) { self.setState({ fixTo: e.target.value }); },
      addFix: function () {
        var r = FIXES.add(st.fixFrom, st.fixTo);
        if (r === 'short') self.showToast('間違った言葉は2文字以上で入れてください', null);
        else if (r === 'same') self.showToast('同じ言葉です', null);
        else if (r === 'full') self.showToast('辞書は' + FIXES.MAX + '件までです。いらない物を消してください', null);
        else { USAGE.add('act:fix_add'); self.setState({ fixFrom: '', fixTo: '' }); self.showToast('登録しました。次から保存する時に直します', null); }
      },
      fixRows: FIXES.get().map(function (x) { return { label: x[0] + ' → ' + (x[1] || '（消す）'), delAria: x[0] + 'の登録を消す', del: function () { FIXES.del(x[0]); self.setState({ fixTick: Date.now() }); } }; }),
      fixNone: FIXES.get().length === 0,
      closeNote: function () { self.closeNote(); },
      saveNote: function () { self.saveNote(); },
      toggleMic: function () { self.toggleMic(); },
      listening: st.listening ? 'true' : 'false',
      listeningOn: !!st.listening,
      micHint: st.listening ? '聞いています。話し終わったら、もう一度押してください。' : 'マイクを押して話すと、文字になります。',
      micStyle: 'position: relative; width: 56px; height: 56px; flex-shrink: 0; border-radius: 50%; border: none; display: flex; align-items: center; justify-content: center; cursor: pointer; transition: background .2s, color .2s; ' + (st.listening ? 'background: var(--danger); color: #FFFFFF' : 'background: var(--danger-soft); color: var(--danger)'),
      noteBackdropStyle: backdrop(st.noteOpen),
      noteSheetStyle: sheetStyle(st.noteOpen, ''),
      toastHasUndo: !!(st.toast && st.toast.undo),
      celebrate: (total > 0 && got === total) || (duties.length > 0 && duties.every(function (d) { return done[d.id]; })),
      week: week, dayMenu: dayMenu, calSyncWarn: calSyncWarn,
      shop: shop, shopCount: got + ' / ' + total + ' 品',
      shopBarStyle: 'height: 100%; width: ' + (total ? got / total * 100 : 0) + '%; background: #2C6B52; border-radius: 999px; transition: width .35s ease-out',
      hideBought: st.hideBought ? 'true' : 'false',
      hideLabel: st.hideBought ? '買ったものも表示' : '買ったものを隠す',
      toggleHide: function () { self.setState({ hideBought: !self.state.hideBought }); },
      shopSortLabel: st.shopSort === 'old' ? '古い順' : '新しい順',
      shopSortAria: st.shopSort === 'old' ? '並び：古い順（押すと新しい順）' : '並び：新しい順（押すと古い順）',
      toggleShopSort: function () { var v = self.state.shopSort === 'old' ? 'new' : 'old'; LS.set('shopSort', v); self.setState({ shopSort: v }); },
      noPhotos: o.length === 0,
      actSheet: (function () {
        var close = function () { self.setState({ photoMenu: false, decMenuId: null }); };
        if (st.photoMenu) return { open: true, title: '写真', close: close, items: [
          { style: '', label: '写真を足す', go: function () { self.setState({ photoMenu: false }); self.pickPhotos(); } },
          { style: '', label: '今日の気づきを残す', go: function () { self.setState({ photoMenu: false }); self.openNoteFor('今日の日記', null); } },
          { style: '', label: st.paused ? 'スライドを再開' : 'スライドを一時停止', go: function () { self.setState({ photoMenu: false, paused: !self.state.paused, slideAt: Date.now() }); } }] };
        if (decSheet) return { open: true, title: decSheet.title, close: close, items: decSheet.items.map(function (i) { return Object.assign({ style: '' }, i); }) };
        if (st.decMenuId) setTimeout(function () { if (self.state.decMenuId) self.setState({ decMenuId: null }); }, 0);   /* 相談が消えた時に開いたままの印を残さない */
        return { open: false, title: '', close: close, items: [] };
      })(),
      photoMenuOpen: !!st.photoMenu, photoMenuExpanded: st.photoMenu ? 'true' : 'false',
      togglePhotoMenu: function () { self._actAt = Date.now(); self.setState({ photoMenu: !self.state.photoMenu }); self.focusSheet(); },
      figStyle: 'margin: 8px 16px 0; position: relative; height: 200px; border-radius: var(--r-card); box-shadow: 0 14px 34px rgba(0,0,0,0.22); overflow: hidden; background: var(--fill); animation: rise .55s cubic-bezier(.2,.8,.2,1) both',
      photoHint: (D.photos && D.photos.length) ? '写真を読み込んでいます…' : 'ここに子どもたちの写真が流れます。',
      slides: o.map(function (m, i) {
        var on = i === cur;
        var base = 'position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; object-position: ' + m.pos + '; transition: opacity 1.2s ease, transform ' + (on ? (m.dur + 1) + 's linear' : '1.2s ease') + '; ';
        var vis = on ? 'opacity: 1; transform: scale(' + (m.type === 'video' ? '1' : '1.08') + ')' : 'opacity: 0; transform: scale(1)';
        return { isVideo: m.type === 'video', isPhoto: m.type !== 'video', src: m.src, poster: m.poster || '', badge: !!m.video && m.type !== 'video', style: base + vis };
      }),
      bars: o.map(function (m, i) {
        var w = i < cur ? 'width: 100%' : (i === cur ? 'width: 0; animation: ' + (st.slideIdx % 2 ? 'barA' : 'barB') + ' ' + m.dur + 's linear forwards; animation-play-state: ' + (st.paused ? 'paused' : 'running') : 'width: 0');
        return { fillStyle: 'display: block; height: 100%; background: #fff; border-radius: 3px; ' + w };
      }),
      capDay: now.getDate(),
      capMonth: (now.getMonth() + 1) + '月',
      capDow: dows[now.getDay()] + '曜日',
      capAge: (function () {
        if (!nb) return '';
        var y = now.getFullYear() - nb.getFullYear(), m = now.getMonth() - nb.getMonth(), dd = now.getDate() - nb.getDate();
        if (dd < 0) { m -= 1; dd += new Date(now.getFullYear(), now.getMonth(), 0).getDate(); }
        if (m < 0) { y -= 1; m += 12; }
        if (y < 0) return '';
        return (ui.kidsLabel ? ui.kidsLabel + ' ' : '') + y + '歳' + m + 'か月' + (dd ? dd + '日' : '');
      })(),
      capStyle: 'position: absolute; left: 20px; right: 20px; bottom: 18px; display: flex; flex-direction: column; gap: 2px; color: #FFFFFF; pointer-events: none; animation: ' + (st.slideIdx % 2 ? 'capIn' : 'capIn2') + ' .8s cubic-bezier(.2,.8,.2,1) .2s both',
      nextSlide: function () { if (o.length) self.setState({ slideIdx: self.state.slideIdx + 1, slideAt: Date.now() }); },
      togglePause: function () { self.setState({ paused: !self.state.paused, slideAt: Date.now() }); },
      paused: st.paused, playing: !st.paused,
      pauseLabel: st.paused ? 'スライドを再開' : 'スライドを一時停止',
      unreadCount: myUnread.length || unreadAll.length,
      hasUnread: unreadAll.length > 0,
      notesNavLabel: unreadAll.length ? '申し送り（未確認' + unreadAll.length + '件）' : '申し送り',
      notesNavBg: st.notesOpen ? 'rgba(255,255,255,0.16)' : 'transparent',
      openNotes: function () { self.setState({ notesOpen: true }); },
      closeNotes: function () { self.setState({ notesOpen: false, noteReplyId: null, noteEditId: null, draft: '' }); self.seeNotes(); },
      notesPastShow: (D.notesPast || []).length > 0, notesPastOpen: !!st.notesPastOpen, notesPastExpanded: st.notesPastOpen ? 'true' : 'false',
      notesPastLabel: st.notesPastOpen ? '過去の申し送りを閉じる ⌃' : '過去の申し送り（' + (D.notesPast || []).length + '件）⌄',
      toggleNotesPast: function () { self.setState({ notesPastOpen: !self.state.notesPastOpen }); },
      notesPast: (D.notesPast || []).map(function (n) {
        var mineN = n.from === meWho && !n.ask;
        return { from: n.from, to: n.to, fromBadge: self.badge(n.from), toBadge: self.badge(n.to), when: whenLabel(n.createdAt), text: n.text, canRestore: mineN && n.arch && self.archiveOk() && (!n.read || n.createdAt >= Date.now() - 14 * 864e5), restoreLabel: '「' + String(n.text).slice(0, 12) + '」を戻す', restore: function () { self.archiveItem('note', n.id, false, '申し送り'); } };
      }),
      notesSummary: unreadAll.length ? '未確認 ' + unreadAll.length + '件' : 'すべて確認済み',
      notes: notesSorted.map(function (n) {
        var mineTo = n.to === meWho;
        var canDelNote = n.from === meWho && !n.ask;   /* 自分が書いた普通の申し送りだけ（担当替えの頼みは、取り消しの仕組みがあるので対象外） */
        /* 引き受けた頼み：今日か先の日でまだ生きていれば取り消せる。先の日は GAS 16（swapsAhead）がある時だけ */
        var okAsk = n.ask === 'swap' && n.answer === 'ok' && n.askDate >= D.today && self.swapApi();
        var live = okAsk && self.swapLive(n.taskId, n.askDate);
        var doneT = n.askDate === D.today && !!(D.done || {})[n.taskId];
        var cancelable = live && !mineTo && !doneT;          /* 頼んだ人：やっぱり自分でやる */
        var backWait = live && mineTo && self.pendingAsk(n.taskId, n.askDate);   /* もう頼み返して返事待ち */
        var backable = live && mineTo && !doneT && !backWait;             /* 引き受けた人：戻してもらえる？と頼む */
        var canceled = okAsk && !live;
        var dayIs = n.askDate && n.askDate !== D.today ? 'この日は' : '今日は';
        return {
          canEdit: canDelNote && self.noteEditOk(), edit: function () { self.setState({ noteEditId: n.id, draft: n.text }); setTimeout(function () { var t = document.getElementById('note-input'); if (t) { t.focus(); } }, 50); },
          canDelete: canDelNote, del: function () { if (self.archiveOk()) self.archiveItem('note', n.id, true, '申し送り'); else self.tapDelete('dn:' + n.id, function () { self.deleteNoteById(n.id); }); }, delLabel: self.archiveOk() ? 'アーカイブ' : self.delLabelOf2('dn:' + n.id), delStyle: self.archiveOk() ? self.archBtnStyle(false) : self.delBtnStyle('dn:' + n.id),
          from: n.from, to: n.to, when: whenLabel(n.createdAt), text: n.text, task: n.task,
          unread: !n.read && mineTo && !(n.ask === 'swap' && !n.answer), read: n.read, hasTask: !!n.task,
          fromBadge: self.badge(n.from), toBadge: self.badge(n.to),
          isAsk: n.ask === 'swap', notAsk: n.ask !== 'swap', askLabel: n.ask === 'swap' ? '代わってほしい：' + n.task + (n.askDate && n.askDate !== D.today ? '（' + Number(n.askDate.slice(5, 7)) + '/' + Number(n.askDate.slice(8)) + '）' : '（今日）') : '',
          canAnswer: n.ask === 'swap' && !n.answer && mineTo && n.askDate >= D.today,
          ngLabel: (n.askDate && n.askDate !== D.today ? 'この日は' : '今日は') + 'むずかしい',
          canCancel: !!(cancelable || backable),
          backWait: !!backWait,
          cancelLabel: cancelable ? (self.state.cancelArm === n.askDate + '|' + n.taskId ? 'もう一度で取り消す' : 'やっぱり自分でやる') : (backable ? '戻してもらえる？と頼む' : ''),
          cancelSwap: function () { if (cancelable) self.tapCancelSwap(n.taskId, n.askDate, n.task); else self.askBack(n.taskId, n.askDate, n.task, n.from); },
          answerText: n.answer === 'ok' ? (canceled ? ((self.dutyRow(n.taskId) || {}).who || n.from) + 'の担当に戻りました' : (mineTo ? '代わりました' : n.to + 'が代わってくれました')) : (n.answer === 'ng' ? (mineTo ? '「' + dayIs + 'むずかしい」と返しました' : n.to + 'は' + dayIs + 'むずかしいそうです') : (n.ask === 'swap' && !mineTo ? '返事待ち' : '')),
          answerStyle: 'align-self: flex-start; padding: 4px 10px; border-radius: var(--r-chip); font-size: var(--t-foot); font-weight: 600; ' + (n.answer === 'ok' ? 'background: var(--done-soft); color: var(--done)' : 'background: var(--fill); color: var(--label2)'),
          swapOk: function () { self.answerSwap(n, true); }, swapNg: function () { self.answerSwap(n, false); },
          cardStyle: 'display: flex; flex-direction: column; gap: 8px; padding: 16px; border-radius: var(--r-card); transition: background .3s; background: ' + (n.read ? 'var(--card2)' : 'var(--attn-soft)') + '; border: 1.5px solid ' + (n.read ? 'transparent' : 'var(--attn)'),
          ack: function () {
            self.ackNote(n, true);
            self.showToast('申し送りを確認しました', function () { self.ackNote(n, false); self.setState({ toast: null }); });
          },
          newReply: !!marks['notes:' + n.id],
          replies: (D.replies || []).filter(function (r) { return r.target === 'notes:' + n.id; }).sort(function (a, b) { return a.at - b.at; }).map(function (r) {
            var mine = r.who === meWho;
            return { who: r.who, text: r.text, time: whenLabel(r.at), badgeStyle: self.badge(r.who), mine: mine,
              canEdit: !!mine && self.replyEditOk(), edit: function () { self.openReplyEdit(r.id, r.text); }, del: function () { self.tapDeleteReply(r.id); }, delLabel: self.delLabelOf(r.id),
              style: 'display: flex; flex-direction: column; gap: 4px; padding: 12px 12px; border-radius: var(--r-btn); background: var(--card); ' + (mine ? 'margin-left: 24px' : 'margin-right: 24px') };
          }),
          replyOpen: st.noteReplyId === n.id, replyExpanded: st.noteReplyId === n.id ? 'true' : 'false',
          replyLabel: st.noteReplyId === n.id ? 'やめる' : '返信',
          toggleReply: function () { self.setState({ noteReplyId: self.state.noteReplyId === n.id ? null : n.id, noteReplyDraft: '' }); setTimeout(function () { var el = document.getElementById('note-reply-input'); if (el) el.focus(); }, 60); },
          sendReply: function () { self.replyNote(n); }
        };
      }),
      toChoices: names.map(function (p) {
        var on = (st.draftTo || self.otherWho()) === p;
        var c = self.person(p);
        return {
          label: p + 'へ', pressed: on ? 'true' : 'false', pick: function () { self.setState({ draftTo: p }); },
          style: pill(on, c.ink)
        };
      }),
      decCommentDraft: st.decCommentDraft || '',
      setDecCommentDraft: function (e) { self.setState({ decCommentDraft: e.target.value }); },
      noteReplyDraft: st.noteReplyDraft || '',
      setNoteReplyDraft: function (e) { self.setState({ noteReplyDraft: e.target.value }); },
      draft: st.draft,
      setDraft: function (e) { self.setState({ draft: e.target.value }); },
      noteEditing: !!st.noteEditId, sendLabel: st.noteEditId ? '直して保存' : '送る', notEditing: !st.noteEditId,
      cancelNoteEdit: function () { self.setState({ noteEditId: null, draft: '' }); },
      sendNote: function () {
        var text = (self.state.draft || '').trim();
        if (!text) { self.showToast('申し送りの内容を入力してください', null); return; }
        if (self.state.noteEditId) { var eid = self.state.noteEditId; self.setState({ draft: '', noteEditId: null }); self.updateNoteById(eid, text); return; }
        self.setState({ draft: '' });
        self.addNote(self.state.draftTo || self.otherWho(), text, '', '');
      },
      notesBackdropStyle: backdrop(st.notesOpen),
      notesSheetStyle: sheetStyle(st.notesOpen, 'max-height: 85vh; overflow-y: auto; '),
      loading: st.loading && !st.needLogin, ready: !st.loading && !st.needLogin,
      skeletonRows: [56, 56, 56, 140, 56, 56].map(function (h, k) {
        return { style: 'height: ' + h + 'px; border-radius: ' + (h > 60 ? 20 : 12) + 'px; background: linear-gradient(90deg, var(--fill) 0%, var(--card2) 40%, var(--fill) 80%); background-size: 780px 100%; animation: shimmer 1.1s linear infinite; animation-delay: ' + (k * 60) + 'ms' };
      }),
      menuCardStyle: 'margin: 4px 20px 0; background: #FFFFFF; border-radius: 20px; padding: 20px; display: flex; flex-direction: column; gap: 10px; animation: ' + (st.dayAnim % 2 ? 'slideA' : 'slideB') + ' .4s cubic-bezier(.2,.8,.2,1) both',
      confetti: (function () {
        var cols = ['#3046A6', '#A3355D', '#2C6B52', '#C99A1E'];
        var w0 = Math.min(window.innerWidth || 390, 480), out = [];
        for (var k = 0; k < 28; k++) {
          var w = k % 3 === 0 ? 6 : 9;
          out.push({ style: 'position: absolute; top: 0; left: ' + ((k * 37) % (w0 - 10)) + 'px; width: ' + w + 'px; height: ' + (w + 5) + 'px; border-radius: 2px; background: ' + cols[k % 4] + '; animation: fall ' + (1400 + (k * 97) % 900) + 'ms cubic-bezier(.3,.6,.4,1) ' + ((k * 53) % 600) + 'ms both' });
        }
        return out;
      })(),
      toastMsg: st.toast ? st.toast.msg : '',
      undo: function () { if (self.state.toast && self.state.toast.undo) self.state.toast.undo(); },
      upBarOn: !!st.upMsg, upMsg: st.upMsg || '',
      upBarStyle: 'position: fixed; left: 16px; right: 16px; bottom: calc(96px + env(safe-area-inset-bottom)); max-width: 448px; margin: 0 auto; box-sizing: border-box; display: flex; align-items: center; gap: 12px; padding: 12px 16px; border-radius: var(--r-card); background: var(--toast); -webkit-backdrop-filter: blur(20px); backdrop-filter: blur(20px); color: #FFFFFF; box-shadow: 0 8px 24px rgba(0,0,0,.25); z-index: 1500',
      toastStyle: 'position: fixed; left: 16px; right: 16px; bottom: calc(' + (st.upMsg ? 150 : 96) + 'px + env(safe-area-inset-bottom)); max-width: 448px; margin: 0 auto; box-sizing: border-box; display: flex; align-items: center; gap: 12px; padding: 8px 8px 8px 16px; border-radius: var(--r-card); background: var(--toast); -webkit-backdrop-filter: blur(20px); backdrop-filter: blur(20px); color: #FFFFFF; box-shadow: 0 8px 24px rgba(0,0,0,0.2); z-index: 30; ' + (st.toast ? 'transition: transform .3s cubic-bezier(.22,1,.36,1), opacity .3s cubic-bezier(.22,1,.36,1); transform: none; opacity: 1' : 'transition: transform .2s cubic-bezier(.22,1,.36,1), opacity .2s cubic-bezier(.22,1,.36,1); transform: translateY(16px) scale(.97); opacity: 0; pointer-events: none'),
      openSheet: function () { self.setState({ sheet: true }); },
      closeSheet: function () { self.setState({ sheet: false }); },
      backdropStyle: backdrop(st.sheet),
      sheetStyle: sheetStyle(st.sheet, 'max-height: 80vh; overflow-y: auto; gap: 8px; ', '.3s cubic-bezier(.2,.8,.2,1)'),
      /* ログインとアカウント */
      needLogin: st.needLogin,
      loginError: st.loginError,
      inBrowser: !DEMO && !(window.navigator.standalone || (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches)),
      loginLabel: st.loggingIn ? 'ログインしています…' : 'Googleでログイン',
      login: function () { self.login(); },
      syncLabel: syncLabel,
      accountAria: 'メニュー（' + syncLabel + '。アカウント・通知・更新）',
      syncStyle: 'min-height: 44px; padding: 0 12px; border-radius: var(--r-chip); border: none; font-size: var(--t-cap); font-weight: 700; cursor: pointer; ' + (st.offline ? 'background: var(--danger-soft); color: var(--danger)' : 'background: var(--fill); color: var(--label)'),
      openAccount: function () { self.setState({ accountOpen: true }); },
      navTiles: navTiles,
      push: (function () {
        var ps = self.pushState(), q = (D.ui && D.ui.quiet) || '';
        var what = '自分宛ての申し送り（「代わってほしい」も）、相手からの返信・コメント、相談が足された・答えられた時に届きます。自分で書いた物では鳴りません。' + (q ? q + 'の分は、明けてからまとめて届きます。' : '');
        var note = { on: 'この端末で受け取っています。' + what, off: what, needHome: 'ホーム画面のアプリから開くと、通知をオンにできます。', denied: '通知が許可されていません。iPhoneの「設定」→「通知」で、このアプリを許可してください。', unsupported: 'この端末では通知を使えません（iPhoneは iOS 16.4 以降の、ホーム画面のアプリで使えます）。', demo: '見本では通知は使えません。' }[ps];
        return { note: note, canOn: ps === 'off', isOn: ps === 'on', busy: !!st.pushBusy, onLabel: st.pushBusy ? 'オンにしています…' : 'この端末で通知を受け取る',
          on: function () { if (!self.state.pushBusy) self.enablePush(); }, off: function () { self.disablePush(); }, test: function () { self.testPush(); } };
      })(),
      closeAccount: function () { self.setState({ accountOpen: false }); },
      meLabel: D.me ? D.me.who + 'でログイン中' : 'ログイン中',
      meEmail: D.me ? D.me.email : '',
      lastSyncLabel: st.lastSync ? '最後に更新：' + whenLabel(st.lastSync) : 'まだ更新していません',
      refreshNow: function () { self.setState({ accountOpen: false }); self.refresh(); },
      logout: function () { self.logout(); },
      accountBackdropStyle: backdrop(st.accountOpen),
      accountSheetStyle: sheetStyle(st.accountOpen, 'max-height: 88vh; overflow-y: auto; overscroll-behavior: contain; ')   /* 「移動」が増えて長くなったので、シートの中でスクロール */
    };
    R.more = this.homeMore(R, isHome, secTab, curTab, flow);
    this.planMore = R.more.planList && R.more.planList.show && R.more.planList.label.indexOf('少なく') < 0 ? R.more.planList.go : null;
    R.planNav.show = R.planNav.can;
    /* 並びの帯：写真が見出しの時は写真の下に、それ以外は上に */
    R.orderBanner = Object.assign({}, R.orderBanner, { top: !!R.orderBanner.show && !R.hdr.inPhoto, inHero: !!R.orderBanner.show && !!R.hdr.inPhoto });
    R.homeLinks = [];   /* v130：じぶん・これからは上のバーとタブから見られるので、ホームには出さない（持ち主の判断）。 */ R.hasHomeLinks = R.homeLinks.length > 0 && !R.hdr.inPhoto;   /* ホームの入口（じぶん・これから）はホームだけ。写真がある時は、写真の下の「今日のまとめ」の1枚に入れる（v126） */
    R.sumInHero = !!R.hdr.inPhoto && (R.notesHere || R.homeLinks.length > 0); R.sumNotes = !!R.notesHere;
    R.notesTop = R.notesHere && !R.hdr.inPhoto; R.notesInHero = R.notesHere && !!R.hdr.inPhoto;   /* 申し送りの入口も写真の下へ */
    /* 見出しの「新着」は、いま画面に出ているものだけ数える（今日でない担当や、しぼって隠れた分は数えない） */
    var visSec = {}; sections.forEach(function (x) { if (x.vis) visSec[x.key] = true; });
    var cnt = function (list) { return (list || []).filter(function (x) { return x.isNew; }).length; };
    var nNew = (visSec.flow ? cnt(R.flow) : 0) + (visSec.decide ? cnt(R.decisions) : 0) + (visSec.deadline ? cnt(R.deadlines) : 0) + (visSec.topics ? cnt(R.topics) : 0)
      + (visSec.diary ? cnt(R.diary) : 0) + (visSec.weekend ? cnt(R.outings) : 0) + (visSec.shop ? (R.shop || []).reduce(function (a, g) { return a + cnt(g.items); }, 0) : 0);
    R.hdr.chips = R.hdr.chips.filter(function (c) { return c.k !== '新着'; });
    if (nNew) R.hdr.chips.unshift(R.hdr.newChip(nNew));   /* 新着はいちばん左（見切れないように） */
    /* 札は3つまで（4つ目は画面の右で切れるため）。減らす順：全部できた日 → 旅行の日数 */
    ['全部できた日', '旅行まで', '旅行'].forEach(function (k) { if (R.hdr.chips.length > 3) R.hdr.chips = R.hdr.chips.filter(function (c) { return c.k !== k; }); });
    return R;
  };

  /* カレンダーの日を押したら、下の一覧のその日へ。ホームでしぼっていたら広げる */
  /* 予定のカレンダーを送る（dir：1＝先へ、-1＝戻る、0＝今日のページへ）。1ページは planUnit 日（予定のタブ28・ホーム14）。
     予定は4週間（28日）ごとのかたまりで持つ：0＝boot の分、1〜＝plansMore で読んで覚える（読むだけ。日が変わったら捨てる）。
     今日より前へは戻らない。タブを移ると今日のページに戻る（下の setState） */
  App.prototype.planGo = function (dir) {
    var self = this, st = this.state, D = st.data || {};
    if (st.planBusy || !D.plansTo) return;
    var unit = this.planUnit || 28, chunkOf = function (n) { return Math.floor(n * unit / 28); };
    var pages = st.planPages && st.planPages.base === D.plansTo ? st.planPages.pages : {};
    var cur = st.planPage && (chunkOf(st.planPage.n) === 0 || pages[chunkOf(st.planPage.n)]) ? st.planPage.n : 0;
    var n = dir === 0 ? 0 : cur + dir;
    if (n < 0 || n === cur) return;
    var c = chunkOf(n), cc = chunkOf(cur), t = new Date(), t0 = new Date(t.getFullYear(), t.getMonth(), t.getDate());
    if (dir > 0) {
      var ckc = cc ? pages[cc] : null, endOff = Math.round((parseYmd(ckc ? ckc.to : D.plansTo) - t0) / 864e5);
      if (c === cc && n * unit > endOff) return;      /* このかたまりに、もう先の日が無い */
      if (c !== cc && ckc && ckc.last) return;        /* 最後のかたまり（今日から400日） */
    }
    USAGE.add('act:plan_page');
    var show = function () {
      self.setState({ planPage: n ? { n: n } : null });
      var el = document.getElementById('sec-plan'); if (el && el.getBoundingClientRect().top < 0) el.scrollIntoView({ block: 'start' });
    };
    if (c === 0 || pages[c]) { show(); return; }
    var l = parseYmd(D.plansTo), from = ymd(new Date(l.getFullYear(), l.getMonth(), l.getDate() + 1 + (c - 1) * 28));
    this.setState({ planBusy: true });
    api('plansMore', { from: from }).then(function (r) {
      var now = self.state.data || {};
      if (now.plansTo !== D.plansTo) { self.setState({ planBusy: false, planPage: null, planPages: null }); return; }
      var keep = self.state.planPages && self.state.planPages.base === D.plansTo ? self.state.planPages.pages : {};
      var next = Object.assign({}, keep); next[c] = { from: r.from || from, to: r.to, last: !!r.last, plans: r.plans || [] };
      self.setState({ planBusy: false, planPages: { base: D.plansTo, pages: next } });
      show();
    }).catch(function () {
      self.setState({ planBusy: false });
      self.showToast('その先の予定を読み込めませんでした。少しして、もう一度押してください', null);
    });
  };
  /* 健康タブの中身（v116）。Apple のヘルスケア・フィットネスを手本に：今日の輪 → 週の目標 → 期間を切り替える図（棒＋7日移動平均＋目標の点線）→ 記録 → 曜日のくせ → 散歩の効果 → ふりかえり。
     AIではなく、数字から決まる文。今日は途中の数字なので、平均・比べる数には入れない。図は SVG を data: の画像にして出す（色は CSS の変数から読む） */
  var HL_RANGES = [['W', '週'], ['M', '月'], ['6M', '6か月'], ['Y', '年']];
  App.prototype.healthView = function (HD) {
    var self = this, st = this.state, G = HD.stepGoal || 8000, WG = HD.walkGoal || 5;
    var nf = function (n) { return Math.round(n).toLocaleString('ja-JP'); };
    var wdN = ['日', '月', '火', '水', '木', '金', '土'];
    var addD = function (s, k) { var d = parseYmd(s); return ymd(new Date(d.getFullYear(), d.getMonth(), d.getDate() + k)); };
    var md = function (s) { var d = parseYmd(s); return (d.getMonth() + 1) + '月' + d.getDate() + '日'; };
    var todayS = HD.days[HD.days.length - 1].date;
    /* 日ごとの表（hist が無い古い GAS では7日分だけ） */
    var M = {};
    (HD.hist || HD.days.map(function (x) { return [x.date, x.steps, x.walk ? 1 : 0]; })).forEach(function (r) { M[r[0]] = { s: r[1], w: !!r[2] }; });
    HD.days.forEach(function (x) { M[x.date] = { s: x.steps, w: !!x.walk || !!(M[x.date] && M[x.date].w) }; });
    var stepOf = function (d) { var x = M[d]; return x && x.s != null ? x.s : null; };
    var datesBack = function (end, n) { var a = []; for (var i = n - 1; i >= 0; i--) a.push(addD(end, -i)); return a; };
    var vals = function (ds) { return ds.filter(function (d) { return d !== todayS; }).map(stepOf).filter(function (v) { return v != null; }); };
    var mean = function (a) { return a.length ? a.reduce(function (t, v) { return t + v; }, 0) / a.length : null; };
    var yest = addD(todayS, -1);
    var css = function (k, dflt) { try { var v = getComputedStyle(document.documentElement).getPropertyValue(k).trim(); return v || dflt; } catch (e) { return dflt; } };
    var C = { accent: css('--hl', '#FF5A36'), walk: css('--hl-walk', '#21A35A'), soft: css('--hl-low', 'rgba(255,106,61,.30)'), label: css('--label', '#000000'), label2: css('--label2', '#6C6C70'), card: css('--card', '#FFFFFF'), bar: 'rgba(142,142,147,.45)', grid: 'rgba(142,142,147,.22)' };
    var o = {};

    /* 今日の輪（一番目立たせるのはここだけ）と、週の目標の小さな輪 */
    var ring = function (pct, size) { var deg = Math.round(Math.min(100, pct) * 3.6); return { ring: 'width: ' + size + 'px; height: ' + size + 'px; flex-shrink: 0; border-radius: 50%; display: flex; align-items: center; justify-content: center; background: conic-gradient(var(--accent) ' + deg + 'deg, var(--fill) 0); transition: background .6s', hole: 'width: ' + (size - 20) + 'px; height: ' + (size - 20) + 'px; border-radius: 50%; background: var(--card); display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center' }; };
    var td = HD.days[HD.days.length - 1], tS = td.steps, tPct = tS == null ? 0 : Math.round(tS / G * 100);
    var avg30 = mean(vals(datesBack(yest, 30)));
    /* 輪は SVG（丸い端・開いた時に伸びる）。100%を超えた分は2周目を重ねる */
    var arc = function (r, pct) { var L = 2 * Math.PI * r, p = Math.max(0, Math.min(1, pct / 100)); return { len: L.toFixed(1), off: (L * (1 - p)).toFixed(1), style: '--hl-len: ' + L.toFixed(1) + '; animation: hlRing 1.1s cubic-bezier(.2,.8,.2,1) both' }; };
    var streak = 0; for (var sk = 1; sk < 400; sk++) { var sv = stepOf(addD(todayS, -sk)); if (sv == null || sv < G) break; streak++; }
    if (tS != null && tS >= G) streak++;
    var hr = new Date().getHours(), left = tS == null ? G : Math.max(0, G - tS);
    var msg = tS == null ? '📱 iPhoneでアプリを開くと、今日の歩数が届きます' : tS >= G ? '🎉 今日の目安に届きました！' : hr >= 21 ? '🌙 今日はおつかれさま。続きは明日の朝に' : '👟 あと ' + nf(left) + '歩 ・ 早歩きで約' + Math.ceil(left / 100) + '分';
    var a1 = arc(70, tPct), a2 = arc(70, Math.max(0, tPct - 100));
    o.hero = { len: a1.len, off: a1.off, ringStyle: a1.style, over: tPct > 100, len2: a2.len, off2: a2.off, ringStyle2: a2.style + '; animation-delay: .9s',
      big: tS == null ? '—' : nf(tS), pct: tS == null ? '' : tPct + '%', unit: '/ ' + nf(G) + '歩', msg: msg,
      streak: streak >= 2 ? '🔥 ' + streak + '日連続 ' + nf(G) + '歩' : '', hasStreak: streak >= 2,
      stats: [{ k: '昨日', v: stepOf(yest) == null ? '—' : nf(stepOf(yest)) }, { k: '30日の平均', v: avg30 == null ? '—' : nf(avg30) }, { k: '今日の目安', v: nf(G) }] };
    /* 週の目標：輪の中に絵、下に直近7日の点（届いた日・散歩した日に色） */
    var last7 = HD.days.map(function (x) { return x; });
    var mini = function (icon, label, n, goal, unit, col, soft, hitOf) {
      var a = arc(26, n / goal * 100), hit = n >= goal;
      return { icon: icon, label: label, len: a.len, off: a.off, ringStyle: a.style, col: col, soft: soft, n: n + '/' + goal,
        state: hit ? '達成！' : 'あと' + (goal - n) + unit, stateStyle: 'font-size: var(--t-cap); font-weight: 700; color: ' + (hit ? col : 'var(--label2)'),
        dots: last7.map(function (x, i) { var on = hitOf(x), isT = i === last7.length - 1; return { day: isT ? '今' : wdN[parseYmd(x.date).getDay()], style: 'width: 9px; height: 9px; border-radius: 50%; box-sizing: border-box; background: ' + (on ? col : 'var(--fill)') + (isT && !on ? '; border: 1.5px solid ' + col : '') + '; animation: pop .35s ' + (i * 0.05).toFixed(2) + 's both' }; }) };
    };
    o.cards = [mini('👟', nf(G) + '歩の日', HD.stepDays, 7, '日', 'var(--hl)', 'var(--hl-soft)', function (x) { return x.steps != null && x.steps >= G; }),
      mini('🐕', '犬の散歩', HD.walks, WG, '回', 'var(--hl-walk)', 'var(--hl-walk-soft)', function (x) { return !!x.walk; })];

    /* 期間を切り替える図 */
    var rgList = HD.hist ? HL_RANGES : HL_RANGES.slice(0, 1), rg = rgList.some(function (r) { return r[0] === st.hlRange; }) ? st.hlRange : 'W';   /* hist の無い古い GAS では「週」だけ */
    o.ranges = rgList.map(function (r) {
      var on = r[0] === rg;
      return { label: r[1], pressed: on ? 'true' : 'false', pick: function () { self.setState({ hlRange: r[0] }); },
        style: 'flex: 1 1 0; min-height: 32px; border: none; border-radius: 7px; font-size: 13px; font-weight: 600; cursor: pointer; font-family: inherit; transition: background-color .2s, box-shadow .2s; ' + (on ? 'background: var(--seg-on); color: var(--label); box-shadow: 0 3px 8px rgba(0,0,0,.12), 0 1px 1px rgba(0,0,0,.04)' : 'background: transparent; color: var(--label)') };
    });
    var bars = [], prevAvg = null, curVals = [], lineName = '7日移動平均', rangeLabel = '', dots = false;
    var ma7 = function (d) { var a = vals(datesBack(d, 7)); return a.length >= 4 ? mean(a) : null; };
    if (rg === 'W' || rg === 'M') {
      var n = rg === 'W' ? 7 : 30, ds = datesBack(todayS, n);
      dots = true;
      bars = ds.map(function (d, i) {
        var v = stepOf(d), dd = parseYmd(d), lab = '';
        if (rg === 'W') lab = d === todayS ? '今日' : wdN[dd.getDay()];
        else if ((n - 1 - i) % 7 === 0) lab = (dd.getMonth() + 1) + '/' + dd.getDate();
        return { v: v, hit: v != null && v >= G, faint: d === todayS, label: lab, strong: d === todayS, dot: !!(M[d] && M[d].w), line: d === todayS ? null : ma7(d), title: md(d) + '（' + (d === todayS ? '今日' : wdN[dd.getDay()]) + '）', per: '' };
      });
      curVals = vals(datesBack(yest, n)); prevAvg = (function () { var a = vals(datesBack(addD(yest, -n), n)); return a.length >= Math.max(3, n * 0.4) ? mean(a) : null; })();   /* 平均は昨日までのn日（今日の輪の「30日の平均」と同じ数になる） */
      rangeLabel = md(addD(yest, -(n - 1))) + '〜' + md(yest) + '（今日は途中なので除く）';
    } else if (rg === '6M') {
      /* 26週（月曜はじまり）。棒は週の1日平均、線は4週の移動平均 */
      var t0 = parseYmd(todayS), mon = addD(todayS, -((t0.getDay() + 6) % 7)), wks = [];
      for (var k = 25; k >= 0; k--) wks.push(addD(mon, -7 * k));
      lineName = '4週移動平均';
      bars = wks.map(function (w0) {
        var a = vals(datesBack(addD(w0, 6), 7)), lab = '';
        for (var q = 0; q < 7; q++) { var x = parseYmd(addD(w0, q)); if (x.getDate() === 1) lab = (x.getMonth() + 1) + '月'; }
        var v = a.length >= 3 ? mean(a) : null;
        return { v: v, hit: v != null && v >= G, faint: w0 === mon, label: lab, dot: false, title: md(w0) + '〜' + md(addD(w0, 6)) + 'の週', per: '1日平均 ' };
      });
      bars.forEach(function (b, i) { var a = bars.slice(Math.max(0, i - 3), i + 1).map(function (x) { return x.v; }).filter(function (v) { return v != null; }); b.line = a.length >= 3 ? mean(a) : null; });
      curVals = vals(datesBack(addD(mon, 6), 182)); prevAvg = (function () { var a = vals(datesBack(addD(mon, -176), 182)); return a.length >= 30 ? mean(a) : null; })();
      rangeLabel = md(wks[0]) + '〜今日';
    } else {
      /* 12か月。棒は月の1日平均、線は3か月の移動平均 */
      var tY = parseYmd(todayS), mons = [];
      for (var m = 11; m >= 0; m--) mons.push(new Date(tY.getFullYear(), tY.getMonth() - m, 1));
      lineName = '3か月移動平均';
      var monDays = function (m0) { var a = [], e = new Date(m0.getFullYear(), m0.getMonth() + 1, 0).getDate(); for (var i = 1; i <= e; i++) a.push(ymd(new Date(m0.getFullYear(), m0.getMonth(), i))); return a.filter(function (d) { return d <= todayS; }); };
      bars = mons.map(function (m0, i) { var a = vals(monDays(m0)), v = a.length >= 5 ? mean(a) : null; return { v: v, hit: v != null && v >= G, faint: i === 11, label: String(m0.getMonth() + 1), dot: false, title: m0.getFullYear() + '年' + (m0.getMonth() + 1) + '月', per: '1日平均 ' }; });
      bars.forEach(function (b, i) { var a = bars.slice(Math.max(0, i - 2), i + 1).map(function (x) { return x.v; }).filter(function (v) { return v != null; }); b.line = a.length >= 2 ? mean(a) : null; });
      var all12 = []; mons.forEach(function (m0) { all12 = all12.concat(monDays(m0)); });
      curVals = vals(all12);
      var prevD = []; for (var pm = 23; pm >= 12; pm--) prevD = prevD.concat(monDays(new Date(tY.getFullYear(), tY.getMonth() - pm, 1)));
      prevAvg = (function () { var a = vals(prevD); return a.length >= 60 ? mean(a) : null; })();
      rangeLabel = mons[0].getFullYear() + '年' + (mons[0].getMonth() + 1) + '月〜今月';
    }
    var cur = mean(curVals);
    o.avgBig = cur == null ? '—' : nf(cur);
    o.rangeLabel = rangeLabel;
    o.cmp = ''; o.hasCmp = false;
    if (cur != null && prevAvg) {
      var pc = Math.round((cur - prevAvg) / prevAvg * 100);
      o.hasCmp = true;
      o.cmp = pc === 0 ? '前の期間と同じ' : (pc > 0 ? '▲ 前の期間 +' + pc + '%' : '前の期間 −' + Math.abs(pc) + '%');
      o.cmpStyle = 'align-self: flex-start; padding: 3px 10px; border-radius: var(--r-chip); font-size: var(--t-cap); font-weight: 700; ' + (pc > 0 ? 'background: var(--hl-walk-soft); color: var(--hl-walk)' : 'background: var(--fill); color: var(--label2)');
    }
    /* 棒を押す・指を滑らせると、棒の上に吹き出しが出る（Apple のヘルスケアと同じ。見出しの平均はそのまま）。動きは hlTip（このファイルの下の方） */
    o.avgLabel = '1日の平均';
    o.legendLine = lineName; o.legendHit = nf(G) + '歩以上'; o.legendGoal = '目安 ' + nf(G) + '歩';
    o.chart = { src: this.healthSvg(bars, G, C, dots), alt: (rg === 'W' ? 'この7日' : rg === 'M' ? 'この30日' : rg === '6M' ? 'この6か月' : 'この1年') + 'の歩数。1日平均 ' + (cur == null ? 'なし' : nf(cur) + '歩') + '。' + bars.filter(function (b) { return b.v != null && b.label; }).map(function (b) { return b.label + ' ' + nf(b.v); }).slice(-7).join('、') };
    o.chart.tips = JSON.stringify(bars.map(function (b) {
      return [b.title + (b.per ? '・1日平均' : ''), b.v == null ? '—' : nf(b.v), b.v == null ? '記録なし' : b.faint ? '途中の数字' : b.v >= G ? '目安に届きました' : '目安まで あと ' + nf(G - b.v) + '歩', b._top];
    }));
    o.chart.geo = bars._geo;
    o.taps = bars.map(function (b, i) { return { aria: b.title + ' ' + (b.v == null ? '記録なし' : b.per + nf(b.v) + '歩'), tap: function (e) { hlTip.show(e && e.currentTarget, i); } }; });
    o.dotsLegend = dots;

    /* 記録（昨日まで）：最高の日・8,000歩の最長連続・直近30日の達成率 */
    var hk = Object.keys(M).filter(function (d) { return d < todayS && M[d].s != null; }).sort();
    o.hasRecords = hk.length >= 7;
    if (o.hasRecords) {
      var best = hk.reduce(function (b, d) { return M[d].s > M[b].s ? d : b; }, hk[0]), run = 0, longest = 0, prevD2 = '';
      hk.forEach(function (d) { run = M[d].s >= G ? (prevD2 && addD(prevD2, 1) === d ? run + 1 : 1) : 0; longest = Math.max(longest, run); prevD2 = d; });   /* 歩数の無い日をはさむと切れる */
      var last30 = datesBack(yest, 30).filter(function (d) { return stepOf(d) != null; }), hit30 = last30.filter(function (d) { return stepOf(d) >= G; }).length;
      o.records = [
        { trophy: true, label: '最高', value: nf(M[best].s), unit: '歩', sub: parseYmd(best).getFullYear() + '年' + md(best) },
        { flame: true, label: '最長連続', value: String(longest), unit: '日', sub: nf(G) + '歩以上' },
        { target: true, label: '30日の達成', value: last30.length ? String(Math.round(hit30 / last30.length * 100)) : '—', unit: '%', sub: hit30 + '/' + last30.length + '日' }
      ];
      o.records.forEach(function (r) { r.style = 'display: flex; flex-direction: column; gap: 2px; padding: 12px; border-radius: var(--r-card); background: var(--card); box-shadow: var(--shadow-card); min-width: 0; animation: rise .45s cubic-bezier(.2,.8,.2,1) both'; });
    }

    /* 曜日のくせ（直近12週。各曜日2日以上ある時） */
    var wkAvg = [1, 2, 3, 4, 5, 6, 0].map(function (dw) { var a = vals(datesBack(yest, 84).filter(function (d) { return parseYmd(d).getDay() === dw; })); return { dw: dw, v: a.length >= 2 ? mean(a) : null }; });
    o.hasWeekday = wkAvg.every(function (x) { return x.v != null; });
    var weak = null;
    if (o.hasWeekday) {
      var mx = Math.max(G, Math.max.apply(null, wkAvg.map(function (x) { return x.v; })));
      weak = wkAvg.reduce(function (a, b) { return b.v < a.v ? b : a; });
      var mn = Math.min.apply(null, wkAvg.map(function (x) { return x.v; })), mxw = Math.max.apply(null, wkAvg.map(function (x) { return x.v; }));
      o.weekday = wkAvg.map(function (x, i) {
        var low = x === weak, heat = mxw > mn ? (x.v - mn) / (mxw - mn) : 1;
        return { label: wdN[x.dw], val: (x.v / 1000).toFixed(1) + 'k', aria: wdN[x.dw] + '曜の平均 ' + nf(x.v) + '歩' + (low ? '（いちばん少ない）' : ''),
          bar: 'width: 100%; max-width: 28px; height: ' + Math.max(4, Math.round(x.v / mx * 72)) + 'px; border-radius: 8px 8px 4px 4px; transform-origin: bottom; animation: hlGrow .6s ' + (i * 0.05).toFixed(2) + 's cubic-bezier(.2,.8,.2,1) both; background: ' + (x.v >= G ? 'linear-gradient(#FF8A3D, var(--hl))' : 'var(--hl-low)'),
          valStyle: 'font-size: 11px; font-weight: 700; margin-bottom: 4px; color: var(--label2)', low: low, dayStyle: 'flex: 1 1 0; text-align: center; font-size: var(--t-cap); ' + (low ? 'font-weight: 700; color: var(--hl)' : 'color: var(--label2)') };
      });
      o.goalLineWk = 'position: absolute; left: 0; right: 0; bottom: ' + Math.round(G / mx * 72) + 'px; border-top: 1.5px dashed var(--label3); opacity: .7';
      o.weekdayNote = wdN[weak.dw] + '曜が伸びしろ（平均 ' + nf(weak.v) + '歩）';
    }

    /* 年ごとの1日平均（60日以上ある年。今年は昨日まで） */
    var byY = {}; Object.keys(M).forEach(function (d) { if (d < todayS && M[d].s != null) (byY[d.slice(0, 4)] = byY[d.slice(0, 4)] || []).push(M[d].s); });
    var ys = Object.keys(byY).sort().filter(function (y) { return byY[y].length >= 60; }).slice(-5);
    o.hasYears = ys.length >= 2;
    if (o.hasYears) {
      var yv = ys.map(function (y) { return mean(byY[y]); }), ymx = Math.max(G, Math.max.apply(null, yv)), ybest = Math.max.apply(null, yv);
      o.years = ys.map(function (y, i) { var v = yv[i], top = v === ybest;
        return { y: y + (y === todayS.slice(0, 4) ? '（今年）' : ''), val: nf(v) + '歩', bar: 'height: 10px; border-radius: 5px; width: ' + Math.round(v / ymx * 100) + '%; background: ' + (top ? 'var(--hl-gold)' : 'var(--hl-mid)') + '; animation: hlBar .8s ' + (i * 0.08).toFixed(2) + 's cubic-bezier(.2,.8,.2,1) both', badge: top ? '👑' : '' }; });
      var lastY = yv[yv.length - 1], prevY = yv[yv.length - 2], pcy = Math.round((lastY - prevY) / prevY * 100);
      o.yearNote = (Math.abs(pcy) < 3 ? '去年とほぼ同じペースです。' : '去年より' + Math.abs(pcy) + '%' + (pcy > 0 ? '多く歩いています。' : '少なめです。')) + ' いちばん歩いた年は ' + ys[yv.indexOf(ybest)] + '年（1日 ' + nf(ybest) + '歩）。';
    }
    /* 散歩した日としなかった日（直近90日。それぞれ3日以上） */
    var d90 = datesBack(yest, 90).filter(function (d) { return stepOf(d) != null; });
    var wy = d90.filter(function (d) { return M[d].w; }).map(stepOf), wn = d90.filter(function (d) { return !M[d].w; }).map(stepOf);
    o.hasWalk = wy.length >= 3 && wn.length >= 3;
    var walkGain = 0;
    if (o.hasWalk) {
      var ay = mean(wy), an = mean(wn), mw = Math.max(ay, an, G);
      walkGain = ay - an;
      var row = function (label, v, n, on) {  /* 散歩は緑の帯、しなかった日は灰色 */ return { label: label, val: nf(v) + '歩', n: n + '日', bar: 'height: 14px; border-radius: 7px; width: ' + Math.max(4, Math.round(v / mw * 100)) + '%; background: ' + (on ? 'linear-gradient(90deg, var(--hl-walk), color-mix(in srgb, var(--hl-walk) 70%, #FFFFFF))' : 'var(--label3)') + '; animation: hlBar .8s cubic-bezier(.2,.8,.2,1) both' }; };
      o.walkRows = [row('散歩した日', ay, wy.length, true), row('しなかった日', an, wn.length, false)];
      o.walkNote = walkGain > 0 ? '散歩した日は、しなかった日より 1日 ' + nf(walkGain) + '歩多く歩いています。' : '散歩した日としなかった日で、歩数に大きな差はありません。';
    }

    /* ふりかえりと次の一手（数字から決まる文。分析 → 今日 → 次） */
    var items = [], hh = new Date().getHours();
    var a30 = avg30, p30 = mean(vals(datesBack(addD(yest, -30), 30)));
    if (a30 == null) items.push({ label: '分析', text: 'まだ昨日までの歩数がたまっていません。たまると、平均や傾向がここに出ます。' });
    else {
      var t1 = '直近30日の平均は ' + nf(a30) + '歩';
      t1 += '。';
      if (a30 >= G) t1 += '目安の' + nf(G) + '歩を、平均で超えています。';
      if (p30) { var pc3 = Math.round((a30 - p30) / p30 * 100); t1 += Math.abs(pc3) < 5 ? 'その前の30日とほぼ同じペースです。' : pc3 > 0 ? 'その前の30日より' + pc3 + '%増えています。' : 'その前の30日よりは少し減り気味（−' + Math.abs(pc3) + '%）。'; }
      if (a30 < G) t1 += '目安の' + nf(G) + '歩まで、1日あと約' + nf(G - a30) + '歩（早歩きで約' + Math.ceil((G - a30) / 100) + '分）です。';
      items.push({ label: '分析', text: t1 });
    }
    if (weak && weak.v < G) { var add = Math.min(1500, G - weak.v); var mins = Math.max(5, Math.ceil(add / 100 / 5) * 5); items.push({ label: '曜日', text: wdN[weak.dw] + '曜がいちばん少ない日です（平均 ' + nf(weak.v) + '歩）。' + wdN[weak.dw] + '曜に' + mins + '分歩く時間を予定に入れると、その日は約' + nf(add) + '歩増えて' + (add >= G - weak.v ? '目安に届きます。' : '目安に近づきます。') + '曜日を決めた小さな習慣は、続きやすい手です。' }); }
    if (tS == null) items.push({ label: '今日', text: '今日の歩数は、iPhoneでアプリを開くと送られて、ここに出ます。' });
    else if (tS >= G) items.push({ label: '今日', text: '今日は' + nf(G) + '歩に届きました。明日も同じ時刻に歩き出せると、続きます。' });
    else if (hh >= 21) items.push({ label: '今日', text: '今日はここまで。夜遅い運動は翌日に響くので、明日の朝の散歩で取り戻しましょう。' });
    else items.push({ label: '今日', text: nf(G) + '歩まであと ' + nf(G - tS) + '歩。早歩き（約100歩/分）なら約' + Math.ceil((G - tS) / 100) + '分です。' + (hh < 17 ? '17〜18時の空き時間がおすすめです。' : '') });
    if (HD.walks < WG) items.push({ label: '次', text: '散歩は直近7日で ' + HD.walks + '回。あと ' + (WG - HD.walks) + '回で週' + WG + '回です。' + (walkGain > 500 ? '散歩した日は、1日約' + nf(walkGain) + '歩多く歩けています。' : '') + '時刻を決めて出ると続きやすくなります。' });
    else if (HD.stepDays >= 5) items.push({ label: '次', text: '歩数も散歩も目標に届いています。次の段階は、ガイドにある筋トレ週2〜3日です（始めたら、記録をここに足せます）。' });
    else items.push({ label: '次', text: '散歩は週' + WG + '回に届いています。次は、早歩きの時間を少し延ばして、' + nf(G) + '歩の日を増やしましょう。' });
    var nx = items.filter(function (x) { return x.label === '次'; })[0];
    o.next = nx ? nx.text : ''; o.hasNext = !!nx;
    o.insight = items.filter(function (x) { return x.label === '分析' || x.label === '曜日'; });   /* 「今日」は上の輪のひとことと同じなので出さない */
    o.moreOpen = !!st.hlMore; o.moreLabel = st.hlMore ? 'くわしく見るを閉じる' : 'くわしく見る'; o.moreAria = st.hlMore ? 'true' : 'false';
    o.toggleMore = function () { self.setState({ hlMore: !self.state.hlMore }); };
    o.noteOpen = !!st.hlNote; o.noteAria = st.hlNote ? 'true' : 'false'; o.toggleNote = function () { self.setState({ hlNote: !self.state.hlNote }); };
    o.insightSrc = '目安は厚労省「健康づくりのための身体活動・運動ガイド2023」。数字から決まる機械的なひとことで、医療のアドバイスではありません。運動は主治医の方針に沿って。';
    var um = String(HD.updated || '').match(/(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})/);
    o.updatedLabel = um ? Number(um[4]) + ':' + um[5] + ' 更新' : '';
    o.note = '歩数はiPhoneでアプリを開いた時に送られ、同じ日は最新の値になります。今日は途中の数字なので、平均には入れていません。散歩は「今日の流れ」でチェックした日です。' + (um ? '最後の更新：' + Number(um[2]) + '/' + Number(um[3]) + ' ' + um[4] + ':' + um[5] : '');
    return o;
  };
  /* 棒（＋移動平均の線、目標の点線、散歩の点）を SVG にして data: の画像で返す。ライブラリなし */
  App.prototype.healthSvg = function (bars, G, C, dots) {
    var W = 340, H = 264, pl = 4, pr = 34, pt = 80, pb = dots ? 40 : 28,   /* 上の80は吹き出しを出す所 */
      cw = W - pl - pr, ch = H - pt - pb;
    var vmax = Math.max(G * 1.25, Math.max.apply(null, bars.map(function (b) { return Math.max(b.v || 0, b.line || 0); })) * 1.08);
    var step = vmax > 16000 ? 5000 : vmax > 8000 ? 4000 : 2000; vmax = Math.ceil(vmax / step) * step;
    var y = function (v) { return pt + ch - v / vmax * ch; }, n = bars.length, slot = cw / n, bw = Math.max(2, Math.min(26, slot * (n > 20 ? 0.62 : 0.56)));
    var esc = function (s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;'); };
    var F = 'font-family="-apple-system, BlinkMacSystemFont, \'Hiragino Sans\', sans-serif"';
    var out = ['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + W + ' ' + H + '" width="' + W + '" height="' + H + '"><defs><linearGradient id="hg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FF8A3D"/><stop offset="1" stop-color="' + C.accent + '"/></linearGradient></defs>'];
    for (var g = 0; g <= vmax; g += step) {
      out.push('<line x1="' + pl + '" x2="' + (pl + cw) + '" y1="' + y(g).toFixed(1) + '" y2="' + y(g).toFixed(1) + '" stroke="' + C.grid + '" stroke-width="1"/>');
      if (Math.abs(y(g) - y(G)) > 10) out.push('<text x="' + (W - 2) + '" y="' + (y(g) + 3.5).toFixed(1) + '" text-anchor="end" font-size="10" fill="' + C.label2 + '" ' + F + '>' + (g === 0 ? '0' : (g / 1000) + 'k') + '</text>');   /* 目安の高さの目盛りは「目安」の字に替える */
    }
    bars._geo = [pl / W, cw / W, pt / H, (pt + ch) / H].map(function (v) { return v.toFixed(4); }).join(',');   /* 吹き出しの位置合わせ用（図の中の割合） */
    bars.forEach(function (b, i) {
      var cx = pl + slot * (i + 0.5);
      b._top = +((b.v != null && b.v > 0 ? pt + ch - Math.max(2, b.v / vmax * ch) : pt + ch) / H).toFixed(4);
      if (b.v != null && b.v > 0) {
        var h = Math.max(2, b.v / vmax * ch), r = Math.min(5, bw / 2);
        var rx = (cx - bw / 2).toFixed(1), ry = (pt + ch - h).toFixed(1);
        if (b.faint) out.push('<rect x="' + rx + '" y="' + ry + '" width="' + bw.toFixed(1) + '" height="' + h.toFixed(1) + '" rx="' + r.toFixed(1) + '" fill="' + C.accent + '" fill-opacity=".12" stroke="' + C.accent + '" stroke-width="1.5" stroke-dasharray="3 3"/>');   /* 途中の日・週・月は点線の枠（目安未満の色と分ける） */
        else out.push('<rect x="' + rx + '" y="' + ry + '" width="' + bw.toFixed(1) + '" height="' + h.toFixed(1) + '" rx="' + r.toFixed(1) + '" fill="' + (b.hit ? 'url(#hg)' : C.soft) + '"/>');
      }
      if (b.label) out.push('<text x="' + cx.toFixed(1) + '" y="' + (pt + ch + 15) + '" text-anchor="middle" font-size="10.5" font-weight="' + (b.strong ? '700' : '400') + '" fill="' + (b.strong ? C.label : C.label2) + '" ' + F + '>' + esc(b.label) + '</text>');
      if (dots && b.dot) out.push('<circle cx="' + cx.toFixed(1) + '" cy="' + (pt + ch + 28) + '" r="' + (n > 20 ? 2.4 : 3.4) + '" fill="' + C.walk + '"/>');
    });
    /* 目標の点線 */
    out.push('<line x1="' + pl + '" x2="' + (pl + cw) + '" y1="' + y(G).toFixed(1) + '" y2="' + y(G).toFixed(1) + '" stroke="' + C.label2 + '" stroke-width="1.5" stroke-dasharray="4 4" opacity=".8"/>');
    out.push('<text x="' + (W - 2) + '" y="' + (y(G) + 3.5).toFixed(1) + '" text-anchor="end" font-size="10" font-weight="700" fill="' + C.accent + '" ' + F + '>目安</text>');
    /* 移動平均の線（途切れた所は切る） */
    var seg = [], segs = [];
    bars.forEach(function (b, i) { if (b.line == null) { if (seg.length) segs.push(seg); seg = []; } else seg.push([pl + slot * (i + 0.5), y(b.line)]); });
    if (seg.length) segs.push(seg);
    segs.forEach(function (s) {
      if (s.length === 1) { out.push('<circle cx="' + s[0][0].toFixed(1) + '" cy="' + s[0][1].toFixed(1) + '" r="2.5" fill="' + C.label + '"/>'); return; }
      out.push('<polyline points="' + s.map(function (p) { return p[0].toFixed(1) + ',' + p[1].toFixed(1); }).join(' ') + '" fill="none" stroke="' + C.label + '" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" opacity=".7"/>');
    });
    var lastSeg = segs[segs.length - 1];
    if (lastSeg) { var lp = lastSeg[lastSeg.length - 1]; out.push('<circle cx="' + lp[0].toFixed(1) + '" cy="' + lp[1].toFixed(1) + '" r="3.6" fill="' + C.label + '" fill-opacity=".85" stroke="' + C.card + '" stroke-width="1.5"/>'); }
    out.push('</svg>');
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(out.join(''));
  };

  /* 健康の歩数の図の吹き出し（v134）。描画の仕組みの外で、図の上の層に部品を足して動かす（指を滑らせても描き直さない）。
     押す・滑らせる → その棒の上に吹き出しと縦線、ほかの棒は薄く。同じ棒をもう一度押すか、図の外を押すと消える */
  var hlTip = (function () {
    var cur = null;   /* { box, i } */
    function parts(box) {
      if (!box.__tip) {
        var mk = function (c) { var d = document.createElement('div'); d.className = c; d.setAttribute('aria-hidden', 'true'); box.appendChild(d); return d; };
        box.__tip = { shL: mk('hl-shade'), shR: mk('hl-shade'), line: mk('hl-guide'), tip: mk('hl-tip') };
        box.__tip.tip.innerHTML = '<span class="hl-tip-d"></span><span class="hl-tip-v"><b></b> 歩</span><span class="hl-tip-s"></span>';
      }
      return box.__tip;
    }
    function data(box) {
      var img = box.querySelector('img'), tips = [], geo = (box.getAttribute('data-geo') || '0,1,0,1').split(',').map(Number);
      try { tips = JSON.parse(box.getAttribute('data-tips') || '[]'); } catch (e) {}
      return { img: img, tips: tips, geo: geo };
    }
    function hide() {
      if (!cur || !cur.box.__tip) { cur = null; return; }
      var p = cur.box.__tip; ['shL', 'shR', 'line', 'tip'].forEach(function (k) { p[k].classList.remove('on'); });
      cur = null;
    }
    function show(box, i) {
      box = box && box.closest ? box.closest('[data-hl-chart]') : null;
      if (!box) return;
      var D = data(box), t = D.tips[i]; if (!t || !D.img) return;
      var p = parts(box), W = D.img.clientWidth, H = D.img.clientHeight, n = D.tips.length;
      var x0 = D.geo[0] * W, cw = D.geo[1] * W, slot = cw / n, cx = x0 + slot * (i + 0.5), top = D.geo[2] * H, bot = D.geo[3] * H;
      if (cur && cur.box !== box) hide();
      var tip = p.tip;
      tip.querySelector('.hl-tip-d').textContent = t[0];
      tip.querySelector('b').textContent = t[1];
      tip.querySelector('.hl-tip-s').textContent = t[2];
      /* 吹き出しは図の上の端（見出しの所）に重ね、棒の真上を中心に。左右の端からははみ出さない */
      var tw = tip.offsetWidth || 150, left = Math.max(0, Math.min(W - tw, cx - tw / 2));
      var tipTop = 4;   /* 図の上の空き（吹き出しの所）。見出しの平均はそのまま見せる */
      tip.style.left = left + 'px'; tip.style.top = tipTop + 'px';
      var barTop = t[3] * H;
      p.line.style.left = (cx - 0.5) + 'px'; p.line.style.top = (tipTop + (tip.offsetHeight || 64)) + 'px'; p.line.style.height = Math.max(0, barTop - (tipTop + (tip.offsetHeight || 64))) + 'px';
      p.shL.style.left = '0px'; p.shL.style.top = top + 'px'; p.shL.style.height = (bot - top) + 'px'; p.shL.style.width = Math.max(0, cx - slot / 2) + 'px';
      p.shR.style.left = (cx + slot / 2) + 'px'; p.shR.style.top = top + 'px'; p.shR.style.height = (bot - top) + 'px'; p.shR.style.width = Math.max(0, x0 + cw - (cx + slot / 2)) + 'px';   /* 右の目盛りは薄くしない */
      ['shL', 'shR', 'line', 'tip'].forEach(function (k) { p[k].classList.add('on'); });
      cur = { box: box, i: i, src: D.img.getAttribute('src') };
    }
    function idxAt(box, clientX) {
      var D = data(box), r = D.img.getBoundingClientRect(), n = D.tips.length;
      var x = clientX - r.left - D.geo[0] * r.width, slot = D.geo[1] * r.width / n;
      return Math.max(0, Math.min(n - 1, Math.floor(x / slot)));
    }
    /* 押した瞬間には出さない（縦にスクロールしたい時に吹き出しが残らないように）。指を離した時か、横に滑らせた時に出す */
    var drag = null;
    document.addEventListener('pointerdown', function (e) {
      if (!e.isPrimary || (e.pointerType === 'mouse' && e.button !== 0)) return;
      var box = e.target.closest && e.target.closest('[data-hl-chart]');
      if (!box) { if (cur) hide(); return; }
      var im = box.querySelector('img'); if (cur && im && cur.src !== im.getAttribute('src')) hide();   /* 期間を替えた後・読み直した後 */
      var i = idxAt(box, e.clientX);
      drag = { box: box, i: i, x: e.clientX, y: e.clientY, same: !!(cur && cur.box === box && cur.i === i), scrub: false };
    }, true);
    document.addEventListener('pointermove', function (e) {
      if (!drag || !e.isPrimary) return;
      if (!drag.scrub) { if (Math.abs(e.clientX - drag.x) < 6 || Math.abs(e.clientX - drag.x) < Math.abs(e.clientY - drag.y)) return; drag.scrub = true; show(drag.box, drag.i); }
      var i = idxAt(drag.box, e.clientX);
      if (i !== drag.i) { drag.i = i; show(drag.box, i); }
    }, true);
    document.addEventListener('pointerup', function (e) {
      if (!drag || !e.isPrimary) return;
      var d = drag; drag = null;
      if (d.scrub) return;
      if (Math.abs(e.clientY - d.y) > 10 || Math.abs(e.clientX - d.x) > 10) return;   /* スクロールだった */
      if (d.same) hide(); else show(d.box, d.i);
    }, true);
    document.addEventListener('pointercancel', function () { drag = null; }, true);   /* 縦のスクロールになった時。まだ出していないので何もしない */
    return { show: show, hide: hide };
  })();
  /* 健康：health API（人1の鍵だけ）を読む。結果は画面の中だけに持つ（端末には保存しない） */
  App.prototype.loadHealth = function (auto, fresh) {
    var self = this;
    this._healthRun = true;
    var q = { today: ymd(new Date()) }; if (fresh) q.fresh = true;   /* 「更新」はシートを読み直す（ふだんは GAS が5分まとめて置いた物） */
    api('health', q).then(function (r) {
      self.setState({ health: { st: 'ok', at: Date.now(), data: r.health } });
    }).catch(function (err) {
      var code = err && err.code, prev = self.state.health || {};
      self.setState({ health: { st: code === 'not_configured' ? 'cfg' : 'err', at: Date.now(), data: prev.data } });
    }).then(function () { self._healthRun = false; });
  };
  /* 今年の目標と週の振り返り：goals API（人1の鍵だけ）。結果は画面の中だけに持つ */
  App.prototype.loadGoals = function () {
    var self = this;
    this._glRun = true;
    var seq = this._glSeq = (this._glSeq || 0) + 1;
    /* 読み込みの間に書き込みがあった・後から別の読み込みが始まった時は、この結果を捨てる（書き込み後の読み直しにまかせる） */
    var stale = function () { return seq !== self._glSeq || (self._glPend || 0) > 0 || (self._glW || 0) !== w0; }, w0 = this._glW || 0;
    api('goals', {}).then(function (r) { if (!stale()) self.setState({ goals: { st: 'ok', at: Date.now(), data: r.goals } }); })
      .catch(function () { if (stale()) return; var prev = self.state.goals || {}; self.setState({ goals: { st: 'err', at: Date.now(), data: prev.data } }); })
      .then(function () { if (seq === self._glSeq) self._glRun = false; });
  };
  /* 目標の書き込み：数を数え、全部済んでから1回だけ読み直す */
  App.prototype.goalsSend = function (action, payload) {
    var self = this;
    this._glPend = (this._glPend || 0) + 1; this._glW = (this._glW || 0) + 1;
    var done = function () { self._glPend = Math.max(0, (self._glPend || 1) - 1); if (!self._glPend && !DEMO) self.loadGoals(); };   /* 見本モードは決まった中身を返すので読み直さない */
    var p = this.send(action, payload, function () {});
    if (p && p.then) p.then(done, done); else done();
  };
  App.prototype.goalsMutate = function (fn) {
    var g = this.state.goals || {}, d = JSON.parse(JSON.stringify(g.data || { items: [], checks: [] }));
    fn(d); this.setState({ goals: Object.assign({}, g, { data: d }) });
  };
  App.prototype.openGoal = function (x, kind) {
    var items = (((this.state.goals || {}).data || {}).items) || [];
    this.setState({ editor: { kind: 'goal', gkind: x ? x.kind : (kind || '小目標'), isNew: !x, id: x ? x.id : uid('gl'), what: x ? x.what : '', due: x ? x.due : '', gstate: x ? x.state : '進行中', next: x ? x.next : '', order: x ? x.order : items.reduce(function (m, y) { return Math.max(m, y.order || 0); }, 0) + 1 } });
  };
  App.prototype.saveGoal = function () {
    var self = this, e = this.state.editor, what = (e.what || '').trim();
    if (!what) { this.showToast('内容を入力してください', null); return; }
    var item = { id: e.id, kind: e.gkind, what: what, due: (e.due || '').trim().slice(0, 20), state: e.gstate || '', next: (e.next || '').trim(), order: e.order || 0 };
    this.goalsMutate(function (d) { var o = d.items.filter(function (x) { return x.id === item.id; })[0]; if (o) Object.assign(o, item); else d.items.push(item); });
    this.setState({ editor: null });
    this.goalsSend('saveGoal', { item: item });
    this.showToast(e.isNew ? '足しました' : '直しました', null);
  };
  /* やりたいこと（v151・GAS 48） */
  App.prototype.openWish = function (w, month, ex, year) {
    var all = ((this.state.goals || {}).data || {}).wishes || [], mx = all.reduce(function (a, x) { return Math.max(a, x.order || 0); }, 0);
    this.setState({ editor: { kind: 'wish', isNew: !w, id: w ? w.id : uid('wi'), year: w ? w.year : (year || new Date().getFullYear()), wmonth: w ? w.month : (month || 1), what: w ? w.what : (ex || ''), wcat: w ? w.cat : '', note: w ? w.memo : '', order: w ? w.order : mx + 1 } });
  };
  App.prototype.saveWish = function () {
    var e = this.state.editor, what = (e.what || '').trim();
    if (!what) { this.showToast('内容を入力してください', null); return; }
    var all = ((this.state.goals || {}).data || {}).wishes || [];
    if (all.filter(function (w) { return w.year === e.year && w.month === e.wmonth && w.id !== e.id; }).length >= 8) { this.showToast(e.wmonth + '月はもう8件あります（1か月8件まで）', null); return; }
    var item = { id: e.id, year: e.year, month: e.wmonth, what: what, cat: e.wcat || '', memo: (e.note || '').trim(), order: e.order || 0 };
    this.goalsMutate(function (d) { d.wishes = d.wishes || []; var o = d.wishes.filter(function (x) { return x.id === item.id; })[0]; if (o) Object.assign(o, item); else d.wishes.push(Object.assign({ done: false }, item)); });
    this.setState({ editor: null, wishMonth: item.month });
    this.goalsSend('saveWish', { item: item });
    this.showToast(e.isNew ? '足しました' : '直しました', null);
  };
  App.prototype.deleteWish = function () {
    var e = this.state.editor;
    this.goalsMutate(function (d) { d.wishes = (d.wishes || []).filter(function (x) { return x.id !== e.id; }); });
    this.setState({ editor: null });
    this.goalsSend('deleteWish', { id: e.id });
    this.showToast('消しました', null);
  };
  App.prototype.doneWish = function (w, done) {
    this.goalsMutate(function (d) { (d.wishes || []).forEach(function (x) { if (x.id === w.id) { x.done = done; } }); });
    this.goalsSend('doneWish', { id: w.id, done: !!done });
  };
  App.prototype.deleteGoal = function () {
    var self = this, e = this.state.editor;
    this.goalsMutate(function (d) { d.items = d.items.filter(function (x) { return x.id !== e.id; }); });
    this.setState({ editor: null });
    this.goalsSend('deleteGoal', { id: e.id });
    this.showToast('消しました', null);
  };
  App.prototype.saveCheck = function (week, patch) {
    var self = this, cur = ((((this.state.goals || {}).data || {}).checks) || []).filter(function (c) { return c.week === week; })[0] || { week: week, fun: 0, push: '', rest: '', note: '' };
    var item = Object.assign({}, cur, patch);
    this.goalsMutate(function (d) { d.checks = (d.checks || []).filter(function (c) { return c.week !== week; }).concat([item]).sort(function (a, b) { return a.week < b.week ? -1 : 1; }); });
    this.goalsSend('saveCheck', { item: item });
    USAGE.add('act:check');
  };
  /* 調べもの：research API（人1の鍵だけ）を読む。結果は画面の中だけに持つ（端末には保存しない） */
  App.prototype.loadResearch = function (fresh) {
    var self = this;
    this._rsRun = true;
    api('research', fresh ? { fresh: true } : {}).then(function (r) {
      self.setState({ research: { st: 'ok', at: Date.now(), okAt: Date.now(), data: r.research, seen0: Object.assign({}, self.researchSeen()) }, rsAns: self.pending ? self.state.rsAns : {} });   /* 読み直したら、書き込み中でなければシートの返事を正にする */
    }).catch(function (err) {
      var code = err && err.code, prev = self.state.research || {};
      self.setState({ research: { st: code === 'not_configured' ? 'cfg' : 'err', why: err && err.why, at: Date.now(), okAt: prev.okAt, seen0: prev.seen0, data: code === 'not_configured' ? null : prev.data } });
    }).then(function () { self._rsRun = false; });
  };
  /* 調べものの既読：端末に id（中身から作った短い印）だけを覚える。見出しや要点は保存しない。600件まで */
  App.prototype.researchSeen = function () {
    if (!this._rsSeen) { var a = LS.get('rsSeen'), m = {}; (Array.isArray(a) ? a : []).forEach(function (id) { m[id] = 1; }); this._rsSeen = m; }
    return this._rsSeen;
  };
  App.prototype.markResearch = function (ids) {
    var a = LS.get('rsSeen'); if (!Array.isArray(a)) a = [];
    (ids || []).forEach(function (id) { if (id && a.indexOf(id) < 0) a.push(id); });
    LS.set('rsSeen', a.slice(-600)); this._rsSeen = null;
  };
  /* タブを移ったら、予定のカレンダーは今日のページに戻す（どの入口からタブが変わっても効くように、ここで見る） */
  App.prototype.setState = function (u) {
    var before = this.state.nav;
    DCLogic.prototype.setState.call(this, u);
    if (this.state.planPage && this.state.nav !== before) this.state = Object.assign({}, this.state, { planPage: null });
  };
  App.prototype.planJump = function (day) {
    var self = this, go = function () { var el = document.getElementById('plan-d-' + day); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' }); };
    USAGE.add('act:plan_day');
    if (!document.getElementById('plan-d-' + day) && this.planMore) { this.planMore(); setTimeout(go, 160); } else go();
  };

  /* ホームでは長い一覧を数件にしぼり、「すべて見る」を付ける。
     そのセクションの居場所が別のタブならそのタブへ、ホームの中ならその場で広げる */
  var HOME_LIMIT = { flow: ['flow', 8], decisions: ['decide', 10], deadlines: ['deadline', 4], topics: ['topics', 10], diary: ['diary', 3], shop: ['shop', 8], outings: ['weekend', 10], news: ['news', 5], planList: ['plan', 3] };
  App.prototype.homeMore = function (R, isHome, secTab, curTab, flowAll) {
    var self = this, st = this.state, more = {};
    this._fTrim = false;
    Object.keys(HOME_LIMIT).forEach(function (k) {
      var sec = HOME_LIMIT[k][0], n = HOME_LIMIT[k][1], list = R[k] || [];
      var count = k === 'shop' ? list.reduce(function (a, g) { return a + g.items.length; }, 0) : list.length;
      var m = { show: false, label: '', go: function () {}, style: 'align-self: flex-start; margin: 8px ' + ({ topics: 1, diary: 1, outings: 1, news: 1 }[k] ? '20px' : '0') + ' 0; min-height: 44px; padding: 0 4px; border-radius: var(--r-btn); border: none; background: transparent; color: var(--accent); font-size: var(--t-sub); font-weight: 600; cursor: pointer' };
      more[k] = m;
      var here = secTab[sec] === curTab;
      var open = !!(st.expanded && st.expanded[sec]);
      if (!isHome || count <= n) return;
      if (k === 'planList' && R.planNoLimit) return;
      if ((k === 'flow' && st.flowEdit) || (k === 'shop' && st.shopEdit) || (k === 'topics' && st.topicEdit)) return;   /* 直している最中はしぼらない */
      if (here && open) {
        m.show = true; m.label = '少なく表示';
        m.go = function () { var e = Object.assign({}, self.state.expanded); delete e[sec]; self.setState({ expanded: e }); };
        return;
      }
      /* 新着を先に残し、残りを順に足す（並びは元のまま） */
      var keep = function (all, first, nn) {
        var pick = all.filter(function (r) { return r.isNew; }).slice(0, nn);
        first.forEach(function (r) { if (pick.length < nn && pick.indexOf(r) < 0) pick.push(r); });
        all.forEach(function (r) { if (pick.length < nn && pick.indexOf(r) < 0) pick.push(r); });
        return all.filter(function (r) { return pick.indexOf(r) >= 0; });
      };
      if (k === 'flow') {
        /* 新着、まだのもの、の順に選び、並びは時刻のまま */
        self._fTrim = true;
        R.flow = keep(flowAll, flowAll.filter(function (r) { return r.id === st.lastDuty; }).concat(flowAll.filter(function (r) { return !r.done || r.held; })), n);   /* 済にした直後の0.6秒（held）は、まだの物と同じに残す（v135） */
      } else if (k === 'shop') {
        /* まだ買っていないものを優先して、全部で n 品まで */
        var flat = [];
        list.forEach(function (g, gi) { g.items.forEach(function (it) { flat.push({ gi: gi, it: it, isNew: it.isNew }); }); });
        var chosen = keep(flat, flat.filter(function (x) { return !x.it.checked; }), n);
        R.shop = list.map(function (g, gi) { return Object.assign({}, g, { items: chosen.filter(function (x) { return x.gi === gi; }).map(function (x) { return x.it; }), empty: false }); }).filter(function (g) { return g.items.length; });
      } else {
        R[k] = keep(list, [], n);
      }
      m.show = true;
      m.label = k === 'planList' ? R.planRange + 'の予定をすべて見る（' + count + '日）' : 'すべて見る（全' + count + '件）';
      m.go = function () {
        USAGE.add('act:more_' + sec);
        if (here) { var e = Object.assign({}, self.state.expanded || {}); e[sec] = true; self.setState({ expanded: e }); return; }
        self.setState({ nav: secTab[sec] });
        setTimeout(function () { var el = document.querySelector('[data-sec="' + sec + '"]'); if (el) el.scrollIntoView({ block: 'start' }); else window.scrollTo(0, 0); }, 80);
      };
    });
    return more;
  };

  /* ---------------- 見本モード（?demo=1） ---------------- */
  var demoDB = null;
  function demoEvery(t) { return everyDaysOf(t); }
  function demoChoreDue(c) { if (!c.last) { c.next = ''; c.left = null; return; } var t0 = new Date(c.last + 'T00:00:00'); t0.setDate(t0.getDate() + c.every); c.next = ymd(t0); c.left = Math.round((t0 - new Date(ymd(new Date()) + 'T00:00:00')) / 864e5); }
  function demoApi(p) {
    if (!demoDB) {
      var t = new Date(), start = new Date(t.getFullYear(), t.getMonth(), t.getDate() - t.getDay());
      var dd = function (i) { return ymd(new Date(start.getFullYear(), start.getMonth(), start.getDate() + i)); };
      var dishes = [
        ['ハンバーグと温野菜', false, 'フライパンで焼く日。', [['合いびき肉', '400g'], ['玉ねぎ', '1個']], 'たねを作って焼く。', 28893432],
        ['鶏と大根の煮物', true, '朝に材料を入れて予約。18時に完成。', [['鶏もも肉', '300g'], ['大根', '1/2本']], '材料を切って内なべへ。', 34536865],
        ['豚汁と焼き鮭', true, '豚汁はホットクック、鮭はグリルで。', [['豚こま肉', '150g'], ['塩鮭', '4切れ']], '汁物メニューで。', 39692061],
        ['カレー', true, '多めに作って、木曜の朝にも。', [['豚こま肉', '250g'], ['カレールウ', '1/2箱']], '水を入れずに煮る。', 674574],
        ['肉じゃが', true, '朝に予約。', [['牛こま肉', '200g'], ['じゃがいも', '2個']], '朝に予約する。', 0],
        ['テイクアウト', false, '金曜は作らない日。', [], '帰り道で受け取る。', 17597420],
        ['鍋', false, '食卓で家族みんなで。', [['鶏肉', '400g'], ['豆腐', '1丁'], ['白菜', '1/4株']], '卓上で。', 35132136]
      ];
      /* 来週の見本（日・火・木・金） */
      var nextDishes = [
        [7, '見本：親子丼', false, '見本の献立です。', [['鶏もも肉', '300g'], ['卵', '4個'], ['玉ねぎ', '1個']], '見本の作り方。'],
        [9, '見本：豚汁', true, '見本の献立です。', [['豚こま肉', '200g'], ['大根', '1/3本'], ['にんじん', '1本'], ['みそ', '大さじ3']], '見本の作り方。'],
        [11, '見本：筑前煮', true, '見本の献立です。', [['鶏もも肉', '300g'], ['にんじん', '1本'], ['ごぼう', '1本'], ['冷凍いんげん', '1袋']], '見本の作り方。'],
        [12, '見本：焼きそば', false, '見本の献立です。', [['焼きそば麺', '3玉'], ['キャベツ', '1/4個']], '見本の作り方。']
      ];
      demoDB = {
        me: { email: 'demo@example.com', who: /[?&]wife=1/.test(location.search) ? 'まま' : 'とと' }, canHealth: !/[?&]wife=1/.test(location.search) || undefined, canResearch: !/[?&]wife=1/.test(location.search) || undefined, canGoals: !/[?&]wife=1/.test(location.search) || undefined, api: 31, today: ymd(t), swapsAhead: [{ date: ymd(new Date(t.getFullYear(), t.getMonth(), t.getDate() + 1)), id: 'd1', who: 'まま', orig: 'とと' }],
        duties: [[390, '起こして朝ごはん', 'とと'], [435, '犬の散歩', 'とと'], [480, '保育園の送り', 'まま'], [1020, '保育園のお迎え', 'まま'], [1080, '夕ごはん（ホットクック）', 'とと'], [1140, 'お風呂', 'とと'], [1200, '寝かしつけ', 'まま'], [1230, '保育園の持ち物（着替え2組・タオル・連絡帳）をそろえて玄関に置く', 'まま']].map(function (x, i) { return { id: 'd' + (i + 1), t: x[0], task: x[1], who: x[2], rel: i === 0 ? 90 : (i === 2 ? 0 : null) }; }),
        done: {}, checked: {},
        dutiesAll: [[390, '起こして朝ごはん', 'とと', '毎日', 90], [435, '犬の散歩', 'とと', '毎日'], [480, '保育園の送り', 'まま', '平日', 0], [1020, '保育園のお迎え', 'まま', '平日'], [1080, '夕ごはん（ホットクック）', 'とと', '毎日'], [1140, 'お風呂', 'とと', '毎日'], [1200, '寝かしつけ', 'まま', '毎日'], [1230, '保育園の持ち物（着替え2組・タオル・連絡帳）をそろえて玄関に置く', 'まま', '毎日'], [600, 'ゴミ出し', '家族', '火金']].map(function (x, i) { var o = { id: 'd' + (i + 1), t: x[0], task: x[1], who: x[2], rule: x[3], date: '', rel: x[4] == null ? null : x[4] }; if (o.id === 'd6') { o.priv = true; o.privAny = true; } return o; }),   /* d6 は「Museに出さない」の見本 */
        notes: [{ id: 'n0', createdAt: Date.now() - 1800e3, from: 'まま', to: 'とと', taskId: 'd7', task: '寝かしつけ', text: '見本：今日の「寝かしつけ」、代わってもらえる？', read: false, ask: 'swap', askDate: ymd(t), answer: '' }, { id: 'n1', createdAt: Date.now() - 3600e3, from: 'まま', to: 'とと', taskId: '', task: '', text: '保育園の連絡帳に、明日の持ち物（着替え2組）が書いてありました。', read: false }, { id: 'n2', createdAt: Date.now() - 7200e3, from: 'とと', to: 'まま', taskId: 'd1', task: '起こして朝ごはん', text: '見本：明日の「起こして朝ごはん」、代わってもらえる？', read: true, ask: 'swap', askDate: ymd(new Date(t.getFullYear(), t.getMonth(), t.getDate() + 1)), answer: 'ok' }],
        notesPast: [{ id: 'np1', createdAt: Date.now() - 5 * 864e5, from: 'とと', to: 'まま', taskId: '', task: '', text: '見本：古い申し送り', read: true, ask: '', askDate: '', answer: '', arch: true }],
        outingsPast: [{ id: 'op1', name: '見本：先月の公園', kind: '公園', date: '', place: '中央公園', url: '', note: '', like1: true, like2: true, state: '行った', go: '', arch: false }],
        diaryPast: [{ id: 'kp1', date: ymd(new Date(t.getFullYear(), t.getMonth(), t.getDate() - 1)), time: '20:10', by: 'とと', text: '見本：お風呂でふたりとも、自分で泡を流したがった。' }, { id: 'kp2', date: ymd(new Date(t.getFullYear(), t.getMonth(), t.getDate() - 1)), time: '7:50', by: 'まま', text: '見本：朝ごはんをよく食べた。' + '長い日記のテスト。'.repeat(12) }, { id: 'kp3', date: ymd(new Date(t.getFullYear(), t.getMonth(), t.getDate() - 3)), time: '18:00', by: 'まま', text: '見本：公園で初めて滑り台を1人で滑った。' }],
        diary: [{ id: 'k1', date: ymd(t), time: '7:40', by: 'まま', text: '散歩で、公園の手前からふたりとも自分で歩きたがった。', target: '今日の日記' }],
        menu: dishes.map(function (x, i) { var m = { date: dd(i), dish: x[0], hotcook: x[1], note: x[2], ingredients: x[3], how: x[4], photo: x[5] ? pexels(x[5]) : '' }; if (i % 2 && m.photo) { m.photoBy = 'wiki'; m.photoTitle = x[0]; m.photoCredit = { artist: '見本の作者', license: 'CC BY-SA 4.0', licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0', page: 'https://commons.wikimedia.org/wiki/File:Example.jpg' }; } return m; })
          .concat(nextDishes.map(function (x) { return { date: dd(x[0]), dish: x[1], hotcook: x[2], note: x[3], ingredients: x[4], how: x[5], photo: '' }; })),
        menuFrom: dd(0), menuTo: ymd(new Date(t.getFullYear(), t.getMonth(), t.getDate() + 13)),
        calSync: /[?&]stale=1/.test(location.search) ? { at: '2026-12-04 7:00', ms: Date.now() - 30.5 * 36e5, n: 3, src: 'TimeTree' } : { at: '2026-12-05 7:00', ms: Date.now() - 2 * 36e5, n: 1, src: 'TimeTree' },
        shop: { week: dd(0), groups: [{ label: 'お店で買う', items: [['e', '大根', '1本'], ['f', 'じゃがいも', '4個']] }, { label: 'WEBで頼む（冷凍・重いもの）', items: [['a', '鶏もも肉', '600g'], ['c', '冷凍ブロッコリー', '1袋']] }] },
        shopCats: ['お店で買う', 'WEBで頼む（冷凍・重いもの）'],
        shopLastCat: { '豚こま肉': 'WEBで頼む（冷凍・重いもの）', '冷凍いんげん': 'WEBで頼む（冷凍・重いもの）', 'にんじん': 'お店で買う' },
        plans: (function () {
          var t0 = new Date(), td = function (n) { return ymd(new Date(t0.getFullYear(), t0.getMonth(), t0.getDate() + n)); };
          var out = [{ date: td(0), time: '16:40', what: '見本：お迎え', who: 'まま' }, { date: td(1), time: '9:00', what: 'インフルワクチン', who: '家族' }, { date: td(1), time: '', what: '燃えるゴミ', who: '家族' },
            { date: td(2), time: '9:30', what: '見本：親子教室', who: 'とと' }, { date: td(4), time: '10:15', what: 'トリミング', who: 'とと' }, { date: td(9), time: '', what: '結婚記念日', who: '家族' }, { date: td(9), time: '19:00', what: 'レストラン予約', who: 'とと' }, { date: td(12), time: '8:30', what: '保育園 写真前撮り', who: 'まま' }];
          for (var i = 6; i <= 15; i++) out.push({ date: td(i), time: '', what: '家族旅行', who: '家族', key: 'trip', from: td(6), to: td(15) });
          out.push({ date: td(17), time: '14:00', what: '見本：3週目の予定', who: 'まま' });
          for (var j = 0; j <= 3; j++) out.push({ date: td(j), time: j === 3 ? '〜10:30' : '', what: '見本：ペットホテル', who: 'とと', key: 'hotel', from: td(-1), to: td(3) });
          return out;
        })(), plansFrom: ymd(new Date()), plansTo: ymd(new Date(new Date().getFullYear(), new Date().getMonth(), new Date().getDate() + 27)),
        goals: [{ id: 'ai', label: 'AI・仕組み', next: '家族の道具をそろえる', due: '12月末' }],
        news: [{ id: 'w1', goals: ['ai'], src: 'Web', from: '見本', date: '', nd: ymd(t), pin: false, title: '見本のニュース', why: '見本モードです', body: '本番ではGASから読み込みます。', url: 'https://example.com' }, { id: 'w2', goals: ['ai'], src: 'Muse', from: '見本', date: '', nd: ymd(new Date(t.getFullYear(), t.getMonth(), t.getDate() - 2)), pin: false, title: '見本のニュース（2日前）', why: '', body: '', url: 'https://example.com/2' }],
        newsPast: [{ id: 'w3', goals: ['ai'], src: 'Muse', from: '見本', date: '', nd: ymd(new Date(t.getFullYear(), t.getMonth(), t.getDate() - 9)), pin: false, title: '見本の古いニュース（9日前）', why: '1週間より前', body: '', url: 'https://example.com/3' }],
        decisions: [{ id: 'qtd', q: '見本：週末の行き先、行く・行かない', options: [], due: '', state: '相談中', a1: '', a2: '', n1: '', n2: '', decided: '', c: '1', created: '2026-01-02', note: '見本：1日1つまで\n- [ ] 見本：公園\n- [ ] 見本：水族館' }, { id: 'q0', q: '見本：夏の旅行はどこにする？', options: ['見本：海', '見本：山'], due: '', state: '決まった', a1: '見本：海', a2: '見本：海', decided: '見本：海', note: '' },
          { id: 'q1', q: '見本：週末の朝ごはん、どうする？', options: ['見本：A案', '見本：B案', '話したい'], due: dd(5), state: '相談中', a1: '見本：A案', a2: '', decided: '', note: '' },
          { id: 'q2', q: '見本：来年の旅行、どう思う？', options: [], type: 'write', due: '', state: '相談中', a1: '', a2: '見本：2人で行きたいな', decided: '', note: '', n1: '', n2: '' }],
        lifeEvents: (function () { var t0 = new Date(), ym = function (n) { return ymd(new Date(t0.getFullYear(), t0.getMonth() + n, 1)).slice(0, 7); };
          return [{ id: 'lev1', kind: 'イベント', parent: '', ym: ym(5), what: '見本：七五三', from: '半年前から', who: '', done: false, cat: '行事', sure: '', src: '', note: '', by: '' },
            { id: 'lpr1', kind: '準備', parent: 'lev1', ym: ym(0), what: '見本：写真館を比べて予約する', from: '', who: 'とと', done: false, cat: '', sure: '', src: '', note: '', by: '' },
            { id: 'lpr2', kind: '準備', parent: 'lev1', ym: ym(1), what: '見本：当日の衣装を予約する', from: '', who: 'まま', done: false, cat: '', sure: '', src: '', note: '', by: '' },
            { id: 'lev2', kind: 'イベント', parent: '', ym: ym(8), what: '見本：幼稚園の願書', from: '', who: '', done: false, cat: '教育', sure: '', src: '', note: '', by: '' },
            { id: 'lev3', kind: 'イベント', parent: '', ym: ym(30), what: '見本：小学校の入学', from: '', who: '', done: false, cat: '教育', sure: '', src: '', note: '', by: '' }]; })(),
        deadlines: [{ id: 'k1', what: '見本：保育園の書類を出す', due: ymd(t), who: 'まま', done: false, url: '', note: '' }, { id: 'k2', what: '見本：ペットホテルの予約', due: dd(9), who: 'とと', done: false, url: '', note: '' }],
        outings: [{ id: 'o1', name: '見本：近くの公園', kind: '公園', date: '', place: '', url: '', note: '芝生が広い', like1: false, like2: true, state: '候補', go: '' }],
        weather: { place: '', code: 1, now: 15, max: 18, min: 9, pop: 20 }, streak: 3,
        topicsArchived: [{ id: 't0', title: '見本：去年の旅のしおり', url: 'https://example.com/old', note: '終わった旅行のリンク', date: '10/02' }],
        topics: [{ id: 't1', title: '見本：旅のしおり', url: 'https://example.com', note: '持ち物と1日ずつの予定\n- [x] 見本：宿を予約\n  - 見本の宿・2泊\n- [ ] 見本：レンタカーを予約\n- [ ] 見本：子どもの着替えを詰める\n- [x] 見本：犬の預け先を決める\n- [ ] 見本：おむつを買う\n- [ ] 見本：充電器を入れる', date: '11/19' }, { id: 't2', title: '見本：年末の帰省の相談', url: '', note: '見本の長い文です。12/28の夕方に出て、実家に2泊する案。新幹線は混むので、車で行くなら途中で1回休む。おみやげは前の日に買う。ふたりの昼寝の時間に合わせて出発したい。帰りは12/30の午前。大掃除は帰ってからにするか、出る前に半分だけ済ませるか、決めたい。年賀状は今年は写真入りにする？', date: '11/20' }],
        replies: [{ id: 'r0', target: 'notes:n1', who: 'とと', at: Date.now() - 1200e3, text: '見本の返信：了解、今夜カバンに入れておきます。' }, { id: 'r1', target: 'topics:t2', who: 'まま', at: Date.now() - 1800e3, text: '見本のコメント：出る前に半分だけ大掃除がいいと思う。' }],
        stock: [{ id: 'kdemo1', name: '洗濯洗剤', cat: 'ドラッグストア', state: 'そろそろ', at: ymd(new Date(Date.now() - 2 * 864e5)), by: 'まま', note: '' }, { id: 'kdemo2', name: 'トイレットペーパー', cat: 'ドラッグストア', state: 'ある', at: ymd(new Date(Date.now() - 9 * 864e5)), by: 'とと', note: '' }, { id: 'kdemo3', name: '犬のごはん', cat: 'ネット', state: 'ある', at: ymd(new Date(Date.now() - 4 * 864e5)), by: 'とと', note: '' }],   /* 見本（架空） */
        chores: (function () { var dd0 = function (n) { return ymd(new Date(Date.now() + n * 864e5)); };
          return [{ id: 'cdemo1', task: 'エアコンのフィルター', every: 30, everyLabel: '1か月', last: dd0(-34), lastBy: 'とと', next: dd0(-4), left: -4, who: '', note: '' },
            { id: 'cdemo2', task: '換気扇の掃除', every: 90, everyLabel: '3か月', last: dd0(-85), lastBy: 'まま', next: dd0(5), left: 5, who: '', note: '' },
            { id: 'cdemo3', task: '網戸の掃除', every: 182, everyLabel: '半年', last: dd0(-40), lastBy: 'とと', next: dd0(142), left: 142, who: '', note: '' },
            { id: 'cdemo4', task: '防災リュックの点検', every: 365, everyLabel: '1年', last: dd0(-100), lastBy: 'まま', next: dd0(265), left: 265, who: '', note: '' }]; })(),   /* 見本（架空） */
        shopSuggest: [{ name: '牛乳', qty: '2本', cat: 'お店で買う', note: 'そろそろ（1週ごと）', due: true }, { name: 'バナナ', qty: '1房', cat: 'お店で買う', note: '3回買った', due: false }],
        photosReady: false,
        people: [{ name: 'とと', ink: '#3046A6' }, { name: 'まま', ink: '#A3355D' }], family: { name: '家族', ink: '#2C6B52' },
        ui: Object.assign({ depart: 480, timeStart: 360, timeEnd: 1260, kidsLabel: 'ふたり', kidsBirth: '2024-04-01', noMenuDish: 'まだ決まっていません', noMenuNote: '日曜の15分で決めます。' }, /[?&]trip=1/.test(location.search) ? { tripFrom: dd(t.getDay() - 1), tripTo: dd(t.getDay() + 3) } : {})   /* ?demo=1&trip=1 で旅行中の見本 */
      };
      /* 見本：大項目「朝の準備」と小項目（犬の散歩の後） */
      demoDB.dutiesAll.push({ id: 'dp1', t: 465, task: '朝の準備', who: 'とと', rule: '毎日', date: '', rel: null });
      demoDB.duties.push({ id: 'dp1', t: 465, task: '朝の準備', who: 'とと', rel: null });
      ['水筒の準備', '吸入用のお水の用意', '子どもの朝ごはんの準備'].forEach(function (x, i) {
        demoDB.dutiesAll.push({ id: 'dk' + i, t: 465, task: x, who: 'とと', rule: '毎日', date: '', rel: null, parent: 'dp1' });
        demoDB.duties.push({ id: 'dk' + i, t: 465, task: x, who: 'とと', rel: null, parent: 'dp1' });
      });
    }
    var db = demoDB;
    return new Promise(function (res) {
      setTimeout(function () {
        var a = p.action;
        if (a === 'boot') return res({ ok: true, data: JSON.parse(JSON.stringify(db)) });
        if (a === 'plansMore') { var f0 = parseYmd(p.from), xd = function (i) { return ymd(new Date(f0.getFullYear(), f0.getMonth(), f0.getDate() + i)); };
          return res({ ok: true, from: p.from, to: xd(27), last: false, plans: [{ date: xd(2), time: '10:00', what: '見本：その先の予定', who: 'まま' }, { date: xd(5), time: '', what: '見本：帰省', who: '家族', key: 'home' + p.from, from: xd(5), to: xd(7) }, { date: xd(6), time: '', what: '見本：帰省', who: '家族', key: 'home' + p.from, from: xd(5), to: xd(7) }, { date: xd(7), time: '', what: '見本：帰省', who: '家族', key: 'home' + p.from, from: xd(5), to: xd(7) }] }); }
        if (a === 'research') { if (db.me.who !== 'とと') return res({ ok: false, code: 'not_allowed' });   /* 見本（架空の中身）。人2には返さない */
          var rd = function (n) { var x = new Date(); x.setDate(x.getDate() - n); return ymd(x); };
          return res({ ok: true, research: { items: [
            { id: 'rdemo1', date: rd(0), kind: '調べもの', theme: '1 健康', title: '見本：朝の散歩を続けるコツ', body: '見本の要点です。\n時刻を決めると続きやすい、という話。', act: '見本：明日の朝の時刻を決める（AI案）', url: 'https://example.com/research1', from: '夜の調べもの' },
            { id: 'rdemo2', date: rd(1), kind: 'ニュース', theme: '4 仕事', title: '見本：仕事に使えそうなニュース', body: '見本の要点です。', act: '見本：来週の打ち合わせで試す', url: '', from: '見本通信' },
            { id: 'rdemo3', date: rd(1), kind: '調べもの', theme: '7 自由時間', title: '見本：アクションだけの短いメモ', body: '', act: '見本：候補を1つ選ぶ', url: '', from: '' },
            { id: 'rdemo4', date: rd(0), kind: 'ニュース', theme: '1 健康', title: '見本：テーマの情報（アクションなし）', body: '見本の要点です。読むだけの情報。', act: '', url: 'https://example.com/research4', from: '見本通信' },
            { id: 'rdemo5', date: rd(2), kind: 'ニュース', theme: '4 仕事', title: '見本：もう1つのテーマの情報', body: '', act: '', url: '', from: '' },
            { id: 'rdemo6', date: rd(12), kind: '調べもの', theme: '4 仕事', title: '見本：12日前の調べもの', body: '見本の要点です。', act: '', url: '', from: '夜の調べもの' },
            { id: 'rdemoask1aaa', date: rd(0), kind: '判断', theme: '1 健康', title: '見本：直す——夜の片づけの時刻を決める', detail: '## 推奨（AI案）と理由\n見本：やる。15分で済み、寝る時刻が平均20分早まる見込みです（推測）。\n## 何の話か\n見本：夜の片づけが毎晩ずれ込み、寝る時刻が遅くなっている話です。\n## なぜ今決めるか\n見本：来週から朝が早くなるため、今週のうちに夜の流れを決めたいからです。\n## 「やる」を押すと\n- 見本：毎晩21時に片づけの担当が「今日の流れ」に入ります\n## 「やらない」を押すと\n- 見本：今のまま。来週もう一度考えます\n## 出典\nhttps://example.com/', body: 'なぜ今か：見本の理由です。\n事実と推測を分けて書く欄。', act: '見本：明日の朝、時刻を1つ決める（AI案）', url: '', from: '統括レビュー' },
            { id: 'rdemoask2bbb', date: rd(0), kind: '判断', theme: '7 自由時間', title: '見本：広げる——近場の公園を1つ試す', body: '', act: '見本：週末の候補を1つ選ぶ（AI案）', url: '', from: '統括レビュー' },
            { id: 'rdemoask3ccc', date: rd(1), kind: '判断', theme: '2 お金', title: '見本：返事済みの判断', body: '', act: '', url: '', from: '統括レビュー' }
          ], answers: { rdemoask3ccc: { a: '保留', note: '見本：来週もう一度', at: rd(0) + ' 08:10' } } } }); }
        if (a === 'goals') { if (db.me.who !== 'とと') return res({ ok: false, code: 'not_allowed' });   /* 見本（架空）。人2には返さない */
          var gw = function (n) { var d0 = new Date(); d0.setDate(d0.getDate() - ((d0.getDay() + 6) % 7) - 7 * n); return ymd(d0); };
          return res({ ok: true, goals: { wishes: (function () { var t = new Date(), y = t.getMonth() === 11 ? t.getFullYear() + 1 : t.getFullYear(); return [{ id: 'wd1', year: y, month: 1, what: '見本：初詣に行く', cat: '家族', memo: '', done: true, order: 1 }, { id: 'wd2', year: y, month: 1, what: '見本：今年の写真の置き場を作る', cat: '家', memo: '', done: false, order: 2 }, { id: 'wd3', year: y, month: 10, what: '見本：家族でハイキング', cat: 'お出かけ', memo: '見本：涼しくなる', done: false, order: 3 }]; })(), items: [{ id: 'gdemo0', kind: '大目標', what: '見本：毎日を気持ちよく過ごす', due: '', state: '進行中', next: '', order: 0 },
            { id: 'gdemo1', kind: '小目標', what: '見本：本を月に2冊読む', due: '来月中', state: '進行中', next: '見本：読む本を先に決める', order: 1 },
            { id: 'gdemo2', kind: '小目標', what: '見本：週末に1回体を動かす', due: '3月末', state: '', next: '', order: 2 }],
            checks: [{ week: gw(3), fun: 3, push: 'はい', rest: 'いいえ', note: '' }, { week: gw(2), fun: 4, push: 'はい', rest: 'はい', note: '' }, { week: gw(1), fun: 2, push: 'いいえ', rest: 'いいえ', note: '見本の一言' }] } }); }
        if (a === 'health') { if (db.me.who !== 'とと') return res({ ok: false, code: 'not_allowed' });   /* 見本（架空の数字）。人2には返さない */
          var hdays = [9120, 7450, 8300, 10010, 5600, 8050, 6240].map(function (n, i) { var hd = new Date(); hd.setDate(hd.getDate() - (6 - i)); return { date: ymd(hd), steps: n, walk: [1, 0, 1, 1, 0, 1, 1][i] === 1 }; });
          /* 長い期間の見本（架空。決まった式で作るので毎回同じ）：400日、曜日で差をつけ、散歩した日は多め */
          var hh0 = [];
          for (var hj = 399; hj >= 7; hj--) { var hd0 = new Date(); hd0.setDate(hd0.getDate() - hj); var hw = (hj * 7 + 3) % 10 < 6 ? 1 : 0, hs0 = 5200 + ((hj * 37) % 23) * 120 + [600, -400, 300, -1500, 200, 1800, 900][hd0.getDay()] + (hw ? 2400 : 0) + Math.round(900 * Math.sin(hj / 40)); hh0.push([ymd(hd0), hj % 53 === 0 ? null : hs0, hw]); }
          hdays.forEach(function (x) { hh0.push([x.date, x.steps, x.walk ? 1 : 0]); });
          return res({ ok: true, health: { days: hdays, stepGoal: 8000, walkGoal: 5, stepDays: 4, walks: 5, updated: ymd(new Date()) + ' 22:10', hist: hh0 } }); }
        if (a === 'photos') return res({ ok: true, photos: [] });
        if (a === 'photosBatch') return res({ ok: true, photos: {} });
        if (a === 'swapDuty') db.duties.forEach(function (x) { if (x.id !== p.id) return; if (p.take) { if (!x.orig) x.orig = x.who; x.who = 'とと'; if (x.orig === 'とと') x.orig = ''; } else if (x.orig) { x.who = x.orig; x.orig = ''; } });
        if (a === 'answerSwap') db.notes.forEach(function (x) { if (x.id !== p.id) return; x.answer = p.ok ? 'ok' : 'ng'; x.read = true; if (!p.ok) return;
          if (x.askDate === db.today) db.duties.forEach(function (y) { if (y.id === x.taskId) { if (!y.orig) y.orig = y.who; y.who = 'とと'; } });
          else { var row = (db.dutiesAll || []).filter(function (y) { return y.id === x.taskId; })[0]; (db.swapsAhead = db.swapsAhead || []).push({ date: x.askDate, id: x.taskId, who: 'とと', orig: row ? row.who : x.from }); } });
        if (a === 'cancelSwap') { db.notes.unshift({ id: uid('n'), createdAt: Date.now(), from: 'とと', to: 'まま', taskId: p.id, task: '', text: '（見本）自分でやることにしました。代わらなくて大丈夫です', read: false }); db.swapsAhead = (db.swapsAhead || []).filter(function (x) { return !(x.id === p.id && x.date === p.date); }); if (p.date === db.today) db.duties.forEach(function (y) { if (y.id === p.id && y.orig) { y.who = y.orig; y.orig = ''; } }); }
        if (a === 'setDepart') { var dm0 = minOf(p.time); db.ui.depart = dm0; db.dutiesAll.concat(db.duties).forEach(function (x) { if (x.rel != null) x.t = dm0 - x.rel; }); }
        if (a === 'setDone') { if (p.done) db.done[p.taskId] = true; else delete db.done[p.taskId]; }
        if (a === 'setDoneMany') (p.ids || []).forEach(function (id) { if (p.done) db.done[id] = true; else delete db.done[id]; });
        if (a === 'setShop') { if (p.checked) db.checked[p.itemId] = true; else delete db.checked[p.itemId];
          if (p.checked) { var bn = ''; db.shop.groups.forEach(function (g) { g.items.forEach(function (x) { if (x[0] === p.itemId) bn = x[1]; }); }); (db.stock || []).forEach(function (k) { if (k.name === bn && k.state !== 'ある') { k.state = 'ある'; k.at = ymd(new Date()); k.by = 'とと'; } }); } }
        if (a === 'setStock' || a === 'saveStock') {   /* 見本：「ない」にしたら買い物リストへ（まだ買っていない同じ品名が無ければ） */
          var kx = a === 'setStock' ? (db.stock || []).filter(function (k) { return k.id === p.id; })[0] : (db.stock || []).filter(function (k) { return k.id === p.item.id; })[0], was = kx ? kx.state : '';
          if (a === 'saveStock') { if (!kx) { kx = { id: p.item.id, state: p.item.state || 'ある' }; db.stock.push(kx); } kx.name = p.item.name; kx.cat = p.item.cat || ''; kx.note = p.item.note || ''; if (p.item.state) kx.state = p.item.state; }
          else if (kx) kx.state = p.state;
          if (kx) { kx.at = ymd(new Date()); kx.by = 'とと'; }
          if (kx && kx.state === 'ない' && was !== 'ない') {
            var have0 = false; db.shop.groups.forEach(function (g) { g.items.forEach(function (x) { if (x[1] === kx.name && !db.checked[x[0]]) have0 = true; }); });
            if (!have0) { var g0 = db.shop.groups[0] || (db.shop.groups[0] = { label: 'お店で買う', items: [] }); g0.items.push(['sk' + Date.now().toString(36), kx.name, '']); return res({ ok: true, added: [kx.name] }); }
          }
          return res({ ok: true, added: [] });
        }
        if (a === 'deleteStock') db.stock = (db.stock || []).filter(function (k) { return k.id !== p.id; });
        if (a === 'saveChore') { var cx = (db.chores || []).filter(function (c) { return c.id === p.item.id; })[0]; if (!cx) { cx = { id: p.item.id, last: '', lastBy: '' }; db.chores.push(cx); } cx.task = p.item.task; cx.everyLabel = p.item.every; cx.every = demoEvery(p.item.every); cx.who = p.item.who || ''; cx.note = p.item.note || ''; demoChoreDue(cx); }
        if (a === 'doneChore') (db.chores || []).forEach(function (c) { if (c.id === p.id) { c.last = ymd(new Date()); c.lastBy = 'とと'; demoChoreDue(c); } });
        if (a === 'deleteChore') db.chores = (db.chores || []).filter(function (c) { return c.id !== p.id; });
        if (a === 'addNote') db.notes.unshift(p.note);
        if (a === 'pinNews') { /* 画面側で入れ替え済み */ }
        if (a === 'updateNote') db.notes.forEach(function (x) { if (x.id === p.id) x.text = p.text; });
        if (a === 'deleteNote') db.notes = db.notes.filter(function (x) { return x.id !== p.id; });
        if (a === 'ackNote') db.notes.forEach(function (x) { if (x.id === p.id) x.read = p.read; });
        if (a === 'addDiary') db.diary.push(p.entry);
        if (a === 'editReply') db.replies.forEach(function (x) { if (x.id === p.id) x.text = p.text; });
        if (a === 'updateDiary') db.diary.forEach(function (x) { if (x.id === p.id) x.text = p.text; });
        if (a === 'deleteDiary') db.diary = db.diary.filter(function (x) { return x.id !== p.id; });
        if (a === 'saveMenu') { db.menu = db.menu.filter(function (x) { return x.date !== p.menu.date; }).concat([{ date: p.menu.date, dish: p.menu.dish, servings: p.menu.servings, hotcook: p.menu.hotcook, note: p.menu.note, ingredients: p.menu.ingredients.map(function (x) { return [x.name, x.qty]; }), how: p.menu.how, photo: '' }]); }
        if (a === 'deleteMenu') db.menu = db.menu.filter(function (x) { return x.date !== p.date; });
        if (a === 'addShopMany') (p.items || []).forEach(function (x) {
          var g = db.shop.groups.filter(function (y) { return y.label === x.cat; })[0];
          if (!g) { g = { label: x.cat, items: [] }; db.shop.groups.push(g); }
          g.items.push([x.id, x.name, x.qty]);
        });
        if (a === 'addReply') db.replies.push({ id: p.reply.id, target: p.reply.target, who: 'とと', at: Date.now(), text: p.reply.text, parent: p.reply.parent || '' });
        if (a === 'addPhoto') { db.uploaded = (db.uploaded || 0) + 1; }
        if (a === 'addAttachment') { res({ ok: true, id: 'demo_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6) }); return; }
        if (a === 'deleteReply') db.replies = db.replies.filter(function (x) { return x.id !== p.id; });
        res({ ok: true });
      }, 250);
    });
  }

  /* ---------------- 起動 ---------------- */
  function start() {
    var tpl = document.getElementById('tpl');
    root = document.getElementById('app');
    root.innerHTML = '';
    compiled = compileKids(tpl.content);
    root.__slots = compiled.map(function () { return []; });
    comp = new App();
    render();
    comp.componentDidMount();
    if ('serviceWorker' in navigator && !DEMO && location.protocol === 'https:') {
      /* 新しい版に切り替わったら、1回だけ読み直して新しい画面にする */
      var hadCtrl = !!navigator.serviceWorker.controller, reloaded = false;
      navigator.serviceWorker.addEventListener('controllerchange', function () {
        if (!hadCtrl || reloaded) return;
        var go = function () { reloaded = true; comp.reloading = true; location.reload(); };
        var s = comp.state, busy = comp.pending > 0 || s.editor || s.noteOpen || s.notesOpen || s.fbOpen || s.museOpen || s.replyDraft || s.accountOpen || s.flowEdit || s.shopEdit || s.topicEdit || s.noteDraft || s.draft || s.fbDraft || s.shopDraft;
        /* 使っている最中（入力中・編集中・ホーム以外のタブ）は読み直さず、次にアプリに戻った時に読み直す */
        if (busy || (s.nav && s.nav !== '今日')) { document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible' && !reloaded) go(); }); return; }
        go();
      });
      navigator.serviceWorker.register('sw.js').catch(function () {});
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
