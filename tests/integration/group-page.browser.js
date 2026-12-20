"use strict";

// Run explicitly: node tests/integration/group-page.browser.js <path-to-chrome>
// Chrome is a foreground test child. No HTTP server, network, real SDK or bot data.
const {test} = require("node:test");
const assert = require("node:assert/strict");
const {spawn} = require("node:child_process");
const {once} = require("node:events");
const fs = require("node:fs");
const path = require("node:path");
const {setTimeout: delay} = require("node:timers/promises");
const root = path.resolve(__dirname, "../../pages/steam-monitor");
const origin = "https://steam-monitor.invalid";
const x = "76561198000000001", y = "76561198000000002";

async function chrome(t) {
  const exe = process.argv[2];
  assert.ok(exe && path.isAbsolute(exe) && fs.statSync(exe).isFile(), "Pass the absolute Chrome executable path");
  const profile = fs.mkdtempSync(path.join(__dirname, ".chrome-test-"));
  const child = spawn(exe, [
    "--headless=new", "--remote-debugging-pipe", "--user-data-dir=" + profile,
    "--no-first-run", "--no-default-browser-check", "--disable-background-networking",
    "--disable-sync", "--disable-component-update", "--disable-extensions",
    "--disable-breakpad", "--no-proxy-server", "--host-resolver-rules=MAP * ~NOTFOUND",
    "--disable-gpu", "--disable-crash-reporter", "--enable-logging=stderr",
    "--window-size=1440,1000", "about:blank",
  ], {stdio: ["ignore", "ignore", "pipe", "pipe", "pipe"], windowsHide: true});
  const closed = once(child, "close");
  const diagnostics = [];
  child.stderr.setEncoding("utf8").on("data", chunk => {
    for (const line of chunk.split(/\r?\n/)) {
      if (/FATAL|ERROR|Check failed/i.test(line)) {
        diagnostics.push(line.replaceAll(profile, "<test-profile>").slice(0, 240));
        if (diagnostics.length > 5) diagnostics.shift();
      }
    }
  });
  const pending = new Map(), handlers = new Map(), errors = [];
  let seq = 0, buffer = "";
  function send(method, params = {}, sessionId) {
    return new Promise((resolve, reject) => {
      const id = ++seq;
      const timer = setTimeout(() => reject(Error("Chrome timeout: " + method)), 10000);
      pending.set(id, msg => {
        clearTimeout(timer);
        if (msg.error) reject(Error(method + ": " + msg.error.message));
        else resolve(msg.result);
      });
      child.stdio[3].write(JSON.stringify({id, method, params, sessionId}) + "\0");
    });
  }
  child.stdio[4].setEncoding("utf8").on("data", chunk => {
    const frames = (buffer + chunk).split("\0");
    buffer = frames.pop();
    for (const frame of frames) {
      const msg = JSON.parse(frame);
      if (msg.id) {
        pending.get(msg.id)?.(msg);
        pending.delete(msg.id);
      } else if (handlers.has(msg.method)) {
        Promise.resolve(handlers.get(msg.method)(msg.params)).catch(e => errors.push(e.message));
      }
    }
  });
  child.once("exit", code => {
    for (const reply of pending.values()) reply({error: {message: "Chrome exited: " + code}});
    pending.clear();
  });
  t.after(async () => {
    const stop = setTimeout(() => child.kill(), 4000);
    try {
      if (child.exitCode === null && child.pid) await send("Browser.close");
    } finally {
      await closed;
      clearTimeout(stop);
      if (child.exitCode) t.diagnostic(diagnostics.join("\n") || "No Chrome stderr diagnostics");
      if (path.dirname(profile) === __dirname && path.basename(profile).startsWith(".chrome-test-")) {
        fs.rmSync(profile, {recursive: true, maxRetries: 6});
        assert.ok(!fs.existsSync(profile), "Temporary profile not removed");
      }
    }
  });
  t.diagnostic((await send("Browser.getVersion")).product);
  const {targetInfos} = await send("Target.getTargets");
  const targetId = targetInfos.find(item => item.type === "page").targetId;
  const {sessionId} = await send("Target.attachToTarget", {targetId, flatten: true});
  const call = (method, params) => send(method, params, sessionId);
  const resources = new Map();
  for (const name of ["index.html", "style.css", "group-draft.js", "app.js"]) {
    const mime = name.endsWith(".html") ? "text/html" : name.endsWith(".css") ? "text/css" : "text/javascript";
    resources.set(origin + "/" + name, [mime, fs.readFileSync(path.join(root, name))]);
  }
  resources.set(origin + "/api/plugin/page/bridge-sdk.js", ["text/javascript",
    Buffer.from("(" + mockBridge.toString() + ")('" + x + "','" + y + "')")]);
  handlers.set("Fetch.requestPaused", ({requestId, request}) => {
    const asset = resources.get(request.url);
    if (!asset) return call("Fetch.failRequest", {requestId, errorReason: "BlockedByClient"});
    return call("Fetch.fulfillRequest", {requestId, responseCode: 200,
      responseHeaders: [{name: "Content-Type", value: asset[0] + "; charset=utf-8"}],
      body: asset[1].toString("base64")});
  });
  handlers.set("Runtime.exceptionThrown", ({exceptionDetails: d}) => errors.push(d.exception?.description || d.text));
  await call("Page.enable");
  await call("Runtime.enable");
  await call("Fetch.enable", {patterns: [{urlPattern: "*"}]});
  const evaluate = async expression => {
    const r = await call("Runtime.evaluate", {expression, awaitPromise: true, returnByValue: true});
    if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  async function wait(condition) {
    for (let i = 0; i < 100; i++) {
      assert.deepEqual(errors, []);
      if (await evaluate(condition)) return;
      await delay(25);
    }
    throw Error("Timed out: " + condition + " | " + await evaluate("document.body.innerText.slice(-350)"));
  }
  const loaded = new Promise(resolve => handlers.set("Page.loadEventFired", resolve));
  await call("Page.navigate", {url: origin + "/index.html"});
  await loaded;
  await wait('!!document.querySelector("#dash-tabs")');
  return {call, handlers, evaluate, wait, errors};
}

// Installed only in place of the SDK; all actions below use the page's own DOM.
function mockBridge(x, y) {
  window.echarts = {getInstanceByDom: () => null, init: () => ({setOption() {}, resize() {}})};
  const alpha = {sid: x, name: "Alpha", steam_name: "Alpha", gameid: "42"};
  const beta = {sid: y, name: "Beta", steam_name: "Beta", personastate: 1};
  const push = p => ({...p, is_push_group: true});
  const groups = {A: [alpha], B: [push(alpha), beta], C: [push(beta)]};
  const bindings = [];
  const settings = {steam_group_mapping: [x + "|123"], rank_push_hour: 8, rank_push_minute: 30};
  const joined_groups = Array.from("ABCDE", id => ({
    id, name: "群" + id, session: "bot:GroupMessage:0_" + id, platform: "bot",
  }));
  window.fixture = {reads: [], posts: [], unexpected: []};
  const f = window.fixture;
  window.AstrBotPluginPage = {
    ready: async () => ({isDark: true}),
    async apiGet(key) {
      f.reads.push(key);
      if (key === "groups") return structuredClone({groups});
      if (key === "groups/names") return structuredClone({joined_groups, available_count: 1, platform_count: 1});
      if (key === "bindings") return structuredClone({bindings});
      if (key === "settings" || key === "push/settings") return structuredClone(settings);
      if (!key.startsWith("players/avatar/") && !["dashboard/stats", "dashboard/rank-image", "gantt/data"].includes(key))
        f.unexpected.push(key);
      return {};
    },
    async apiPost(key, data) {
      f.posts.push(structuredClone({key, data}));
      if (f.fail) return {ok: false, error: "模拟写盘失败"};
      if (f.hold) await new Promise(resolve => { f.release = resolve; });
      switch (key) {
        case "groups/change-batch":
          Object.assign(groups, {A: [push(alpha)], B: [beta], D: [alpha], E: [push(beta)]});
          break;
        case "bindings/add": bindings.push({...data}); break;
        case "bindings/update": bindings.find(b => b.qq === data.qq).nickname = data.nickname; break;
        case "bindings/delete": bindings.splice(bindings.findIndex(b => b.qq === data.qq), 1); break;
        case "groups/delete-group": delete groups[data.group_id]; break;
        case "groups/import-batch":
          return {ok: true, imported: 1, primary: 0, push: 1, skipped: 0,
            errors: data.text.includes("bad") ? ["第 4 行格式错误"] : []};
        case "settings/update":
        case "push/update": Object.assign(settings, data); break;
        default: f.unexpected.push(key);
      }
      return {ok: true, ...data};
    },
  };
}

function center(selector) {
  const e = document.querySelector(selector);
  e.scrollIntoView({block: "center", behavior: "instant", inline: "nearest"});
  const r = e.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
  if (e.disabled || e.closest("[inert]") || !e.contains(document.elementFromPoint(x, y))) return null;
  return {x, y};
}

test("offline group management in Chrome", {timeout: 90000}, async t => {
  const {call, handlers, evaluate: ev, wait, errors} = await chrome(t);
  const el = selector => "document.querySelector(" + JSON.stringify(selector) + ")";
  const get = (selector, prop = "textContent") => ev(el(selector) + "." + prop);
  const ready = selector => wait("!!" + el(selector));
  const writes = () => ev("fixture.posts");
  const count = async n => assert.equal((await writes()).length, n);
  async function click(selector, twice = false) {
    await ready(selector);
    const position = "(" + center.toString() + ")(" + JSON.stringify(selector) + ")";
    const point = await ev(position);
    assert.ok(point, "Not clickable: " + selector);
    for (let i = 1; i <= (twice ? 2 : 1); i++) {
      for (const type of ["mousePressed", "mouseReleased"]) {
        await call("Input.dispatchMouseEvent", {type, ...point, button: "left", clickCount: i});
      }
    }
  }
  async function input(selector, value) {
    await ready(selector);
    const field = el(selector);
    assert.ok(await ev(field + ".checkVisibility() && !" + field + ".disabled"), selector);
    await ev(field + ".value=" + JSON.stringify(value) + ";" +
      field + ".dispatchEvent(new Event(" + (await get(selector, "tagName") === "SELECT" ?
        "'change'" : "'input'") + ", {bubbles:true}))");
  }
  const nav = page => click('[data-page="' + page + '"]');
  const box = id => '#route-list input[value$="_' + id + '"]';
  const row = id => '.relation-row:has(input[value$="_' + id + '"])';
  const pick = id => click('#joined-groups input[value$="_' + id + '"]');
  const player = id => '.monitor-player[data-sid="' + id + '"]';
  const yes = twice => click("#page-dialog.show .btn-primary", twice);
  const no = () => click("#page-dialog.show button:not(.btn-primary)");
  const submit = async () => { await click("#draft-submit"); await yes(); };
  const settled = () => ready("#monitored-panel:not([inert])");
  const last = async (n, key) => {
    await count(n);
    const entry = (await writes()).at(-1);
    assert.equal(entry.key, key);
    return entry.data;
  };

  await nav("groups");
  await input("#group-search", "群A");
  await pick("A");
  await input("#group-search", "群B");
  await pick("B");
  assert.equal(await get("#selected-groups", "childElementCount"), 2);
  await input("#monitor-coverage", "common");
  await input("#monitor-role", "push");
  assert.ok(await ev(el(player(x)) + " && !" + el(player(y))));
  await input("#monitor-coverage", "partial");
  assert.equal(await ev("document.querySelectorAll('.monitor-player').length"), 0);
  await input("#monitor-role", "primary");
  assert.ok(await ev(el(player(y)) + " && !" + el(player(x))));
  await click("#clear-groups");
  await input("#group-search", "");
  await input("#monitor-search", "Alpha");
  await click(player(x) + " input");
  await input("#monitor-search", "Beta");
  await click(player(y) + " input");
  assert.match(await get("#player-count"), /已选 2.*隐藏 1/);
  assert.ok(await get(box("C"), "indeterminate"));
  await click(box("C"));
  assert.ok(await get(box("C"), "checked"));
  await click(box("C"));
  await click(row("C") + " button:first-of-type");
  assert.ok(await get(box("C"), "indeterminate"));
  assert.ok(await get("#draft-submit", "disabled"));
  await click(row("D") + " button:last-of-type");
  await click(player(y) + " button");
  await click(row("C") + " button:last-of-type");
  await click("#keep-old");
  assert.match(await get("#draft-items"), /自动补齐/);
  assert.match(await get("#draft-items"), /移除原主群/);
  await click("#draft-clear");
  await yes();
  await count(0);
  t.diagnostic("Filters, cross-search, half-selection/restore, bulk + individual switch: 0 POST");

  await input("#monitor-search", "");
  await click(player(x) + " button");
  await click(box("D"));
  await click(box("B"));
  await click(row("D") + " button:last-of-type");
  await input("#monitor-search", "Beta");
  await click(player(y) + " button");
  await click(box("E"));
  await click('[onclick="refreshGroupNames()"]');
  await wait('fixture.reads.filter(k=>k==="groups/names").length===2');
  const draft = await get("#draft-items");
  assert.match(draft, /筛选外.*Alpha.*移除分发.*B.*切主至.*D.*原主群转分发/s);
  assert.match(draft, /Beta.*新增分发.*E/s);
  await click("#draft-submit");
  assert.match(await get("#page-dialog-title"), /Alpha.*Beta/s);
  await no();
  await nav("push");
  await no();
  const dialogs = [];
  handlers.set("Page.javascriptDialogOpening", async ({type}) => {
    dialogs.push(type);
    await call("Page.handleJavaScriptDialog", {accept: false});
  });
  await call("Page.reload");
  await wait("!!document.querySelector('#draft-items')");
  assert.deepEqual(dialogs, ["beforeunload"]);
  assert.equal(await get("#draft-items"), draft);
  await count(0);
  t.diagnostic("Cancel submit, navigation and native beforeunload: 0 POST, draft intact");

  await ev("fixture.hold=true");
  await click("#draft-submit");
  await yes(true);
  await wait("!!fixture.release");
  assert.ok(await get("#draft-submit", "disabled"));
  const batch = await last(1, "groups/change-batch");
  assert.deepEqual(batch.additions, {D: {platform: "bot", players: [x]}, E: {platform: "bot", players: [y]}});
  assert.deepEqual(batch.per_player, {[x]: ["B"], [y]: []});
  assert.deepEqual(batch.preferred, {[x]: "D"});
  assert.deepEqual(batch.keep_old_by_player, {[x]: true});
  await ev("fixture.hold=false;fixture.release()");
  await settled();
  await input("#monitor-search", "");
  assert.match(await get(player(x)), /主群：D/);
  assert.equal(await get("#draft-items", "childElementCount"), 0);
  await count(1);
  t.diagnostic("Mixed double confirmation: 1 groups/change-batch; exact pairs and read-back checked");

  await click(player(x) + " button[aria-pressed=false]");
  await click(box("C"));
  const failed = await get("#draft-items");
  await ev("fixture.fail=true");
  await submit();
  await settled();
  assert.match(await get("#draft-status"), /模拟写盘失败/);
  assert.equal(await get("#draft-items"), failed);
  assert.equal(await get("#draft-submit", "disabled"), false);
  await last(2, "groups/edit-routes");
  await ev("fixture.fail=false");
  await click("#draft-undo");
  assert.ok(await get("#draft-submit", "disabled"));
  t.diagnostic("Explicit failure: 1 groups/edit-routes, no retry, editable draft retained");

  await click("#group-list .group-list-item:first-child");
  assert.match(await get("#group-detail"), /Alpha.*游戏中/s);
  await click('#group-detail [title="绑定QQ"]');
  await input("#bind-qq", "fixture-account");
  await click("#bind-confirm");
  await settled();
  assert.equal((await last(3, "bindings/add")).steamid, x);
  await click('#group-detail [title="点击修改备注"]');
  await input("#page-dialog-input", "浏览器备注");
  await yes();
  await settled();
  assert.equal((await last(4, "bindings/update")).nickname, "浏览器备注");
  assert.match(await get("#group-detail"), /浏览器备注/);
  await click('#group-detail [title="解绑"]');
  await no();
  await count(4);
  await click('#group-detail [title="解绑"]');
  await yes();
  await settled();
  await last(5, "bindings/delete");
  await ready('#group-detail [title="绑定QQ"]');
  t.diagnostic("Detail, binding add/update/delete: 1 POST each, cancelled unbind: 0");

  await click('#group-detail [onclick^="prepareGroupInput"]');
  assert.equal(await get("#quick-group", "value"), "A");
  const session = "custom:GroupMessage:42_external";
  const lines = "# sample\n" + x + " openid note\n\nbad";
  await input("#quick-group", session);
  await input("#quick-mode", "lines");
  await input("#quick-ids", lines);
  await click("#add-monitors");
  await nav("push");
  await yes();
  await ready("#push-hour");
  await nav("groups");
  await ready("#quick-ids");
  assert.equal(await get("#quick-ids", "value"), lines);
  await submit();
  await settled();
  assert.deepEqual(await last(6, "groups/import-batch"), {group_ids: [session], text: lines});
  assert.match(await get("#quick-result"), /部分成功.*第 4 行/s);
  assert.ok(await get("#draft-submit", "disabled"));
  await pick("E");
  await pick("D");
  await input("#quick-mode", "ids");
  await input("#quick-ids", [x, y, x, y].join("，"));
  await click("#add-monitors");
  await submit();
  await settled();
  assert.deepEqual(await last(7, "groups/import-batch"), {
    group_ids: ["bot:GroupMessage:0_E", "bot:GroupMessage:0_D"], text: x + "\n" + y,
  });
  t.diagnostic("Manual session/partial import and ordered deduplicated import: 1 POST each");

  await click("#group-list .group-list-item:first-child button");
  await click("#draft-submit");
  assert.match(await get("#page-dialog-title"), /整群删除.*移除此群分发/s);
  await no();
  await count(7);
  await submit();
  await settled();
  const removed = await last(8, "groups/delete-group");
  assert.equal(removed.group_id, "A");
  assert.deepEqual(Object.keys(removed.snapshot), [x]);
  assert.match(await get("#quick-result"), /已清理群 A/);
  assert.match(await get("#group-detail"), /Beta.*在线/s);
  t.diagnostic("Whole group delete: cancelled 0, confirmed 1 with reviewed snapshot");

  await click("#advanced-import > summary");
  await ready("#cfg-mapping:enabled");
  const original = x + "|123", added = y + "|bot:GroupMessage:0_456";
  assert.equal(await get("#cfg-mapping", "value"), original);
  await input("#cfg-mapping", [original, added, added].join("\n"));
  await click("#mapping-stage");
  await submit();
  await settled();
  assert.deepEqual(await last(9, "settings/update"), {steam_group_mapping: [original, added]});
  assert.equal(await get("#cfg-mapping", "value"), [original, added].join("\n"));
  await nav("settings");
  await ready("#permission-settings");
  assert.equal(await ev("document.querySelectorAll('#cfg-mapping,[id*=rank_push_hour],[id*=rank_push_minute],#push-hour,#push-min').length"), 0);
  t.diagnostic("Advanced mapping: 1 settings/update with only unique mapping rows; no duplicate settings editors");

  await nav("push");
  const save = '[onclick="updPush()"]';
  await input("#push-hour", "25");
  await input("#push-min", "60");
  await click(save);
  assert.match(await get(".toast-error:last-of-type"), /0–23.*0–59/);
  await count(9);
  for (const [h, m, n] of [[0, 0, 10], [23, 59, 11]]) {
    await input("#push-hour", String(h));
    await input("#push-min", String(m));
    await click(save);
    assert.deepEqual(await last(n, "push/update"), {rank_push_hour: h, rank_push_minute: m});
    await nav("settings");
    await ready("#permission-settings");
    await nav("push");
    await ready("#push-hour");
    assert.equal(await get("#push-hour", "valueAsNumber"), h);
    assert.equal(await get("#push-min", "valueAsNumber"), m);
  }
  assert.deepEqual(await ev("fixture.unexpected"), []);
  assert.deepEqual(errors, []);
  await count(11);
  t.diagnostic("25:60 rejected: 0; 00:00 and 23:59 saved/reopened: 1 each. Total 11 simulated POSTs.");
});
