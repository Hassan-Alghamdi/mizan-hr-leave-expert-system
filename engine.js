(function (root) {
  const DAY = 86400000;
  const EVAL_DATE = "2026-10-20";
  const dayNum = (s) => Math.round(Date.parse(s + "T00:00:00Z") / DAY);
  const dayStr = (n) => new Date(n * DAY).toISOString().slice(0, 10);

  function parseCSV(text) {
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    const rows = []; let row = [], f = "", q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) {
        if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; }
        else f += c;
      } else if (c === '"') q = true;
      else if (c === ",") { row.push(f); f = ""; }
      else if (c === "\n" || c === "\r") {
        if (c === "\r" && text[i + 1] === "\n") i++;
        row.push(f); f = ""; if (row.length > 1 || row[0] !== "") rows.push(row); row = [];
      } else f += c;
    }
    if (f !== "" || row.length) { row.push(f); rows.push(row); }
    const head = rows[0].map((h) => h.trim());
    return rows.slice(1).map((r) => { const o = {}; head.forEach((h, i) => (o[h] = r[i] === undefined ? "" : r[i])); return o; });
  }

  function median(a) {
    const s = a.slice().sort((x, y) => x - y), n = s.length;
    if (!n) return NaN;
    return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2;
  }

  const DEPT_MAP = { Operations: 1, Engineering: 2, Finance: 3, "Human Resources": 4, Procurement: 5 };

  function preprocess(raw, evalDate) {
    evalDate = evalDate || EVAL_DATE;
    const ev = dayNum(evalDate);
    const stats = { input: raw.length, duplicates: 0, imputedViolation: 0, imputedBalance: 0 };
    let rows = raw.map((r) => {
      const v = String(r.Active_Violation).trim().toUpperCase();
      return Object.assign({}, r, { Active_Violation: v === "TRUE" ? true : v === "FALSE" ? false : null });
    });
    const seen = new Set(), kept = [];
    for (const r of rows) {
      const k = r.Employee_ID + "|" + r.Request_Date + "|" + r.Leave_Start_Date;
      if (seen.has(k)) { stats.duplicates++; continue; }
      seen.add(k); kept.push(r);
    }
    rows = kept;
    const byDept = {};
    rows.forEach((r) => {
      const b = r.Leave_Balance === "" || r.Leave_Balance == null ? NaN : Number(r.Leave_Balance);
      r.Leave_Balance = b;
      if (!isNaN(b)) (byDept[r.Department] = byDept[r.Department] || []).push(b);
    });
    const med = {}; Object.keys(byDept).forEach((d) => (med[d] = median(byDept[d])));
    rows.forEach((r) => {
      if (r.Active_Violation === null) { r.Active_Violation = false; stats.imputedViolation++; }
      if (isNaN(r.Leave_Balance)) { r.Leave_Balance = med[r.Department]; stats.imputedBalance++; }
      r.Requested_Days = Number(r.Requested_Days);
      r.Department_Code = DEPT_MAP[r.Department];
      r.Is_Saudi = r.Contract_Type.startsWith("Saudi") ? 1 : 0;
      r.Is_Fulltime = r.Contract_Type.includes("Full-time") ? 1 : 0;
      r.Is_GOSI_Compliant = r.GOSI_Status === "Compliant" ? 1 : 0;
      r.Has_Violation = r.Active_Violation ? 1 : 0;
      r.Days_Until_Leave_raw = dayNum(r.Leave_Start_Date) - ev;
      r.Days_Until_Leave = Math.max(r.Days_Until_Leave_raw, 0);
      r.Processing_Delay = ev - dayNum(r.Request_Date);
    });
    stats.output = rows.length;
    return { rows, stats };
  }

  function matchingRules(r) {
    const m = [];
    if (r.Is_GOSI_Compliant === 0) m.push({ rule: "Rule 2", decision: "Flagged for Review", why: "GOSI status is not compliant" });
    if (r.Has_Violation === 1) m.push({ rule: "Rule 3", decision: "Flagged for Review", why: "active disciplinary violation" });
    if (r.Requested_Days > r.Leave_Balance) m.push({ rule: "Rule 4", decision: "Rejected", why: "requested days exceed the leave balance" });
    if (r.Requested_Days <= r.Leave_Balance && r.Is_GOSI_Compliant === 1 && r.Has_Violation === 0)
      m.push({ rule: "Rule 1", decision: "Approved (pending CSP)", why: "balance covers the request, GOSI compliant, no violation" });
    return m;
  }
  function expertDecision(r) {
    if (r.Is_GOSI_Compliant === 0) return ["Flagged for Review", "Rule 2"];
    if (r.Has_Violation === 1) return ["Flagged for Review", "Rule 3"];
    if (r.Requested_Days > r.Leave_Balance) return ["Rejected", "Rule 4"];
    return ["Approved (pending CSP)", "Rule 1"];
  }
  function runExpert(rows) {
    const counts = {}, rules = {};
    rows.forEach((r) => {
      const [d, ru] = expertDecision(r);
      r.Decision_ES = d; r.Rule_Fired = ru;
      counts[d] = (counts[d] || 0) + 1; rules[ru] = (rules[ru] || 0) + 1;
    });
    return { counts, rules };
  }

  function runCSP(rows, o) {
    const cap = Math.floor(o.staff * o.ratio + 1e-9);
    const lo = o.from, hi = o.to;
    let pool = rows.filter((r) => r.Decision_ES === "Approved (pending CSP)" && r.Department === o.dept &&
      r.Leave_Start_Date >= lo && r.Leave_Start_Date <= hi);
    pool = pool.map((r, i) => [r, i]).sort((a, b) => (a[0].Request_Date < b[0].Request_Date ? -1 : a[0].Request_Date > b[0].Request_Date ? 1 : a[1] - b[1])).map((x) => x[0]);
    const reqs = pool.slice(0, o.limit);
    const n = reqs.length;
    const DAYS = reqs.map((r) => { const s = dayNum(r.Leave_Start_Date), a = new Set(); for (let k = 0; k < r.Requested_Days; k++) a.add(s + k); return a; });
    const load = (assign) => { const c = new Map(); for (const [i, v] of assign) if (v === "Approved") for (const d of DAYS[i]) c.set(d, (c.get(d) || 0) + 1); return c; };
    const legal = (i, assign) => { const c = load(assign); let ok = true; for (const d of DAYS[i]) if ((c.get(d) || 0) + 1 > cap) { ok = false; break; } return ok ? ["Approved", "Denied"] : ["Denied"]; };
    const inter = (a, b) => { for (const x of a) if (b.has(x)) return true; return false; };
    const degree = (i, un) => un.reduce((s, j) => s + (j !== i && inter(DAYS[i], DAYS[j]) ? 1 : 0), 0);
    const fcfsLoad = new Map(), fcfs = DAYS.map((ds_) => { let ok = true; for (const d of ds_) if ((fcfsLoad.get(d) || 0) + 1 > cap) { ok = false; break; } if (ok) for (const d of ds_) fcfsLoad.set(d, (fcfsLoad.get(d) || 0) + 1); return ok; });
    const overlaps = DAYS.map((x, i) => DAYS.reduce((s_, y, j) => s_ + (i !== j && inter(x, y) ? 1 : 0), 0));
    const best = { score: -1, assign: null }; let nodes = 0;
    const assign = new Map();
    function bt() {
      nodes++;
      const un = []; for (let i = 0; i < n; i++) if (!assign.has(i)) un.push(i);
      let ap = 0; for (const v of assign.values()) if (v === "Approved") ap++;
      if (ap + un.length <= best.score) return;
      if (!un.length) { best.score = ap; best.assign = new Map(assign); return; }
      let pick = null, pk = null;
      for (const x of un) { const k = [legal(x, assign).length, -degree(x, un)]; if (pk === null || k[0] < pk[0] || (k[0] === pk[0] && k[1] < pk[1])) { pk = k; pick = x; } }
      for (const v of legal(pick, assign)) { assign.set(pick, v); bt(); assign.delete(pick); }
    }
    if (n) bt(); else best.assign = new Map(), best.score = 0;
    const daily = load(best.assign);
    const out = reqs.map((r, i) => {
      const ds = [...DAYS[i]].sort((a, b) => a - b);
      return { id: r.Employee_ID, start: r.Leave_Start_Date, days: r.Requested_Days, covers: dayStr(ds[0]).slice(5) + " to " + dayStr(ds[ds.length - 1]).slice(5), requested: r.Request_Date, decision: best.assign.get(i), fcfs: fcfs[i], overlaps: overlaps[i] };
    });
    const allDays = new Set(); DAYS.forEach((s) => s.forEach((d) => allDays.add(d)));
    const dayList = [...allDays].sort((a, b) => a - b);
    return { cap, n, nodes, best: best.score, fcfsCount: fcfs.filter(Boolean).length, rows: out, daily: dayList.map((d) => ({ date: dayStr(d).slice(5), count: daily.get(d) || 0, all: [...DAYS].filter((s) => s.has(d)).length })), poolSize: pool.length };
  }

  function runAstar(rows, o) {
    const { w1, w2, limit } = o;
    const backlog = rows.filter((r) => r.Decision_ES === "Flagged for Review" && r.Days_Until_Leave_raw >= 0).map((r) => Object.assign({}, r, { f_n: r.Processing_Delay + 10 * (1 / (r.Days_Until_Leave + 1)) + 5 * 1 }));
    const sorted = backlog.map((r, i) => [r, i]).sort((a, b) => b[0].f_n - a[0].f_n || a[1] - b[1]).map((x) => x[0]);
    const seen = new Set(); let cand = [];
    for (const r of sorted) { if (seen.has(r.f_n)) continue; seen.add(r.f_n); cand.push(r); if (cand.length === limit) break; }
    cand = cand.map((r) => Object.assign({}, r, { f_n: r.Processing_Delay + w1 * (1 / (r.Days_Until_Leave + 1)) + w2 * 1 }));
    const N = cand.length, w = cand.map((r) => r.f_n);
    const h = (done, t) => { const rest = []; for (let i = 0; i < N; i++) if (!done.has(i)) rest.push(w[i]); rest.sort((a, b) => b - a); return rest.reduce((s, wi, k) => s + wi * (t + 1 + k), 0); };
    const key = (s) => [...s].sort((a, b) => a - b).join(",");
    const heap = []; let cnt = 0;
    const less = (a, b) => a.f !== b.f ? a.f < b.f : a.g !== b.g ? a.g < b.g : a.c < b.c;
    const push = (x) => { heap.push(x); let i = heap.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (less(heap[i], heap[p])) { [heap[i], heap[p]] = [heap[p], heap[i]]; i = p; } else break; } };
    const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let i = 0; for (;;) { let l = 2 * i + 1, r = l + 1, m = i; if (l < heap.length && less(heap[l], heap[m])) m = l; if (r < heap.length && less(heap[r], heap[m])) m = r; if (m === i) break; [heap[i], heap[m]] = [heap[m], heap[i]]; i = m; } } return top; };
    push({ f: h(new Set(), 0), g: 0, c: 0, done: new Set(), t: 0, path: [] });
    let expanded = 0, goal = null; const visited = new Map(); const trace = [];
    while (heap.length) {
      const s = pop();
      if (s.done.size === N) { goal = s; break; }
      const k = key(s.done);
      if ((visited.has(k) ? visited.get(k) : 1e18) <= s.g) continue;
      visited.set(k, s.g); expanded++;
      if (trace.length < 12) trace.push({ n: expanded, reviewed: s.path.length, g: s.g, f: s.f });
      for (let i = 0; i < N; i++) if (!s.done.has(i)) {
        const g2 = s.g + w[i] * (s.t + 1), d2 = new Set(s.done); d2.add(i);
        push({ f: g2 + h(d2, s.t + 1), g: g2, c: ++cnt, done: d2, t: s.t + 1, path: s.path.concat(i) });
      }
    }
    const order = goal ? goal.path : [];
    const cost = goal ? goal.g : 0;
    const fifoOrder = cand.map((r, i) => [r, i]).sort((a, b) => (a[0].Request_Date < b[0].Request_Date ? -1 : a[0].Request_Date > b[0].Request_Date ? 1 : a[1] - b[1])).map((x) => x[1]);
    const costOf = (ord) => ord.reduce((s, i, k) => s + w[i] * (k + 1), 0);
    return { w, N, expanded, cost, subsets: Math.pow(2, N), perms: (() => { let f = 1; for (let i = 2; i <= N; i++) f *= i; return f; })(), backlogSize: backlog.length,
      table: order.map((i, k) => ({ day: k + 1, id: cand[i].Employee_ID, dept: cand[i].Department, rule: cand[i].Rule_Fired, delay: cand[i].Processing_Delay, until: cand[i].Days_Until_Leave, f_n: cand[i].f_n })),
      fifoCost: costOf(fifoOrder), fifoTable: fifoOrder.map((i, k) => ({ day: k + 1, id: cand[i].Employee_ID, f_n: cand[i].f_n })), trace };
  }

  const api = { parseCSV, preprocess, expertDecision, matchingRules, runExpert, runCSP, runAstar, EVAL_DATE };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.HRE = api;
})(typeof self !== "undefined" ? self : this);
