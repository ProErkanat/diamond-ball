/**
 * BallPass · Венский бал — scanner core: decides on the phone, no network wait.
 * Works in the browser (window.ScanCore) and in Node tests (module.exports).
 *
 * list:  token → {t, n, c, inv, s:'A'|'R', e:'HH:mm'|'', id}   (from the server)
 * local: token → 'HH:mm'   admits made on this phone; never forgotten, so a stale list can't undo them
 * queue: [{t, at}]         admits not yet confirmed by the server
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ScanCore = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const K = { LIST: 'vb.list', QUEUE: 'vb.queue', LOCAL: 'vb.local', AT: 'vb.at' };

  function normalizeScan(text) {
    return String(text == null ? '' : text).trim().toUpperCase().replace(/\s+/g, '');
  }

  function hhmm(d) {
    return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  }

  function createCore(storage, now) {
    now = now || (() => new Date());
    const read = (k, fallback) => {
      try { const v = JSON.parse(storage.getItem(k)); return v == null ? fallback : v; } catch (e) { return fallback; }
    };
    let list = read(K.LIST, {});
    let queue = read(K.QUEUE, []);
    let local = read(K.LOCAL, {});
    let at = read(K.AT, '');
    if (typeof list !== 'object' || Array.isArray(list)) list = {};
    if (!Array.isArray(queue)) queue = [];
    if (typeof local !== 'object' || Array.isArray(local)) local = {};

    function save() {
      try {
        storage.setItem(K.LIST, JSON.stringify(list));
        storage.setItem(K.QUEUE, JSON.stringify(queue));
        storage.setItem(K.LOCAL, JSON.stringify(local));
        storage.setItem(K.AT, JSON.stringify(at));
      } catch (e) { /* storage full or blocked: keep working in memory */ }
    }

    function entryTime(t) {
      const x = list[t];
      return (x && x.e) || local[t] || '';
    }

    return {
      setList(tickets, serverAt) {
        const next = {};
        (tickets || []).forEach(x => { if (x && x.t) next[normalizeScan(x.t)] = x; });
        list = next;
        at = serverAt || '';
        save();
      },

      /** The decision for one scanned text. 'ok' also records the admit and queues it for sync. */
      check(text) {
        const t = normalizeScan(text);
        const ticket = list[t];
        if (!ticket) return { kind: 'unknown' };
        if (ticket.s === 'R') return { kind: 'revoked', ticket };
        const e = entryTime(t);
        if (e) return { kind: 'used', ticket, time: e };
        const when = now();
        local[t] = hhmm(when);
        queue.push({ t, at: when.toISOString() });
        save();
        return { kind: 'ok', ticket };
      },

      pending() { return queue.slice(); },

      /** Server answers for synced admits. */
      ack(results) {
        (results || []).forEach(r => {
          if (!r || !r.t) return;
          queue = queue.filter(q => q.t !== r.t);
          if (r.r === 'already' && r.e) local[r.t] = r.e;
          if (r.r === 'ok' && r.e && list[r.t]) list[r.t].e = list[r.t].e || r.e;
          if (r.r === 'revoked' && list[r.t]) list[r.t].s = 'R';
        });
        save();
      },

      search(q) {
        const s = String(q == null ? '' : q).trim().toLowerCase();
        if (!s) return [];
        const up = s.toUpperCase();
        return Object.keys(list).map(k => list[k]).filter(x =>
          String(x.n || '').toLowerCase().split(/\s+/).some(w => w.indexOf(s) === 0) ||
          String(x.n || '').toLowerCase().indexOf(s) === 0 ||
          String(x.id || '').toUpperCase().indexOf(up) >= 0 ||
          String(x.t || '').indexOf(up) >= 0
        ).slice(0, 20).map(x => Object.assign({}, x, { e: entryTime(x.t) }));
      },

      stats() {
        let total = 0, inside = 0;
        Object.keys(list).forEach(k => { if (list[k].s === 'R') return; total++; if (entryTime(k)) inside++; });
        return { total, inside };
      },

      size() { return Object.keys(list).length; },
      listAt() { return at; },
    };
  }

  /**
   * The camera sees the same code many times a second while a guest holds it up.
   * Handle a code once; ignore it while it stays in view, and until it has been out of view for `gapMs`.
   */
  function createRepeatFilter(gapMs) {
    let last = '', seen = -Infinity;
    return {
      isRepeat(text, nowMs) {
        const t = normalizeScan(text);
        if (t === last && nowMs - seen < gapMs) { seen = nowMs; return true; }
        last = t; seen = nowMs;
        return false;
      },
    };
  }

  return { createCore, normalizeScan, createRepeatFilter };
}));
