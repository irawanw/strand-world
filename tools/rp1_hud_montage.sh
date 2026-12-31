#!/usr/bin/env bash
# rp1_hud_montage.sh - HUD-strip montage for the RP1 cam trap (planner 00:35).
# Cuts the top-left HUD corner (where the page prints the live cam x,z) from every
# /var/tmp/strand/rp1-shots/*.jpg and stacks them into ONE image with the file name
# as a row label, so the per-cam HUD position check is ONE read, not fourteen.
# Usage: tools/rp1_hud_montage.sh [dir] [out.jpg]
set -eu
DIR=${1:-/var/tmp/strand/rp1-shots}
OUT=${2:-/var/tmp/strand/rp1-hud-montage.jpg}
node -e '
const sharp = require("sharp");
const fs = require("fs");
const dir = process.argv[1], out = process.argv[2];
const W = 560, H = 120;
(async () => {
  const files = fs.readdirSync(dir).filter((f) => f.endsWith(".jpg") && !f.includes("crop") && !f.includes("montage")).sort();
  const rows = [];
  for (const f of files) {
    console.log("row", rows.length, f);
    rows.push(await sharp(dir + "/" + f).extract({ left: 0, top: 0, width: W, height: H }).toBuffer());
  }
  await sharp({ create: { width: W, height: H * rows.length, channels: 3, background: { r: 0, g: 0, b: 0 } } })
    .composite(rows.map((b, i) => ({ input: b, top: i * H, left: 0 })))
    .jpeg({ quality: 88 }).toFile(out);
  console.log("montage:", out, rows.length, "rows");
})();' "$DIR" "$OUT"
