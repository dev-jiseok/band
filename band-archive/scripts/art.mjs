import sharp from "sharp";
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
const icon =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="512" height="512"><rect width="64" height="64" fill="#8462ff" rx="14"/><path d="M12 28v11m10-20v26M32 10v44m10-32v25m10-22v11" stroke="white" stroke-linecap="round" stroke-width="6" transform="skewX(-10) translate(6 0)"/></svg>';
writeFileSync("public/favicon.svg", icon);
for (const n of [180, 192, 512])
  await sharp(Buffer.from(icon))
    .resize(n)
    .png()
    .toFile("public/icon-" + n + ".png");
for (let i = 0; i < 6; i++) {
  let s =
    '<svg xmlns="http://www.w3.org/2000/svg" width="1100" height="1400" viewBox="0 0 1100 1400"><rect width="1100" height="1400" fill="white"/><g fill="#151525" font-family="Helvetica,Arial"><text x="84" y="100" font-size="25" letter-spacing="5">BAND ARCHIVE</text><text x="80" y="225" font-size="66" font-weight="bold">Rhythm Study 0' +
    (i + 1) +
    '</text><text x="85" y="280" font-size="28">4 / 4    ·    ' +
    (96 + i * 4) +
    " BPM    ·    Practice pattern</text>";
  for (let r = 0; r < 5; r++) {
    const y = r * 185 + 405;
    s +=
      '<text x="85" y="' +
      (y - 24) +
      '" font-size="20">' +
      (r * 4 + 1) +
      "</text>";
    for (let j = 0; j < 5; j++)
      s +=
        '<path stroke="black" stroke-width="1.8" d="M85 ' +
        (y + j * 14) +
        "h930 M" +
        (85 + j * 232.5) +
        " " +
        y +
        'v56"/>';
    for (let j = 0; j < 16; j++) {
      let x = 119 + j * 58,
        cy = y + (j % 2 == 0 ? 42 : 14);
      for (let k = 0; k < 1 + ((i + j + r) % 3 === 1 ? 1 : 0); k++) {
        s +=
          '<ellipse cx="' +
          x +
          '" cy="' +
          cy +
          '" rx="9" ry="6.5" transform="rotate(-17 ' +
          x +
          " " +
          cy +
          ')"/><path d="M' +
          (x + 8) +
          " " +
          cy +
          'v-49" stroke="black" stroke-width="2.3"/>';
        if (k)
          s +=
            '<path d="M' +
            (x - 18) +
            " " +
            (cy - 47) +
            'h27" stroke="black" stroke-width="7"/>';
        x += 26;
      }
    }
  }
  s +=
    '<text x="85" y="1310" font-size="23">Original exercise     /     Sample sheet</text></g></svg>';
  await sharp(Buffer.from(s))
    .png()
    .toFile("public/rhythm-" + (i + 1) + ".png");
}
const rate = 24000,
  len = rate * 48,
  raw = Buffer.alloc(len * 2);
let seed = 123,
  noise = () => (seed = (seed * 16807) % 2147483647) / 1073741824 - 1;
for (let i = 0; i < len; i++) {
  const t = i / rate,
    beat = t % 0.5,
    q = t % 0.25,
    bar = Math.floor(t / 2),
    root = [38, 45, 41, 43, 38, 36][bar % 6],
    freq = (n) => 440 * 2 ** ((n - 69) / 12),
    sin = (f, x) => Math.sin(Math.PI * 2 * f * x);
  let y =
    0.4 * Math.exp(-beat * 19) * sin(53 + 70 * Math.exp(-beat * 32), beat) +
    0.06 * noise() * Math.exp(-q * 70);
  if (t % 1 > 0.5) y += 0.2 * noise() * Math.exp(-beat * 20);
  const scale = [0, 7, 12, 15, 14, 12, 7, 10],
    f = freq(root + 12 + scale[Math.floor(t * 4) % 8]);
  y +=
    0.13 * sin(freq(root), beat) * Math.exp(-beat * 3) +
    0.09 * (sin(f, q) + 0.3 * sin(2 * f, q)) * Math.exp(-q * 11) +
    0.04 * sin(f * 0.5, q) * Math.exp(-q * 5);
  raw.writeInt16LE(Math.round(30000 * y * Math.min(1, (48 - t) * 2)), i * 2);
}
const r = spawnSync(
  "ffmpeg",
  [
    "-loglevel",
    "error",
    "-y",
    "-f",
    "s16le",
    "-ar",
    String(rate),
    "-i",
    "-",
    "-b:a",
    "96k",
    "public/study.mp3",
  ],
  { input: raw },
);
if (r.status) throw Error(r.stderr);
