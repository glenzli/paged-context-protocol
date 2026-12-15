// Display names only. Raw identifiers remain unchanged in requests and diagnostics.
const OPERATIONS = {
  read_pages: "Read memories", get_page: "Open memory", list_pages: "Browse memories",
  browse_content_pages: "Browse memories", browse_index: "Browse memory index", ingest_page: "Import content",
  browse_retrieval_pages: "Browse recall index", expand_graph: "Explore memory connections",
  context_hub: "Context inbox operations", inspect_context_inbox: "Inspect context inbox",
  inspect_context_inbox_summary: "Inspect inbox summary", inspect_activity: "Inspect activity inbox",
  inspect_context_policies: "Inspect context policies", inspect_candidate: "Inspect candidate evidence",
  inspect_candidate_synthesis: "Inspect synthesis evidence",
  integrity_check: "Check storage integrity", list_scopes: "List memory scopes",
  query_access_log: "Read access records", access_log: "Read access records", page_count: "Count memories",
  content_char_count: "Count memory characters", current_revision_id: "Inspect current revision",
  active_revision_retention_leases: "Inspect retention leases",
  content_library_summary: "Inspect memory statistics", query_audit_summary: "Inspect query statistics",
  search_pages: "Search memories", semantic_search: "Semantic search", match_intent: "Intent matching",
  context_query: "Build context pack", describe: "Inspect service", health_check: "Health check", health_snapshot: "Health check",
  write_page: "Write memory", create_page: "Create memory", revise_page: "Update memory", update_page: "Update memory",
  write_summary: "Write summary", link_pages: "Link memories",
  capture: "Capture evidence", submit_candidate: "Submit candidate", submit_candidates: "Submit candidates", submit_experience: "Submit experience",
  organize_candidates: "Organize candidates", review_candidate_synthesis: "Review memory drafts",
  review_candidate_synthesis_escalated: "Review memory drafts in depth", extract_topic: "Extract topics",
  verify_maintenance: "Verify maintenance proposals", verify_maintenance_escalated: "Verify maintenance proposals in depth",
  assess_archive: "Review archive proposals", review_update: "Review memory updates",
  verify_relation: "Verify memory relations", select_relation: "Find related memories",
  summarize: "Summarize content", pack: "Pack source content", reconcile: "Reconcile feedback",
  review_summary: "Review summaries", review_topic: "Review topics",
  publish_activity: "Publish activity", read_activity: "Read activity", archive_page: "Archive memory",
  consolidate_pages: "Consolidate memories", apply_reconciliation: "Apply feedback review",
  submit_feedback: "Submit memory feedback", reconcile_feedback: "Review memory feedback",
  review_candidates: "Review candidate memories", ensure_project_scope: "Register project scope",
};
const KINDS = {
  reviewed_capture: "Reviewed memory", chatgpt_capture: "Conversation memory",
  topic_summary: "Topic summary", summary_projection: "Attached summary",
  document: "Document", conversation: "Conversation", source_bundle: "Source pack",
  consolidated: "Consolidated memory",
};

export const operationLabel = (value, t = value => value) => OPERATIONS[value] ? t(OPERATIONS[value]) : value;
export const kindLabel = (value, t = value => value) => KINDS[value] ? t(KINDS[value]) : value;

export function technicalDetails(element, label, rows) {
  const details = element("details", "technical-details");
  details.append(element("summary", "", label));
  const values = element("dl", "details-grid technical-fields");
  for (const [name, value] of rows) {
    if (value === undefined || value === null || value === "") continue;
    values.append(element("dt", "", name), element("dd", "mono", String(value)));
  }
  details.append(values);
  return details;
}

// Update only label text when scope metadata arrives; keep editors and open details intact.
function resolvedScopeName(namespace, resolve, fallbacks) {
  const name = resolve(namespace);
  return name && name !== namespace ? name : Object.hasOwn(fallbacks, namespace) && fallbacks[namespace] || name;
}

export function scopeLabel(element, namespaces, resolve, tag = "span", className = "", fallbacks = {}) {
  const node = element(tag, className, namespaces.map(namespace => resolvedScopeName(namespace, resolve, fallbacks)).join(", "));
  node.setAttribute("data-scope-names", JSON.stringify(namespaces));
  const retained = Object.fromEntries(namespaces.filter(namespace => Object.hasOwn(fallbacks, namespace)).map(namespace => [namespace, fallbacks[namespace]]));
  if (Object.keys(retained).length) node.setAttribute("data-scope-fallback-names", JSON.stringify(retained));
  return node;
}

export function refreshScopeLabels(root, resolve) {
  for (const node of root.querySelectorAll("[data-scope-names]")) {
    const fallbacks = JSON.parse(node.getAttribute("data-scope-fallback-names") || "{}");
    node.textContent = JSON.parse(node.getAttribute("data-scope-names"))
      .map(namespace => resolvedScopeName(namespace, resolve, fallbacks)).join(", ");
  }
}
