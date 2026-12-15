// Exercise the actual route and Drizzle queries against an isolated in-memory
// database. Identity and storage exist only in this test process.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { build } from "esbuild";

async function localRoute() {
  const { outputFiles } = await build({
    bundle: true,
    write: false,
    format: "esm",
    platform: "node",
    stdin: {
      resolveDir: process.cwd(),
      contents: `
        export { GET, POST } from "./app/api/archive/route.ts";
        export { env } from "cloudflare:workers";
        export { login } from "./app/chatgpt-auth";
      `,
    },
    plugins: [
      {
        name: "local-fixtures",
        setup(b) {
          b.onResolve(
            { filter: /^(cloudflare:workers|\.\/(app\/)?chatgpt-auth)$/ },
            (args) => ({
              path: args.path === "cloudflare:workers" ? "env" : "auth",
              namespace: "fixtures",
            }),
          );
          b.onLoad({ filter: /.*/, namespace: "fixtures" }, (args) => ({
            contents:
              args.path === "env"
                ? "export const env = {}"
                : "let who = null; export function login(user) { who=user }; export const getChatGPTUser=async()=>who;",
          }));
        },
      },
    ],
  });
  return import(
    "data:text/javascript;base64," +
      Buffer.from(outputFiles[0].contents).toString("base64")
  );
}

test("Only invited accounts can access data, and revocation also blocks downloads", async (t) => {
  const { login, env, GET, POST } = await localRoute();
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  for (const migration of (await readdir("drizzle"))
    .filter((f) => f.endsWith(".sql"))
    .sort()) {
    db.exec(await readFile("drizzle/" + migration, "utf8"));
  }
  env.DB = {
    prepare(sql) {
      const stmt = db.prepare(sql);
      return {
        bind(...params) {
          return {
            raw: async () =>
              stmt.all(...params).map((row) => Object.values(row)),
            run: async () => stmt.run(...params),
          };
        },
      };
    },
  };
  const files = new Map();
  let failDelete = false;
  let revokeDuringUpload = false;
  env.BUCKET = {
    put: async (id, body, meta) => {
      files.set(id, { body: await new Response(body).arrayBuffer(), ...meta });
      if (revokeDuringUpload) db.exec("DELETE FROM members WHERE uid='b'");
    },
    get: async (id) => files.get(id),
    delete: async (id) => {
      if (failDelete) throw Error("mock store unavailable");
      files.delete(id);
    },
  };
  const url = "https://archive.test/api/archive";
  const save = (data, file?) => {
    const form = new FormData();
    form.set("data", JSON.stringify(data));
    if (file) form.set("file", file);
    return POST(
      new Request(url, {
        method: "POST",
        headers: { "X-Band": "1" },
        body: file ? form : JSON.stringify(data),
      }),
    );
  };
  const state = async () => (await GET(new Request(url))).json();
  const owner = {
    userId: "a",
    displayName: "Admin",
    email: "admin@example.test",
  };
  const guest = {
    userId: "b",
    displayName: "Member",
    email: "member@example.test",
  };
  login(owner);
  assert.equal((await state()).owner, true);
  const sample = {
    kind: "comment",
    title: "demo comment",
    second: 5,
    parent: "demo0",
    part: "기타",
  };
  assert.equal((await save(sample)).status, 200);
  assert.equal((await state()).entries.length, 1);
  await save({ kind: "settings", google: "", samples: false });
  assert.equal((await state()).entries.length, 0);
  assert.equal((await save(sample)).status, 400);
  await save({ kind: "settings", google: "", samples: true });
  const [restored] = (await state()).entries;
  await save({ kind: "delete", id: restored.id });
  const sheet = {
    kind: "score",
    title: "test",
    artist: "test",
    part: "기타",
    image: 1,
  };
  const file = new File([await readFile("public/rhythm-1.png")], "part.png");
  const uploaded = await (await save(sheet, file)).json();
  const id = uploaded.entries[0].id;
  const download = () => GET(new Request(url + "?file=" + id));
  login(guest);
  assert.equal((await download()).status, 403);
  login(owner);
  assert.equal(
    (await save({ kind: "invite", email: guest.email })).status,
    200,
  );
  login(guest);
  const asMember = await state();
  assert.equal(asMember.owner, false);
  assert.deepEqual(asMember.members, []);
  assert.equal(asMember.entries[0].mine, false);
  assert.equal((await download()).status, 200);
  for (const operation of [
    { kind: "settings" },
    { kind: "invite", email: guest.email },
    { kind: "delete", id },
  ])
    assert.equal((await save(operation)).status, 403);
  login({ ...guest, userId: "uninvited" });
  assert.equal((await download()).status, 403);
  login({ ...guest, email: "updated@example.test" });
  assert.equal((await download()).status, 200);
  login(owner);
  await save({ kind: "revoke", email: guest.email });
  login(guest);
  assert.equal((await download()).status, 403);
  assert.equal((await save(sheet, file)).status, 403);
  login(owner);
  await save({ kind: "invite", email: guest.email });
  login(guest);
  revokeDuringUpload = true;
  assert.equal((await save(sheet, file)).status, 403);
  assert.equal(files.size, 1);
  login(owner);
  failDelete = true;
  assert.equal((await save({ kind: "delete", id })).status, 503);
  assert.equal((await download()).status, 200);
  failDelete = false;
  assert.equal((await save({ kind: "delete", id })).status, 200);
  assert.equal(files.size, 0);
  assert.equal((await download()).status, 404);
});
