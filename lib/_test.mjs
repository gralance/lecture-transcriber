import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { refineSession } from "./refine.js";
import { exportSession } from "./export.js";
import { searchAll } from "./search.js";

const ROOT = process.env.LECTURES_DIR || "/private/tmp/claude-501/s/450982687290/scratchpad/Lectures";
if (ROOT.startsWith(path.join(process.env.HOME, "Lectures"))) throw new Error("refusing real ~/Lectures");
const dir = path.join(ROOT, "CS101", "2026-12-28-test");
await fs.rm(dir, { recursive: true, force: true });
await fs.mkdir(dir, { recursive: true });

const paras = [
  "Good morning everyone. Today we are going to talk about hash tables, which are one of the most important data structures in computer science.",
  "A hash table stores key value pairs. It uses a hash function to compute an index into an array of buckets, from which the desired value can be found.",
  "Now, what happens when two keys hash to the same index? This is called a collision. There are two classic strategies: separate chaining and open addressing.",
  "With separate chaining, each bucket holds a linked list. With open addressing, we probe for the next empty slot, for example with linear probing.",
  "The load factor is the number of entries divided by the number of buckets. When the load factor gets too high, we resize the table and rehash every key.",
  "On average, insertion, deletion and lookup take constant time. However, in the worst case they can degrade to linear time.",
  "For the homework, please implement a hash table with linear probing, and measure how performance changes as the load factor increases.",
  "Any questions? Okay. Next week we will cover binary search trees and compare them with hash tables.",
];
const parts = [];
for (let k = 0; k < 3; k++)
  for (const [j, p] of paras.entries()) {
    const f = path.join(dir, `p${k}_${j}.aiff`);
    execFileSync("say", ["-v", "Samantha", "-r", "165", "-o", f, p]);
    parts.push(f);
  }
const list = [];
const sil = (s) => {
  const f = path.join(dir, `sil${s}.aiff`);
  execFileSync("ffmpeg", [
    "-y",
    "-loglevel",
    "error",
    "-f",
    "lavfi",
    "-i",
    `anullsrc=r=22050:cl=mono`,
    "-t",
    String(s),
    f,
  ]);
  return f;
};
const s4 = sil(4),
  s25 = sil(25);
parts.forEach((p, n) => {
  list.push(p);
  list.push(n === 11 ? s25 : s4);
});
await fs.writeFile(path.join(dir, "list.txt"), list.map((f) => `file '${f}'`).join("\n"));
execFileSync("ffmpeg", [
  "-y",
  "-loglevel",
  "error",
  "-f",
  "concat",
  "-safe",
  "0",
  "-i",
  path.join(dir, "list.txt"),
  "-ar",
  "16000",
  "-ac",
  "1",
  "-c:a",
  "aac",
  "-b:a",
  "48k",
  path.join(dir, "audio.m4a"),
]);
for (const f of [...parts, s4, s25, path.join(dir, "list.txt")]) await fs.rm(f, { force: true });
const dur = +execFileSync("ffprobe", [
  "-v",
  "error",
  "-show_entries",
  "format=duration",
  "-of",
  "csv=p=0",
  path.join(dir, "audio.m4a"),
]).toString();

const live = paras.map((p, j) => ({ i: j, start: 0, end: 0, en: p, zh: "" }));
let t = 0;
const liveLines = [];
for (const [j, p] of paras.entries()) {
  const d = p.split(" ").length / 2.75;
  liveLines.push({
    i: j,
    start: t,
    end: t + d,
    en: j === 1 ? p.replace("hash function", "harsh function") : p,
    zh: `（譯文 ${j}）`,
    ...(j === 2 ? { star: true } : {}),
  });
  t += d + 4;
}
await fs.writeFile(path.join(dir, "transcript.json"), JSON.stringify({ lines: liveLines }));
await fs.writeFile(
  path.join(dir, "meta.json"),
  JSON.stringify({
    title: "Hash Tables",
    course: "CS101",
    createdAt: "2026-12-28T09:00:00Z",
    status: "recorded",
    duration: dur,
  }),
);

console.log(`audio ${dur.toFixed(1)} s`);
const r = await refineSession(dir, { onProgress: (p, ph) => process.stdout.write(`\r${ph} ${p}%   `) });
console.log(
  `\nrefine: ${r.lines.length} lines, ${r.elapsedSec.toFixed(1)} s wall, RTF ${(r.elapsedSec / dur).toFixed(3)} => 100 min ≈ ${(((r.elapsedSec / dur) * 6000) / 60).toFixed(1)} min; needsTranslate ${r.changed}`,
);
console.log(
  "stars kept:",
  r.lines.filter((l) => l.star).map((l) => l.i),
  " zh kept:",
  r.lines.filter((l) => l.zh).length,
);
console.log("status:", JSON.parse(await fs.readFile(path.join(dir, "meta.json"))).status);
const hall = r.lines.filter(
  (l) =>
    !paras.some((p) =>
      p.toLowerCase().replace(/\W/g, "").includes(l.en.toLowerCase().replace(/\W/g, "").slice(0, 15)),
    ),
);
console.log(
  "lines not matching source (possible errors/hallucinations):",
  hall.map((l) => `[${l.start}] ${l.en}`),
);
for (const l of r.lines.slice(0, 4)) console.log(" ", JSON.stringify(l));
for (const f of ["txt", "md", "srt", "vtt", "bilingual-md"]) {
  const e = await exportSession(dir, f);
  console.log(
    `export ${f}: ${e.filename} ${e.mime} ${e.data.length} chars | ${e.data.split("\n").slice(0, 3).join(" ⏎ ")}`,
  );
}
for (const q of ["load factor", "collision", "譯文", "probing homework"]) {
  const t1 = performance.now();
  const res = await searchAll(ROOT, q);
  console.log(
    `search "${q}": ${res.length} hits in ${(performance.now() - t1).toFixed(1)} ms`,
    res[0] && JSON.stringify(res[0]),
  );
}
const big = path.join(path.dirname(ROOT), "LecturesBig");
await fs.rm(big, { recursive: true, force: true });
const tj = await fs.readFile(path.join(dir, "transcript.json"));
const mj = await fs.readFile(path.join(dir, "meta.json"));
const bigLines = {
  lines: Array.from({ length: 1200 }, (_, k) => ({ ...JSON.parse(tj).lines[k % r.lines.length], i: k })),
};
for (let k = 0; k < 300; k++) {
  const d = path.join(big, `C${k % 10}`, `s${k}`);
  await fs.mkdir(d, { recursive: true });
  await fs.writeFile(path.join(d, "transcript.json"), JSON.stringify(bigLines));
  await fs.writeFile(path.join(d, "meta.json"), mj);
}
for (let n = 0; n < 2; n++) {
  const t1 = performance.now();
  const res = await searchAll(big, "rehash");
  console.log(
    `300 sessions x 1200 lines search: ${res.length} hits ${(performance.now() - t1).toFixed(0)} ms (${n ? "warm" : "cold"})`,
  );
}
await fs.rm(big, { recursive: true, force: true });
