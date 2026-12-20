"use strict";

// Event-level checks with a tiny DOM stand-in; no browser, server or live bridge.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const root = path.resolve(__dirname, "../../pages/steam-monitor");
const read = name => fs.readFileSync(path.join(root, name), "utf8");
const x = "76561198000000001", y = "76561198000000002";
const group = id => ({id, name: "群" + id, platform: "bot", session: "bot:GroupMessage:0_" + id});
const groups = {
  A: [{sid: x, steam_name: "Alpha"}],
  B: [{sid: x, is_push_group: true}, {sid: y, steam_name: "Beta"}],
  C: [{sid: y, is_push_group: true}],
};

class Element {
  constructor(tag) {
    this.tag = tag;
    this.dataset = {};
    this.style = {};
    this.children = [];
    this.value = "";
    this.textContent = "";
    this.options = [];
    this.isConnected = true;
    const classes = new Set();
    this.classList = {
      add: key => classes.add(key), remove: key => classes.delete(key), contains: key => classes.has(key),
    };
  }
  addEventListener(name, handler) { this["on" + name] = handler; }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = nodes; this.textContent = ""; }
  setAttribute(key, value) { this[key] = value; }
  scrollIntoView() {}
  focus() {}
  get innerHTML() { return this.textContent; }
  set innerHTML(html) { this.textContent = html; }
}

async function page(extra = []) {
  const elements = new Map(), errors = [], posts = [];
  const dialogs = [], reads = [], listeners = new Map();
  const server = {groups, settings: {steam_group_mapping: []}, save: () => ({ok: true})};
  // The shared confirmation modal is outside #content and survives page renders.
  const dialog = new Map([...read("index.html").matchAll(/id="(page-dialog[^"]*)"/g)]
    .map(([, id]) => [id, new Element("div")]));
  dialog.get("page-dialog").classList = {
    add() { dialogs.push(dialog.get("page-dialog-title").textContent); },
    remove() {},
  };
  const content = new Element("main");
  Object.defineProperty(content, "innerHTML", {set(html) {
    for (const el of elements.values()) el.isConnected = false;
    elements.clear();
    for (const [, tag, id] of html.matchAll(/<(\w+)[^>]*\sid="([^"]+)"/g)) {
      assert.ok(!elements.has(id), "duplicate id: " + id);
      const el = new Element(tag);
      if (id.endsWith("-modal")) {
        el.querySelectorAll = () => [...elements].filter(([key, field]) =>
          key.startsWith(id.slice(0, -5)) && ["input", "textarea"].includes(field.tag)
        ).map(([, field]) => field);
      }
      elements.set(id, el);
    }
    // Use the rendered bounds rather than duplicating the schedule in the mock.
    for (const [tag] of html.matchAll(/<input\b[^>]*type="number"[^>]*>/g)) {
      const attr = name => tag.match(new RegExp(name + '="([^"]*)"'))?.[1];
      const field = elements.get(attr("id"));
      if (!field) continue;
      field.value = attr("value") ?? "";
      Object.defineProperty(field, "valueAsNumber", {
        get: () => field.value === "" ? NaN : Number(field.value),
      });
      field.checkValidity = () => field.valueAsNumber >= Number(attr("min") ?? -Infinity)
        && field.valueAsNumber <= Number(attr("max") ?? Infinity);
    }
  }});
  const get = id => id === "content" ? content : elements.get(id) || dialog.get(id);
  const bridge = {
    ready: () => new Promise(() => {}), // skip dashboard boot
    async apiGet(endpoint) {
      reads.push(endpoint);
      if (endpoint === "groups") {
        if (server.readError) throw new Error(server.readError);
        return {groups: server.groups};
      }
      if (endpoint === "bindings") return {bindings: [{steamid: y, nickname: "备注乙"}]};
      if (endpoint === "push/settings") return {...server.push};
      if (endpoint === "settings") {
        if (server.settingsError) throw new Error(server.settingsError);
        return server.settings;
      }
      if (endpoint === "groups/names") return {
        joined_groups: server.directory || [..."ABCDE"].map(group).concat(extra), available_count: 1, platform_count: 1,
      };
      if (endpoint.startsWith("players/avatar/")) return {};
      errors.push(endpoint);
      return {};
    },
    async apiPost(endpoint, payload) {
      posts.push({endpoint, payload: JSON.parse(JSON.stringify(payload))});
      return server.save();
    },
  };
  const context = vm.createContext({
    URLSearchParams, CSS: {escape: String}, AstrBotPluginPage: bridge, setTimeout,
    addEventListener(name, handler) {
      assert.ok(!listeners.has(name));
      listeners.set(name, handler);
    },
    document: {
      getElementById: get, createElement: tag => new Element(tag),
      querySelectorAll: () => [],
      querySelector: selector => selector === "#content .modal-overlay.show"
        ? [...elements.values()].find(el => el.classList.contains("show")) : null,
    },
  });
  context.window = context;
  const scripts = [...read("index.html").matchAll(/<script src="\.\/([^"]+)"/g)];
  for (const [, name] of scripts) vm.runInContext(read(name), context, {filename: name});
  context.toast = (msg, type) => { if (type === "error") errors.push(msg); };
  async function render() {
    await context.renderGroups();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(errors, []);
  }
  await render();
  const rows = id => get(id).children;
  const player = sid => rows("monitor-players").find(row => row.dataset.sid === sid);
  const route = id => rows("route-list").find(row => row.children[0].children[0].value === group(id).session);
  const toggle = box => {
    assert.ok(!box.disabled, "disabled: " + box.value);
    box.checked = !box.checked;
    box.indeterminate = false;
    box.onchange();
  };
  const input = (id, value) => { get(id).value = value; get(id).oninput(); };
  const select = (id, value) => {
    assert.ok(!get(id).disabled);
    get(id).value = value;
    get(id).onchange();
  };
  const draft = () => JSON.parse(vm.runInContext("JSON.stringify(GroupDraft.details(groupDraft))", context));
  return {
    get, render, player, route, input, select, draft, toggle, posts, errors, server, reads, dialogs,
    ui: context,
    async openMapping() {
      const section = get("advanced-import");
      section.open = true;
      await section.ontoggle();
      return get("cfg-mapping");
    },
    unload() {
      const event = {preventDefault() { this.prevented = true; }};
      listeners.get("beforeunload")(event);
      return !!event.prevented;
    },
    fillNumbers() {
      for (const key of vm.runInContext("IK", context)) {
        if (get("cfg-" + key)) get("cfg-" + key).value = "1";
      }
    },
    decide: value => context.resolvePageDialog(value),
    async confirm(id = "draft-submit", answer = true) {
      const count = dialogs.length;
      const done = get(id).onclick();
      assert.equal(dialogs.length, count + 1);
      context.resolvePageDialog(answer);
      await done;
    },
    visible: () => rows("monitor-players").map(row => row.dataset.sid),
    check: sid => toggle(player(sid).children[0].children[0]),
    pick: id => toggle(rows("joined-groups").find(row => row.children[0].value === group(id).session).children[0]),
    box: id => route(id).children[0].children[0],
    refresh: () => context.refreshGroupNames(),
  };
}

test("G1: cross-search group and player selections, distinct coverage before role filtering", async () => {
  const p = await page();
  p.input("group-search", "A");
  p.pick("A");
  p.input("group-search", "B");
  p.pick("B");
  assert.equal(p.get("selected-groups").children.length, 2);
  p.select("monitor-coverage", "common");
  p.select("monitor-role", "primary");
  assert.deepEqual(p.visible(), [x]);
  p.select("monitor-role", "push");
  assert.deepEqual(p.visible(), [x]);
  p.select("monitor-coverage", "partial");
  assert.deepEqual(p.visible(), []);
  p.select("monitor-role", "primary");
  assert.deepEqual(p.visible(), [y]);
  p.select("monitor-coverage", "any");
  p.input("monitor-search", "alpha");
  p.check(x);
  p.input("monitor-search", "备注乙");
  assert.deepEqual(p.visible(), [y]);
  p.get("check-players").onclick();
  assert.match(p.get("player-count").textContent, /已选 2.*隐藏 1/);
  assert.equal(p.draft().length, 0);
  assert.deepEqual(p.errors, []);
});

test("G2: mixed checkbox fills only missing routes and restores the original half state", async () => {
  const p = await page();
  p.get("check-players").onclick();
  assert.equal(p.box("B").checked, true);
  assert.equal(p.box("B").indeterminate, false);
  assert.equal(p.box("C").indeterminate, true);
  p.toggle(p.box("C"));
  assert.deepEqual(p.draft().map(row => row.sid), [x]);
  assert.equal(p.box("C").checked, true);
  p.toggle(p.box("C"));
  assert.deepEqual(p.draft().map(row => [row.sid, row.removed]), [[y, ["C"]]]);
  p.route("C").children.find(button => button.textContent === "恢复").onclick();
  assert.equal(p.box("C").indeterminate, true);
  assert.deepEqual(p.draft(), []);
  assert.deepEqual(p.posts, []);
});

test("G3: shared group controls allow per-player overrides without losing manual edits", async () => {
  const p = await page();
  p.player(x).children[1].onclick();
  p.toggle(p.box("D"));
  p.get("check-players").onclick();
  const promote = id => p.route(id).children.find(button => button.textContent === "设为主群").onclick();
  promote("D");
  p.player(x).children[1].onclick();
  promote("E");
  p.player(y).children[1].onclick();
  p.toggle(p.get("keep-old"));
  promote("C");
  assert.deepEqual(p.draft().map(r => [r.sid, r.preferred, r.added.map(g => g.id), r.keepOld]),
    [[x, "E", ["D", "E"], true], [y, "C", [], false]]);
  assert.deepEqual(p.errors, []);
  assert.deepEqual(p.posts, []);
});

test("G4: hidden drafts survive scope changes, directory refresh and full page recreation", async () => {
  const p = await page();
  p.check(x);
  p.toggle(p.box("D"));
  p.input("route-search", "E");
  p.toggle(p.box("E"));
  p.input("monitor-search", "Beta");
  p.check(y);
  p.get("clear-players").onclick();
  const before = p.draft();
  assert.deepEqual(before[0].added.map(g => g.id), ["D", "E"]);
  p.pick("A");
  p.pick("B");
  p.select("monitor-coverage", "partial");
  p.select("monitor-role", "primary");
  await p.refresh();
  assert.deepEqual(p.draft(), before);
  await p.render();
  assert.deepEqual(p.draft(), before);
  assert.match(p.get("draft-count").textContent, /^1 /);
  p.check(x);
  assert.ok(p.box("D").checked && p.box("E").checked);
  p.get("draft-undo").onclick();
  assert.deepEqual(p.draft()[0].added.map(g => g.id), ["D"]);
  assert.deepEqual(p.posts, []);
});

test("scoped removal only stages matching roles; fill selected groups skips existing pairs", async () => {
  const p = await page();
  p.pick("A");
  p.pick("B");
  p.select("monitor-role", "push");
  p.get("check-players").onclick();
  p.get("remove-players").onclick();
  p.select("monitor-role", "all");
  p.get("check-players").onclick();
  p.get("fill-missing").onclick();
  assert.deepEqual(p.draft().map(r => [r.sid, r.removed, r.added.map(g => g.id)]),
    [[x, ["B"], []], [y, [], ["A"]]]);
  assert.deepEqual(p.errors, []);
  assert.deepEqual(p.posts, []);
});

test("same-number groups need an explicit platform; matching fill cannot choose one silently", async () => {
  const other = {...group("D"), platform: "other", session: "other:GroupMessage:0_D"};
  const p = await page([other]);
  p.check(x);
  p.input("route-search", "D");
  assert.equal(p.get("fill-matches").disabled, true);
  const otherBox = () => p.get("route-list").children[1].children[0].children[0];
  p.toggle(otherBox());
  assert.equal(otherBox().checked, true);
  assert.equal(p.box("D").disabled, true);
  assert.equal(p.box("D").checked, false);
  assert.equal(p.draft()[0].added[0].session, other.session);
  assert.deepEqual(p.errors, []);
  assert.deepEqual(p.posts, []);
});

test("no checked players: bulk switch only targets pending pairs; scope is not implicitly widened", async () => {
  const p = await page();
  p.check(x);
  p.toggle(p.box("D"));
  p.get("clear-players").onclick();
  assert.equal(p.get("remove-players").hidden, true);
  assert.equal(p.box("E").disabled, true);
  p.route("E").children.find(el => el.textContent === "设为主群").onclick();
  assert.deepEqual(p.draft().map(row => [row.sid, row.preferred]), [[x, "E"]]);
  p.get("automatic").onclick();
  assert.deepEqual(p.draft().map(row => row.added.map(g => g.id)), [["D"]]);
  assert.deepEqual(p.errors, []);
  assert.deepEqual(p.posts, []);
});

function editMixed(p) {
  p.check(x);
  p.toggle(p.box("D"));
  p.toggle(p.box("B"));
  p.route("D").children.find(button => button.textContent === "设为主群").onclick();
  p.input("monitor-search", "Beta");
  p.player(y).children[1].onclick();
  p.toggle(p.box("E"));
}

test("mixed draft: review includes hidden players, cancellation retains everything, double submit writes once", async () => {
  const p = await page();
  assert.ok(p.get("draft-submit").disabled);
  await p.get("draft-submit").onclick();
  assert.equal(p.dialogs.length, 0);
  editMixed(p);
  const before = p.draft();
  const entries = p.get("draft-items").children;
  assert.equal(entries.length, 2);
  assert.match(entries[0].children[0].textContent, /筛选外.*Alpha.*移除分发.*B.*切主至.*D.*原主群转分发/);
  assert.match(entries[1].children[0].textContent, /Beta.*新增分发.*E/);
  await p.confirm("draft-submit", false);
  assert.match(p.dialogs[0], /Alpha.*切主至.*D[\s\S]*Beta.*新增分发.*E/);
  assert.deepEqual(p.draft(), before);
  assert.equal(p.posts.length, 0);

  let finish;
  p.server.save = () => new Promise(resolve => { finish = resolve; });
  const submit = p.get("draft-submit").onclick;
  const done = submit();
  await submit();
  assert.equal(p.dialogs.length, 2);
  assert.ok(p.get("draft-submit").disabled);
  p.decide(true);
  await new Promise(resolve => setImmediate(resolve));
  await submit();
  p.get("draft-undo").onclick();
  assert.deepEqual(p.draft(), before);
  assert.equal(p.posts.length, 1);
  const [{endpoint, payload}] = p.posts;
  assert.equal(endpoint, "groups/change-batch");
  assert.deepEqual(payload.additions, {
    D: {platform: "bot", players: [x]}, E: {platform: "bot", players: [y]},
  });
  assert.deepEqual(payload.per_player, {[x]: ["B"], [y]: []});
  assert.deepEqual(payload.preferred, {[x]: "D"});
  assert.deepEqual(payload.keep_old_by_player, {[x]: true});
  assert.equal(p.reads.filter(r => r === "groups").length, 1);
  p.server.groups = {
    A: [{sid: x, is_push_group: true}], B: [{sid: y, steam_name: "Beta"}],
    C: groups.C, D: [{sid: x, steam_name: "Alpha"}], E: [{sid: y, is_push_group: true}],
  };
  finish({ok: true, added: 2, removed: 1, promoted: {[x]: "D"}});
  await done;
  assert.equal(p.posts.length, 1);
  assert.deepEqual(p.draft(), []);
  assert.ok(p.get("draft-undo").disabled && p.get("draft-submit").disabled);
  assert.equal(p.reads.filter(r => r === "groups").length, 2);
  assert.equal(p.reads.filter(r => r === "bindings").length, 2);
  assert.deepEqual(p.visible(), [y]);
  p.input("monitor-search", "");
  assert.match(p.player(x).children[0].children[1].children[1].textContent, /主群：D/);
  assert.match(p.get("draft-status").textContent, /已保存/);
});

test("review allows undoing one relation or one hidden player; clearing requires confirmation", async () => {
  const p = await page();
  editMixed(p);
  const undo = (pattern) => p.get("draft-items").children[0].children[1].children
    .find(button => pattern.test(button.textContent)).onclick();
  undo(/撤销移除 B/);
  assert.deepEqual(p.draft()[0].removed, []);
  assert.equal(p.draft()[0].preferred, "D");
  undo(/撤销该玩家/);
  assert.deepEqual(p.draft().map(row => row.sid), [y]);
  await p.confirm("draft-clear", false);
  assert.equal(p.draft().length, 1);
  await p.confirm("draft-clear");
  assert.deepEqual(p.draft(), []);
  assert.ok(p.get("draft-undo").disabled);
  assert.equal(p.posts.length, 0);
});

test("explicit save failure retains the original draft and error without retry", async () => {
  const p = await page();
  p.check(x);
  p.toggle(p.box("E"));
  const before = p.draft();
  p.server.save = () => ({ok: false, error: "写盘失败"});
  await p.confirm();
  assert.deepEqual(p.draft(), before);
  assert.equal(p.posts.length, 1);
  assert.equal(p.posts[0].endpoint, "groups/edit-routes");
  assert.equal(p.get("draft-submit").disabled, false);
  assert.match(p.get("draft-status").textContent, /写盘失败.*保留草稿/);
});

test("409 requires a read; changed snapshots remain visible and cannot be resubmitted", async () => {
  const p = await page();
  p.check(x);
  p.get("remove-players").onclick();
  const before = p.draft();
  p.server.save = () => { throw Object.assign(new Error("关系冲突"), {status: 409}); };
  await p.confirm();
  assert.match(p.dialogs[0], /停止监控并清理绑定/);
  assert.equal(p.posts[0].endpoint, "groups/delete-batch");
  assert.ok(p.get("draft-submit").disabled);
  p.server.groups = {...groups, E: [{sid: x, is_push_group: true}]};
  await p.get("draft-read").onclick();
  assert.deepEqual(p.draft(), before);
  assert.match(p.get("draft-items").children[0].children[0].textContent, /关系已变化/);
  await p.get("draft-submit").onclick();
  assert.equal(p.dialogs.length, 1);
  assert.equal(p.posts.length, 1);
  assert.deepEqual(p.draft(), before);
});

test("lost response blocks resubmission across redraws; read-only recovery never retries", async () => {
  const p = await page();
  editMixed(p);
  const before = p.draft();
  p.server.save = () => { throw new Error("连接中断"); };
  await p.confirm();
  assert.match(p.get("draft-status").textContent, /结果未知.*连接中断/);
  await p.render();
  await p.get("draft-submit").onclick();
  assert.ok(p.get("draft-submit").disabled);
  assert.deepEqual(p.draft(), before);
  await p.get("draft-read").onclick();
  assert.equal(p.posts.length, 1);
  assert.deepEqual(p.draft(), before);
});

test("read failure after confirmed save never restores an already applied batch", async () => {
  const p = await page();
  editMixed(p);
  p.server.readError = "读取失败";
  await p.confirm();
  assert.deepEqual(p.draft(), []);
  assert.match(p.get("draft-status").textContent, /已保存，待刷新.*读取失败/);
  assert.ok(p.get("draft-submit").disabled && p.get("draft-undo").disabled);
  assert.equal(p.get("draft-read").hidden, false);
  p.server.readError = null;
  await p.get("draft-read").onclick();
  assert.ok(p.get("draft-read").hidden);
  assert.equal(p.posts.length, 1);
  assert.deepEqual(p.draft(), []);
});

test("directory changes while confirming invalidate the reviewed session before any write", async () => {
  const p = await page();
  p.check(x);
  p.toggle(p.box("E"));
  const before = p.draft();
  const done = p.get("draft-submit").onclick();
  assert.equal(p.dialogs.length, 1);
  p.server.directory = [..."ABCDE"].map(group);
  p.server.directory[4].session = "bot:GroupMessage:1_E";
  await p.refresh();
  p.decide(true);
  await done;
  assert.deepEqual(p.posts, []);
  assert.deepEqual(p.draft(), before);
  assert.match(p.get("draft-status").textContent, /会话已变化/);
});

test("recreated editor cannot resubmit a pending write or use stale data after acceptance", async () => {
  const p = await page();
  editMixed(p);
  let finish;
  p.server.save = () => new Promise(resolve => { finish = resolve; });
  const done = p.get("draft-submit").onclick();
  p.decide(true);
  await new Promise(resolve => setImmediate(resolve));
  await p.render();
  assert.ok(p.get("draft-submit").disabled);
  await p.get("draft-submit").onclick();
  assert.equal(p.posts.length, 1);
  finish({ok: true});
  await done;
  assert.deepEqual(p.draft(), []);
  assert.equal(p.get("draft-read").hidden, false);
  assert.ok(p.get("monitored-panel").inert);
  await p.get("draft-read").onclick();
  assert.equal(p.get("monitored-panel").inert, false);
  assert.equal(p.posts.length, 1);
});

test("a structured bridge rejection exposes the storage failure, not a network timeout", async () => {
  const p = await page();
  editMixed(p);
  const before = p.draft();
  p.server.save = () => {
    throw {response: {status: 500, data: {status: "error", ok: false, error: "写盘失败，已回滚"}}};
  };
  await p.confirm();
  assert.match(p.get("draft-status").textContent, /写盘失败，已回滚/);
  assert.equal(p.get("draft-submit").disabled, false);
  assert.deepEqual(p.draft(), before);
  assert.equal(p.posts.length, 1);
});

test("G7: independent imports, group mutations and bindings cannot write over a draft", async () => {
  const p = await page(), ui = p.ui;
  // Even a submit handler installed before staging must recheck the draft.
  ui.showBindModal(x);
  p.get("bind-qq").value = "account";
  p.get("quick-ids").value = y;
  p.input("quick-group", "D");
  editMixed(p);
  const before = p.draft();
  ui.selG("B");
  assert.match(p.get("group-detail").innerHTML, /群B/);
  const actions = [
    () => p.get("add-monitors").onclick(), () => p.get("delete-monitors").onclick(),
    () => ui.addGroup(), () => ui.delGroup("A"), () => ui.prepareGroupInput("B"),
    () => ui.showBindModal(y), () => p.get("bind-confirm").onclick(),
    () => ui.unbindQQ(y, "account"), () => ui.editBindNick(y, "account", "note"),
  ];
  for (const action of actions) {
    await action();
    assert.match(p.errors.pop(), /提交或撤销现有草稿/);
  }
  assert.deepEqual(p.posts, []);
  assert.deepEqual(p.dialogs, []);
  assert.deepEqual(p.draft(), before);
  assert.equal(p.get("quick-ids").value, y);
  assert.equal(p.get("quick-group").value, "D");
  assert.equal(p.get("bind-qq").value, "account");
});

test("G7: cancel navigation, switch views and refresh the directory without discarding edits", async () => {
  const p = await page();
  assert.equal(p.unload(), false);
  editMixed(p);
  const before = p.draft(), panel = p.get("monitored-panel");
  p.input("quick-group", group("D").session);
  p.get("quick-ids").value = x;
  const leaving = p.ui.navigateTo("test");
  assert.match(p.dialogs[0], /未提交.*保留/);
  await p.get("draft-submit").onclick();
  assert.equal(p.dialogs.length, 1);
  p.decide(false);
  await leaving;
  assert.equal(p.get("monitored-panel"), panel);
  await p.refresh();
  assert.deepEqual(p.draft(), before);
  const switching = p.ui.navigateTo("test");
  p.decide(true);
  await switching;
  assert.ok(p.get("test-sid-input"));
  assert.equal(p.unload(), true);
  await p.ui.navigateTo("groups");
  assert.deepEqual(p.draft(), before);
  assert.equal(p.get("quick-ids").value, x);
  assert.equal(p.get("quick-group").value, group("D").session);
  assert.equal(p.get("quick-input").open, true);
  await p.confirm("draft-clear");
  assert.equal(p.unload(), true, "typed input is still pending");
  p.get("quick-ids").value = "";
  p.input("quick-group", "");
  assert.equal(p.unload(), false);
  assert.deepEqual(p.posts, []);
});

test("G7: mapping can only be staged in group management, not through general settings", async () => {
  const p = await page();
  assert.ok(!p.reads.includes("settings"));
  const mapping = await p.openMapping();
  editMixed(p);
  const before = p.draft();
  p.input("cfg-mapping", x + "|123");
  p.get("mapping-stage").onclick();
  assert.match(p.errors.pop(), /现有草稿/);
  assert.equal(mapping.value, x + "|123");
  assert.deepEqual(p.posts, []);
  const leaving = p.ui.navigateTo("settings");
  p.decide(true);
  await leaving;
  assert.equal(p.get("cfg-mapping"), undefined);
  p.fillNumbers();
  await p.ui.saveSet();
  assert.equal(p.posts.length, 1);
  assert.equal(p.posts[0].endpoint, "settings/update");
  assert.ok(!("steam_group_mapping" in p.posts[0].payload));
  await p.ui.navigateTo("groups");
  assert.equal(p.get("cfg-mapping").value, x + "|123");
  assert.deepEqual(p.draft(), before);
});

test("G8: general settings never render or post the daily schedule, even from a stale view", async () => {
  const p = await page();
  p.server.settings = {rank_push_hour: 8, rank_push_minute: 30, fixed_poll_interval: 120};
  await p.ui.navigateTo("settings");
  for (const id of ["cfg-rank_push_hour", "cfg-rank_push_minute", "push-hour", "push-min"]) {
    assert.equal(p.get(id), undefined);
  }
  p.fillNumbers();
  p.get("cfg-fixed_poll_interval").value = "600";
  // A command updated the schedule while the settings form was open.
  p.server.settings = {...p.server.settings, rank_push_hour: 21, rank_push_minute: 45};
  p.server.save = () => {
    Object.assign(p.server.settings, p.posts.at(-1).payload);
    return {ok: true};
  };
  await p.ui.saveSet();
  assert.equal(p.posts.length, 1);
  const [{endpoint, payload}] = p.posts;
  assert.equal(endpoint, "settings/update");
  assert.equal(payload.fixed_poll_interval, 600);
  assert.ok(!("rank_push_hour" in payload || "rank_push_minute" in payload));
  assert.equal(p.server.settings.rank_push_hour, 21);
  assert.equal(p.server.settings.rank_push_minute, 45);
  assert.deepEqual(p.errors, []);
});

test("G8: daily push rejects invalid, empty and fractional fields without a request", async () => {
  const p = await page();
  p.server.push = {rank_push_hour: 8, rank_push_minute: 30};
  await p.ui.navigateTo("push");
  for (const [h, m] of [[25, 60], [24, 0], [0, 60], [-1, 0], [8, -1], [1.5, 30], [8, 0.5], ["", 30], [8, ""]]) {
    p.get("push-hour").value = String(h);
    p.get("push-min").value = String(m);
    await p.ui.updPush();
    assert.match(p.errors.pop(), /0–23.*0–59/);
  }
  assert.deepEqual(p.posts, []);
});

test("G8: daily push accepts both boundaries and reads the saved pair after reopening", async () => {
  const p = await page();
  p.server.push = {rank_push_hour: 8, rank_push_minute: 30, rank_push_all: true,
    rank_push_groups: ["A"], all_groups: ["A", "B"]};
  p.server.save = () => {
    Object.assign(p.server.push, p.posts.at(-1).payload);
    return {ok: true, ...p.server.push};
  };
  await p.ui.navigateTo("push");
  for (const [h, m] of [[0, 0], [23, 59]]) {
    p.get("push-hour").value = String(h);
    p.get("push-min").value = String(m);
    await p.ui.updPush();
    assert.deepEqual(p.posts.at(-1), {endpoint: "push/update", payload: {rank_push_hour: h, rank_push_minute: m}});
    await p.ui.navigateTo("test");
    await p.ui.navigateTo("push");
    assert.equal(p.get("push-hour").valueAsNumber, h);
    assert.equal(p.get("push-min").valueAsNumber, m);
    await p.ui.updPush(); // no changes
  }
  assert.equal(p.posts.length, 2);
  assert.ok(p.get("push-rank-scope"));
  assert.match(p.get("push-group-list").innerHTML, /checked.*群A.*群B/);
  assert.deepEqual(p.errors, []);
});

test("G8: daily push only patches changed fields and keeps edits made during a save", async () => {
  const p = await page();
  p.server.push = {rank_push_hour: 8, rank_push_minute: 30};
  await p.ui.navigateTo("push");
  let finish;
  p.server.save = () => new Promise(resolve => { finish = resolve; });
  p.get("push-hour").value = "21";
  const saving = p.ui.updPush();
  await p.ui.updPush();
  p.get("push-hour").value = "22";
  finish({ok: true, rank_push_hour: 21, rank_push_minute: 45});
  await saving;
  assert.deepEqual(p.posts, [{endpoint: "push/update", payload: {rank_push_hour: 21}}]);
  assert.equal(p.get("push-hour").valueAsNumber, 22);
  assert.equal(p.get("push-min").valueAsNumber, 45);
  p.get("push-hour").value = "21";
  p.get("push-min").value = "15";
  p.server.save = () => ({ok: false, error: "配置保存失败"});
  await p.ui.updPush();
  assert.deepEqual(p.posts[1], {endpoint: "push/update", payload: {rank_push_minute: 15}});
  assert.match(p.errors.pop(), /保存失败/);
  assert.equal(p.get("push-min").valueAsNumber, 15);
  p.get("push-min").value = "45";
  await p.ui.updPush();
  assert.equal(p.posts.length, 2);
});

test("G8: mapping read failure is not an empty list; reload and navigation protect unsaved input", async () => {
  const p = await page();
  p.server.settingsError = "读取超时";
  const field = await p.openMapping();
  assert.equal(field.disabled, true);
  assert.match(p.get("mapping-status").textContent, /读取超时/);
  p.get("mapping-stage").onclick();
  assert.equal(p.get("draft-submit").disabled, true);
  p.server.settingsError = "";
  p.server.settings = {steam_group_mapping: "unexpected"};
  await p.get("mapping-reload").onclick();
  assert.equal(field.disabled, true);
  p.server.settings = {steam_group_mapping: [x + "|123"]};
  await p.get("mapping-reload").onclick();
  assert.equal(field.value, x + "|123");
  assert.equal(p.unload(), false);
  p.get("mapping-stage").onclick();
  assert.match(p.get("mapping-status").textContent, /没有变更/);
  p.input("cfg-mapping", "");
  assert.equal(p.unload(), true);
  const reload = p.get("mapping-reload").onclick();
  p.decide(false);
  await reload;
  assert.equal(field.value, "");
  const leaving = p.ui.navigateTo("test");
  p.decide(true);
  await leaving;
  assert.equal(p.unload(), true);
  await p.ui.navigateTo("groups");
  assert.equal(p.get("advanced-import").open, true);
  assert.equal(p.get("cfg-mapping").value, "");
  const reset = p.get("mapping-reload").onclick();
  p.decide(true);
  await reset;
  assert.equal(p.get("cfg-mapping").value, x + "|123");
  assert.equal(p.unload(), false);
  assert.deepEqual(p.posts, []);
});

test("G8: mapping uses the common review, pins original rows and saves just the list once", async () => {
  const p = await page();
  const existing = " " + x + "|123 ", added = y + "|bot:GroupMessage:0_456";
  p.server.settings = {steam_group_mapping: [existing], retry_times: 7};
  const field = await p.openMapping();
  assert.equal(field.value, existing);
  p.input("cfg-mapping", existing + "\n\n" + added + "\n" + added);
  p.get("mapping-stage").onclick();
  assert.match(p.get("draft-count").textContent, /高级导入/);
  assert.match(p.get("draft-items").children[0].textContent, /增量导入[\s\S]*新增 1 行/);
  p.ui.stageGroupRemoval("B", x);
  assert.match(p.errors.pop(), /独立批次/);
  await p.confirm("draft-submit", false);
  assert.equal(p.posts.length, 0);
  assert.equal(p.get("draft-submit").disabled, false);
  assert.equal(p.get("advanced-import").inert, true);
  const submit = p.get("draft-submit").onclick;
  p.server.save = () => {
    p.server.settings.steam_group_mapping = [existing, added];
    return {ok: true, warning: "配置已保存，部分映射未导入"};
  };
  const saving = submit();
  p.decide(true);
  await submit();
  await saving;
  assert.deepEqual(p.posts, [{endpoint: "settings/update", payload: {steam_group_mapping: [existing, added]}}]);
  assert.equal(p.reads.filter(r => r === "groups").length, 2);
  assert.equal(p.reads.filter(r => r === "bindings").length, 2);
  assert.equal(p.reads.filter(r => r === "settings").length, 3);
  assert.equal(field.value, existing + "\n" + added);
  assert.match(p.get("quick-result").textContent, /部分映射未导入/);
  assert.equal(p.unload(), false);
  assert.equal(p.get("draft-submit").disabled, true);
  assert.equal(p.get("advanced-import").inert, false);
});

test("G8: removing the last mapping edits the list, not a live monitor", async () => {
  const p = await page();
  p.server.settings.steam_group_mapping = [x + "|123"];
  await p.openMapping();
  p.input("cfg-mapping", "");
  p.get("mapping-stage").onclick();
  p.server.save = () => {
    p.server.settings.steam_group_mapping = [];
    return {ok: true};
  };
  await p.confirm();
  assert.match(p.dialogs[0], /不会停止监控[\s\S]*移出清单 1 行/);
  assert.deepEqual(p.posts, [{endpoint: "settings/update", payload: {steam_group_mapping: []}}]);
  assert.equal(p.get("cfg-mapping").value, "");
  assert.deepEqual(p.visible(), [x, y]);
  assert.equal(p.unload(), false);
});

test("G8: mapping rejects stale data after confirmation and never overwrites the other list", async () => {
  const p = await page();
  const field = await p.openMapping();
  p.input("cfg-mapping", x + "|123");
  p.get("mapping-stage").onclick();
  const done = p.get("draft-submit").onclick();
  p.server.settings.steam_group_mapping = [y + "|456"];
  p.decide(true);
  await done;
  assert.match(p.get("draft-status").textContent, /已变化.*未提交/);
  assert.deepEqual(p.posts, []);
  p.get("draft-undo").onclick();
  assert.equal(field.value, x + "|123");
  const reload = p.get("mapping-reload").onclick();
  p.decide(true);
  await reload;
  assert.equal(field.value, y + "|456");
});

test("G8: mapping save failure retains the batch and undo returns editable text", async () => {
  const p = await page();
  const field = await p.openMapping();
  p.input("cfg-mapping", x + "|123");
  p.get("mapping-stage").onclick();
  p.server.save = () => ({status: "error", message: "插件配置保存失败"});
  await p.confirm();
  assert.match(p.get("draft-status").textContent, /插件配置保存失败.*已保留草稿/);
  assert.equal(p.posts.length, 1);
  assert.equal(p.get("draft-submit").disabled, false);
  await p.confirm("draft-clear", false);
  assert.equal(p.get("advanced-import").inert, true);
  p.get("draft-undo").onclick();
  assert.equal(p.get("advanced-import").inert, false);
  assert.equal(field.value, x + "|123");
  assert.equal(p.unload(), true);
});

for (const lost of [false, true]) {
  test("G8: mapping recovery uses reads only after " + (lost ? "lost response" : "failed read-back"), async () => {
    const p = await page();
    const field = await p.openMapping();
    p.input("cfg-mapping", x + "|123");
    p.get("mapping-stage").onclick();
    p.server.save = () => {
      p.server.settings.steam_group_mapping = [x + "|123"];
      if (lost) throw new Error("连接中断");
      p.server.settingsError = "回读超时";
      return {ok: true};
    };
    await p.confirm();
    assert.match(p.get("draft-status").textContent, lost ? /结果未知/ : /已保存.*回读超时/);
    assert.match(p.get("draft-read").textContent, /映射和关系/);
    assert.equal(p.get("draft-submit").disabled, true);
    await p.get("draft-submit").onclick();
    p.server.settingsError = "";
    await p.get("draft-read").onclick();
    assert.equal(p.get("draft-submit").disabled, true);
    assert.equal(p.get("draft-read").hidden, true);
    assert.equal(field.value, x + "|123");
    assert.equal(p.posts.length, 1);
    assert.equal(p.unload(), false);
  });
}

test("G7: independent operations and navigation cannot replace the active draft confirmation", async () => {
  const p = await page();
  editMixed(p);
  const before = p.draft();
  const submitting = p.get("draft-submit").onclick();
  await p.ui.delGroup("A");
  await p.ui.navigateTo("test");
  assert.equal(p.dialogs.length, 1);
  assert.match(p.dialogs[0], /确认提交/);
  p.decide(false);
  await submitting;
  assert.deepEqual(p.draft(), before);
  assert.equal(p.unload(), true);
  assert.deepEqual(p.posts, []);
  await p.confirm();
  assert.equal(p.unload(), false);
  assert.equal(p.posts.length, 1);
});

test("G7: independent confirmation and in-flight request exclude concurrent edits until read-back", async () => {
  const p = await page();
  p.check(x);
  let finish;
  p.server.save = () => new Promise(resolve => { finish = resolve; });
  p.ui.delGroup("C");
  assert.deepEqual(p.posts, []);
  assert.deepEqual(p.dialogs, []);
  const pending = p.get("draft-submit").onclick();
  assert.match(p.dialogs[0], /整群删除.*[\s\S]*移除此群分发/);
  assert.equal(p.get("monitored-panel").inert, true);
  p.toggle(p.box("D"));
  assert.deepEqual(p.draft(), []);
  p.decide(true);
  await new Promise(resolve => setImmediate(resolve));
  await p.ui.delGroup("C");
  await p.ui.navigateTo("test");
  assert.equal(p.unload(), true);
  assert.equal(p.dialogs.length, 1);
  assert.deepEqual(p.posts, [{endpoint: "groups/delete-group", payload: {
    group_id: "C", snapshot: {[y]: {primary: "B", routes: ["C"]}},
  }}]);
  p.server.groups = {A: groups.A, B: groups.B};
  finish({ok: true});
  await pending;
  assert.equal(p.get("monitor-group-count").textContent, "2个监控群");
  assert.equal(p.get("monitored-panel").inert, false);
  assert.equal(p.unload(), false);
  p.toggle(p.box("D"));
  assert.equal(p.draft().length, 1);
});

test("G7: independent import cancellation and unknown responses retain text without replay", async () => {
  const p = await page();
  p.input("quick-group", "D");
  p.get("quick-ids").value = x;
  p.get("add-monitors").onclick();
  await p.confirm("draft-submit", false);
  assert.equal(p.get("quick-ids").value, x);
  assert.deepEqual(p.posts, []);
  p.server.save = () => { throw new Error("连接中断"); };
  await p.confirm();
  assert.match(p.get("draft-status").textContent, /结果未知/);
  assert.equal(p.get("quick-ids").value, x);
  await p.get("draft-submit").onclick();
  p.get("add-monitors").onclick();
  assert.match(p.errors.pop(), /重新读取关系/);
  await p.get("draft-read").onclick();
  assert.equal(p.dialogs.length, 2);
  assert.deepEqual(p.posts, [{endpoint: "groups/import-batch", payload: {group_ids: ["D"], text: x}}]);
});

test("G7: a populated binding modal guards reload and navigation until explicitly closed", async () => {
  const p = await page();
  p.ui.showBindModal(x);
  assert.equal(p.unload(), false);
  p.get("bind-nick").value = "account note";
  assert.equal(p.unload(), true);
  await p.ui.navigateTo("test");
  assert.match(p.errors.pop(), /关闭当前弹窗/);
  assert.equal(p.get("bind-nick").value, "account note");
  p.get("bind-modal").classList.remove("show");
  assert.equal(p.unload(), false);
  assert.deepEqual(p.posts, []);
});

test("G8: group detail prefills the one input and single removal merges into relationship edits", async () => {
  const p = await page();
  const detail = p.get("group-detail").innerHTML;
  assert.match(detail, /prepareGroupInput/);
  assert.match(detail, /stageGroupRemoval/);
  assert.doesNotMatch(detail, /showAddSIDModal|showBatchModal|removeSteamID/);
  p.pick("B");
  await p.ui.prepareGroupInput("A");
  assert.equal(p.get("quick-group").value, "A");
  assert.ok(p.get("quick-input").open && p.get("manual-target").open);
  p.get("quick-ids").value = y;
  const change = p.ui.prepareGroupInput("B");
  p.decide(false);
  await change;
  assert.equal(p.get("quick-group").value, "A");
  assert.equal(p.get("quick-ids").value, y);
  p.check(x);
  p.toggle(p.box("D"));
  p.ui.stageGroupRemoval("B", x);
  p.ui.stageGroupRemoval("B", x);
  assert.deepEqual(p.draft()[0].removed, ["B"]);
  assert.deepEqual(p.posts, []);
  await p.confirm();
  assert.equal(p.posts.length, 1);
  assert.equal(p.posts[0].endpoint, "groups/change-batch");
  assert.deepEqual(p.posts[0].payload.per_player, {[x]: ["B"]});
  assert.deepEqual(p.posts[0].payload.additions.D.players, [x]);
  assert.equal(p.get("quick-ids").value, y);
});

test("G8: staged multi-group import pins order, de-duplicates and sends one confirmed write", async () => {
  const p = await page();
  p.pick("E");
  p.pick("D");
  p.get("quick-ids").value = x + "，" + y + "; " + x + "\n" + y;
  p.get("add-monitors").onclick();
  assert.match(p.get("draft-count").textContent, /添加监控.*1 批/);
  assert.match(p.get("draft-items").children[0].textContent, /0_E、bot:GroupMessage:0_D[\s\S]*玩家 2/);
  p.get("clear-groups").onclick();
  p.pick("C");
  p.ui.stageGroupRemoval("B", x);
  assert.match(p.errors.pop(), /独立批次/);
  await p.ui.unbindQQ(x, "account");
  assert.match(p.errors.pop(), /现有草稿/);
  assert.deepEqual(p.posts, []);
  let finish;
  p.server.save = () => new Promise(resolve => { finish = resolve; });
  const submit = p.get("draft-submit").onclick;
  const done = submit();
  await submit();
  assert.equal(p.dialogs.length, 1);
  p.decide(true);
  await new Promise(resolve => setImmediate(resolve));
  await submit();
  assert.deepEqual(p.posts, [{endpoint: "groups/import-batch", payload: {
    group_ids: [group("E").session, group("D").session], text: x + "\n" + y,
  }}]);
  finish({ok: true, imported: 3, primary: 1, push: 2, skipped: 1, errors: []});
  await done;
  assert.equal(p.get("quick-ids").value, "");
  assert.equal(p.get("draft-submit").disabled, true);
  assert.equal(p.unload(), false);
});

test("G8: manual session and original binding rows survive navigation, partial success is not replayed", async () => {
  const p = await page();
  const session = "custom:GroupMessage:42_external";
  const text = "# example\n" + x + " openid first player\n\nbad";
  p.input("quick-group", session);
  p.select("quick-mode", "lines");
  assert.ok(p.get("delete-monitors").hidden);
  p.get("quick-ids").value = text;
  p.get("add-monitors").onclick();
  const leaving = p.ui.navigateTo("test");
  p.decide(true);
  await leaving;
  await p.ui.navigateTo("groups");
  assert.equal(p.get("quick-mode").value, "lines");
  assert.equal(p.get("quick-ids").value, text);
  assert.equal(p.unload(), true);
  p.server.save = () => ({
    ok: true, imported: 1, primary: 1, push: 0, skipped: 0,
    groups: {external: {primary: 1, push: 0, skipped: 0}},
    inactive: ["external"], errors: ["第4行: 无效SteamID - bad"],
  });
  await p.confirm();
  assert.match(p.dialogs.at(-1), /逐行导入[\s\S]*openid first player/);
  assert.match(p.get("quick-result").textContent, /群 external：主监控 \+1[\s\S]*未启动[\s\S]*部分成功[\s\S]*第4行/);
  assert.equal(p.get("quick-ids").value, "");
  await p.get("draft-submit").onclick();
  assert.deepEqual(p.posts, [{endpoint: "groups/import-batch", payload: {group_ids: [session], text}}]);
});

test("G8: total row failure retains input for correction and explicit rejection preserves the batch", async () => {
  const p = await page();
  p.input("quick-group", "A");
  p.get("quick-ids").value = "bad";
  p.get("add-monitors").onclick();
  p.server.save = () => ({ok: true, imported: 0, primary: 0, push: 0, skipped: 0, errors: ["第1行: 无效"]});
  await p.confirm();
  assert.match(p.get("quick-result").textContent, /第1行/);
  assert.match(p.get("draft-status").textContent, /保留草稿/);
  p.get("draft-undo").onclick();
  assert.equal(p.get("quick-input").inert, false);
  assert.equal(p.get("quick-ids").value, "bad");
  p.get("quick-ids").value = x;
  p.get("add-monitors").onclick();
  p.server.save = () => ({ok: false, error: "保存失败"});
  await p.confirm();
  assert.match(p.get("draft-status").textContent, /保存失败.*保留草稿/);
  await p.confirm("draft-clear", false);
  assert.equal(p.get("draft-submit").disabled, false);
  await p.confirm("draft-clear");
  assert.equal(p.get("draft-submit").disabled, true);
  assert.equal(p.get("quick-ids").value, x);
  assert.equal(p.posts.length, 2);
});

test("G8: session changes during confirmation block staged input deletion", async () => {
  const p = await page();
  p.pick("A");
  p.get("quick-ids").value = x + " " + x;
  p.get("delete-monitors").onclick();
  const submit = p.get("draft-submit").onclick();
  assert.match(p.dialogs[0], /按输入移除[\s\S]*清理对应绑定/);
  p.server.directory = [{...group("A"), session: "other:GroupMessage:0_A"}];
  await p.refresh();
  p.decide(true);
  await submit;
  assert.deepEqual(p.posts, []);
  assert.match(p.get("draft-status").textContent, /会话已变化/);
  await p.get("draft-read").onclick();
  p.get("draft-undo").onclick();
  p.input("quick-group", "A");
  p.get("delete-monitors").onclick();
  p.server.save = () => ({ok: true, removed: 1, skipped: 0,
    groups: {A: {removed: 1, skipped: 0}}, promoted: {[x]: "B"}});
  await p.confirm();
  assert.deepEqual(p.posts, [{endpoint: "groups/delete-batch", payload: {group_ids: ["A"], steamids: [x]}}]);
  assert.match(p.get("quick-result").textContent, /群 A：删除 1[\s\S]*新主监控群 B/);
});

test("G8: whole-group scope is reviewed, cancellable and invalidated by added members", async () => {
  const p = await page();
  p.ui.delGroup("B");
  assert.equal(p.unload(), true);
  assert.match(p.get("draft-items").children[0].textContent, /影响 2.*[\s\S]*移除此群分发[\s\S]*自动晋升/);
  await p.confirm("draft-submit", false);
  assert.equal(p.get("draft-submit").disabled, false);
  p.server.groups = {...groups, B: [...groups.B, {sid: "new"}]};
  await p.render();
  await p.get("draft-submit").onclick();
  assert.match(p.get("draft-status").textContent, /监控关系已变化/);
  assert.equal(p.dialogs.length, 1);
  assert.deepEqual(p.posts, []);
  await p.get("draft-read").onclick();
  p.get("draft-undo").onclick();
  assert.equal(p.unload(), false);
});

test("G7: binding modal and note changes work after explicitly clearing a draft", async () => {
  const p = await page();
  editMixed(p);
  await p.confirm("draft-clear");
  p.ui.showBindModal(x);
  p.get("bind-qq").value = "account";
  await p.get("bind-confirm").onclick();
  assert.equal(p.get("bind-modal").classList.contains("show"), false);
  const editing = p.ui.editBindNick(x, "account", "");
  p.get("page-dialog-input").value = "new note";
  p.decide(true);
  await editing;
  const cancel = p.ui.unbindQQ(x, "account");
  p.decide(false);
  await cancel;
  assert.deepEqual(p.posts, [
    {endpoint: "bindings/add", payload: {steamid: x, qq: "account", nickname: ""}},
    {endpoint: "bindings/update", payload: {qq: "account", nickname: "new note"}},
  ]);
  assert.deepEqual(p.errors, []);
});
