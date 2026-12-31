/* trace_summarize.mjs - CPU2 helper: shrink a ~1 GB Chrome trace into a small JSON
 * summary WITHOUT pulling the whole file (: find what owns the >50 ms
 * frames - GL upload sizes and GPU-process waits).
 * Output: top (pid,cat,name) buckets by total dur; the 40 longest X events with
 * args; every ConsoleMessage (the [split] f<n> lines) with its ts; per-pid thread
 * names. `--linkwatch` additionally collects every GLES2 LinkProgram /
 * GetProgramiv / GetShaderiv / WaitFor* event with its ts and dur (the link-side
 * attribution the review asked for). Read-only, deterministic. */
import fs from 'node:fs';

const [, , src, dst, ...flags] = process.argv;
const LINKWATCH = flags.includes('--linkwatch');
if (!src || !dst) {
  console.error('usage: node trace_summarize.mjs <trace.json> <out.json> [--linkwatch]');
  process.exit(2);
}
/* Chrome traces exceed V8's max string length (~1 GB), so parse the raw bytes:
 * walk the file once, splitting top-level `{...}` objects of the traceEvents
 * array (brace depth, string- and escape-aware) and JSON.parse each event. */
const buf = fs.readFileSync(src);
const buckets = new Map();
const longs = [];
const consoleMsgs = [];
const threads = {};
let count = 0;
const threadLong = [];
const linkEvents = [];
let depth = 0;
let start = -1;
let inStr = false;
let esc = false;
/* Some traces are `{"traceEvents":[...]}` - skip to the first `[` so event
 * objects always close at depth 0. */
let i = buf.indexOf(0x5b);
for (; i < buf.length; i++) {
  const c = buf[i];
  if (inStr) {
    if (esc) esc = false;
    else if (c === 0x5c) esc = true;
    else if (c === 0x22) inStr = false;
    continue;
  }
  if (c === 0x22) inStr = true;
  else if (c === 0x7b) {
    if (depth++ === 0) start = i;
  } else if (c === 0x7d && --depth === 0) {
    handle(JSON.parse(buf.subarray(start, i + 1).toString('utf8')));
    count++;
  }
}

function handle(e) {
  if (e.ph === 'M' && e.name === 'thread_name') threads[`${e.pid}:${e.tid}`] = e.args?.name;
  if (e.name === 'ConsoleMessage' || e.name === 'consoleApiCall') {
    const msg = String(e.args?.message ?? e.args?.data?.message ?? '');
    if (msg.includes('[split]') || msg.includes('[preload]'))
      consoleMsgs.push({ ts: e.ts, msg: msg.slice(0, 120) });
  }
  if (LINKWATCH && e.ph === 'X' &&
      /GetShaderiv|GetProgramiv|GetProgramInfoLog|GetShaderInfoLog|WaitForGetOffset|WaitForAvailableEntries|WaitForCmd|CommandBufferHelper::Finish|LinkProgram|CreateProgram|CompileShader/.test(e.name ?? '')) {
    linkEvents.push({ ts: e.ts, dur: e.dur ?? 0, name: e.name, cat: e.cat, tid: e.tid });
  }
  if (e.ph === 'X' && e.dur > 0) {
    const k = `${e.pid}|${e.cat}|${e.name}`;
    const b = buckets.get(k) ?? { n: 0, tot: 0, max: 0 };
    b.n++;
    b.tot += e.dur;
    if (e.dur > b.max) b.max = e.dur;
    buckets.set(k, b);
    if (e.dur > 30000)
      longs.push({ ts: e.ts, dur: e.dur, pid: e.pid, tid: e.tid, cat: e.cat, name: e.name, args: e.args });
    if (e.dur > 15000)
      threadLong.push({ ts: e.ts, dur: Math.round(e.dur / 100) / 10, pid: e.pid, tid: e.tid, name: e.name, fn: e.args?.data?.functionName ?? e.args?.data?.type ?? undefined });
  }
}
longs.sort((a, b) => b.dur - a.dur);
const top = [...buckets.entries()]
  .sort((a, b) => b[1].tot - a[1].tot)
  .slice(0, 40)
  .map(([k, v]) => ({ key: k, n: v.n, totMs: Math.round(v.tot / 1000), maxMs: Math.round(v.max / 1000) }));
fs.writeFileSync(
  dst,
  JSON.stringify({ events: count, threads, top, longs: longs.slice(0, 40), consoleMsgs, threadLong, linkEvents: LINKWATCH ? linkEvents.sort((a, b) => a.ts - b.ts) : undefined }, null, 1)
);
console.log('wrote', dst, 'events', count, 'long>30ms', longs.length);
