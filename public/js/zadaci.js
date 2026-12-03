/* CUP Zadaci: pojednostavljena stranica zadataka.
 * Čita /api/zadaci/overview, a sve akcije šalje na postojeći /api/task API,
 * pa se promjene vide i u punom CUP sučelju. */
(function () {
  'use strict';

  var BOOT = window.ZADACI || {};
  var ME = BOOT.me || {};
  var DAY = 864e5;
  var COL_LIMIT = 25;

  var data = { mine: [], sent: [], team: [], employees: [] };
  var state = {
    scope: load('scope', 'mine'),
    view: load('view', 'board'),
    filter: null,
    q: '',
    prio: 'medium',
    open: null,
    detail: null,
    mode: null,          // 'reject' | 'reassign' u detaljima
    expanded: {},
    loaded: false
  };
  var recipient = null;

  // ---------- pomoćne ----------
  function $(s, r) { return (r || document).querySelector(s); }
  function $$(s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function load(k, d) { try { return localStorage.getItem('zadaci.' + k) || d; } catch (e) { return d; } }
  function save(k, v) { try { localStorage.setItem('zadaci.' + k, v); } catch (e) {} }

  // ---------- prijava prema API-ju ----------
  // Prvo Passport cookie (laravel_token). Kod dijela korisnika on ne prolazi (401), pa tada
  // uzmemo osobni token preko /token (web sesija), kao Nuxt CUP, i šaljemo ga kao Bearer.
  // Stranica se NIKAD ne osvježava sama u krug: najviše jedan pokušaj s novim tokenom.
  var TOKEN_KEY = 'zadaci.token.' + (ME.id || '');
  var bearer = (function () { try { return localStorage.getItem(TOKEN_KEY) || ''; } catch (e) { return ''; } })();
  var tokenPromise = null;
  var authDead = false;

  function fetchToken() {
    if (!tokenPromise) {
      tokenPromise = fetch('/token', { credentials: 'same-origin', headers: { 'Accept': 'application/json', 'X-Requested-With': 'XMLHttpRequest' } })
        .then(function (r) {
          // web sesija je istekla: /token preusmjerava na prijavu
          if (r.redirected && /\/login/.test(r.url) || r.status === 401) { authDead = true; location.href = '/login'; throw new Error('Sesija je istekla.'); }
          if (!r.ok) throw new Error('prijava za API nije uspjela (' + r.status + ')');
          return r.json();
        })
        .then(function (d) {
          var t = d && d.access_data && d.access_data.accessToken;
          if (!t) throw new Error('prijava za API nije uspjela');
          bearer = t;
          try { localStorage.setItem(TOKEN_KEY, t); } catch (e) {}
          return t;
        })
        .then(function (t) { tokenPromise = null; return t; }, function (e) { tokenPromise = null; throw e; });
    }
    return tokenPromise;
  }

  function request(url, opts, retried) {
    if (authDead) return Promise.reject(new Error('Sesija je istekla.'));
    var headers = { 'Accept': 'application/json', 'X-Requested-With': 'XMLHttpRequest', 'X-CSRF-TOKEN': BOOT.csrfToken };
    Object.keys(opts.headers || {}).forEach(function (k) { headers[k] = opts.headers[k]; });
    if (bearer) headers['Authorization'] = 'Bearer ' + bearer;
    return fetch(url, { method: opts.method || 'GET', credentials: 'same-origin', headers: headers, body: opts.body }).then(function (r) {
      if (r.status === 401 && !retried) {
        if (bearer) { bearer = ''; try { localStorage.removeItem(TOKEN_KEY); } catch (e) {} }
        return fetchToken().then(function () { return request(url, opts, true); });
      }
      if (r.status === 401) { authDead = true; throw new Error('Nemaš pristup podacima. Odjavi se i ponovno prijavi u CUP.'); }
      if (r.status === 419) { authDead = true; throw new Error('Sesija je istekla. Osvježi stranicu.'); }
      return r;
    });
  }

  function api(method, url, body) {
    var opts = { method: method, headers: {} };
    if (body !== undefined) {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    return request(url, opts).then(function (r) {
      if (!r.ok) throw new Error('Greška ' + r.status);
      return r.text().then(function (t) { try { return t ? JSON.parse(t) : {}; } catch (e) { return {}; } });
    });
  }

  // Isti upload kao u punom CUP-u (UploadModal.vue): disk "proposition", mapa po zadatku (task.files.path).
  function uploadFile(file, dir) {
    var fd = new FormData();
    fd.append('title', file.name);
    fd.append('file', file);
    fd.append('disk', 'proposition');
    fd.append('dir', dir || 'tasks');
    return request('/api/file', { method: 'POST', body: fd }).then(function (r) {
      // prevelika datoteka: nginx vraća 413, a PHP je odbaci pa Laravel vrati 400 "Upload file not found"
      if (r.status === 413 || r.status === 400) throw new Error('datoteka je prevelika');
      if (!r.ok) throw new Error('greška ' + r.status);
      return r.json();
    }).then(function (d) {
      if (!d || !d.data || !d.data.id) throw new Error('poslužitelj nije spremio datoteku');
      return d.data;
    });
  }

  function today() { var d = new Date(); d.setHours(0, 0, 0, 0); return d; }
  function parseDay(s) { if (!s) return null; var p = s.slice(0, 10).split('-'); return new Date(+p[0], +p[1] - 1, +p[2]); }
  function daysLeft(t) { var d = parseDay(t.deadline); return d ? Math.round((d - today()) / DAY) : null; }
  function isOpen(t) { return t.status === 'new' || t.status === 'accepted'; }
  function isLate(t) { var n = daysLeft(t); return isOpen(t) && n !== null && n < 0; }
  function isSoon(t) { var n = daysLeft(t); return isOpen(t) && n !== null && n >= 0 && n <= 3; }
  function fmtDay(d) { return d.getDate() + '. ' + (d.getMonth() + 1) + '.'; }
  function fmtDateTime(s) {
    var d = new Date(String(s).replace(' ', 'T'));
    if (isNaN(d)) return '';
    var diff = Math.round((today() - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / DAY);
    var hm = d.getHours() + ':' + String(d.getMinutes()).padStart(2, '0');
    if (diff === 0) return 'danas ' + hm;
    if (diff === 1) return 'jučer ' + hm;
    return fmtDay(d) + (d.getFullYear() !== new Date().getFullYear() ? d.getFullYear() + '.' : '') + ' ' + hm;
  }
  function firstName(p) { return p ? String(p.name).split(' ')[0] : ''; }
  function initials(p) { return p ? String(p.name).split(' ').filter(Boolean).slice(0, 2).map(function (x) { return x[0]; }).join('').toUpperCase() : '?'; }
  function hue(id) { return (Number(id) * 47) % 360; }

  function av(p, cls) {
    if (!p) return '';
    // gravatar bez slike vraća 404 umjesto sive siluete, pa ostanu inicijali
    var src = p.image && p.image.indexOf('avatar-6.jpg') === -1 ? String(p.image).replace('d=mm', 'd=404') : '';
    var img = src ? '<img src="' + esc(src) + '" alt="" loading="lazy" onerror="this.remove()">' : '';
    return '<i class="av ' + (cls || '') + '" style="background:hsl(' + hue(p.id) + ' 45% 42%)" title="' + esc(p.name) + '">' + esc(initials(p)) + img + '</i>';
  }
  // inicijali ostaju ispod slike; kad se slika ne učita, vide se inicijali
  var PRIO = { high: ['Hitno', 'var(--high)', 0], medium: ['Normalno', 'var(--mid)', 1], low: ['Nisko', 'var(--low)', 2] };
  function prio(t) { return PRIO[t.priority] || PRIO.low; }
  var STATUS = { 'new': ['Novo', 'st-new'], accepted: ['U radu', 'due'], completed: ['Završeno', 'st-done'], rejected: ['Odbijeno', 'st-rej'] };
  function statusPill(t) { var s = STATUS[t.status] || [t.status, 'due']; return '<span class="pill ' + s[1] + '">' + s[0] + '</span>'; }
  // Tipovi 3 i 5 (odobrenja troška / prijedloga) imaju posljedice izvan zadatka, pa se rješavaju u punom CUP-u.
  function isSpecial(t) { return t.type === 3 || t.type === 5; }
  function typePill(t) { return t.type !== 2 && t.type_title ? '<span class="pill type">' + esc(trType(t.type_title)) + '</span>' : ''; }
  function trType(s) {
    return { 'Proposition task': 'Prijedlog', 'Approval Request': 'Odobrenje troška', 'Proposition Approval': 'Odobrenje prijedloga', 'Task order': 'Redoslijed' }[s] || s;
  }

  function dueHtml(t) {
    var n = daysLeft(t);
    if (n === null) return '';
    if (!isOpen(t)) return '<span class="pill due">' + fmtDay(parseDay(t.deadline)) + '</span>';
    if (n < 0) return '<span class="pill due late">kasni ' + (-n) + ' d</span>';
    if (n === 0) return '<span class="pill due soon">danas</span>';
    if (n === 1) return '<span class="pill due soon">sutra</span>';
    return '<span class="pill due ' + (n <= 3 ? 'soon' : '') + '">' + (n <= 7 ? 'za ' + n + ' d' : fmtDay(parseDay(t.deadline))) + '</span>';
  }

  var ICON_MSG = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M2.5 3.5h11v7h-6l-3 2.5v-2.5h-2z"/></svg>';
  var ICON_FILE = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M10.5 5.5l-4.5 4.5a1.4 1.4 0 0 0 2 2l5-5a2.8 2.8 0 0 0-4-4l-5 5a4.2 4.2 0 0 0 6 6l4-4"/></svg>';

  function toast(msg, bad) {
    var e = $('#toast');
    e.textContent = msg; e.className = 'toast' + (bad ? ' bad' : ''); e.hidden = false;
    clearTimeout(toast.t); toast.t = setTimeout(function () { e.hidden = true; }, bad ? 4000 : 2400);
  }

  // ---------- podaci ----------
  function allTasks() {
    var seen = {}, out = [];
    ['mine', 'sent', 'team'].forEach(function (k) { data[k].forEach(function (t) { if (!seen[t.id]) { seen[t.id] = 1; out.push(t); } }); });
    return out;
  }
  function findTask(id) { return allTasks().filter(function (t) { return t.id === id; })[0]; }

  function refresh() {
    return api('GET', '/api/zadaci/overview').then(function (d) {
      data = d; ME = d.me || ME; state.loaded = true;
      render();
    }).catch(function (e) {
      if (!state.loaded) $('#out').innerHTML = '<div class="err">Zadatke nije moguće učitati. ' + esc(e.message) + '</div>';
      else toast('Osvježavanje nije uspjelo: ' + e.message, true);
    });
  }

  var FILTERS = {
    waiting: { t: 'čeka moju potvrdu', scope: 'mine', test: function (t) { return t.assignee && t.assignee.id === ME.id && t.status === 'new'; } },
    late: { t: 'kasni', test: isLate },
    soon: { t: 'rok u 3 dana', test: isSoon },
    others: { t: 'čekam druge', scope: 'sent', test: function (t) { return t.assigner && t.assigner.id === ME.id && t.assignee && t.assignee.id !== ME.id && isOpen(t); } }
  };

  function visible() {
    var q = state.q.trim().toLowerCase();
    return data[state.scope].filter(function (t) {
      if (state.filter && !FILTERS[state.filter].test(t)) return false;
      if (!q) return true;
      return ((t.name || '') + ' ' + (t.assigner ? t.assigner.name : '') + ' ' + (t.assignee ? t.assignee.name : '') + ' #' + t.id).toLowerCase().indexOf(q) !== -1;
    }).sort(function (a, b) {
      return (isLate(b) - isLate(a)) || (prio(a)[2] - prio(b)[2]) ||
        ((parseDay(a.deadline) || 9e15) - (parseDay(b.deadline) || 9e15)) || (b.id - a.id);
    });
  }

  // ---------- prikaz ----------
  function renderSummary() {
    var mineSent = data.mine.concat(data.sent);
    var c = {
      waiting: data.mine.filter(FILTERS.waiting.test).length,
      late: mineSent.filter(isLate).length,
      soon: mineSent.filter(isSoon).length,
      others: data.sent.filter(FILTERS.others.test).length
    };
    var lab = { waiting: 'Čeka moju potvrdu', late: 'Kasni (moji i poslani)', soon: 'Rok u sljedeća 3 dana', others: 'Čekam druge' };
    $('#summary').innerHTML = Object.keys(c).map(function (k) {
      return '<button class="stat ' + (k === 'late' && c[k] ? 'warn' : '') + '" data-f="' + k + '" aria-pressed="' + (state.filter === k) + '"><span class="n">' + c[k] + '</span><span class="t">' + lab[k] + '</span></button>';
    }).join('');
    $$('#scope button').forEach(function (b) {
      b.querySelector('.c').textContent = data[b.dataset.s].filter(isOpen).length;
      b.setAttribute('aria-pressed', b.dataset.s === state.scope);
      if (b.dataset.s === 'team') b.hidden = !ME.department_id;
    });
    $$('#view button').forEach(function (b) { b.setAttribute('aria-pressed', b.dataset.v === state.view); });
    $('#fnote').innerHTML = state.filter ? 'Filtar: ' + FILTERS[state.filter].t + '<button id="clr">Ukloni</button>' : '';
  }

  function cardHtml(t) {
    var mineScope = state.scope === 'mine', sentScope = state.scope === 'sent';
    var other = sentScope ? t.assignee : t.assigner;
    var who = state.scope === 'team'
      ? av(t.assigner, 'sm') + '→' + av(t.assignee, 'sm') + '<span>' + esc(firstName(t.assignee)) + '</span>'
      : av(other, 'sm') + '<span>' + (sentScope ? 'za ' : 'od ') + esc(other && other.id === ME.id ? 'mene' : firstName(other)) + '</span>';
    var canQuick = t.assignee && t.assignee.id === ME.id && t.status === 'new' && !isSpecial(t);
    var acts = canQuick ? '<div class="acts"><button class="y" data-a="accept" data-id="' + t.id + '">Prihvati</button><button class="x" data-a="reject-open" data-id="' + t.id + '">Odbij</button></div>' : '';
    // stupac već kaže novo/u radu; oznaka treba samo u stupcu gdje su završeni i odbijeni zajedno
    var st = t.status === 'rejected' || (!mineScope && t.status === 'completed') ? statusPill(t) : '';
    return '<div class="card" style="--pc:' + prio(t)[1] + '" role="button" tabindex="0" data-open="' + t.id + '">' +
      '<div class="ttl">' + esc(t.name || '(bez naziva)') + '</div>' +
      '<div class="meta">' + who + '<span class="sp"></span>' + (t.priority === 'high' && isOpen(t) ? '<span class="pill hot">Hitno</span>' : '') + typePill(t) +
      (t.messages ? '<span class="ic" title="Komentari">' + ICON_MSG + t.messages + '</span>' : '') +
      (t.files ? '<span class="ic" title="Privitci">' + ICON_FILE + t.files + '</span>' : '') +
      st + dueHtml(t) + '</div>' + acts + '</div>';
  }

  function columns() {
    var done = function (t) { return t.status === 'completed' || t.status === 'rejected'; };
    var neu = function (t) { return t.status === 'new'; };
    var acc = function (t) { return t.status === 'accepted'; };
    if (state.scope === 'mine') return [['new', 'Novo', 'Prihvati ili odbij', neu], ['acc', 'U radu', '', acc], ['done', 'Završeno', 'zadnjih 30 dana', done]];
    if (state.scope === 'sent') return [['new', 'Čeka prihvaćanje', '', neu], ['acc', 'U radu kod drugih', '', acc], ['done', 'Završeno ili odbijeno', 'zadnjih 30 dana', done]];
    return [['new', 'Novo', '', neu], ['acc', 'U radu', '', acc], ['done', 'Završeno', 'zadnjih 30 dana', done]];
  }

  function render() {
    if (!state.loaded) return;
    renderSummary();
    var v = visible();
    if (state.view === 'board') {
      $('#out').innerHTML = '<div class="board">' + columns().map(function (c) {
        var items = v.filter(c[3]);
        var key = state.scope + c[0];
        var shown = state.expanded[key] ? items : items.slice(0, COL_LIMIT);
        return '<div class="col"><h3>' + c[1] + '<span>' + items.length + '</span></h3>' +
          (c[2] ? '<div class="sub">' + c[2] + '</div>' : '') +
          (shown.map(cardHtml).join('') || '<div class="empty">Nema zadataka</div>') +
          (items.length > shown.length ? '<button class="more" data-more="' + key + '">Prikaži još ' + (items.length - shown.length) + '</button>' : '') +
          '</div>';
      }).join('') + '</div>';
    } else {
      $('#out').innerHTML = '<div class="list"><table><thead><tr><th>Zadatak</th><th>Od</th><th>Za</th><th>Status</th><th>Rok</th><th>#</th></tr></thead><tbody>' +
        (v.map(function (t) {
          return '<tr data-open="' + t.id + '" tabindex="0"><td class="name"><span class="pdot" style="background:' + prio(t)[1] + '"></span>' + esc(t.name) + ' ' + typePill(t) + '</td><td>' +
            esc(t.assigner ? t.assigner.name : '') + '</td><td>' + esc(t.assignee ? t.assignee.name : '') + '</td><td>' + statusPill(t) + '</td><td>' + dueHtml(t) + '</td><td style="color:var(--muted)">' + t.id + '</td></tr>';
        }).join('') || '<tr><td colspan="6" class="empty">Nema zadataka</td></tr>') + '</tbody></table></div>';
    }
    renderDrawer();
  }

  // ---------- detalji ----------
  function openTask(id) {
    state.open = id; state.detail = null; state.mode = null;
    if (location.hash !== '#z' + id) history.replaceState(null, '', '#z' + id);
    renderDrawer();
    loadDetail(id);
  }
  function closeTask() {
    state.open = null; state.detail = null; state.mode = null;
    history.replaceState(null, '', location.pathname + location.search);
    renderDrawer();
  }
  function loadDetail(id) {
    return api('GET', '/api/task/' + id).then(function (d) {
      if (state.open !== id) return;
      state.detail = d.task || null;
      if (!state.detail) { toast('Zadatak #' + id + ' ne postoji ili je obrisan.', true); closeTask(); return; }
      renderDrawer();
      var th = $('.d-body'); if (th) th.scrollTop = th.scrollHeight;
    }).catch(function (e) { toast('Zadatak nije moguće otvoriti: ' + e.message, true); });
  }

  function drawerActions(t) {
    var meAssignee = t.assignee && t.assignee.id === ME.id;
    var meAssigner = t.assigner && t.assigner.id === ME.id;
    if (isSpecial(t)) {
      return '<a class="btn" href="' + esc(t.link) + '">Otvori za odobrenje u CUP-u</a>';
    }
    var b = [];
    if (meAssignee && t.status === 'new') {
      b.push('<button class="btn ok" data-a="accept" data-id="' + t.id + '">Prihvati</button>');
      b.push('<button class="btn ghost" data-a="reject-open" data-id="' + t.id + '">Odbij</button>');
      b.push('<button class="btn ghost" data-a="reassign-open" data-id="' + t.id + '">Proslijedi…</button>');
    } else if (meAssignee && t.status === 'accepted') {
      b.push('<button class="btn ok" data-a="complete" data-id="' + t.id + '">Označi kao završeno</button>');
      b.push('<button class="btn ghost" data-a="reassign-open" data-id="' + t.id + '">Proslijedi…</button>');
    } else if (meAssigner && t.status === 'rejected') {
      b.push('<button class="btn" data-a="resend" data-id="' + t.id + '">Pošalji ponovno</button>');
      b.push('<button class="btn ghost" data-a="reassign-open" data-id="' + t.id + '">Dodijeli drugome…</button>');
    } else if (meAssigner && isOpen(t) && !meAssignee) {
      b.push('<button class="btn ghost" data-a="nudge" data-id="' + t.id + '">Podsjeti ' + esc(firstName(t.assignee)) + '</button>');
    }
    return b.join('');
  }

  function fileRow(f) {
    var title = f.title || ('Dokument ' + f.id);
    var ext = (title.split('.').pop() || '').slice(0, 4).toUpperCase();
    return '<a class="file" href="' + esc(f.link) + '" target="_blank" rel="noopener"><span class="ext">' + esc(ext) + '</span><span>' + esc(title) + '</span><span class="sz">' + esc(f.owner ? f.owner.name : '') + '</span></a>';
  }

  function renderDrawer() {
    var root = $('#drawer-root');
    if (!state.open) { root.innerHTML = ''; return; }
    var base = findTask(state.open) || {};
    var t = state.detail;
    // spoji detalje s podacima iz pregleda (osobe, link…)
    var x = {};
    Object.keys(base).forEach(function (k) { x[k] = base[k]; });
    if (t) {
      ['name', 'description', 'status', 'status_info', 'priority', 'type'].forEach(function (k) { if (t[k] !== undefined) x[k] = t[k]; });
      x.type = Number(t.type); x.deadline = t.deadline ? String(t.deadline).slice(0, 10) : null;
      x.assigner = x.assigner || t.assigner; x.assignee = x.assignee || t.assignee;
      x.link = x.link || ('/task/show/' + t.id);
      if (!x.assignee || x.assignee.id !== t.assignee_id) x.assignee = t.assignee;
    }
    x.id = state.open;

    var head = '<div class="d-head"><div class="row">' + (x.status ? statusPill(x) : '') + dueHtml(x) +
      (x.priority ? '<span class="pill type" style="color:' + prio(x)[1] + '">' + prio(x)[0] + '</span>' : '') + typePill(x) +
      '<span style="color:var(--muted);font-size:12px">#' + x.id + '</span><button class="x-btn" data-close aria-label="Zatvori">×</button></div>' +
      '<h2>' + esc(x.name || 'Učitavam…') + '</h2>' +
      (x.assigner ? '<div class="people">' + av(x.assigner) + '<strong>' + esc(x.assigner.name) + '</strong><span>→</span>' + av(x.assignee) + '<span><strong>' + esc(x.assignee ? x.assignee.name : '') + '</strong>' + (x.assignee && x.assignee.department ? ' · ' + esc(x.assignee.department) : '') + '</span></div>' : '') +
      '</div>';

    var body;
    if (!t) {
      body = '<div class="d-body"><div class="loading">Učitavam…</div></div>';
    } else {
      var files = [];
      if (t.files && t.files.initial) files = files.concat(t.files.initial);
      if (t.files && t.files['final']) files = files.concat(t.files['final']);
      var msgs = (t.thread && t.thread.messages ? t.thread.messages.slice() : []).sort(function (a, b) { return a.id - b.id; });
      var thread = ['<div class="sys">' + esc(t.assigner ? t.assigner.name : '') + ' je poslao/la zadatak · ' + fmtDateTime(t.created_at) + '</div>']
        .concat(msgs.map(function (m) {
          var mine = m.sender && m.sender.id === ME.id;
          return '<div class="msg ' + (mine ? 'mine' : '') + '">' + av(m.sender) + '<div class="bub"><div class="who">' + esc(m.sender ? m.sender.name : '') + ' · ' + fmtDateTime(m.created_at) + '</div>' + esc(m.message) + '</div></div>';
        }));
      if (t.status === 'rejected') thread.push('<div class="sys">Odbijeno' + (t.status_info ? ': „' + esc(t.status_info) + '”' : '') + '</div>');
      if (t.status === 'completed') thread.push('<div class="sys">Završeno · ' + fmtDateTime(t.updated_at) + '</div>');

      body = '<div class="d-body">' +
        (isSpecial(x) ? '<div class="note">Ovo je ' + esc(trType(x.type_title || '').toLowerCase() || 'posebna vrsta zadatka') + '. Odobravanje ili odbijanje mijenja i povezani dokument, pa se radi u punom CUP-u.</div>' : '') +
        '<div><div class="lbl">Opis</div><div class="desc">' + (t.description ? esc(t.description) : '<span style="color:var(--muted)">Bez opisa.</span>') + '</div>' +
        (t.related_link && t.related_id ? '<p><a href="' + esc(t.related_link) + '">Otvori povezani prijedlog</a></p>' : '') + '</div>' +
        '<div class="d-files"><div class="lbl">Privitci</div><div class="files">' + (files.map(fileRow).join('') || '<span style="color:var(--muted)">Nema privitaka.</span>') +
        (state.uploading ? '<div class="file up"><span class="ext">…</span><span>Šaljem ' + esc(state.uploading) + '</span></div>' : '') + '</div>' +
        '<p style="margin:8px 0 0;font-size:12.5px"><label class="linkish" for="d-file" tabindex="0">+ Dodaj privitak</label><input type="file" id="d-file" multiple hidden> <span class="drop-hint">ili povuci datoteke ovamo</span></p></div>' +
        '<div><div class="lbl">Razgovor</div><div class="thread">' + thread.join('') + '</div></div>' +
        '</div>';
    }

    var modeBox = '';
    if (t && state.mode === 'reject') {
      modeBox = '<form class="inline-box" id="reject-form"><label for="reject-reason" class="lbl" style="margin:0">Zašto odbijaš? (vidi pošiljatelj)</label><textarea id="reject-reason" rows="2" required></textarea>' +
        '<div class="d-acts"><button class="btn no" type="submit">Odbij zadatak</button><button class="btn ghost" type="button" data-a="mode-cancel">Odustani</button></div></form>';
    } else if (t && state.mode === 'reassign') {
      modeBox = '<div class="inline-box"><label for="re-who" class="lbl" style="margin:0">Proslijedi osobi</label><div class="picker" id="re-wrap"><input id="re-who" placeholder="Upiši ime…" autocomplete="off"><div class="pick-list" id="re-list" hidden></div></div>' +
        '<div class="d-acts"><button class="btn ghost" type="button" data-a="mode-cancel">Odustani</button></div></div>';
    }

    var foot = !t ? '' : '<div class="d-foot">' + modeBox +
      (t.thread ? '<form class="compose" id="compose"><textarea id="c-msg" rows="1" placeholder="Napiši komentar… (Enter šalje)" aria-label="Komentar"></textarea><button class="btn ghost" type="submit">Pošalji</button></form>' : '') +
      '<div class="d-acts">' + drawerActions(x) + '<span class="sp"></span><a href="' + esc(x.link) + '" style="font-size:12.5px">Puni prikaz</a></div></div>';

    var hadFocus = document.activeElement && document.activeElement.id;
    var draft = $('#c-msg') ? $('#c-msg').value : '';
    root.innerHTML = '<div class="scrim" data-close></div><aside class="drawer" role="dialog" aria-modal="true" aria-label="Zadatak ' + x.id + '">' + head + body + foot + '</aside>';
    if ($('#c-msg') && draft) $('#c-msg').value = draft;
    if (hadFocus && document.getElementById(hadFocus)) document.getElementById(hadFocus).focus();
    if (state.mode === 'reject' && $('#reject-reason')) $('#reject-reason').focus();
    if (state.mode === 'reassign' && $('#re-who')) {
      $('#re-who').focus();
      attachPicker($('#re-who'), $('#re-list'), function (p) { doReassign(x.id, p); }, x.assignee ? x.assignee.id : null);
    }
  }

  // ---------- akcije ----------
  function after(promise, okMsg, keepOpen) {
    return promise.then(function () {
      toast(okMsg);
      state.mode = null;
      return refresh().then(function () { if (state.open && keepOpen !== false) loadDetail(state.open); });
    }).catch(function (e) { toast('Nije uspjelo: ' + e.message, true); });
  }

  function act(a, id) {
    var t = findTask(id) || (state.detail && state.detail.id === id ? state.detail : null);
    if (a === 'accept') return after(api('POST', '/api/task/' + id + '/accept'), 'Zadatak prihvaćen');
    if (a === 'complete') return after(api('POST', '/api/task/' + id + '/complete'), 'Završeno. ' + (t && t.assigner ? t.assigner.name + ' je obaviješten/a.' : ''));
    if (a === 'resend') return after(api('POST', '/api/task/' + id + '/resend'), 'Zadatak ponovno poslan');
    if (a === 'nudge') {
      var thId = state.detail && state.detail.thread ? state.detail.thread.id : (t && t.thread_id);
      if (!thId) return toast('Ovaj zadatak nema razgovor.', true);
      return after(api('POST', '/api/thread/' + thId + '/message', { message: 'Podsjetnik: kako napreduje ovaj zadatak?' }), 'Podsjetnik poslan');
    }
    if (a === 'reject-open') { if (state.open !== id) openTask(id); state.mode = 'reject'; renderDrawer(); return; }
    if (a === 'reassign-open') { state.mode = 'reassign'; renderDrawer(); return; }
    if (a === 'mode-cancel') { state.mode = null; renderDrawer(); return; }
  }

  // privitak na postojeći zadatak: upload pa /api/task/{id}/file (kao TaskShow.vue)
  function addFilesToTask(list) {
    var id = state.open, t = state.detail;
    if (!id || !t || !list || !list.length) return;
    var dir = t.files && t.files.path ? t.files.path : 'tasks';
    var files = Array.prototype.slice.call(list), done = 0, failed = [];
    var next = function () {
      if (!files.length) {
        state.uploading = null;
        if (failed.length) toast('Nije poslano: ' + failed.join(', '), true);
        else toast(done === 1 ? 'Privitak dodan' : 'Dodano privitaka: ' + done);
        return refresh().then(function () { if (state.open === id) loadDetail(id); });
      }
      var f = files.shift();
      state.uploading = f.name; renderDrawer();
      return uploadFile(f, dir)
        .then(function (file) { return api('POST', '/api/task/' + id + '/file', { file: { id: file.id }, isFinal: false }); })
        .then(function () { done++; }, function (e) { failed.push(f.name + ' (' + e.message + ')'); })
        .then(next);
    };
    next();
  }

  function doReassign(id, p) {
    after(api('POST', '/api/task/' + id + '/reassign', { employees: [{ id: p.id }] }), 'Proslijeđeno: ' + p.name);
  }

  // ---------- odabir osobe ----------
  function recent() { try { return JSON.parse(localStorage.getItem('zadaci.recent') || '[]'); } catch (e) { return []; } }
  function pushRecent(id) { var r = recent().filter(function (x) { return x !== id; }); r.unshift(id); save('recent', JSON.stringify(r.slice(0, 6))); }
  function norm(s) { return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd'); }

  function attachPicker(input, list, onPick, excludeId) {
    var idx = 0, items = [];
    function build() {
      var q = norm(input.value.trim());
      var emps = data.employees.filter(function (e) { return e.id !== excludeId; });
      var html = '';
      items = [];
      if (!q) {
        var r = recent().map(function (id) { return emps.filter(function (e) { return e.id === id; })[0]; }).filter(Boolean);
        var self = emps.filter(function (e) { return e.id === ME.id; })[0];
        var dep = emps.filter(function (e) { return ME.department_id && e.department_id === ME.department_id && e.id !== ME.id && r.indexOf(e) === -1; });
        if (self) { html += '<div class="grp">Ja</div>'; html += row(self, 'Sebi'); }
        if (r.length) { html += '<div class="grp">Nedavno</div>'; r.forEach(function (e) { if (e !== self) html += row(e); }); }
        if (dep.length) { html += '<div class="grp">Moj odjel</div>'; dep.slice(0, 15).forEach(function (e) { html += row(e); }); }
      } else {
        emps.filter(function (e) { return norm(e.name + ' ' + e.department).indexOf(q) !== -1; }).slice(0, 30).forEach(function (e) { html += row(e); });
      }
      list.innerHTML = html || '<div class="none">Nema takve osobe</div>';
      idx = 0; mark();
      list.hidden = false;
    }
    function row(e, label) {
      items.push(e);
      return '<button type="button" data-i="' + (items.length - 1) + '">' + av(e, 'sm') + '<span>' + esc(label || e.name) + '</span><small>' + esc(e.department) + '</small></button>';
    }
    function mark() { $$('button', list).forEach(function (b, i) { b.classList.toggle('on', i === idx); if (i === idx) b.scrollIntoView({ block: 'nearest' }); }); }
    function pick(i) { var e = items[i]; if (!e) return; list.hidden = true; onPick(e); }
    input.addEventListener('focus', build);
    input.addEventListener('input', build);
    input.addEventListener('keydown', function (ev) {
      if (list.hidden && (ev.key === 'ArrowDown')) { build(); return; }
      if (ev.key === 'ArrowDown') { idx = Math.min(items.length - 1, idx + 1); mark(); ev.preventDefault(); }
      else if (ev.key === 'ArrowUp') { idx = Math.max(0, idx - 1); mark(); ev.preventDefault(); }
      else if (ev.key === 'Enter' && !list.hidden && items.length) { ev.preventDefault(); pick(idx); }
      else if (ev.key === 'Escape') { list.hidden = true; ev.stopPropagation(); }
    });
    list.addEventListener('mousedown', function (ev) { var b = ev.target.closest('button[data-i]'); if (b) { ev.preventDefault(); pick(+b.dataset.i); } });
    input.addEventListener('blur', function () { setTimeout(function () { list.hidden = true; }, 120); });
  }

  // ---------- novi zadatak ----------
  function setRecipient(p) {
    recipient = p;
    $('#q-who').value = p ? (p.id === ME.id ? 'Sebi' : p.name) : '';
  }

  // privitci za novi zadatak: šalju se odmah, a zadatak ih dobiva kod slanja (files.initial)
  var quickFiles = [];
  var quickSeq = 0;
  function renderQuickFiles() {
    var box = $('#q-files');
    box.hidden = !quickFiles.length;
    box.innerHTML = quickFiles.map(function (f) {
      return '<span class="chip ' + f.state + '" title="' + esc(f.error || f.name) + '">' + ICON_FILE + '<span>' + esc(f.name) + '</span>' +
        (f.state === 'up' ? '<em>šaljem…</em>' : f.state === 'err' ? '<em>greška</em>' : '') +
        '<button type="button" data-rmfile="' + f.key + '" aria-label="Ukloni ' + esc(f.name) + '">×</button></span>';
    }).join('');
  }
  function addQuickFiles(list) {
    Array.prototype.forEach.call(list || [], function (file) {
      var f = { key: ++quickSeq, name: file.name, state: 'up', id: null };
      f.promise = uploadFile(file, 'tasks').then(function (d) { f.id = d.id; f.state = 'ok'; }, function (e) { f.state = 'err'; f.error = e.message; })
        .then(renderQuickFiles);
      quickFiles.push(f);
    });
    renderQuickFiles();
  }

  function submitQuick(ev) {
    ev.preventDefault();
    var name = $('#q-name').value.trim();
    if (!name) { $('#q-name').focus(); toast('Upiši što treba napraviti.', true); return; }
    if (!recipient || $('#q-who').value.trim() === '') { $('#q-who').focus(); toast('Odaberi kome šalješ zadatak.', true); return; }
    if (quickFiles.some(function (f) { return f.state === 'err'; })) { toast('Neki privitak nije poslan. Ukloni ga ili dodaj ponovno.', true); return; }
    var dl = $('#q-date').value; // YYYY-MM-DD
    var deadline = dl ? dl.slice(8, 10) + '. ' + dl.slice(5, 7) + '. ' + dl.slice(0, 4) + '.' : null;
    var btn = $('#q-send'); btn.disabled = true;
    var to = recipient;
    var pending = quickFiles.slice();
    Promise.all(pending.map(function (f) { return f.promise; })).then(function () {
      var bad = pending.filter(function (f) { return f.state !== 'ok'; });
      if (bad.length) throw new Error('privitak „' + bad[0].name + '” nije poslan');
      return api('POST', '/api/task', {
        name: name, type: 2, priority: state.prio, deadline: deadline,
        description: $('#q-desc').value.trim(),
        users: [{ id: to.id }],
        files: { initial: pending.map(function (f) { return { id: f.id }; }), 'final': [] }
      });
    }).then(function () {
      pushRecent(to.id);
      $('#q-name').value = ''; $('#q-desc').value = '';
      quickFiles = []; renderQuickFiles();
      toast(to.id === ME.id ? 'Zadatak dodan na tvoj popis' : 'Poslano: ' + to.name);
      state.scope = to.id === ME.id ? 'mine' : 'sent'; save('scope', state.scope); state.filter = null;
      return refresh();
    }).catch(function (e) { toast('Slanje nije uspjelo: ' + e.message, true); })
      .then(function () { btn.disabled = false; $('#q-name').focus(); });
  }

  // ---------- događaji ----------
  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-a]');
    if (b) { e.stopPropagation(); act(b.dataset.a, Number(b.dataset.id) || state.open); return; }
    if (e.target.closest('[data-close]')) { closeTask(); return; }
    var more = e.target.closest('[data-more]');
    if (more) { state.expanded[more.dataset.more] = true; render(); return; }
    var o = e.target.closest('[data-open]');
    if (o && !e.target.closest('a')) { openTask(Number(o.dataset.open)); return; }
    var s = e.target.closest('#scope button');
    if (s) { state.scope = s.dataset.s; save('scope', state.scope); if (state.filter && FILTERS[state.filter].scope && FILTERS[state.filter].scope !== state.scope) state.filter = null; render(); return; }
    var v = e.target.closest('#view button');
    if (v) { state.view = v.dataset.v; save('view', state.view); render(); return; }
    var f = e.target.closest('.stat');
    if (f) {
      var k = f.dataset.f;
      state.filter = state.filter === k ? null : k;
      if (state.filter && FILTERS[k].scope) state.scope = FILTERS[k].scope;
      if (state.filter === 'late' || state.filter === 'soon') state.view = state.view; // ostaje
      render(); return;
    }
    if (e.target.id === 'clr') { state.filter = null; render(); return; }
    if (e.target.id === 'q-more') { $('#q-desc').hidden = false; e.target.hidden = true; $('#q-desc').focus(); return; }
    var pr = e.target.closest('.prio button');
    if (pr) { state.prio = pr.dataset.p; $$('.prio button').forEach(function (x) { x.setAttribute('aria-pressed', x === pr); }); }
  });

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && state.open) {
      if (state.mode) { state.mode = null; renderDrawer(); } else closeTask();
      return;
    }
    if (e.key === 'Enter' && e.target.matches && e.target.matches('[data-open]')) { openTask(Number(e.target.dataset.open)); return; }
    if (e.key === 'Enter' && e.target.id === 'c-msg' && !e.shiftKey) { e.preventDefault(); $('#compose').requestSubmit ? $('#compose').requestSubmit() : $('#compose').dispatchEvent(new Event('submit', { cancelable: true, bubbles: true })); }
  });

  document.addEventListener('submit', function (e) {
    if (e.target.id === 'quick') return submitQuick(e);
    e.preventDefault();
    if (e.target.id === 'compose') {
      var input = $('#c-msg'); var msg = input.value.trim();
      if (!msg || !state.detail || !state.detail.thread) return;
      input.disabled = true;
      api('POST', '/api/thread/' + state.detail.thread.id + '/message', { message: msg })
        .then(function () { input.value = ''; return loadDetail(state.open); })
        .then(function () { refresh(); var i = $('#c-msg'); if (i) i.focus(); })
        .catch(function (err) { input.disabled = false; toast('Komentar nije poslan: ' + err.message, true); });
    }
    if (e.target.id === 'reject-form') {
      var reason = $('#reject-reason').value.trim();
      if (!reason) { toast('Upiši razlog.', true); return; }
      after(api('POST', '/api/task/' + state.open + '/reject', { reason: reason }), 'Zadatak odbijen. Pošiljatelj vidi razlog.');
    }
  });

  document.addEventListener('change', function (e) {
    if (e.target.id === 'q-file') { addQuickFiles(e.target.files); e.target.value = ''; }
    if (e.target.id === 'd-file') { addFilesToTask(e.target.files); e.target.value = ''; }
  });
  document.addEventListener('click', function (e) {
    var rm = e.target.closest('[data-rmfile]');
    if (rm) { var k = Number(rm.dataset.rmfile); quickFiles = quickFiles.filter(function (f) { return f.key !== k; }); renderQuickFiles(); }
  });
  // tipkovnica: Enter/razmak na "+ Dodaj privitak" otvara odabir datoteke
  document.addEventListener('keydown', function (e) {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches && e.target.matches('label[for]')) { e.preventDefault(); e.target.click(); }
  });
  // povlačenje datoteka: na formu za novi zadatak ili na otvoreni zadatak
  function dropTarget(e) {
    if (e.target.closest && e.target.closest('.drawer')) return state.detail ? 'drawer' : null;
    if (e.target.closest && e.target.closest('#quick')) return 'quick';
    return null;
  }
  function hasFiles(e) { return e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types || [], 'Files') !== -1; }
  document.addEventListener('dragover', function (e) {
    if (!hasFiles(e)) return;
    e.preventDefault();
    var t = dropTarget(e);
    e.dataTransfer.dropEffect = t ? 'copy' : 'none';
    $('#quick').classList.toggle('dropping', t === 'quick');
    var d = $('.drawer'); if (d) d.classList.toggle('dropping', t === 'drawer');
  });
  function clearDrop() { $('#quick').classList.remove('dropping'); var d = $('.drawer'); if (d) d.classList.remove('dropping'); }
  document.addEventListener('dragleave', function (e) { if (!e.relatedTarget) clearDrop(); });
  document.addEventListener('drop', function (e) {
    if (!hasFiles(e)) return;
    e.preventDefault();
    var t = dropTarget(e);
    clearDrop();
    if (t === 'quick') addQuickFiles(e.dataTransfer.files);
    if (t === 'drawer') addFilesToTask(e.dataTransfer.files);
  });

  $('#search').addEventListener('input', function (e) { state.q = e.target.value; render(); });
  $('#q-who').addEventListener('input', function () { recipient = null; });
  window.addEventListener('hashchange', function () {
    var m = location.hash.match(/^#z(\d+)$/);
    if (m && Number(m[1]) !== state.open) openTask(Number(m[1]));
  });

  // ---------- start ----------
  $('#me-name').textContent = ME.name || '';
  $('#me-av').innerHTML = av(ME);
  (function () { var d = new Date(Date.now() + 5 * DAY); $('#q-date').value = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); })();
  attachPicker($('#q-who'), $('#q-who-list'), setRecipient, null);

  refresh().then(function () {
    var r = recent()[0];
    var p = r && data.employees.filter(function (e) { return e.id === r; })[0];
    if (p && !recipient) setRecipient(p);
    var m = location.hash.match(/^#z(\d+)$/);
    if (m) openTask(Number(m[1]));
  });
  setInterval(function () { if (!document.hidden && !state.mode && !authDead) refresh(); }, 60000);
})();
