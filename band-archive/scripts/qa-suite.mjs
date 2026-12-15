// Run all checks with disposable D1/R2 state. Never contact Google or production.
import { spawn, execFileSync } from "node:child_process";
import {
  mkdtempSync,
  readdirSync,
  rmSync,
  existsSync,
  readFileSync,
} from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { once } from "node:events";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
process.chdir(fileURLToPath(new URL("..", import.meta.url)));
const preview = process.argv.includes("--preview");
const python =
  process.env.BAND_PYTHON ||
  (existsSync(".venv/bin/python")
    ? join(process.cwd(), ".venv/bin/python")
    : "python3");
const node = process.execPath;
const run = (bin, ...args) =>
  execFileSync(bin, args, { stdio: "inherit", env: process.env });
const runNode = (...args) => run(node, ...args);
if (!preview) {
  runNode("node_modules/eslint/bin/eslint.js", ".");
  runNode("node_modules/typescript/bin/tsc", "--noEmit");
  runNode(
    "--test",
    ...readdirSync("tests")
      .filter((f) => f.endsWith(".test.ts"))
      .map((f) => "tests/" + f),
  );
  run(python, "-m", "unittest", "discover", "-s", "local", "-v");
  if (process.argv.includes("--long")) run(python, "local/long_check.py");
}
if (!preview || !existsSync("dist/server/wrangler.json"))
  runNode("scripts/run-framework.mjs", "build");
const reservation = createServer();
reservation.listen(0, "127.0.0.1");
await once(reservation, "listening");
const port = reservation.address().port;
await new Promise((resolve) => reservation.close(resolve));
const scratch = mkdtempSync(join(tmpdir(), "band-qa-"));
const db = join(scratch, "state");
process.env.BAND_QA_STATE = db;
process.env.BAND_QA_PORT = String(port);
process.env.BAND_PYTHON = python;
process.env.SITES_RUNTIME_ROOT = join(scratch, "runtime");
let dev;
const stop = () => {
  if (dev && dev.exitCode === null && dev.signalCode === null)
    dev.kill("SIGTERM");
};
process.once("SIGINT", stop);
process.once("SIGTERM", stop);
try {
  const journal = JSON.parse(
    readFileSync("drizzle/meta/_journal.json", "utf8"),
  );
  for (const { tag } of journal.entries)
    runNode(
      "--import",
      "./scripts/sites-env.mjs",
      "./node_modules/wrangler/bin/wrangler.js",
      "d1",
      "execute",
      "DB",
      "--local",
      "--config",
      "dist/server/wrangler.json",
      "--persist-to",
      db,
      "--file",
      "drizzle/" + tag + ".sql",
    );
  dev = spawn(
    node,
    [
      "scripts/run-framework.mjs",
      "dev",
      "--port",
      String(port),
      "--hostname",
      "127.0.0.1",
    ],
    { stdio: "inherit" },
  );
  const base = "http://127.0.0.1:" + port;
  let ready = false;
  for (let j = 0; j < 100; j++) {
    if (dev.exitCode !== null || dev.signalCode !== null) break;
    const r = await fetch(base + "/api/archive", {
      signal: AbortSignal.timeout(10000),
    }).catch(() => null);
    if (r?.status === 403) {
      ready = true;
      break;
    }
    if (r?.status === 500) throw Error("Archive API returned 500");
    await delay(250);
  }
  if (!ready) throw Error("Isolated preview did not start.");
  if (preview) {
    console.log("Isolated Band Archive preview: " + base);
    await once(dev, "exit");
  } else {
    runNode("scripts/qa-api.mjs");
    runNode("scripts/qa-local.mjs");
    console.log("PASS Band Archive checks with isolated storage");
  }
} finally {
  stop();
  if (dev && dev.exitCode === null && dev.signalCode === null) {
    await Promise.race([
      once(dev, "exit"),
      delay(3500, undefined, { ref: false }),
    ]);
    if (dev.exitCode === null && dev.signalCode === null) dev.kill("SIGKILL");
  }
  rmSync(scratch, { force: true, recursive: true });
}
