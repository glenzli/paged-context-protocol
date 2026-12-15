import { operationLabel, technicalDetails, scopeLabel } from "./console-presentation.js";
import { AUDIT_GROUPS, SHARED_CLIENT, auditClientLabel, auditRequestGroup } from "./request-activity.js";

const DECISIONS = { allowed: "Allowed", denied: "Denied", failed: "Failed" };

// Owns audit filters, page cursors and lazy request details.
export function createAccessView({ api, byId, element, t, formatTime, formatNumber, showError, scopeName = value => value }) {
  const view = byId("access-view"), period = byId("access-period"), operation = byId("access-operation");
  const clientSelect = byId("access-client"), health = byId("access-health"), rows = byId("access-rows");
  const more = byId("access-more"), retry = byId("access-retry");
  const knownOperations = new Set(), clientNames = new Map();
  const openGroups = new Set();
  let current = null, events = [], scopeNames = {}, cursor = null, pending = null;
  let principalId = "", since = "", until = "", selectedOperation = "";
  let phase = "idle", queryKey = "";

  function viewName() { return view.value || "requests"; }
  function unit() { return t(viewName() === "requests" ? "requests" : "events"); }
  function filters() {
    const params = new URLSearchParams({ limit: "50", view: viewName(), includeHealthChecks: String(health.checked) });
    if (principalId) params.set("principalId", principalId);
    if (since) params.set("since", since);
    if (until) params.set("until", until);
    if (selectedOperation) params.set("operation", selectedOperation);
    return params;
  }

  function option(value, label) {
    const item = element("option", "", label);
    item.value = value;
    return item;
  }

  function renderControls() {
    byId("access-reset").hidden = !principalId && !since && !selectedOperation && !health.checked && viewName() === "requests";
    const windowLabel = byId("access-window");
    windowLabel.hidden = !until;
    windowLabel.textContent = until ? t("{start} – {end}").replace("{start}", formatTime(since)).replace("{end}", formatTime(until)) : "";
    const pinned = byId("access-overview-period");
    pinned.hidden = pinned.disabled = !until;
    byId("access-shared").hidden = principalId ? principalId !== SHARED_CLIENT : !current?.clients.some(({ principal }) => principal.principalId === SHARED_CLIENT);

    const foundClients = current?.clients || [];
    const foundIds = new Set(foundClients.map(({ principal }) => principal.principalId));
    const allCount = foundClients.reduce((sum, item) => sum + item.eventCount, 0);
    const options = [option("", current ? `${t("All clients")} · ${formatNumber(allCount)}` : t("All clients"))];
    options.push(...foundClients.map(({ principal, eventCount, lastAccessAt }) => {
      const item = option(principal.principalId, `${auditClientLabel(principal)} · ${formatNumber(eventCount)}`);
      item.title = `${t("Last access")} · ${formatTime(lastAccessAt)}`;
      return item;
    }));
    if (principalId && !foundIds.has(principalId)) options.push(option(principalId, clientNames.get(principalId) || principalId));
    clientSelect.replaceChildren(...options);
    clientSelect.value = principalId;

    const choices = [...knownOperations].sort((a, b) => operationLabel(a, t).localeCompare(operationLabel(b, t)));
    const operationOption = value => option(value, operationLabel(value, t));
    const groups = viewName() === "requests" ? AUDIT_GROUPS.map(label => {
      const group = element("optgroup");
      group.label = t(label);
      group.append(...choices.filter(value => auditRequestGroup(value) === label).map(operationOption));
      return group;
    }).filter(group => group.children.length) : choices.map(operationOption);
    operation.replaceChildren(option("", t("All operations")), ...groups);
    operation.value = selectedOperation;
  }

  function selectOperation(value) {
    selectedOperation = value;
    if (value) knownOperations.add(value);
    return load();
  }

  function renderSummary() {
    const summary = byId("access-summary");
    const items = current?.operations || [];
    summary.hidden = items.length === 0 || Boolean(selectedOperation);
    if (summary.hidden) { summary.replaceChildren(); return; }
    const groups = viewName() === "requests" ? AUDIT_GROUPS.map(label => [label, items.filter(item => auditRequestGroup(item.operation) === label)])
      : [["Operations", items]];
    summary.replaceChildren(...groups.filter(([, values]) => values.length).map(([label, values]) => {
      const details = element("details", "access-operation-group");
      details.setAttribute("name", "access-operation-groups");
      details.open = openGroups.has(label);
      const heading = element("summary", "", t(label));
      heading.append(element("b", "", formatNumber(values.reduce((total, item) => total + item.eventCount, 0))));
      const list = element("div", "access-operation-list");
      for (const {operation, eventCount} of values) {
        const button = element("button", "compact-button secondary-button", `${operationLabel(operation, t)} · ${formatNumber(eventCount)}`);
        button.type = "button";
        button.onclick = () => {
          void selectOperation(operation).catch(showError);
          byId("access-operation").focus();
        };
        list.append(button);
      }
      details.append(heading, list);
      details.addEventListener("toggle", () => {
        if (details.open) openGroups.add(label);
        else openGroups.delete(label);
      });
      return details;
    }));
  }

  function scopeDetails(event) {
    const scopes = event.scopes;
    const names = Object.fromEntries(scopes.map(scope => [scope, scopeNames[scope] || t("Unknown scope")]));
    const sessionScopes = event.telemetry?.request?.root && event.telemetry.request.internalOperations === 0;
    const details = element("details", "access-scope-details");
    const summary = element("summary", "", t(sessionScopes ? "Session scopes" : "Recorded request scopes"));
    summary.append(element("span", "muted", " · "),
      element("span", "access-scope-count", t("{count} scopes in total").replace("{count}", formatNumber(scopes.length))));
    details.append(summary);
    if (sessionScopes) details.append(element("p", "muted", t("These scopes describe the session's permissions. The request recorded zero per-scope storage operations.")));
    else if (event.telemetry?.request?.root) details.append(element("p", "muted", t("These scopes are audit attribution. Internal operations show the recorded storage calls.")));
    const list = element("ul", "access-scope-list");
    for (const scope of scopes) {
      const item = element("li");
      item.append(scopeLabel(element, [scope], scopeName, "span", "", names), element("code", "", scope));
      list.append(item);
    }
    details.append(list);
    return details;
  }

  function attachOperations(panel, request) {
    const totals = [["Internal operations", request.internalOperations], ["Batch reads", request.batchReads], ["Single reads", request.singleReads], ["Page visits", request.pageVisits]];
    panel.append(element("div", "muted", totals.map(([name, value]) => `${t(name)} · ${formatNumber(value)}`).join("  /  ")));
    if (!request.internalOperations) return;

    const list = element("div", "access-internal-operations");
    const moreChildren = element("button", "compact-button secondary-button", t("Load more"));
    moreChildren.type = "button";
    moreChildren.hidden = true;
    panel.append(list, moreChildren);
    let started = false, busy = false, next = null;
    async function loadChildren() {
      if (busy) return;
      busy = true;
      moreChildren.disabled = true;
      list.setAttribute("aria-busy", "true");
      try {
        const params = new URLSearchParams({ view: "operations", requestId: request.id, limit: "25", includeHealthChecks: "true" });
        if (next) params.set("cursor", next);
        const result = await api(`/api/access?${params}`);
        for (const event of result.events) {
          const item = element("div");
          item.append(element("div", "", `${formatTime(event.occurredAt)} · ${operationLabel(event.operation, t)} · ${t(DECISIONS[event.decision] || event.decision)}`),
            technicalDetails(element, t("Identifiers and implementation"), [
              [t("Operation identifier"), event.operation], [t("Occurred"), event.occurredAt],
              [t("Duration"), event.telemetry && `${event.telemetry.durationMs} ms`],
              [t("Input"), event.telemetry?.inputCount], [t("Read projections"), event.telemetry?.projections?.join(", ")],
            ]));
          list.append(item);
        }
        if (!started && !result.events.length) list.append(element("div", "muted", t("No retained internal operations")));
        started = true;
        next = result.nextCursor;
        moreChildren.hidden = !next;
        moreChildren.textContent = t("Load more");
      } catch (error) {
        moreChildren.hidden = false;
        moreChildren.textContent = t("Retry");
        if (panel.isConnected) showError(error);
      } finally {
        busy = false;
        moreChildren.disabled = false;
        list.setAttribute("aria-busy", "false");
      }
    }
    moreChildren.onclick = () => void loadChildren();
    return () => { if (!started) void loadChildren(); };
  }

  function cell(className, text) {
    const item = element("td", className, text);
    item.setAttribute("role", "cell");
    return item;
  }

  function eventRows(event) {
    const row = element("tr", "access-event-row");
    row.setAttribute("role", "row");
    const isServiceCheck = viewName() === "requests" && auditRequestGroup(event.operation) === AUDIT_GROUPS[1];
    const expandedRow = element("tr", "access-expanded-row");
    expandedRow.setAttribute("role", "row");
    expandedRow.hidden = true;
    const panel = cell("access-expanded-panel");
    panel.colSpan = 5;
    panel.id = `access-detail-${event.eventId}`;
    expandedRow.append(panel);

    const decision = cell("access-result");
    decision.append(element("span", `access-decision access-decision-${event.decision}`, t(DECISIONS[event.decision] || event.decision)));
    const label = operationLabel(event.operation, t);
    const toggle = element("button", "access-detail-button", t("Details"));
    toggle.type = "button";
    toggle.setAttribute("aria-expanded", "false");
    toggle.setAttribute("aria-controls", panel.id);
    toggle.setAttribute("aria-label", t("Details for {operation}").replace("{operation}", label));
    const detailCell = cell("access-detail-cell");
    detailCell.append(toggle);

    const operationCell = cell("access-operation-cell", label);
    if (isServiceCheck) operationCell.append(element("span", "access-check-label", t("Service check")));
    row.append(cell("access-time", formatTime(event.occurredAt)), cell("access-event-client", auditClientLabel(event.principal)), operationCell, decision, detailCell);
    let populated = false, loadInternal;
    function populateDetails() {
      if (event.scopes.length) panel.append(scopeDetails(event));
      if (event.detail) panel.append(element("p", "", event.detail));
      if (event.telemetry?.request?.root) loadInternal = attachOperations(panel, event.telemetry.request);
      panel.append(technicalDetails(element, t("Identifiers and implementation"), [
        [t("Client"), event.principal.principalId], [t("Session"), event.sessionId],
        [t("Operation identifier"), event.operation], [t("Scope identifier"), event.scopes.join(", ")],
        [t("Occurred"), event.occurredAt], [t("Request ID"), event.telemetry?.request?.id],
        [t("Duration"), event.telemetry && `${event.telemetry.durationMs} ms`],
        [t("Input"), event.telemetry?.inputCount], [t("Output"), event.telemetry?.outputCount],
        [t("Read projections"), event.telemetry?.projections?.join(", ")],
      ]));
      populated = true;
    }
    toggle.onclick = () => {
      const open = expandedRow.hidden;
      expandedRow.hidden = !open;
      toggle.setAttribute("aria-expanded", String(open));
      if (open) {
        if (!populated) populateDetails();
        loadInternal?.();
      }
    };
    return [row, expandedRow];
  }

  function render({ appendFrom = 0 } = {}) {
    renderControls();
    renderSummary();
    const loading = phase === "loading";
    rows.setAttribute("aria-busy", String(loading));
    const status = loading ? t("Loading") : phase === "error" ? t("Load failed")
      : current ? `${formatNumber(current.totalEvents)} ${unit()} · ${t("Retained matches")}` : t("Not loaded");
    byId("access-status").textContent = status;
    retry.hidden = phase !== "error";
    more.hidden = !cursor;
    more.disabled = loading;
    byId("access-loaded").textContent = current ? `${formatNumber(events.length)} / ${formatNumber(current.totalEvents)} ${unit()}` : "";

    const pageRows = events.slice(appendFrom).flatMap(eventRows);
    if (!pageRows.length && !appendFrom && current) {
      const row = element("tr"), message = cell("empty", t("No matching access events"));
      row.setAttribute("role", "row"); message.colSpan = 5;
      row.append(message); pageRows.push(row);
    }
    if (appendFrom) rows.append(...pageRows);
    else rows.replaceChildren(...pageRows);
  }

  function load({ append = false } = {}) {
    if (append && (!cursor || pending)) return Promise.resolve();
    const params = filters(), key = params.toString();
    if (pending?.key === key && !pending.append) return pending.promise;
    pending?.controller.abort();
    if (append) params.set("cursor", cursor);
    if (!append && key !== queryKey) {
      // A changed filter immediately clears old rows rather than relabeling them.
      current = null; cursor = null; events = []; scopeNames = {};
      render();
    }
    const attempt = { key, append, controller: new AbortController() };
    pending = attempt;
    phase = "loading";
    rows.setAttribute("aria-busy", "true");
    byId("access-status").textContent = t("Loading");
    retry.hidden = true;
    more.disabled = true;
    attempt.promise = (async () => {
      let appendFrom = 0;
      try {
        const result = await api(`/api/access?${params}`, { signal: attempt.controller.signal });
        if (pending !== attempt) return;
        appendFrom = append ? events.length : 0;
        scopeNames = append ? { ...scopeNames, ...result.scopeNames } : result.scopeNames || {};
        current = result;
        cursor = result.nextCursor;
        events = append ? events.concat(result.events) : result.events;
        queryKey = key;
        result.operations.forEach(item => knownOperations.add(item.operation));
        for (const { principal } of result.clients) clientNames.set(principal.principalId, auditClientLabel(principal));
        phase = "ready";
      } catch (error) {
        if (pending !== attempt) return;
        phase = "error";
        appendFrom = events.length;
        throw error;
      } finally {
        if (pending === attempt) {
          pending = null;
          render({ appendFrom });
        }
      }
    })();
    return attempt.promise;
  }

  function setOverviewRequest(snapshot) {
    principalId = snapshot.principalId || "";
    if (principalId && snapshot.clientName) clientNames.set(principalId, snapshot.clientName);
    since = snapshot.since;
    until = snapshot.until;
    if (viewName() !== "requests") { knownOperations.clear(); openGroups.clear(); }
    view.value = "requests";
    health.checked = false;
    selectedOperation = snapshot.operation;
    knownOperations.add(selectedOperation);
    renderControls();
    period.value = "overview";
  }

  function reload() { void load().catch(showError); }
  byId("access-filters").addEventListener("submit", event => { event.preventDefault(); reload(); });
  period.addEventListener("change", () => {
    if (period.value === "overview") return;
    const hours = Number(period.value);
    since = hours ? new Date(Date.now() - hours * 3600000).toISOString() : "";
    until = "";
    reload();
  });
  view.addEventListener("change", () => { knownOperations.clear(); openGroups.clear(); selectedOperation = ""; reload(); });
  clientSelect.addEventListener("change", () => { principalId = clientSelect.value; reload(); });
  operation.addEventListener("change", () => { void selectOperation(operation.value).catch(showError); });
  byId("access-reset").addEventListener("click", () => {
    principalId = ""; since = ""; until = ""; selectedOperation = "";
    knownOperations.clear(); openGroups.clear();
    period.value = "0"; view.value = "requests"; health.checked = false;
    reload();
    period.focus();
  });
  health.addEventListener("change", reload);
  more.addEventListener("click", () => { void load({ append: true }).catch(showError); });
  retry.addEventListener("click", reload);
  render();
  return { load, render, setOverviewRequest, get loaded() { return Boolean(current); } };
}
