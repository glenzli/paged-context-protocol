import { operationLabel } from "./console-presentation.js";

const MEMORY_GROUPS = [
  ["Search and read", ["search_pages", "semantic_search", "match_intent", "context_query", "read_pages", "get_page", "list_pages", "browse_index", "browse_content_pages", "browse_retrieval_pages", "expand_graph"]],
  ["Durable capture", ["capture"]],
  ["Candidate submissions", ["submit_candidate", "submit_candidates", "submit_experience"]],
  ["Temporary activity", ["read_activity", "publish_activity"]],
];
const MEMORY_OPERATIONS = new Set([
  ...MEMORY_GROUPS.flatMap(([, operations]) => operations),
  "ingest_page", "write_page", "create_page", "revise_page", "update_page", "write_summary", "link_pages", "submit_feedback",
]);
const SERVICE_CHECKS = new Set([
  "describe", "health_check", "health_snapshot", "integrity_check", "list_scopes", "page_count",
  "content_char_count", "content_library_summary", "query_audit_summary", "query_access_log", "access_log",
  "inspect_context_inbox", "inspect_context_inbox_summary", "inspect_activity", "inspect_context_policies",
  "inspect_candidate", "inspect_candidate_synthesis", "current_revision_id", "active_revision_retention_leases",
]);

export const AUDIT_GROUPS = ["Memory requests", "Service and scope checks", "Other requests"];
export const SHARED_CLIENT = "chatgpt:pcp";

export function auditClientLabel(principal) {
  return principal.principalId === SHARED_CLIENT ? "ChatGPT / Codex" : (principal.displayName || principal.principalId);
}

export function auditRequestGroup(operation) {
  if (MEMORY_OPERATIONS.has(operation)) return AUDIT_GROUPS[0];
  if (SERVICE_CHECKS.has(operation)) return AUDIT_GROUPS[1];
  return AUDIT_GROUPS[2];
}

// This projection consumes Runtime's aggregates, independent of timeline pages and decisions.
export function memoryRequestCounts(operations) {
  const counts = new Map(operations.map(item => [item.operation, item.eventCount]));
  return MEMORY_GROUPS.map(([label, names]) => {
    const items = names.map(operation => ({ operation, count: counts.get(operation) || 0 }));
    return { label, items, count: items.reduce((sum, item) => sum + item.count, 0) };
  });
}

export function createRequestActivity({ request, byId, element, t, formatNumber, formatTime, openRequest }) {
  const hours = byId("request-activity-period");
  const clientSelect = byId("request-activity-client");
  const refresh = byId("request-activity-refresh");
  const grid = byId("request-activity-grid");
  const status = byId("request-activity-status");
  const names = new Map();
  let phase = "idle", snapshot = null, pending = null;

  function option(value, label) {
    const item = element("option", "", label);
    item.value = value;
    return item;
  }

  function requestButton(item, style = "operation") {
    const button = element("button", `request-activity-${style}`);
    const label = operationLabel(item.operation, t);
    const count = formatNumber(item.count);
    button.type = "button";
    button.disabled = !item.count;
    if (style === "total-link") {
      const arrow = element("span", "", "↗");
      arrow.setAttribute("aria-hidden", "true");
      button.setAttribute("aria-label", `${label} · ${count}`);
      button.title = label;
      button.append(element("b", "", count), arrow);
    } else button.append(element("span", "", label), element("b", "", count));
    button.onclick = () => openRequest({
      operation: item.operation, since: snapshot.since, until: snapshot.until,
      principalId: clientSelect.value, clientName: names.get(clientSelect.value),
    });
    return button;
  }

  function render() {
    refresh.disabled = phase === "loading";
    const refreshLabel = t(phase === "loading" ? "Loading" : phase === "error" ? "Retry" : "Refresh requests");
    byId("request-activity-refresh-label").textContent = refreshLabel;
    refresh.setAttribute("aria-label", refreshLabel);
    refresh.title = refreshLabel;
    const selected = clientSelect.value;
    const clients = snapshot?.clients.map(item => item.principal.principalId) || [];
    if (selected && !clients.includes(selected)) clients.push(selected);
    clientSelect.replaceChildren(option("", t("All clients")), ...clients.map(id => option(id, names.get(id) || id)));
    clientSelect.value = selected;
    byId("request-activity-shared").hidden = selected ? selected !== SHARED_CLIENT : !clients.includes(SHARED_CLIENT);
    grid.hidden = phase !== "ready";
    byId("request-activity-footnote").hidden = phase !== "ready";
    status.hidden = phase === "ready";
    status.textContent = t(({ idle: "Not loaded", loading: "Loading memory requests…", error: "Could not load memory requests." })[phase] || "");
    status.classList.toggle("request-activity-error", phase === "error");
    if (phase !== "ready") return;

    byId("request-activity-through").textContent = t("Through {time}").replace("{time}", formatTime(snapshot.until));
    grid.replaceChildren(...memoryRequestCounts(snapshot.operations).map(group => {
      const card = element("section", "request-activity-card");
      card.append(element("h3", "", t(group.label)));
      if (group.label === "Temporary activity") {
        const split = element("div", "request-activity-split");
        split.append(...group.items.map(item => requestButton(item, "count")));
        card.append(split);
        return card;
      }
      const visible = group.items.filter(item => item.count).sort((left, right) => right.count - left.count);
      if (group.label !== "Search and read" && visible.length === 1) {
        card.append(requestButton(visible[0], "total-link"));
        return card;
      }
      card.append(element("div", "request-activity-total", formatNumber(group.count)));
      const operations = element("div", "request-activity-operations");
      operations.append(...visible.slice(0, 3).map(item => requestButton(item)));
      if (visible.length > 3) {
        const more = element("details", "request-activity-more");
        more.append(element("summary", "", t("More operations ({count})").replace("{count}", formatNumber(visible.length - 3))));
        more.append(...visible.slice(3).map(item => requestButton(item)));
        operations.append(more);
      }
      card.append(operations);
      return card;
    }));
  }

  function load() {
    const params = new URLSearchParams({ hours: hours.value || "168" });
    if (clientSelect.value) params.set("principalId", clientSelect.value);
    const key = params.toString();
    if (pending?.key === key) return pending.promise;
    pending?.controller.abort();
    const attempt = { key, controller: new AbortController() };
    pending = attempt;
    phase = "loading";
    render();
    attempt.promise = Promise.resolve().then(async () => {
      const timeout = setTimeout(() => attempt.controller.abort(), 20_000);
      try {
        const result = await request(`/api/access/summary?${params}`, { signal: attempt.controller.signal });
        if (pending !== attempt) return;
        if (!Array.isArray(result?.operations) || !Array.isArray(result.clients)
            || !Number.isFinite(Date.parse(result.since)) || !Number.isFinite(Date.parse(result.until))) {
          throw new Error("Invalid access summary");
        }
        snapshot = result;
        for (const { principal } of snapshot.clients) names.set(principal.principalId, auditClientLabel(principal));
        phase = "ready";
      } catch {
        if (pending === attempt) phase = "error";
      } finally {
        clearTimeout(timeout);
        if (pending === attempt) {
          pending = null;
          render();
        }
      }
    });
    return attempt.promise;
  }

  hours.addEventListener("change", load);
  clientSelect.addEventListener("change", load);
  refresh.addEventListener("click", load);
  render();
  return { load, render };
}
