// dbg: replicate structure_check's duplicateBlocks, print matched windows (throwaway)
import fs from "node:fs";
import path from "node:path";
const ROOT = process.cwd();
const walk = (d, out) => {
  for (const e of fs.readdirSync(path.join(ROOT, d), { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(ts|mjs|glsl)$/.test(e.name) && !/\.test\.(ts|mjs)$/.test(e.name)) out.push(path.relative(ROOT, p));
  }
  return out;
};
const code = (t) =>
  t
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .map((l) => l.replace(/\/\/.*$/, "").replace(/\s+/g, " ").trim())
    .filter((l) => l.length > 3 && !/^(import |export \*|[{}()[\];,]+$|return;?$|break;$|else ?\{?$)/.test(l))
    .filter((l) => !/^['\w.]+: (?:-?[\d.e]+|\[[-\d., e]*\]|true|false|'[^']*'),?$/.test(l));
const W = 6;
const files = ["src", "tools", "bench/remote"].flatMap((r) => (fs.existsSync(path.join(ROOT, r)) ? walk(r, []) : []));
const winsOf = (f) => {
  const ls = code(fs.readFileSync(path.join(ROOT, f), "utf8"));
  const ws = [];
  for (let i = 0; i + W <= ls.length; i++) ws.push(ls.slice(i, i + W).join("\n"));
  return ws;
};
const seen = new Map();
for (const f of files) for (const w of winsOf(f)) seen.set(w, (seen.get(w) ?? 0) + 1);
const target = process.argv[2];
const shown = new Set();
winsOf(target).forEach((w, i) => {
  if (seen.get(w) > 1 && !shown.has(w)) {
    shown.add(w);
    const partners = files.filter((f) => winsOf(f).includes(w));
    console.log(`win@${i} x${seen.get(w)} in: ${partners.join(", ")}\n   ${w.split("\n").join("\n   ").slice(0, 260)}\n`);
  }
});
