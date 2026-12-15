use std::{
    collections::{HashMap, HashSet},
    env,
    net::SocketAddr,
    path::PathBuf,
    sync::Arc,
    time::Duration,
};

use anyhow::{Context, Result};
use axum::{
    Json, Router,
    body::Body,
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode, header},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use chrono::{DateTime, Utc};
use pcp_client::{
    ContentLibraryFilter, ContentLibraryResult, ContentPageRole, PcpApi, PcpTenantApi,
};
use pcp_core::{
    AccessPermission, Actor, ActorType, ArchivePageRequest, AssessPageValidityRequest,
    BrowseIndexOrder, ConsolidatePagesRequest, ConsolidatedPageOutput, ConsolidationCoverage,
    IntentEffort, LifecycleStatus, PackPagesRequest, PagePayload, PageRevisionRef,
    PlanRevisionRetentionRequest, Projection, QueryContextRequest, ReadPage, ReadPagesRequest,
    Relation, RestoreArchivedPageRequest, RetentionPolicy, SearchFilters, SearchHit, SearchMode,
    SearchPagesRequest, SourceSpan, UnpackPageRequest, ValidityStanding,
};
use pcp_rpc::{EnrollmentAdminClient, EnrollmentAdminResponse, RemotePcpClient};
use pcp_runtime::{
    AnalyzeMaintenanceArchiveRequest, AnalyzeMaintenancePacksRequest,
    AnalyzeMaintenanceRelationRequest, AnalyzeMaintenanceSummariesRequest,
    AnalyzeMaintenanceSummaryRequest, AnalyzeMaintenanceTopicRequest, ApplyMaintenancePackRequest,
    ApplyMaintenanceRelationRequest, ApplyMaintenanceSummaryRequest, ApplyMaintenanceTopicRequest,
    MaintenanceMode, MaintenanceOperator, MaintenanceReviewPayload, MaintenanceReviewStatus,
    RuntimeConfig, RuntimeMaintainer,
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tokio::{net::TcpListener, time::Instant};

const DEFAULT_BIND: &str = "127.0.0.1:4318";
const DEFAULT_PRINCIPAL_ID: &str = "operator:local";
const CONNECT_TIMEOUT: Duration = Duration::from_secs(30);
const CONNECT_RETRY_INTERVAL: Duration = Duration::from_millis(250);
const DEFAULT_PAGE_LIMIT: u32 = 20;
const MAX_PAGE_LIMIT: u32 = 50;
// The Console offers up to 30 rows at once. Reserve enough preview budget for
// 30 bounded 700-character snippets so the Store can fulfill that selection.
const PAGE_LIST_PREVIEW_CHARS: u32 = 32_000;
const MAX_HISTORY_REVISIONS: usize = 20;
const MAX_RETENTION_SAMPLE_LIMIT: u32 = 100;
const CONSOLE_STATIC_CACHE_CONTROL: &str = "no-store";

mod context_hub;
mod diagnostic_log;
mod graph_view;
mod local_clients;
mod managed;
mod model_catalog;
mod page_actions;

#[derive(Clone)]
struct AppState {
    client: Arc<RemotePcpClient>,
    enrollment: EnrollmentAdminClient,
    runtime: Option<Arc<managed::ManagedRuntime>>,
    runtime_config: Option<PathBuf>,
    model_catalog: Arc<model_catalog::ModelCatalog>,
    local_clients: Arc<local_clients::LocalClients>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ConsoleConsolidationRequest {
    review_candidate_id: String,
    namespace: String,
    source_pages: Vec<PageRevisionRef>,
    outputs: Vec<ConsolidatedPageOutput>,
    coverage: Vec<ConsolidationCoverage>,
}

#[derive(Debug)]
struct ApiError(anyhow::Error);

impl<E> From<E> for ApiError
where
    E: Into<anyhow::Error>,
{
    fn from(error: E) -> Self {
        Self(error.into())
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let error = format!("{:#}", self.0);
        eprintln!("PCP Console request failed: {error}");
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({"error": error})),
        )
            .into_response()
    }
}

#[derive(Default, Deserialize)]
struct PageQuery {
    q: Option<String>,
    scope: Option<String>,
    order: Option<String>,
    cursor: Option<String>,
    limit: Option<u32>,
    page: Option<u32>,
    role: Option<ContentPageRole>,
    #[serde(default, rename = "withSummary")]
    with_summary: bool,
}

fn page_query_cursor(query: &PageQuery, limit: u32) -> anyhow::Result<Option<String>> {
    match query.page {
        Some(page) => {
            anyhow::ensure!(page > 0, "page must be at least 1");
            anyhow::ensure!(query.cursor.is_none(), "use page or cursor, not both");
            // The local content-library cursor is a decimal row offset.
            // Keep this storage detail out of the browser's pagination state.
            Ok(Some(((u64::from(page) - 1) * u64::from(limit)).to_string()))
        }
        None => Ok(query.cursor.clone()),
    }
}

fn bounded_page_number(requested: u32, total: u64, limit: u32) -> u32 {
    u64::from(requested).min(total.div_ceil(u64::from(limit)).max(1)) as u32
}

#[derive(Default, Deserialize)]
struct GovernancePageQuery {
    scope: Option<String>,
    cursor: Option<String>,
    limit: Option<u32>,
    status: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct GovernanceMutationRequest {
    page_id: String,
    expected_revision_id: String,
    reason: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ConsolePageResult {
    hits: Vec<ConsolePageHit>,
    #[serde(skip_serializing_if = "Option::is_none")]
    next_cursor: Option<String>,
    total_pages: u64,
    total_content_chars: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ConsolePageHit {
    #[serde(flatten)]
    hit: SearchHit,
    #[serde(skip_serializing_if = "Option::is_none")]
    updated_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    content_role: Option<ContentPageRole>,
    #[serde(skip_serializing_if = "Option::is_none")]
    preview_payload: Option<PagePayload>,
    #[serde(skip_serializing_if = "Option::is_none")]
    relation_stats: Option<PageListRelationStats>,
    #[serde(skip_serializing_if = "Option::is_none")]
    source_span: Option<SourceSpan>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ConsolePagePreview {
    #[serde(skip_serializing_if = "Option::is_none")]
    preview_payload: Option<PagePayload>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
struct PageListRelationStats {
    total: usize,
    incoming: usize,
    outgoing: usize,
}

impl PageListRelationStats {
    fn from_relations(page_id: &str, relations: &[Relation]) -> Self {
        let incoming = relations
            .iter()
            .filter(|relation| relation.to_page_id == page_id)
            .count();
        let outgoing = relations
            .iter()
            .filter(|relation| relation.from_page_id == page_id)
            .count();
        Self {
            total: relations
                .iter()
                .filter(|relation| {
                    relation.from_page_id == page_id || relation.to_page_id == page_id
                })
                .count(),
            incoming,
            outgoing,
        }
    }
}

struct PageListMetadata {
    updated_at: String,
    preview_payload: Option<PagePayload>,
    relation_stats: PageListRelationStats,
    source_span: Option<SourceSpan>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct IntentQueryRequest {
    query: String,
    #[serde(default)]
    scopes: Vec<String>,
    #[serde(default)]
    result_limit: Option<u32>,
    #[serde(default)]
    context_budget_chars: Option<u32>,
    #[serde(default)]
    intent_effort: IntentEffort,
}

#[derive(Default, Deserialize)]
struct GraphQuery {
    depth: Option<usize>,
    limit: Option<usize>,
}

#[derive(Default, Deserialize)]
struct HealthQuery {
    scope: Option<String>,
    hours: Option<u32>,
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RetentionQuery {
    scope: Option<String>,
    minimum_age_days: Option<u32>,
    keep_recent_revisions_per_page: Option<u32>,
    sample_limit: Option<u32>,
}

#[derive(Default, Deserialize)]
#[serde(deny_unknown_fields)]
struct MaintenanceScanRequest {}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct RelationReviewDecisionRequest {
    #[serde(default)]
    suppress: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct MaintenanceSettingsRequest {
    enabled: bool,
    mode: MaintenanceMode,
    min_new_pages: usize,
    quiet_period_seconds: u64,
    max_wait_seconds: u64,
    #[serde(default)]
    model_routing: Option<managed::MaintenanceModelRouting>,
    #[serde(default)]
    review_budget: Option<pcp_runtime::ReviewBudgetConfig>,
    #[serde(default)]
    topic_auto_apply: Option<bool>,
    #[serde(default)]
    relation_auto_apply_verified: Option<bool>,
    #[serde(default)]
    project_fusion_auto_apply: Option<bool>,
    #[serde(default)]
    packing_enabled: Option<bool>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct RepairPackSplitRequest {
    page_id: String,
    expected_revision_id: String,
    split_after_source_positions: Vec<u64>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct RetirePackRequest {
    page_id: String,
    expected_revision_id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct RepackRestoredPackRequest {
    pages: Vec<PageRevisionRef>,
    split_after_source_positions: Vec<u64>,
}

#[tokio::main]
async fn main() -> Result<()> {
    if matches!(env::args().nth(1).as_deref(), Some("--version" | "-V")) {
        println!("pcp-console {}", pcp_core::BuildInfo::current().label());
        return Ok(());
    }
    if env::args().nth(1).as_deref() == Some("--tunnel-service") {
        let code = diagnostic_log::run_service(env::args_os().skip(2)).await?;
        std::process::exit(code);
    }
    let options = managed::ManagedOptions::parse(env::args_os().skip(1))?;
    let _capture = options
        .as_ref()
        .map(|options| diagnostic_log::install(&options.home))
        .transpose()?;
    let result = run_console(options).await;
    if let Err(error) = &result {
        eprintln!("PCP Console stopped: {error:#}");
    }
    result
}

async fn run_console(options: Option<managed::ManagedOptions>) -> Result<()> {
    let runtime = match options {
        Some(options) => {
            eprintln!(
                "PCP managed Console {}",
                pcp_core::BuildInfo::current().label()
            );
            Some(managed::ManagedRuntime::start(options).await?)
        }
        None => None,
    };
    let socket_path = runtime
        .as_ref()
        .map(|runtime| runtime.operator_socket().to_path_buf())
        .or_else(|| env::var_os("PCP_RUNTIME_SOCKET").map(PathBuf::from))
        .context(
            "PCP_RUNTIME_SOCKET must point to the operator endpoint unless --managed is used",
        )?;
    let runtime_config = runtime
        .as_ref()
        .map(|runtime| runtime.runtime_config().to_path_buf())
        .or_else(|| env::var_os("PCP_RUNTIME_CONFIG").map(PathBuf::from));
    let principal_id =
        env::var("PCP_CLIENT_ID").unwrap_or_else(|_| DEFAULT_PRINCIPAL_ID.to_owned());
    let client = connect_runtime(&socket_path, &principal_id).await?;
    let enrollment_socket = env::var_os("PCP_ENROLLMENT_ADMIN_SOCKET")
        .map(PathBuf::from)
        .unwrap_or_else(|| {
            socket_path
                .parent()
                .unwrap_or_else(|| std::path::Path::new("."))
                .join("pcp-enrollment-admin.sock")
        });
    let bind = env::var("PCP_CONSOLE_BIND")
        .unwrap_or_else(|_| DEFAULT_BIND.to_owned())
        .parse::<SocketAddr>()
        .context("parse PCP_CONSOLE_BIND")?;
    let listener = TcpListener::bind(bind)
        .await
        .with_context(|| format!("bind PCP Console at {bind}"))?;
    println!("PCP Console is listening at http://{bind}");
    let result = axum::serve(
        listener,
        router(AppState {
            client: Arc::new(client),
            enrollment: EnrollmentAdminClient::new(enrollment_socket),
            runtime: runtime.clone(),
            runtime_config,
            model_catalog: Arc::default(),
            local_clients: Arc::default(),
        }),
    )
    .with_graceful_shutdown(shutdown_signal())
    .await
    .context("serve PCP Console");
    if let Some(runtime) = runtime {
        runtime.shutdown().await.context("stop PCP Runtime")?;
    }
    result
}

fn router(state: AppState) -> Router {
    Router::new()
        .route(
            "/api/local-clients",
            get(local_clients::list).post(local_clients::create),
        )
        .route("/api/local-clients/{id}", get(local_clients::inspect))
        .route(
            "/api/local-clients/{id}/approve",
            post(local_clients::approve),
        )
        .route(
            "/api/local-clients/{id}/revoke",
            post(local_clients::revoke),
        )
        .route("/api/local-clients/{id}/config", get(local_clients::config))
        .route(
            "/local-client-config.js",
            get(|| async {
                static_asset(
                    "text/javascript; charset=utf-8",
                    include_str!("local-client-config.js"),
                )
            }),
        )
        .route(
            "/local-client-setup.js",
            get(|| async {
                static_asset(
                    "text/javascript; charset=utf-8",
                    include_str!("local-client-setup.js"),
                )
            }),
        )
        .route(
            "/api/context-hub",
            get(context_hub::inspect).post(context_hub::mutate),
        )
        .route("/api/context-hub/activity", get(context_hub::activity))
        .route("/api/context-hub/policies", get(context_hub::policies))
        .route("/api/context-hub/inbox", get(context_hub::inbox))
        .route(
            "/api/context-hub/candidate/{id}",
            get(context_hub::candidate),
        )
        .route(
            "/api/context-hub/synthesis/{id}",
            get(context_hub::synthesis),
        )
        .route(
            "/context-hub.js",
            get(|| async {
                static_asset(
                    "text/javascript; charset=utf-8",
                    include_str!("context-hub.js"),
                )
            }),
        )
        .route(
            "/context-hub.css",
            get(|| async {
                static_asset("text/css; charset=utf-8", include_str!("context-hub.css"))
            }),
        )
        .route(
            "/context-activity.js",
            get(|| async {
                static_asset(
                    "text/javascript; charset=utf-8",
                    include_str!("context-activity.js"),
                )
            }),
        )
        .route("/", get(index))
        .route("/app.js", get(app_js))
        .route("/model-route-groups.js", get(model_route_groups_js))
        .route(
            "/model-catalog.js",
            get(|| async {
                static_asset(
                    "text/javascript; charset=utf-8",
                    include_str!("model-catalog.js"),
                )
            }),
        )
        .route("/api/maintenance/models", get(maintenance_model_catalog))
        .route("/access-view.js", get(access_view_js))
        .route(
            "/request-activity.js",
            get(|| async {
                static_asset(
                    "text/javascript; charset=utf-8",
                    include_str!("request-activity.js"),
                )
            }),
        )
        .route(
            "/maintenance-settings-session.js",
            get(|| async {
                static_asset(
                    "text/javascript; charset=utf-8",
                    include_str!("maintenance-settings-session.js"),
                )
            }),
        )
        .route(
            "/overview-actions.js",
            get(|| async {
                static_asset(
                    "text/javascript; charset=utf-8",
                    include_str!("overview-actions.js"),
                )
            }),
        )
        .route(
            "/client-access-view.js",
            get(|| async {
                static_asset(
                    "text/javascript; charset=utf-8",
                    include_str!("client-access-view.js"),
                )
            }),
        )
        .route("/ui-icons.js", get(ui_icons_js))
        .route("/page-inspector.js", get(page_inspector_js))
        .route("/page-editor.js", get(page_editor_js))
        .route("/page-list.js", get(page_list_js))
        .route(
            "/scope-metadata.js",
            get(|| async {
                static_asset(
                    "application/javascript; charset=utf-8",
                    include_str!("scope-metadata.js"),
                )
            }),
        )
        .route("/time-format.js", get(time_format_js))
        .route(
            "/maintenance-diagnostics.js",
            get(|| async {
                static_asset(
                    "text/javascript; charset=utf-8",
                    include_str!("maintenance-diagnostics.js"),
                )
            }),
        )
        .route(
            "/console-presentation.js",
            get(|| async {
                static_asset(
                    "text/javascript; charset=utf-8",
                    include_str!("console-presentation.js"),
                )
            }),
        )
        .route(
            "/console-navigation.js",
            get(|| async {
                static_asset(
                    "text/javascript; charset=utf-8",
                    include_str!("console-navigation.js"),
                )
            }),
        )
        .route("/quantity-format.js", get(quantity_format_js))
        .route(
            "/maintenance-reconciliation.js",
            get(maintenance_reconciliation_js),
        )
        .route("/page-content.js", get(page_content_js))
        .route("/page-content.css", get(page_content_css))
        .route("/page-graph.js", get(page_graph_js))
        .route("/health-view.js", get(health_view_js))
        .route("/retention-view.js", get(retention_view_js))
        .route("/query-view.js", get(query_view_js))
        .route("/progressive-operation.js", get(progressive_operation_js))
        .route(
            "/maintenance-relation-decisions.js",
            get(maintenance_relation_decisions_js),
        )
        .route(
            "/maintenance-review-session.js",
            get(maintenance_review_session_js),
        )
        .route(
            "/maintenance-convergence.js",
            get(maintenance_convergence_js),
        )
        .route(
            "/maintenance-operation-state.js",
            get(maintenance_operation_state_js),
        )
        .route("/pcp-icon.png", get(pcp_icon_png))
        .route("/styles.css", get(styles_css))
        .route("/api/health", get(health))
        .route("/api/runtime", get(runtime_status))
        .route("/api/runtime/restart", post(restart_runtime))
        .route("/api/overview", get(overview))
        .route("/api/scopes", get(scope_metadata))
        .route("/api/pages", get(pages))
        .route("/api/governance/pages", get(governance_pages))
        .route("/api/governance/archive", post(archive_governance_page))
        .route("/api/governance/restore", post(restore_governance_page))
        .route("/api/query/audit", get(query_audit))
        .route("/api/query/semantic-search", post(run_semantic_search))
        .route("/api/query/match-intent", post(run_match_intent))
        .route("/api/pages/{page_id}/preview", get(page_preview))
        .route("/api/pages/{page_id}", get(page_detail))
        .route(
            "/api/pages/{page_id}/edit",
            get(page_actions::edit_content).post(page_actions::save_content),
        )
        .route(
            "/api/pages/{page_id}/delete",
            post(page_actions::delete_page),
        )
        .route("/api/pages/{page_id}/raw", get(page_raw))
        .route("/api/pages/{page_id}/graph", get(page_graph))
        .route("/api/pages/{page_id}/lineage", get(page_lineage))
        .route("/api/metrics", get(health_metrics))
        .route("/api/retention", get(retention_plan))
        .route("/api/maintenance", get(maintenance_status))
        .route(
            "/api/maintenance/settings",
            post(update_maintenance_settings),
        )
        .route("/api/maintenance/scan", post(maintenance_scan))
        .route("/api/maintenance/analyze", post(maintenance_analyze))
        .route("/api/maintenance/converge", post(maintenance_converge))
        .route("/api/maintenance/reviews", get(maintenance_reviews))
        .route(
            "/api/maintenance/consolidations",
            post(create_consolidation),
        )
        .route(
            "/api/maintenance/reviews/{candidate_id}/rollback-consolidation",
            post(rollback_maintenance_consolidation),
        )
        .route(
            "/api/maintenance/reviews/{candidate_id}/accept",
            post(accept_maintenance_review),
        )
        .route(
            "/api/maintenance/reviews/{candidate_id}/reject",
            post(reject_maintenance_review),
        )
        .route(
            "/api/maintenance/reviews/{candidate_id}/restore-validity",
            post(restore_review_qualification),
        )
        .route(
            "/api/maintenance/reviews/{candidate_id}/reason",
            post(record_maintenance_review_reason),
        )
        .route(
            "/api/maintenance/reviews/{candidate_id}/defer",
            post(defer_maintenance_review),
        )
        .route(
            "/api/maintenance/reviews/{candidate_id}/snooze-until",
            post(snooze_maintenance_review_until),
        )
        .route(
            "/api/maintenance/reviews/{candidate_id}/suppress",
            post(suppress_maintenance_review),
        )
        .route(
            "/api/maintenance/archive/scan",
            post(maintenance_archive_scan),
        )
        .route(
            "/api/maintenance/archive/analyze",
            post(maintenance_archive_analyze),
        )
        .route(
            "/api/maintenance/archive/apply",
            post(maintenance_archive_apply),
        )
        .route("/api/maintenance/packs/apply", post(maintenance_apply_pack))
        .route(
            "/api/maintenance/packs/repair-split",
            post(maintenance_repair_pack_split),
        )
        .route(
            "/api/maintenance/packs/retire",
            post(maintenance_retire_pack),
        )
        .route(
            "/api/maintenance/packs/repack-restored",
            post(maintenance_repack_restored),
        )
        .route(
            "/api/maintenance/summaries/analyze",
            post(maintenance_analyze_summary),
        )
        .route(
            "/api/maintenance/summaries/analyze-batch",
            post(maintenance_analyze_summaries),
        )
        .route(
            "/api/maintenance/summaries/apply",
            post(maintenance_apply_summary),
        )
        .route(
            "/api/maintenance/relations/analyze",
            post(maintenance_analyze_relation),
        )
        .route(
            "/api/maintenance/relations/apply",
            post(maintenance_apply_relation),
        )
        .route(
            "/api/maintenance/relations/reject",
            post(maintenance_reject_relation),
        )
        .route(
            "/api/maintenance/relations/suppress",
            post(maintenance_suppress_relation),
        )
        .route(
            "/api/maintenance/topics/analyze",
            post(maintenance_analyze_topic),
        )
        .route(
            "/api/maintenance/topics/apply",
            post(maintenance_apply_topic),
        )
        .route(
            "/api/maintenance/relation-reviews",
            get(maintenance_relation_reviews),
        )
        .route(
            "/api/maintenance/relation-reviews/{candidate_id}/approve",
            post(approve_relation_review),
        )
        .route(
            "/api/maintenance/relation-reviews/{candidate_id}/reject",
            post(reject_relation_review),
        )
        .route(
            "/api/enrollment/registrations/{registration_id}/project-policy",
            post(set_project_registration_policy),
        )
        .route("/api/access", get(access_log))
        .route("/api/access/summary", get(access_summary))
        .route("/api/enrollment", get(enrollment_snapshot))
        .route(
            "/api/enrollment/requests/{request_id}/approve",
            post(approve_enrollment),
        )
        .route(
            "/api/enrollment/requests/{request_id}/reject",
            post(reject_enrollment),
        )
        .route(
            "/api/enrollment/registrations/{registration_id}/revoke",
            post(revoke_enrollment),
        )
        .with_state(state)
}

async fn connect_runtime(
    socket_path: &std::path::Path,
    principal_id: &str,
) -> Result<RemotePcpClient> {
    let started = Instant::now();
    loop {
        match RemotePcpClient::connect_expected(socket_path, principal_id).await {
            Ok(client) => return Ok(client),
            Err(error) if started.elapsed() >= CONNECT_TIMEOUT => {
                return Err(error).with_context(|| {
                    format!(
                        "connect PCP operator endpoint at {} within {} seconds",
                        socket_path.display(),
                        CONNECT_TIMEOUT.as_secs()
                    )
                });
            }
            Err(_) => tokio::time::sleep(CONNECT_RETRY_INTERVAL).await,
        }
    }
}

fn static_asset(content_type: &'static str, contents: &'static str) -> Response {
    (
        [
            (header::CONTENT_TYPE, content_type),
            (header::CACHE_CONTROL, CONSOLE_STATIC_CACHE_CONTROL),
        ],
        contents,
    )
        .into_response()
}

fn static_binary_asset(content_type: &'static str, contents: &'static [u8]) -> Response {
    Response::builder()
        .header(header::CONTENT_TYPE, content_type)
        .header(header::CACHE_CONTROL, CONSOLE_STATIC_CACHE_CONTROL)
        .body(Body::from(contents))
        .expect("build static binary asset response")
}

async fn index() -> Response {
    static_asset("text/html; charset=utf-8", include_str!("index.html"))
}

async fn access_view_js() -> Response {
    static_asset(
        "text/javascript; charset=utf-8",
        include_str!("access-view.js"),
    )
}

async fn app_js() -> Response {
    static_asset("text/javascript; charset=utf-8", include_str!("app.js"))
}

async fn model_route_groups_js() -> Response {
    static_asset(
        "text/javascript; charset=utf-8",
        include_str!("model-route-groups.js"),
    )
}

async fn ui_icons_js() -> Response {
    static_asset(
        "text/javascript; charset=utf-8",
        include_str!("ui-icons.js"),
    )
}

async fn progressive_operation_js() -> Response {
    static_asset(
        "text/javascript; charset=utf-8",
        include_str!("progressive-operation.js"),
    )
}

async fn maintenance_relation_decisions_js() -> Response {
    static_asset(
        "text/javascript; charset=utf-8",
        include_str!("maintenance-relation-decisions.js"),
    )
}

async fn maintenance_review_session_js() -> Response {
    static_asset(
        "text/javascript; charset=utf-8",
        include_str!("maintenance-review-session.js"),
    )
}

async fn maintenance_convergence_js() -> Response {
    static_asset(
        "text/javascript; charset=utf-8",
        include_str!("maintenance-convergence.js"),
    )
}

async fn maintenance_operation_state_js() -> Response {
    static_asset(
        "text/javascript; charset=utf-8",
        include_str!("maintenance-operation-state.js"),
    )
}

async fn page_editor_js() -> Response {
    static_asset(
        "text/javascript; charset=utf-8",
        include_str!("page-editor.js"),
    )
}

async fn page_list_js() -> Response {
    static_asset(
        "text/javascript; charset=utf-8",
        include_str!("page-list.js"),
    )
}

async fn quantity_format_js() -> impl IntoResponse {
    (
        [(header::CONTENT_TYPE, "text/javascript; charset=utf-8")],
        include_str!("quantity-format.js"),
    )
}

async fn time_format_js() -> Response {
    static_asset(
        "text/javascript; charset=utf-8",
        include_str!("time-format.js"),
    )
}

async fn maintenance_reconciliation_js() -> Response {
    static_asset(
        "text/javascript; charset=utf-8",
        include_str!("maintenance-reconciliation.js"),
    )
}

async fn page_inspector_js() -> Response {
    static_asset(
        "text/javascript; charset=utf-8",
        include_str!("page-inspector.js"),
    )
}

async fn page_content_js() -> Response {
    static_asset(
        "text/javascript; charset=utf-8",
        include_str!("page-content.js"),
    )
}

async fn page_content_css() -> Response {
    static_asset("text/css; charset=utf-8", include_str!("page-content.css"))
}

async fn page_graph_js() -> Response {
    static_asset(
        "text/javascript; charset=utf-8",
        include_str!("page-graph.js"),
    )
}

async fn health_view_js() -> Response {
    static_asset(
        "text/javascript; charset=utf-8",
        include_str!("health-view.js"),
    )
}

async fn retention_view_js() -> Response {
    static_asset(
        "text/javascript; charset=utf-8",
        include_str!("retention-view.js"),
    )
}

async fn query_view_js() -> Response {
    static_asset(
        "text/javascript; charset=utf-8",
        include_str!("query_view.js"),
    )
}

async fn styles_css() -> Response {
    static_asset("text/css; charset=utf-8", include_str!("styles.css"))
}

async fn pcp_icon_png() -> Response {
    static_binary_asset("image/png", include_bytes!("../../../assets/pcp-icon.png"))
}

async fn health(State(state): State<AppState>) -> Result<StatusCode, ApiError> {
    state.client.page_count(Vec::new()).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn runtime_status(State(state): State<AppState>) -> Result<Json<Value>, ApiError> {
    let build = state.client.provider_build_info().await;
    let reachable = build.is_ok();
    let managed = match &state.runtime {
        Some(runtime) => {
            let status = runtime.status().await;
            json!({
                "managed": status.managed,
                "ownsProcess": status.owns_process,
                "pid": status.pid,
                "home": status.home,
            })
        }
        None => json!({"managed": false, "ownsProcess": false}),
    };
    Ok(Json(json!({
        "reachable": reachable, "lifecycle": managed,
        "buildInfo": build.ok().flatten(),
        "consoleBuildInfo": pcp_core::BuildInfo::current(),
    })))
}

async fn restart_runtime(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<Value>, ApiError> {
    require_console_mutation(&headers)?;
    let runtime = state
        .runtime
        .as_ref()
        .context("PCP Console was not started in managed mode")?;
    let status = runtime.restart().await?;
    Ok(Json(json!({
        "restarted": true,
        "pid": status.pid,
        "home": status.home,
    })))
}

async fn scope_metadata(State(state): State<AppState>) -> Result<Json<Value>, ApiError> {
    let scopes = all_scopes(&state.client).await?;
    Ok(Json(json!({"scopes":scopes})))
}

async fn all_scopes(client: &RemotePcpClient) -> Result<Vec<pcp_core::Scope>> {
    let mut scopes = Vec::new();
    let mut cursor = None;
    loop {
        let (items, next) = client
            .list_scopes(Vec::new(), None, 100, cursor.clone())
            .await?;
        scopes.extend(items);
        anyhow::ensure!(scopes.len() <= 10_000, "too many Console Scopes");
        if next.is_none() {
            return Ok(scopes);
        }
        anyhow::ensure!(next != cursor, "Scope cursor did not advance");
        cursor = next;
    }
}

async fn overview(State(state): State<AppState>) -> Result<Json<Value>, ApiError> {
    let (integrity, scopes, content_library, runtime_build) = tokio::try_join!(
        state.client.integrity_check(),
        all_scopes(&state.client),
        state.client.content_library_summary(Vec::new()),
        state.client.provider_build_info(),
    )?;
    let content_by_scope = content_library
        .scopes
        .iter()
        .map(|scope| {
            (
                scope.namespace.as_str(),
                (scope.page_count, scope.content_chars),
            )
        })
        .collect::<HashMap<_, _>>();
    let scopes = scopes
        .into_iter()
        .map(|scope| {
            let (page_count, content_chars) = content_by_scope
                .get(scope.namespace.as_str())
                .copied()
                .unwrap_or((0, 0));
            json!({
                "namespace": scope.namespace,
                "displayName": scope.display_name,
                "description": scope.description,
                "parentNamespace": scope.parent_namespace,
                "createdAt": scope.created_at,
                "updatedAt": scope.updated_at,
                "pageCount": page_count,
                "contentChars": content_chars,
            })
        })
        .collect::<Vec<_>>();
    Ok(Json(json!({
        "integrity": integrity,
        "identityId": state.client.identity_id(),
        "principal": state.client.access().principal,
        "grants": state.client.access().grants,
        "storePermissions": state.client.access().store_permissions,
        "capabilities": state.client.capabilities(),
        "consoleBuildInfo": pcp_core::BuildInfo::current(),
        "runtime": {
            "buildInfo": runtime_build,
            "pid": state.client.server_pid(),
            "startedAtUnixMs": state.client.server_started_at_unix_ms(),
        },
        "pageCount": content_library.page_count,
        "sourceOnlyPageCount": content_library.source_only_page_count,
        "secondarySearchPageCount": content_library.secondary_search_page_count,
        "condensedPageCount": content_library.condensed_page_count,
        "contentChars": content_library.content_chars,
        "scopes": scopes,
    })))
}

async fn pages(
    State(state): State<AppState>,
    Query(query): Query<PageQuery>,
) -> Result<Json<Value>, ApiError> {
    let limit = query
        .limit
        .unwrap_or(DEFAULT_PAGE_LIMIT)
        .clamp(1, MAX_PAGE_LIMIT);
    let scopes = selected_scopes(state.client.as_ref(), query.scope.as_deref());
    let search_query = query
        .q
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(ToOwned::to_owned);
    let cursor = page_query_cursor(&query, limit)?;
    let order = parse_browse_index_order(query.order.as_deref())?;
    let filter = ContentLibraryFilter {
        role: query.role,
        with_summary: query.with_summary,
    };
    let mut result = browse_console_page(
        &state.client,
        scopes.clone(),
        search_query.clone(),
        order.clone(),
        limit,
        cursor,
        filter.clone(),
    )
    .await?;
    let page_number = query
        .page
        .map(|page| bounded_page_number(page, result.total_pages, limit));
    // Writes/deletions may have shortened the list since the user saw its count.
    if page_number != query.page && result.total_pages > 0 {
        result = browse_console_page(
            &state.client,
            scopes,
            search_query,
            order,
            limit,
            Some(((u64::from(page_number.unwrap()) - 1) * u64::from(limit)).to_string()),
            filter,
        )
        .await?;
    }
    let mut response = json!(console_page_result(state.client.as_ref(), result).await?);
    if let Some(page) = page_number {
        response["pageNumber"] = json!(page);
    }
    Ok(Json(response))
}

// A Runtime response may stop at its character budget before reaching `limit`.
// Fill the UI page using its returned cursor so numbered navigation skips no rows.
async fn browse_console_page(
    client: &RemotePcpClient,
    scopes: Vec<String>,
    query: Option<String>,
    order: BrowseIndexOrder,
    limit: u32,
    cursor: Option<String>,
    filter: ContentLibraryFilter,
) -> Result<ContentLibraryResult> {
    let mut result = client
        .browse_content_pages(
            scopes.clone(),
            query.clone(),
            order.clone(),
            limit,
            cursor,
            PAGE_LIST_PREVIEW_CHARS,
            filter.clone(),
        )
        .await?;
    while result.hits.len() < limit as usize {
        let Some(cursor) = result.next_cursor.clone() else {
            break;
        };
        let more = client
            .browse_content_pages(
                scopes.clone(),
                query.clone(),
                order.clone(),
                limit - result.hits.len() as u32,
                Some(cursor.clone()),
                PAGE_LIST_PREVIEW_CHARS,
                filter.clone(),
            )
            .await?;
        if more.hits.is_empty() || more.next_cursor.as_ref() == Some(&cursor) {
            break;
        }
        result.hits.extend(more.hits);
        result.page_roles.extend(more.page_roles);
        result.next_cursor = more.next_cursor;
    }
    Ok(result)
}

async fn governance_pages(
    State(state): State<AppState>,
    Query(query): Query<GovernancePageQuery>,
) -> Result<Json<pcp_core::SearchResult>, ApiError> {
    let lifecycle_status = match query.status.as_deref().unwrap_or("active") {
        "active" => LifecycleStatus::Active,
        "archived" => LifecycleStatus::Archived,
        _ => {
            return Err(ApiError(anyhow::anyhow!(
                "unsupported governance Page status"
            )));
        }
    };
    let limit = query
        .limit
        .unwrap_or(DEFAULT_PAGE_LIMIT)
        .clamp(1, MAX_PAGE_LIMIT);
    let scopes = selected_scopes(state.client.as_ref(), query.scope.as_deref());
    Ok(Json(
        state
            .client
            .search_pages(SearchPagesRequest {
                query: String::new(),
                scopes,
                mode: SearchMode::Temporal,
                term_match: Default::default(),
                projections: vec![
                    Projection::Manifest,
                    Projection::Payload,
                    Projection::Facets,
                ],
                filters: SearchFilters {
                    lifecycle_status: vec![lifecycle_status],
                    ..Default::default()
                },
                limit,
                cursor: query.cursor,
            })
            .await?,
    ))
}

async fn archive_governance_page(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(request): Json<GovernanceMutationRequest>,
) -> Result<Json<pcp_core::PageLifecycleTransitionResult>, ApiError> {
    archive_page_for_governance(&state, &headers, request).await
}

async fn archive_page_for_governance(
    state: &AppState,
    headers: &HeaderMap,
    request: GovernanceMutationRequest,
) -> Result<Json<pcp_core::PageLifecycleTransitionResult>, ApiError> {
    require_console_mutation(headers)?;
    let reason = request.reason.trim();
    if reason.is_empty() {
        return Err(ApiError(anyhow::anyhow!("an archive reason is required")));
    }
    Ok(Json(
        state
            .client
            .archive_page(ArchivePageRequest {
                page_id: request.page_id,
                expected_revision_id: request.expected_revision_id,
                reason: Some(reason.to_owned()),
            })
            .await?,
    ))
}

async fn restore_governance_page(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(request): Json<GovernanceMutationRequest>,
) -> Result<Json<pcp_core::PageLifecycleTransitionResult>, ApiError> {
    require_console_mutation(&headers)?;
    let reason = request.reason.trim();
    if reason.is_empty() {
        return Err(ApiError(anyhow::anyhow!("a restore reason is required")));
    }
    Ok(Json(
        state
            .client
            .restore_archived_page(RestoreArchivedPageRequest {
                page_id: request.page_id,
                expected_revision_id: request.expected_revision_id,
                reason: Some(reason.to_owned()),
            })
            .await?,
    ))
}

async fn run_semantic_search(
    State(state): State<AppState>,
    Json(request): Json<QueryContextRequest>,
) -> Result<Json<pcp_core::QueryContextResponse>, ApiError> {
    Ok(Json(state.client.semantic_search(request).await?))
}

async fn run_match_intent(
    State(state): State<AppState>,
    Json(request): Json<IntentQueryRequest>,
) -> Result<Json<pcp_core::QueryContextResponse>, ApiError> {
    let effort = request.intent_effort;
    Ok(Json(
        state
            .client
            .match_intent(
                QueryContextRequest {
                    query: request.query,
                    scopes: request.scopes,
                    result_limit: request.result_limit,
                    context_budget_chars: request.context_budget_chars,
                },
                effort,
            )
            .await?,
    ))
}

async fn console_page_result(
    client: &RemotePcpClient,
    result: ContentLibraryResult,
) -> Result<ConsolePageResult> {
    let ContentLibraryResult {
        hits,
        mut page_roles,
        next_cursor,
        total_pages,
        total_content_chars,
    } = result;
    let capabilities = client.capabilities();
    let chunk_size = usize::try_from(capabilities.max_read_pages)
        .unwrap_or(1)
        .max(1);
    let page_ids = hits
        .iter()
        .map(|hit| hit.page_id.clone())
        .collect::<Vec<_>>();
    let mut metadata = HashMap::with_capacity(page_ids.len());
    for chunk in page_ids.chunks(chunk_size) {
        let pages = client
            .read_pages(ReadPagesRequest {
                page_ids: chunk.to_vec(),
                revision_ids: Vec::new(),
                projections: vec![Projection::Payload, Projection::Relations],
                max_chars: capabilities.max_read_chars,
            })
            .await?;
        for page in pages {
            metadata.insert(
                page.page.page_id.clone(),
                PageListMetadata {
                    updated_at: page.page.updated_at,
                    preview_payload: page.revision.payload,
                    relation_stats: PageListRelationStats::from_relations(
                        &page.page.page_id,
                        &page.relations,
                    ),
                    source_span: page.revision.source_span,
                },
            );
        }
    }

    Ok(ConsolePageResult {
        hits: hits
            .into_iter()
            .map(|hit| {
                let page_metadata = metadata.remove(&hit.page_id);
                let source_span = page_metadata
                    .as_ref()
                    .and_then(|metadata| metadata.source_span.clone());
                ConsolePageHit {
                    updated_at: page_metadata
                        .as_ref()
                        .map(|metadata| metadata.updated_at.clone()),
                    content_role: page_roles.remove(&hit.page_id),
                    preview_payload: page_metadata
                        .as_ref()
                        .and_then(|metadata| metadata.preview_payload.clone()),
                    relation_stats: page_metadata.map(|metadata| metadata.relation_stats),
                    source_span,
                    hit,
                }
            })
            .collect(),
        next_cursor,
        total_pages,
        total_content_chars,
    })
}

async fn page_detail(
    State(state): State<AppState>,
    Path(page_id): Path<String>,
) -> Result<Json<Value>, ApiError> {
    let max_chars = state.client.capabilities().max_read_chars;
    let page = read_one_page(
        state.client.as_ref(),
        page_id,
        vec![
            Projection::Manifest,
            Projection::Summary,
            Projection::Validity,
            Projection::Payload,
            Projection::Sources,
            Projection::Facets,
            Projection::Relations,
            Projection::History,
        ],
        max_chars,
    )
    .await?;
    let mut value = json!(page);
    let live = page.page.lifecycle_status != LifecycleStatus::Tombstoned
        && page.page.head_revision_id == page.revision.revision_id;
    let text = page.revision.payload.as_ref().is_some_and(|payload| {
        matches!(
            payload.media_type.split(';').next().unwrap_or("").trim(),
            "text/plain" | "text/markdown"
        )
    });
    value["actions"] = json!({
        "canEdit": live && text && state.client.access().allows(&page.page.namespace, AccessPermission::Repair),
        "canEditSummary": live && page.summary.is_some() && state.client.access().allows(&page.page.namespace, AccessPermission::Repair),
        "canDelete": live && state.client.access().allows(&page.page.namespace, AccessPermission::Retract),
    });
    Ok(Json(value))
}

async fn page_preview(
    State(state): State<AppState>,
    Path(page_id): Path<String>,
) -> Result<Json<ConsolePagePreview>, ApiError> {
    let page = read_one_page(
        state.client.as_ref(),
        page_id,
        page_preview_projections(),
        state.client.capabilities().max_read_chars,
    )
    .await?;
    Ok(Json(ConsolePagePreview {
        preview_payload: page.revision.payload,
    }))
}

async fn page_raw(
    State(state): State<AppState>,
    Path(page_id): Path<String>,
) -> Result<Json<Value>, ApiError> {
    let page = read_one_page(
        state.client.as_ref(),
        page_id,
        vec![
            Projection::Manifest,
            Projection::Payload,
            Projection::Sources,
            Projection::Provenance,
        ],
        128_000,
    )
    .await?;
    Ok(Json(json!(page)))
}

async fn page_graph(
    State(state): State<AppState>,
    Path(page_id): Path<String>,
    Query(query): Query<GraphQuery>,
) -> Result<Json<Value>, ApiError> {
    let graph = graph_view::load_page_graph(
        state.client.as_ref(),
        page_id,
        selected_scopes(state.client.as_ref(), None),
        query.depth,
        query.limit,
    )
    .await?;
    Ok(Json(json!(graph)))
}

async fn page_lineage(
    State(state): State<AppState>,
    Path(page_id): Path<String>,
) -> Result<Json<Value>, ApiError> {
    let root = read_one_page(
        state.client.as_ref(),
        page_id,
        vec![Projection::Manifest, Projection::History],
        8_000,
    )
    .await?;
    let total = root.history.len();
    let limit = usize::try_from(state.client.capabilities().max_read_pages)
        .unwrap_or(MAX_HISTORY_REVISIONS)
        .min(MAX_HISTORY_REVISIONS);
    let pages = state
        .client
        .read_pages(ReadPagesRequest {
            page_ids: Vec::new(),
            revision_ids: root.history.into_iter().take(limit).collect(),
            projections: vec![
                Projection::Manifest,
                Projection::Summary,
                Projection::Validity,
                Projection::Payload,
                Projection::Facets,
            ],
            max_chars: 96_000,
        })
        .await?;
    Ok(Json(json!({"pages": pages, "total": total})))
}

async fn health_metrics(
    State(state): State<AppState>,
    Query(query): Query<HealthQuery>,
) -> Result<Json<Value>, ApiError> {
    let snapshot = state
        .client
        .health_snapshot(
            selected_scopes(state.client.as_ref(), query.scope.as_deref()),
            query.hours.unwrap_or(24).clamp(1, 24 * 90),
        )
        .await?;
    Ok(Json(json!(snapshot)))
}

async fn query_audit(
    State(state): State<AppState>,
    Query(query): Query<HealthQuery>,
) -> Result<Json<Value>, ApiError> {
    let summary = state
        .client
        .query_audit_summary(
            selected_scopes(state.client.as_ref(), query.scope.as_deref()),
            query.hours.unwrap_or(24).clamp(1, 24 * 90),
        )
        .await?;
    Ok(Json(json!(summary)))
}

async fn retention_plan(
    State(state): State<AppState>,
    Query(query): Query<RetentionQuery>,
) -> Result<Json<Value>, ApiError> {
    let scopes = selected_scopes(state.client.as_ref(), query.scope.as_deref());
    let (plan, leases) = tokio::try_join!(
        state
            .client
            .plan_revision_retention(PlanRevisionRetentionRequest {
                scopes: scopes.clone(),
                policy: retention_policy(&query),
            }),
        state
            .client
            .active_revision_retention_leases(scopes, MAX_RETENTION_SAMPLE_LIMIT),
    )?;
    Ok(Json(json!({"plan": plan, "leases": leases})))
}

async fn maintenance_status(State(state): State<AppState>) -> Result<Json<Value>, ApiError> {
    let Some(config_path) = state.runtime_config.as_ref() else {
        return Ok(Json(json!({"available": false})));
    };
    let config = RuntimeConfig::load(config_path)?;
    let Some(maintenance) = config.maintenance else {
        return Ok(Json(json!({
            "available": false,
            "configPath": config_path,
        })));
    };
    let automation = RuntimeMaintainer::automation_status(&maintenance).await?;
    let (model_routing, review_budget) = match &maintenance.worker {
        pcp_runtime::MaintenanceWorkerConfig::InferRuntime {
            timeout_seconds,
            escalation_operations,
            route_groups,
            operation_routes,
            review_budget,
            ..
        } => {
            let mut settings = serde_json::to_value(review_budget)?;
            settings.as_object_mut().unwrap().remove("state_path");
            let budget = match review_budget.snapshot() {
                Ok(snapshot) => json!({"config":settings,"status":snapshot}),
                Err(error) => json!({"config":settings,"error":format!("{error:#}")}),
            };
            (
                json!({
                    "routes": maintenance.worker.effective_model_routes(),
                    "route_groups": route_groups,
                    "operation_overrides": operation_routes,
                    "escalation_operations": escalation_operations,
                    "timeout_seconds": timeout_seconds,
                }),
                budget,
            )
        }
        _ => (Value::Null, Value::Null),
    };
    Ok(Json(json!({
        "available": true,
        "configurable": state.runtime.is_some(),
        "enabled": maintenance.enabled,
        "mode": maintenance.mode,
        "intervalSeconds": maintenance.interval_seconds,
        "maxIntervalSeconds": maintenance.max_interval_seconds,
        "maxJobsPerCycle": maintenance.max_jobs_per_cycle,
        "storeWide": maintenance.store_wide,
        "allowedScopes": maintenance.allowed_scopes,
        "crossScopeDerivation": maintenance.allow_cross_scope_derivation,
        "relation": { "autoApplyVerified": maintenance.relation.auto_apply_verified },
        "reconciliation": { "autoApplyProjectConsolidation": maintenance.reconciliation.auto_apply_project_consolidation },
        "periodicReview": { "enabled": maintenance.periodic_review.enabled, "intervalSeconds": maintenance.periodic_review.interval_seconds },
        "topic": {
            "enabled": maintenance.topic.enabled,
            "minimumPages": maintenance.topic.minimum_pages,
            "minimumTotalChars": maintenance.topic.minimum_total_chars,
            "maxSourcePages": maintenance.topic.max_source_pages,
            "targetScope": maintenance.topic.target_scope,
            "autoApply": maintenance.topic.auto_apply,
            "maxPendingReviews": maintenance.topic.max_pending_reviews,
        },
        "writeTrigger": {
            "minNewPages": maintenance.write_trigger.min_new_pages,
            "quietPeriodSeconds": maintenance.write_trigger.quiet_period_seconds,
            "maxWaitSeconds": maintenance.write_trigger.max_wait_seconds,
        },
        "automation": automation,
        "modelRouting": model_routing,
        "reviewBudget": review_budget,
        "packing": {
            "enabled": maintenance.packing.enabled,
            "maxPages": maintenance.packing.max_pages,
            "maxInputChars": maintenance.packing.max_input_chars,
            "analysisWindowPages": maintenance.packing.effective_analysis_window_pages(),
            "routingCharsPerPage": maintenance.packing.routing_chars_per_page,
        },
    })))
}

#[derive(Default, Deserialize)]
struct ModelCatalogQuery {
    #[serde(default)]
    refresh: bool,
}

async fn maintenance_model_catalog(
    State(state): State<AppState>,
    Query(query): Query<ModelCatalogQuery>,
) -> Json<model_catalog::Snapshot> {
    Json(
        state
            .model_catalog
            .snapshot(state.runtime_config.as_deref(), query.refresh)
            .await,
    )
}

async fn update_maintenance_settings(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(request): Json<MaintenanceSettingsRequest>,
) -> Result<Json<Value>, ApiError> {
    require_console_mutation(&headers)?;
    let runtime = state
        .runtime
        .as_ref()
        .context("PCP Console can update maintenance settings only in managed mode")?;
    let status = runtime
        .update_maintenance_settings(managed::MaintenanceSettings {
            enabled: request.enabled,
            mode: request.mode,
            min_new_pages: request.min_new_pages,
            quiet_period_seconds: request.quiet_period_seconds,
            max_wait_seconds: request.max_wait_seconds,
            model_routing: request.model_routing,
            review_budget: request.review_budget,
            topic_auto_apply: request.topic_auto_apply,
            relation_auto_apply_verified: request.relation_auto_apply_verified,
            project_fusion_auto_apply: request.project_fusion_auto_apply,
            packing_enabled: request.packing_enabled,
        })
        .await?;
    Ok(Json(json!({
        "saved": true,
        "restarted": true,
        "pid": status.pid,
    })))
}

async fn maintenance_scan(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(_request): Json<MaintenanceScanRequest>,
) -> Result<Json<Value>, ApiError> {
    require_console_mutation(&headers)?;
    let config_path = state
        .runtime_config
        .as_ref()
        .context("PCP Console has no Runtime configuration path")?;
    let operator = MaintenanceOperator::load(config_path).await?;
    if operator.identity_id() != state.client.identity_id() {
        return Err(anyhow::anyhow!(
            "PCP maintenance configuration points to a different Store identity"
        )
        .into());
    }
    let scan = operator.scan_maintenance_work().await?;
    Ok(Json(json!(scan)))
}

async fn maintenance_archive_scan(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(_request): Json<MaintenanceScanRequest>,
) -> Result<Json<Value>, ApiError> {
    require_console_mutation(&headers)?;
    let operator = maintenance_operator_for_console(&state).await?;
    Ok(Json(json!(operator.scan_archive_candidates().await?)))
}

async fn maintenance_archive_analyze(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(request): Json<AnalyzeMaintenanceArchiveRequest>,
) -> Result<Json<Value>, ApiError> {
    require_console_mutation(&headers)?;
    let operator = maintenance_operator_for_console(&state).await?;
    Ok(Json(json!(operator.analyze_archive(request).await?)))
}

async fn maintenance_archive_apply(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(request): Json<GovernanceMutationRequest>,
) -> Result<Json<pcp_core::PageLifecycleTransitionResult>, ApiError> {
    archive_page_for_governance(&state, &headers, request).await
}

async fn maintenance_analyze(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(request): Json<AnalyzeMaintenancePacksRequest>,
) -> Result<Json<Value>, ApiError> {
    require_console_mutation(&headers)?;
    let config_path = state
        .runtime_config
        .as_ref()
        .context("PCP Console has no Runtime configuration path")?;
    let operator = MaintenanceOperator::load(config_path).await?;
    if operator.identity_id() != state.client.identity_id() {
        return Err(anyhow::anyhow!(
            "PCP maintenance configuration points to a different Store identity"
        )
        .into());
    }
    let analysis = operator.analyze_packing(request).await?;
    Ok(Json(json!(analysis)))
}

async fn maintenance_converge(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(_request): Json<MaintenanceScanRequest>,
) -> Result<Json<Value>, ApiError> {
    require_console_mutation(&headers)?;
    let mut operator = maintenance_operator_for_console(&state).await?;
    let report = operator.converge_once().await?;
    let reviews = operator.routed_reviews().await?;
    Ok(Json(json!({
        "report": report,
        "reviews": reviews,
        "settled": report.jobs_advanced == 0,
    })))
}

async fn maintenance_reviews(State(state): State<AppState>) -> Result<Json<Value>, ApiError> {
    let operator = maintenance_operator_for_console(&state).await?;
    Ok(Json(json!({"reviews": operator.routed_reviews().await?})))
}

// Every error from this phase precedes the consolidation RPC. The client must
// still retain an earlier uncertain attempt when retrying the same plan.
async fn prepare_consolidation(
    state: &AppState,
    headers: &HeaderMap,
    request: &ConsoleConsolidationRequest,
) -> Result<MaintenanceOperator, ApiError> {
    require_console_mutation(headers)?;
    validate_console_consolidation(request)?;
    let operator = maintenance_operator_for_console(state).await?;
    let review = operator
        .review_item(&request.review_candidate_id)
        .context("unknown PCP reconciliation review")?;
    if review.status != MaintenanceReviewStatus::Pending {
        return Err(anyhow::anyhow!("reconciliation review is no longer pending").into());
    }
    let MaintenanceReviewPayload::Reconciliation(candidate) = review.payload else {
        return Err(anyhow::anyhow!("Page consolidation requires a reconciliation review").into());
    };
    let reviewed = std::iter::once((&candidate.target.page_id, &candidate.target.revision_id))
        .chain(
            candidate
                .evidence
                .iter()
                .map(|page| (&page.page_id, &page.revision_id)),
        )
        .map(|(page, revision)| (page.clone(), revision.clone()))
        .collect::<HashSet<_>>();
    let selected = request
        .source_pages
        .iter()
        .map(|source| (source.page_id.clone(), source.revision_id.clone()))
        .collect::<HashSet<_>>();
    if reviewed != selected {
        return Err(
            anyhow::anyhow!("consolidation sources must match the reviewed Pages exactly").into(),
        );
    }
    let inventory = state.client.durable_page_inventory(vec![]).await?;
    for decision in request.coverage.iter().filter(|decision| decision.complete) {
        let source = request
            .source_pages
            .get(decision.source_index)
            .context("coverage refers to an unknown source")?;
        let shown = std::iter::once(&candidate.target)
            .chain(candidate.evidence.iter())
            .find(|page| page.page_id == source.page_id && page.revision_id == source.revision_id)
            .and_then(|page| page.content.as_ref())
            .context("complete source content is unavailable in this review")?;
        let full_chars = inventory
            .iter()
            .find(|page| page.revision_id == source.revision_id)
            .map(|page| page.content_chars)
            .context("reviewed source is no longer current")?;
        if shown.chars().count() as u64 != full_chars {
            return Err(anyhow::anyhow!(
                "complete source content is required before retiring it from recall"
            )
            .into());
        }
    }
    Ok(operator)
}

fn validate_console_consolidation(request: &ConsoleConsolidationRequest) -> Result<(), ApiError> {
    if !request.coverage.iter().any(|decision| decision.complete) {
        return Err(anyhow::anyhow!(
            "Confirm full coverage for at least one source before publishing."
        )
        .into());
    }
    Ok(())
}

fn consolidation_not_applied(error: ApiError) -> Response {
    (
        StatusCode::UNPROCESSABLE_ENTITY,
        Json(json!({
            "error": format!("{:#}", error.0),
            "code": "consolidation_validation_failed",
            "mutationOutcome": "not_applied",
        })),
    )
        .into_response()
}

async fn create_consolidation(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(request): Json<ConsoleConsolidationRequest>,
) -> Result<Response, ApiError> {
    let mut operator = match prepare_consolidation(&state, &headers, &request).await {
        Ok(operator) => operator,
        Err(error) => return Ok(consolidation_not_applied(error)),
    };
    let principal = &state.client.access().principal;
    let result = state
        .client
        .consolidate_pages(ConsolidatePagesRequest {
            require_uncontested_sources: false,
            namespace: request.namespace,
            source_pages: request.source_pages,
            outputs: request.outputs,
            coverage: request.coverage,
            created_by: Actor {
                actor_type: ActorType::Tool,
                actor_id: principal.principal_id.clone(),
            },
            idempotency_key: format!("console-review:{}", request.review_candidate_id),
        })
        .await?;
    operator
        .resolve_review(
            &request.review_candidate_id,
            MaintenanceReviewStatus::Rejected,
        )
        .await?;
    Ok(Json(json!(result)).into_response())
}

async fn rollback_maintenance_consolidation(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(candidate_id): Path<String>,
) -> Result<Json<Value>, ApiError> {
    require_console_mutation(&headers)?;
    let mut operator = maintenance_operator_for_console(&state).await?;
    let outputs = operator
        .rollback_consolidation_review(&candidate_id, state.client.as_ref())
        .await?;
    Ok(Json(
        json!({"candidateId":candidate_id,"rolledBack":true,"outputs":outputs}),
    ))
}

#[derive(Default, Deserialize)]
#[serde(default, deny_unknown_fields, rename_all = "camelCase")]
struct ReviewAcceptInput {
    qualification_scope: Option<String>,
    qualification_rationale: Option<String>,
}

async fn accept_maintenance_review(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(candidate_id): Path<String>,
    Json(request): Json<ReviewAcceptInput>,
) -> Result<Json<Value>, ApiError> {
    require_console_mutation(&headers)?;
    let mut operator = maintenance_operator_for_console(&state).await?;
    let item = operator
        .review_item(&candidate_id)
        .context("unknown PCP maintenance review candidate")?;
    let qualified = matches!(&item.payload, MaintenanceReviewPayload::Reconciliation(candidate)
        if candidate.disposition == pcp_core::ReconciliationDisposition::Qualified);
    if matches!(&item.payload, MaintenanceReviewPayload::Reconciliation(candidate)
        if candidate.suggested_consolidation.is_some())
    {
        return Err(anyhow::anyhow!(
            "This proposal needs reviewed consolidated Pages; use the consolidation editor"
        )
        .into());
    }
    if !qualified
        && (request.qualification_scope.is_some() || request.qualification_rationale.is_some())
    {
        return Err(anyhow::anyhow!(
            "qualification edits require a qualified reconciliation proposal"
        )
        .into());
    }
    let result = match item.payload {
        MaintenanceReviewPayload::Pack(candidate) => json!(
            operator
                .apply_pack(ApplyMaintenancePackRequest {
                    candidate_id: candidate.candidate_id,
                    pages: candidate
                        .pages
                        .into_iter()
                        .map(|page| PageRevisionRef {
                            page_id: page.page_id,
                            revision_id: page.revision_id,
                        })
                        .collect(),
                })
                .await?
        ),
        MaintenanceReviewPayload::Summary(candidate) => json!(
            operator
                .apply_summary(ApplyMaintenanceSummaryRequest {
                    candidate_id: candidate.candidate_id,
                    page_id: candidate.page_id,
                    revision_id: candidate.revision_id,
                    expected_summary_revision_id: candidate.expected_summary_revision_id,
                    content: candidate.content,
                })
                .await?
        ),
        MaintenanceReviewPayload::Relation(_candidate) if candidate_id.starts_with("mrr_") => {
            json!(operator.approve_relation_review(&candidate_id).await?)
        }
        MaintenanceReviewPayload::Relation(candidate) => {
            let result = operator
                .apply_relation(ApplyMaintenanceRelationRequest {
                    candidate_id: candidate.candidate_id,
                    pages: candidate.pages.map(|page| PageRevisionRef {
                        page_id: page.page_id,
                        revision_id: page.revision_id,
                    }),
                })
                .await?;
            operator
                .resolve_review(&candidate_id, MaintenanceReviewStatus::Accepted)
                .await?;
            return Ok(Json(json!({
                "candidateId": candidate_id,
                "status": "accepted",
                "result": result,
            })));
        }
        MaintenanceReviewPayload::Topic(candidate) => json!(
            operator
                .apply_topic(ApplyMaintenanceTopicRequest {
                    candidate_id: candidate.candidate_id,
                    title: candidate.title,
                    content: candidate.content,
                    refresh_target: candidate.refresh_target.map(|target| PageRevisionRef {
                        page_id: target.page_id,
                        revision_id: target.revision_id,
                    }),
                    pages: candidate
                        .pages
                        .into_iter()
                        .map(|page| PageRevisionRef {
                            page_id: page.page_id,
                            revision_id: page.revision_id,
                        })
                        .collect(),
                })
                .await?
        ),
        MaintenanceReviewPayload::Archive(candidate) => json!(
            state
                .client
                .archive_page(ArchivePageRequest {
                    page_id: candidate.page_id,
                    expected_revision_id: candidate.revision_id,
                    reason: Some(candidate.reason),
                })
                .await?
        ),
        MaintenanceReviewPayload::Reconciliation(_) => {
            let result = if qualified {
                operator
                    .approve_reconciliation_review_with_qualification(
                        &candidate_id,
                        request
                            .qualification_scope
                            .context("qualification scope is required")?,
                        request
                            .qualification_rationale
                            .context("qualification rationale is required")?,
                    )
                    .await?
            } else {
                operator
                    .approve_reconciliation_review(&candidate_id)
                    .await?
            };
            return Ok(Json(json!({
                "candidateId": candidate_id,
                "status": "accepted",
                "result": result,
            })));
        }
    };
    if !candidate_id.starts_with("mrr_") {
        operator
            .resolve_review(&candidate_id, MaintenanceReviewStatus::Accepted)
            .await?;
    }
    Ok(Json(json!({
        "candidateId": candidate_id,
        "status": "accepted",
        "result": result,
    })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct RestoreQualificationInput {
    expected_assessment_revision_id: String,
    reason: String,
}

async fn restore_review_qualification(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(candidate_id): Path<String>,
    Json(request): Json<RestoreQualificationInput>,
) -> Result<Json<pcp_core::WriteValidityResult>, ApiError> {
    require_console_mutation(&headers)?;
    let reason = request.reason.trim();
    if reason.is_empty() || reason.chars().count() > 2_000 {
        return Err(anyhow::anyhow!("a concise validity restoration reason is required").into());
    }
    let operator = maintenance_operator_for_console(&state).await?;
    let item = operator
        .review_item(&candidate_id)
        .context("unknown PCP maintenance review candidate")?;
    if item.status != MaintenanceReviewStatus::Accepted {
        return Err(anyhow::anyhow!("only an accepted review can be restored").into());
    }
    let MaintenanceReviewPayload::Reconciliation(candidate) = item.payload else {
        return Err(anyhow::anyhow!("review is not a content reconciliation").into());
    };
    if candidate.disposition != pcp_core::ReconciliationDisposition::Qualified {
        return Err(anyhow::anyhow!("only an accepted qualification can be restored here").into());
    }
    let target = read_one_page(
        state.client.as_ref(),
        candidate.target.page_id.clone(),
        vec![Projection::Manifest, Projection::Validity],
        state.client.capabilities().max_read_chars,
    )
    .await?;
    if target.revision.revision_id != candidate.target.revision_id {
        return Err(anyhow::anyhow!(
            "target Page changed; review the current Revision before restoring validity"
        )
        .into());
    }
    let validity = target
        .validity
        .context("target has no current validity assessment")?;
    if validity.standing != ValidityStanding::Qualified
        || validity.assessment_revision_id != request.expected_assessment_revision_id
        || validity.target_revision_id != candidate.target.revision_id
        || !candidate
            .evidence
            .iter()
            .all(|page| validity.basis_revision_ids.contains(&page.revision_id))
    {
        return Err(anyhow::anyhow!(
            "current validity assessment no longer matches the reviewed qualification"
        )
        .into());
    }
    let result = state
        .client
        .assess_page_validity(AssessPageValidityRequest {
            target_page_id: candidate.target.page_id,
            target_revision_id: candidate.target.revision_id,
            expected_assessment_revision_id: Some(request.expected_assessment_revision_id),
            standing: ValidityStanding::Live,
            rationale: reason.to_owned(),
            scope: None,
            basis_revision_ids: candidate.basis_revision_ids,
            created_by: Actor {
                actor_type: ActorType::Tool,
                actor_id: state.client.identity_id().to_owned(),
            },
            tool_or_model: Some("PCP Console review audit".to_owned()),
            idempotency_key: Some(format!("console:restore-review:{candidate_id}")),
        })
        .await?;
    Ok(Json(result))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ReviewReasonInput {
    reason: String,
}

async fn record_maintenance_review_reason(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(candidate_id): Path<String>,
    Json(input): Json<ReviewReasonInput>,
) -> Result<Json<Value>, ApiError> {
    require_console_mutation(&headers)?;
    let mut operator = maintenance_operator_for_console(&state).await?;
    let item = operator
        .review_item(&candidate_id)
        .context("unknown maintenance review")?;
    if !matches!(item.payload, MaintenanceReviewPayload::Topic(_)) {
        return Err(anyhow::anyhow!("reason updates require a Topic review").into());
    }
    operator
        .record_review_reason(&candidate_id, input.reason)
        .await?;
    Ok(Json(
        json!({"candidateId": candidate_id, "status": item.status}),
    ))
}

async fn reject_maintenance_review(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(candidate_id): Path<String>,
    body: axum::body::Bytes,
) -> Result<Json<Value>, ApiError> {
    require_console_mutation(&headers)?;
    let mut operator = maintenance_operator_for_console(&state).await?;
    let item = operator
        .review_item(&candidate_id)
        .context("unknown PCP maintenance review candidate")?;
    if !body.is_empty() {
        #[derive(Deserialize)]
        #[serde(deny_unknown_fields)]
        struct DecisionInput {
            reason: Option<String>,
        }
        let input: DecisionInput =
            serde_json::from_slice(&body).context("invalid review decision body")?;
        if let Some(reason) = input.reason {
            if matches!(item.payload, MaintenanceReviewPayload::Topic(_)) {
                operator.record_review_reason(&candidate_id, reason).await?;
            }
        }
    }
    match item.payload {
        MaintenanceReviewPayload::Relation(_) if candidate_id.starts_with("mrr_") => {
            operator
                .reject_relation_review(&candidate_id, false)
                .await?;
        }
        MaintenanceReviewPayload::Relation(candidate) => {
            operator
                .reject_relation(ApplyMaintenanceRelationRequest {
                    candidate_id: candidate.candidate_id,
                    pages: candidate.pages.map(|page| PageRevisionRef {
                        page_id: page.page_id,
                        revision_id: page.revision_id,
                    }),
                })
                .await?;
            operator
                .resolve_review(&candidate_id, MaintenanceReviewStatus::Rejected)
                .await?;
        }
        _ => {
            operator
                .resolve_review(&candidate_id, MaintenanceReviewStatus::Rejected)
                .await?;
        }
    }
    Ok(Json(
        json!({"candidateId": candidate_id, "status": "rejected"}),
    ))
}

async fn defer_maintenance_review(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(candidate_id): Path<String>,
) -> Result<Json<Value>, ApiError> {
    require_console_mutation(&headers)?;
    let mut operator = maintenance_operator_for_console(&state).await?;
    operator
        .resolve_review(&candidate_id, MaintenanceReviewStatus::Deferred)
        .await?;
    Ok(Json(
        json!({"candidateId": candidate_id, "status": "snoozed", "snoozedForSeconds": 86400}),
    ))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ReviewSnoozeUntilInput {
    until: String,
}

async fn snooze_maintenance_review_until(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(candidate_id): Path<String>,
    Json(request): Json<ReviewSnoozeUntilInput>,
) -> Result<Json<Value>, ApiError> {
    require_console_mutation(&headers)?;
    let until = DateTime::parse_from_rfc3339(&request.until)
        .context("review snooze needs a timestamp with timezone")?
        .with_timezone(&Utc);
    let mut operator = maintenance_operator_for_console(&state).await?;
    operator.snooze_review_until(&candidate_id, until).await?;
    Ok(Json(json!({
        "candidateId": candidate_id,
        "status": "snoozed",
        "snoozedUntil": until.to_rfc3339(),
    })))
}

async fn suppress_maintenance_review(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(candidate_id): Path<String>,
) -> Result<Json<Value>, ApiError> {
    require_console_mutation(&headers)?;
    let mut operator = maintenance_operator_for_console(&state).await?;
    let item = operator
        .review_item(&candidate_id)
        .context("unknown PCP maintenance review candidate")?;
    let MaintenanceReviewPayload::Relation(candidate) = item.payload else {
        return Err(anyhow::anyhow!("only relation reviews can be suppressed").into());
    };
    if candidate_id.starts_with("mrr_") {
        operator.reject_relation_review(&candidate_id, true).await?;
    } else {
        operator
            .suppress_relation(ApplyMaintenanceRelationRequest {
                candidate_id: candidate.candidate_id,
                pages: candidate.pages.map(|page| PageRevisionRef {
                    page_id: page.page_id,
                    revision_id: page.revision_id,
                }),
            })
            .await?;
        operator
            .resolve_review(&candidate_id, MaintenanceReviewStatus::Suppressed)
            .await?;
    }
    Ok(Json(
        json!({"candidateId": candidate_id, "status": "suppressed"}),
    ))
}

async fn maintenance_apply_pack(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(request): Json<ApplyMaintenancePackRequest>,
) -> Result<Json<Value>, ApiError> {
    require_console_mutation(&headers)?;
    let config_path = state
        .runtime_config
        .as_ref()
        .context("PCP Console has no Runtime configuration path")?;
    let operator = MaintenanceOperator::load(config_path).await?;
    if operator.identity_id() != state.client.identity_id() {
        return Err(anyhow::anyhow!(
            "PCP maintenance configuration points to a different Store identity"
        )
        .into());
    }
    let result = operator.apply_pack(request).await?;
    Ok(Json(json!({"optimized": true, "result": result})))
}

async fn maintenance_repair_pack_split(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(request): Json<RepairPackSplitRequest>,
) -> Result<Json<Value>, ApiError> {
    require_console_mutation(&headers)?;
    let operator = maintenance_operator_for_console(&state).await?;
    let unpacked = operator
        .unpack_page(UnpackPageRequest {
            page_id: request.page_id,
            expected_revision_id: request.expected_revision_id,
            idempotency_key: None,
        })
        .await?;
    let packs = pack_restored_parts(
        &state,
        &operator,
        unpacked.restored_pages.clone(),
        request.split_after_source_positions,
    )
    .await?;
    Ok(Json(json!({
        "unpacked": unpacked,
        "packs": packs,
        "repaired": true,
    })))
}

async fn maintenance_repack_restored(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(request): Json<RepackRestoredPackRequest>,
) -> Result<Json<Value>, ApiError> {
    require_console_mutation(&headers)?;
    let operator = maintenance_operator_for_console(&state).await?;
    let packs = pack_restored_parts(
        &state,
        &operator,
        request.pages,
        request.split_after_source_positions,
    )
    .await?;
    Ok(Json(json!({"repacked": true, "packs": packs})))
}

async fn pack_restored_parts(
    state: &AppState,
    operator: &MaintenanceOperator,
    pages: Vec<PageRevisionRef>,
    mut split_after_source_positions: Vec<u64>,
) -> Result<Vec<pcp_core::WriteResult>, ApiError> {
    split_after_source_positions.sort_unstable();
    split_after_source_positions.dedup();
    if split_after_source_positions.is_empty() {
        return Err(anyhow::anyhow!("a repaired Pack needs at least one split boundary").into());
    }
    let mut restored = Vec::new();
    for batch in pages.chunks(20) {
        restored.extend(
            state
                .client
                .read_pages(ReadPagesRequest {
                    page_ids: batch.iter().map(|entry| entry.page_id.clone()).collect(),
                    revision_ids: Vec::new(),
                    projections: vec![Projection::Payload],
                    max_chars: 1,
                })
                .await?,
        );
    }
    let spans = restored
        .into_iter()
        .map(|page| {
            (
                page.page.page_id,
                (
                    page.revision.revision_id,
                    page.revision.source_span,
                    page.revision
                        .observed_at
                        .unwrap_or(page.revision.created_at),
                ),
            )
        })
        .collect::<HashMap<_, _>>();
    let mut groups = vec![Vec::new(); split_after_source_positions.len() + 1];
    let mut group_spans = vec![Vec::new(); split_after_source_positions.len() + 1];
    let mut group_times = vec![Vec::new(); split_after_source_positions.len() + 1];
    for entry in pages {
        let (current_revision_id, source_span, observed_at) = spans
            .get(&entry.page_id)
            .with_context(|| format!("restored Page {} is not readable", entry.page_id))?;
        if current_revision_id != &entry.revision_id {
            return Err(anyhow::anyhow!(
                "restored Page {} changed before repacking",
                entry.page_id
            )
            .into());
        }
        let span = source_span
            .as_ref()
            .with_context(|| format!("restored Page {} has no source span", entry.page_id))?;
        let mut group_index = split_after_source_positions.len();
        for (index, boundary) in split_after_source_positions.iter().enumerate() {
            if span.end <= *boundary {
                group_index = index;
                break;
            }
            if span.start <= *boundary {
                return Err(anyhow::anyhow!("split position cuts through a restored Page").into());
            }
        }
        groups[group_index].push(entry);
        group_spans[group_index].push(span.clone());
        group_times[group_index].push(observed_at.clone());
    }
    if groups.iter().any(|group| group.len() < 2) {
        return Err(anyhow::anyhow!("each repaired Pack group needs at least two Pages").into());
    }
    let mut packs = Vec::with_capacity(groups.len());
    for pages in groups {
        packs.push(
            operator
                .pack_pages(PackPagesRequest {
                    pages,
                    idempotency_key: None,
                })
                .await?,
        );
    }
    for (spans, times) in group_spans.iter().zip(&group_times) {
        for pair in spans.windows(2) {
            if pair[0].stream_id != pair[1].stream_id
                || pair[0].end.checked_add(1) != Some(pair[1].start)
            {
                return Err(anyhow::anyhow!(
                    "a repaired Pack group must be contiguous in one source stream"
                )
                .into());
            }
        }
        let parsed_times = times
            .iter()
            .map(|time| {
                DateTime::parse_from_rfc3339(time)
                    .map(|time| time.with_timezone(&Utc))
                    .with_context(|| format!("decode restored Page timestamp {time}"))
            })
            .collect::<Result<Vec<_>>>()?;
        if parsed_times.windows(2).any(|pair| {
            let seconds = pair[1].signed_duration_since(pair[0]).num_seconds();
            !(0..=15 * 60).contains(&seconds)
        }) {
            return Err(anyhow::anyhow!(
                "a repaired Pack group exceeds the 15-minute continuity limit"
            )
            .into());
        }
    }
    Ok(packs)
}

async fn maintenance_retire_pack(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(request): Json<RetirePackRequest>,
) -> Result<Json<Value>, ApiError> {
    require_console_mutation(&headers)?;
    let current_revision_id = state.client.current_revision_id(request.page_id).await?;
    if current_revision_id != request.expected_revision_id {
        return Err(anyhow::anyhow!("packed Page changed before retirement").into());
    }
    let operator = maintenance_operator_for_console(&state).await?;
    let result = operator
        .retire_page(
            current_revision_id,
            Actor {
                actor_type: ActorType::Tool,
                actor_id: "tool:service:pcp-console-pack-repair".to_owned(),
            },
        )
        .await?;
    Ok(Json(json!({"retired": true, "result": result})))
}

async fn maintenance_analyze_summary(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(request): Json<AnalyzeMaintenanceSummaryRequest>,
) -> Result<Json<Value>, ApiError> {
    require_console_mutation(&headers)?;
    let operator = maintenance_operator_for_console(&state).await?;
    let analysis = operator.analyze_summary(request).await?;
    Ok(Json(json!(analysis)))
}

async fn maintenance_analyze_summaries(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(request): Json<AnalyzeMaintenanceSummariesRequest>,
) -> Result<Json<Value>, ApiError> {
    require_console_mutation(&headers)?;
    let operator = maintenance_operator_for_console(&state).await?;
    let analysis = operator.analyze_summaries(request).await?;
    Ok(Json(json!(analysis)))
}

async fn maintenance_apply_summary(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(request): Json<ApplyMaintenanceSummaryRequest>,
) -> Result<Json<Value>, ApiError> {
    require_console_mutation(&headers)?;
    let operator = maintenance_operator_for_console(&state).await?;
    let result = operator.apply_summary(request).await?;
    Ok(Json(json!({"optimized": true, "result": result})))
}

async fn maintenance_analyze_relation(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(request): Json<AnalyzeMaintenanceRelationRequest>,
) -> Result<Json<Value>, ApiError> {
    require_console_mutation(&headers)?;
    let operator = maintenance_operator_for_console(&state).await?;
    let analysis = operator.analyze_relation(request).await?;
    Ok(Json(json!(analysis)))
}

async fn maintenance_apply_relation(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(request): Json<ApplyMaintenanceRelationRequest>,
) -> Result<Json<Value>, ApiError> {
    require_console_mutation(&headers)?;
    let operator = maintenance_operator_for_console(&state).await?;
    let result = operator.apply_relation(request).await?;
    Ok(Json(json!({"optimized": true, "result": result})))
}

async fn maintenance_suppress_relation(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(request): Json<ApplyMaintenanceRelationRequest>,
) -> Result<Json<Value>, ApiError> {
    require_console_mutation(&headers)?;
    let mut operator = maintenance_operator_for_console(&state).await?;
    operator.suppress_relation(request).await?;
    Ok(Json(json!({"suppressed": true})))
}

async fn maintenance_reject_relation(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(request): Json<ApplyMaintenanceRelationRequest>,
) -> Result<Json<Value>, ApiError> {
    require_console_mutation(&headers)?;
    let mut operator = maintenance_operator_for_console(&state).await?;
    operator.reject_relation(request).await?;
    Ok(Json(json!({"rejected": true})))
}

async fn maintenance_analyze_topic(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(request): Json<AnalyzeMaintenanceTopicRequest>,
) -> Result<Json<Value>, ApiError> {
    require_console_mutation(&headers)?;
    let operator = maintenance_operator_for_console(&state).await?;
    Ok(Json(json!(operator.analyze_topic(request).await?)))
}

async fn maintenance_apply_topic(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(request): Json<ApplyMaintenanceTopicRequest>,
) -> Result<Json<Value>, ApiError> {
    require_console_mutation(&headers)?;
    let operator = maintenance_operator_for_console(&state).await?;
    Ok(Json(
        json!({"optimized": true, "result": operator.apply_topic(request).await?}),
    ))
}

async fn maintenance_relation_reviews(
    State(state): State<AppState>,
) -> Result<Json<Value>, ApiError> {
    let operator = maintenance_operator_for_console(&state).await?;
    Ok(Json(
        json!({"proposals": operator.pending_relation_reviews()}),
    ))
}

async fn approve_relation_review(
    State(state): State<AppState>,
    Path(candidate_id): Path<String>,
    headers: HeaderMap,
) -> Result<Json<Value>, ApiError> {
    require_console_mutation(&headers)?;
    let mut operator = maintenance_operator_for_console(&state).await?;
    let relation = operator.approve_relation_review(&candidate_id).await?;
    Ok(Json(json!({"approved": true, "relation": relation})))
}

async fn reject_relation_review(
    State(state): State<AppState>,
    Path(candidate_id): Path<String>,
    headers: HeaderMap,
    Json(request): Json<RelationReviewDecisionRequest>,
) -> Result<Json<Value>, ApiError> {
    require_console_mutation(&headers)?;
    let mut operator = maintenance_operator_for_console(&state).await?;
    operator
        .reject_relation_review(&candidate_id, request.suppress)
        .await?;
    Ok(Json(
        json!({"rejected": true, "suppressed": request.suppress}),
    ))
}

async fn maintenance_operator_for_console(
    state: &AppState,
) -> Result<MaintenanceOperator, ApiError> {
    let config_path = state
        .runtime_config
        .as_ref()
        .context("PCP Console has no Runtime configuration path")?;
    let operator = MaintenanceOperator::load(config_path).await?;
    if operator.identity_id() != state.client.identity_id() {
        return Err(anyhow::anyhow!(
            "PCP maintenance configuration points to a different Store identity"
        )
        .into());
    }
    Ok(operator)
}

async fn access_log(
    State(state): State<AppState>,
    Query(query): Query<pcp_core::AccessLogQuery>,
) -> Result<Json<pcp_core::AccessLogResult>, ApiError> {
    Ok(Json(state.client.query_access_log(query).await?))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AccessSummaryQuery {
    hours: Option<u32>,
    principal_id: Option<String>,
}

async fn access_summary(
    State(state): State<AppState>,
    Query(query): Query<AccessSummaryQuery>,
) -> Result<Json<Value>, ApiError> {
    let end = chrono::Utc::now();
    let hours = query.hours.unwrap_or(168).clamp(1, 720);
    let since = (end - chrono::Duration::hours(i64::from(hours)))
        .to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
    let until = end.to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
    // The audit endpoint computes aggregates before paging. Fetch the smallest
    // supported page and keep event details out of the overview response.
    let result = state
        .client
        .query_access_log(pcp_core::AccessLogQuery {
            view: Some("requests".to_owned()),
            principal_id: query.principal_id,
            since: Some(since.clone()),
            until: Some(until.clone()),
            limit: Some(1),
            ..Default::default()
        })
        .await?;
    Ok(Json(json!({
        "since": since,
        "until": until,
        "clients": result.clients,
        "operations": result.operations,
    })))
}

#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct ProjectRegistrationPolicyInput {
    enabled: bool,
}

async fn set_project_registration_policy(
    State(state): State<AppState>,
    Path(registration_id): Path<String>,
    headers: HeaderMap,
    Json(input): Json<ProjectRegistrationPolicyInput>,
) -> Result<Json<EnrollmentAdminResponse>, ApiError> {
    require_console_mutation(&headers)?;
    Ok(Json(
        state
            .enrollment
            .project_registration_policy(pcp_rpc::ProjectRegistrationPolicyParams {
                registration_id,
                enabled: input.enabled,
            })
            .await?,
    ))
}

async fn enrollment_snapshot(
    State(state): State<AppState>,
) -> Result<Json<EnrollmentAdminResponse>, ApiError> {
    Ok(Json(state.enrollment.snapshot().await?))
}

async fn approve_enrollment(
    State(state): State<AppState>,
    Path(request_id): Path<String>,
    headers: HeaderMap,
) -> Result<Json<EnrollmentAdminResponse>, ApiError> {
    require_console_mutation(&headers)?;
    Ok(Json(state.enrollment.approve(request_id).await?))
}

async fn reject_enrollment(
    State(state): State<AppState>,
    Path(request_id): Path<String>,
    headers: HeaderMap,
) -> Result<Json<EnrollmentAdminResponse>, ApiError> {
    require_console_mutation(&headers)?;
    Ok(Json(state.enrollment.reject(request_id).await?))
}

async fn revoke_enrollment(
    State(state): State<AppState>,
    Path(registration_id): Path<String>,
    headers: HeaderMap,
) -> Result<Json<EnrollmentAdminResponse>, ApiError> {
    require_console_mutation(&headers)?;
    Ok(Json(state.enrollment.revoke(registration_id).await?))
}

fn require_console_mutation(headers: &HeaderMap) -> Result<(), ApiError> {
    if headers
        .get("x-pcp-console")
        .and_then(|value| value.to_str().ok())
        != Some("1")
    {
        return Err(anyhow::anyhow!("missing PCP Console mutation header").into());
    }
    Ok(())
}

async fn shutdown_signal() {
    let mut terminate = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
        .expect("install PCP Console SIGTERM handler");
    tokio::select! {
        result = tokio::signal::ctrl_c() => {
            if let Err(error) = result {
                eprintln!("PCP Console interrupt handler failed: {error}");
            }
        }
        _ = terminate.recv() => {}
    }
}

fn selected_scopes(client: &RemotePcpClient, selected: Option<&str>) -> Vec<String> {
    if let Some(scope) = selected.map(str::trim).filter(|scope| !scope.is_empty()) {
        return vec![scope.to_owned()];
    }
    if client.access().has_store_permissions(&[
        AccessPermission::Search,
        AccessPermission::ReadSummary,
        AccessPermission::ReadDetail,
    ]) {
        return Vec::new();
    }
    let mut scopes = client
        .access()
        .grants
        .iter()
        .map(|grant| grant.namespace.clone())
        .collect::<Vec<_>>();
    scopes.sort();
    scopes.dedup();
    scopes
}

async fn read_one_page(
    client: &RemotePcpClient,
    page_id: String,
    projections: Vec<Projection>,
    max_chars: u32,
) -> Result<ReadPage, ApiError> {
    let mut pages = client
        .read_pages(ReadPagesRequest {
            page_ids: (!page_id.starts_with("rev_"))
                .then_some(page_id.clone())
                .into_iter()
                .collect(),
            revision_ids: page_id
                .starts_with("rev_")
                .then_some(page_id)
                .into_iter()
                .collect(),
            projections,
            max_chars,
        })
        .await?;
    pages
        .pop()
        .ok_or_else(|| anyhow::anyhow!("PCP Page was not found").into())
}

fn page_preview_projections() -> Vec<Projection> {
    vec![Projection::Payload]
}

fn parse_browse_index_order(value: Option<&str>) -> Result<BrowseIndexOrder, ApiError> {
    match value.unwrap_or("updated") {
        "updated" => Ok(BrowseIndexOrder::Updated),
        "least_recently_updated" => Ok(BrowseIndexOrder::LeastRecentlyUpdated),
        "recent" => Ok(BrowseIndexOrder::Recent),
        "oldest" => Ok(BrowseIndexOrder::Oldest),
        "most_connected" => Ok(BrowseIndexOrder::MostConnected),
        "least_connected" => Ok(BrowseIndexOrder::LeastConnected),
        "largest" => Ok(BrowseIndexOrder::Largest),
        "source_order" => Ok(BrowseIndexOrder::SourceOrder),
        other => Err(anyhow::anyhow!("unsupported console page order: {other}").into()),
    }
}

fn retention_policy(query: &RetentionQuery) -> RetentionPolicy {
    let defaults = RetentionPolicy::default();
    RetentionPolicy {
        minimum_age_days: query
            .minimum_age_days
            .unwrap_or(defaults.minimum_age_days)
            .min(36_500),
        keep_recent_revisions_per_page: query
            .keep_recent_revisions_per_page
            .unwrap_or(defaults.keep_recent_revisions_per_page)
            .min(1_000),
        sample_limit: query
            .sample_limit
            .unwrap_or(defaults.sample_limit)
            .clamp(1, MAX_RETENTION_SAMPLE_LIMIT),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn consolidation_validation_rejection_is_distinct_from_unknown_write_outcomes() {
        let mut request: ConsoleConsolidationRequest = serde_json::from_value(json!({
            "reviewCandidateId":"review:test", "namespace":"project:test",
            "sourcePages":[{"pageId":"pg_source", "revisionId":"rev_source"}],
            "outputs":[{"title":"Combined", "content":"Complete", "sourceIndexes":[0]}],
            "coverage":[{"sourceIndex":0,"outputIndexes":[0],"explanation":"Retained", "complete":false}]
        })).unwrap();
        let error = validate_console_consolidation(&request).unwrap_err();
        let response = consolidation_not_applied(error);
        assert_eq!(response.status(), StatusCode::UNPROCESSABLE_ENTITY);
        let body = axum::body::to_bytes(response.into_body(), 4096)
            .await
            .unwrap();
        let body: Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(body["mutationOutcome"], "not_applied");
        assert_eq!(body["code"], "consolidation_validation_failed");
        request.coverage[0].complete = true;
        assert!(validate_console_consolidation(&request).is_ok());

        let response = ApiError(anyhow::anyhow!("response lost after dispatch")).into_response();
        assert_eq!(response.status(), StatusCode::INTERNAL_SERVER_ERROR);
        let body = axum::body::to_bytes(response.into_body(), 4096)
            .await
            .unwrap();
        let body: Value = serde_json::from_slice(&body).unwrap();
        assert!(body.get("mutationOutcome").is_none());
    }

    #[test]
    fn page_query_accepts_only_known_structural_roles() {
        let query: PageQuery =
            serde_json::from_value(json!({"role":"condensed","withSummary":true,"page":2}))
                .unwrap();
        assert_eq!(query.role, Some(ContentPageRole::Condensed));
        assert!(query.with_summary);
        assert_eq!(query.page, Some(2));
        assert!(serde_json::from_value::<PageQuery>(json!({"role":"topic_summary"})).is_err());
        let query: PageQuery = serde_json::from_value(json!({})).unwrap();
        assert!(query.role.is_none());
        assert!(!query.with_summary);
    }

    #[test]
    fn numbered_pages_jump_directly_and_keep_cursor_compatibility() {
        assert_eq!(
            page_query_cursor(
                &PageQuery {
                    page: Some(9),
                    ..Default::default()
                },
                20
            )
            .unwrap(),
            Some("160".into())
        );
        assert_eq!(
            page_query_cursor(
                &PageQuery {
                    cursor: Some("40".into()),
                    ..Default::default()
                },
                20
            )
            .unwrap(),
            Some("40".into())
        );
        assert!(
            page_query_cursor(
                &PageQuery {
                    page: Some(0),
                    ..Default::default()
                },
                20
            )
            .is_err()
        );
        assert!(
            page_query_cursor(
                &PageQuery {
                    page: Some(2),
                    cursor: Some("20".into()),
                    ..Default::default()
                },
                20
            )
            .is_err()
        );
        assert_eq!(
            page_query_cursor(
                &PageQuery {
                    page: Some(u32::MAX),
                    ..Default::default()
                },
                100
            )
            .unwrap(),
            Some("429496729400".into())
        );
        assert_eq!(bounded_page_number(9, 83, 20), 5);
        assert_eq!(bounded_page_number(9, 80, 20), 4);
        assert_eq!(bounded_page_number(9, 0, 20), 1);
    }

    #[test]
    fn console_static_assets_disable_browser_caching() {
        let response = static_asset("text/plain; charset=utf-8", "console");
        assert_eq!(
            response.headers().get(header::CACHE_CONTROL).unwrap(),
            CONSOLE_STATIC_CACHE_CONTROL
        );
    }

    #[test]
    fn console_page_preview_reads_only_the_payload_projection() {
        assert!(matches!(
            page_preview_projections().as_slice(),
            [Projection::Payload]
        ));
    }

    #[test]
    fn console_page_preview_uses_the_browser_wire_field_name() {
        let preview = ConsolePagePreview {
            preview_payload: Some(PagePayload {
                media_type: "text/plain".to_owned(),
                content: "recovered preview".to_owned(),
            }),
        };

        assert_eq!(
            serde_json::to_value(preview).unwrap(),
            json!({
                "previewPayload": {
                    "mediaType": "text/plain",
                    "content": "recovered preview"
                }
            })
        );
    }

    fn relation(relation_id: &str, from_page_id: &str, to_page_id: &str) -> Relation {
        Relation {
            relation_id: relation_id.to_owned(),
            from_page_id: from_page_id.to_owned(),
            relation_type: "related_to".to_owned(),
            to_page_id: to_page_id.to_owned(),
            basis_revision_ids: Vec::new(),
            created_by: pcp_core::Actor {
                actor_type: pcp_core::ActorType::System,
                actor_id: "console-test".to_owned(),
            },
            created_at: "2026-08-16T00:00:00Z".to_owned(),
        }
    }

    #[test]
    fn console_browse_orders_are_explicitly_bounded() {
        assert_eq!(
            parse_browse_index_order(None).unwrap(),
            BrowseIndexOrder::Updated
        );
        for (name, expected) in [
            ("updated", BrowseIndexOrder::Updated),
            (
                "least_recently_updated",
                BrowseIndexOrder::LeastRecentlyUpdated,
            ),
            ("recent", BrowseIndexOrder::Recent),
            ("oldest", BrowseIndexOrder::Oldest),
        ] {
            assert_eq!(parse_browse_index_order(Some(name)).unwrap(), expected);
            assert_eq!(serde_json::to_value(expected).unwrap(), name);
        }
        assert_eq!(
            parse_browse_index_order(Some("most_connected")).unwrap(),
            BrowseIndexOrder::MostConnected
        );
        assert_eq!(
            parse_browse_index_order(Some("source_order")).unwrap(),
            BrowseIndexOrder::SourceOrder
        );
        assert!(parse_browse_index_order(Some("relevance")).is_err());
    }

    #[test]
    fn console_retention_policy_defaults_and_bounds_samples() {
        let defaults = retention_policy(&RetentionQuery::default());
        assert_eq!(defaults.minimum_age_days, 30);
        assert_eq!(defaults.keep_recent_revisions_per_page, 2);
        assert_eq!(defaults.sample_limit, 100);

        let bounded = retention_policy(&RetentionQuery {
            minimum_age_days: Some(u32::MAX),
            keep_recent_revisions_per_page: Some(u32::MAX),
            sample_limit: Some(0),
            ..RetentionQuery::default()
        });
        assert_eq!(bounded.minimum_age_days, 36_500);
        assert_eq!(bounded.keep_recent_revisions_per_page, 1_000);
        assert_eq!(bounded.sample_limit, 1);
    }

    #[test]
    fn console_relation_stats_distinguish_incoming_and_outgoing_edges() {
        let relations = vec![
            relation("rel-in", "pg-source", "pg-current"),
            relation("rel-out", "pg-current", "pg-target"),
            relation("rel-other", "pg-left", "pg-right"),
        ];

        assert_eq!(
            PageListRelationStats::from_relations("pg-current", &relations),
            PageListRelationStats {
                total: 2,
                incoming: 1,
                outgoing: 1,
            }
        );
    }
}
