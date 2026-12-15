import assert from "node:assert/strict";
import test from "node:test";
import { auditClientLabel, auditRequestGroup, createRequestActivity, memoryRequestCounts } from "../src/request-activity.js";

const summary = {
  since: "2026-12-08T02:00:00Z", until: "2026-12-15T02:00:00Z",
  clients: [{ principal: { principalId: "chatgpt:pcp", displayName: "Legacy display name" } }],
  operations: Object.entries({ describe: 1400, search_pages: 98, semantic_search: 45, read_pages: 32, capture: 78, submit_experience: 4, read_activity: 82, publish_activity: 607, list_scopes: 15, future_unknown: 20 })
    .map(([operation, eventCount]) => ({ operation, eventCount })),
};

test("overview counts consume aggregate operations and keep temporary reads and writes distinct", () => {
  const cards = memoryRequestCounts(summary.operations);
  assert.deepEqual(cards.map(item => item.count), [175, 78, 4, 689]);
  assert.deepEqual(cards.at(-1).items, [{ operation: "read_activity", count: 82 }, { operation: "publish_activity", count: 607 }]);
  assert.equal(auditRequestGroup("describe"), "Service and scope checks");
  assert.equal(auditRequestGroup("list_scopes"), "Service and scope checks");
  assert.equal(auditRequestGroup("future_unknown"), "Other requests");
  assert.equal(auditClientLabel(summary.clients[0].principal), "ChatGPT / Codex");
  assert.deepEqual(memoryRequestCounts([]).map(item => item.count), [0, 0, 0, 0]);
});

class Node {
  constructor(tag, className, textContent = "") {
    Object.assign(this, { tag, className, textContent, value: "", children: [], handlers: {} });
    this.classList = { toggle: () => {} };
  }
  addEventListener(event, handler) { this.handlers[event] = handler; }
  setAttribute(name, value) { this[name] = value; }
  append(...items) { this.children.push(...items); }
  replaceChildren(...items) { this.children = items; }
}

const walk = node => [node, ...node.children.flatMap(walk)];
const text = node => walk(node).map(item => item.textContent).filter(Boolean).join(" ");

function fixture(request) {
  const nodes = new Map(), opened = [];
  const byId = id => { if (!nodes.has(id)) nodes.set(id, new Node()); return nodes.get(id); };
  byId("request-activity-period").value = "168";
  const view = createRequestActivity({
    request, byId, element: (...args) => new Node(...args), t: value => value,
    formatNumber: String, formatTime: String, openRequest: details => opened.push(details),
  });
  return { view, byId, opened };
}

test("drilldown uses the selected client's exact operation and server window", async () => {
  const urls = [];
  const { view, byId, opened } = fixture(async url => { urls.push(new URL(url, "http://localhost")); return summary; });
  await Promise.all([view.load(), view.load()]);
  assert.equal(urls.length, 1);
  assert.equal(urls[0].searchParams.get("hours"), "168");
  byId("request-activity-client").value = "chatgpt:pcp";
  await byId("request-activity-client").handlers.change();
  assert.equal(urls[1].searchParams.get("principalId"), "chatgpt:pcp");
  assert.equal(byId("request-activity-shared").hidden, false);
  const grid = byId("request-activity-grid");
  assert.match(text(grid), /Search and read 175.*Durable capture 78.*Candidate submissions 4.*Read activity 82 Publish activity 607/);
  assert.doesNotMatch(text(grid), /1400|future_unknown|Inspect service/);
  walk(grid).find(node => node.tag === "button" && text(node).includes("Publish activity")).onclick();
  assert.deepEqual(opened, [{ operation: "publish_activity", since: summary.since, until: summary.until, principalId: "chatgpt:pcp", clientName: "ChatGPT / Codex" }]);
});

test("a failed or superseded summary does not display zero or overwrite the selected period", async () => {
  const calls = [];
  const { view, byId } = fixture((url, options) => new Promise((resolve, reject) => { calls.push({ options, resolve, reject }); }));
  const first = view.load();
  await Promise.resolve();
  byId("request-activity-period").value = "24";
  const second = byId("request-activity-period").handlers.change();
  await Promise.resolve();
  assert.equal(calls[0].options.signal.aborted, true);
  calls[1].reject(new Error("unavailable"));
  await second;
  calls[0].resolve(summary);
  await first;
  assert.equal(byId("request-activity-grid").hidden, true);
  assert.equal(byId("request-activity-status").textContent, "Could not load memory requests.");
  const retry = byId("request-activity-refresh").handlers.click();
  await Promise.resolve();
  calls[2].resolve({ ...summary, operations: [] });
  await retry;
  assert.equal(byId("request-activity-grid").hidden, false);
  assert.match(text(byId("request-activity-grid")), /Search and read 0.*Read activity 0 Publish activity 0/);
});
