import { LOCAL_CLIENT_CONFIG_MESSAGES } from "/local-client-config.js";
import { maintenanceFailureKind, maintenanceFailureLabel } from "/maintenance-diagnostics.js";
import { kindLabel, technicalDetails, scopeLabel, refreshScopeLabels } from "/console-presentation.js";
import { createConsoleNavigation } from "/console-navigation.js";
import { createScopeMetadataRefresh } from "/scope-metadata.js";
import { createAccessView } from "/access-view.js";
import { createRequestActivity } from "/request-activity.js";
import { createClientAccessView } from "/client-access-view.js";
import { createLocalClientSetup } from "/local-client-setup.js";
import { MaintenanceSettingsSession } from "/maintenance-settings-session.js";
import { createOverviewActions } from "/overview-actions.js";
import { createPageInspector } from "/page-inspector.js?v=20260823.1";
import { pageListPreview, pageCount, pageJump, pageRecallBreakdown, PAGE_ROLE_LABELS, pageRoleBadge, appendPageFilters, pageBrowseOrder, pageTimeFields, pageListSnapshotKey } from "/page-list.js";
import { compactQuantity } from "/quantity-format.js";
import { MODEL_ROUTE_GROUPS, modelEffortsForDeployment, summarizeModelRouteGroups } from "/model-route-groups.js";
import { createModelCatalog, modelDeploymentOptions, modelDeploymentLabel } from "/model-catalog.js";
import { formatTimestamp } from "/time-format.js";
import { reconciliationView } from "/maintenance-reconciliation.js";
import { describePagePayload, pagePayloadPreviewText } from "/page-content.js?v=20260822.1";
import { createHealthView } from "/health-view.js?v=20260909.1";
import { createRetentionView } from "/retention-view.js?v=20260818.1";
import { createQueryView } from "/query-view.js?v=20260824.1";
import { createContextHub } from "/context-hub.js";
import { hydrateIcons, hydrateIconTooltips, icon, pathIcon } from "/ui-icons.js?v=20260824.7";
import {
  RELATION_DECISION,
  partitionMaintenanceDecisions,
  stageRelationDecision,
} from "/maintenance-relation-decisions.js?v=20260823.1";
import {
  batchProgress,
  beginBatch,
  completeBatch,
  failBatch,
  runnableBatchIndexes,
} from "/progressive-operation.js?v=20260823.2";
import {
  convergencePhase,
  convergenceSettled,
  mergeConvergenceReport,
  reconcileConvergenceStatus,
} from "/maintenance-convergence.js?v=20260824.2";
import {
  MAINTENANCE_OWNER,
  maintenanceControllerOwner as resolveMaintenanceControllerOwner,
  maintenanceTargetBlocked,
} from "/maintenance-operation-state.js?v=20260824.1";
import {
  REVIEW_DECISION,
  groupReviewProposals,
  partitionReviewSession,
  partitionReviewQueues,
  reviewDecisionBody,
  restoreReviewDecisions,
  reviewDecisionCounts,
  serializeReviewDecisions,
  stageReviewDecision,
  undoReviewDecision,
} from "/maintenance-review-session.js?v=20260909.2";

hydrateIcons(document);
hydrateIconTooltips(document);

const DEFAULT_PAGE_LIMIT = 20;
const PAGE_LIMIT_OPTIONS = new Set([10, 20, 30]);
// Local summary workers receive one Page at a time so an incomplete response
// affects only that Page and can be retried independently.
const SUMMARY_REVIEW_BATCH_SIZE = 1;
const THEME_STORAGE_KEY = "pcp-console.theme";
const LANGUAGE_STORAGE_KEY = "pcp-console.language";
const PAGE_LIMIT_STORAGE_KEY = "pcp-console.pages-per-page";
const REVIEW_SESSION_STORAGE_KEY = "pcp-console.maintenance-review-session.v1";
const MAINTENANCE_WORKSPACE_STORAGE_KEY = "pcp-console.maintenance-workspace.v1";
let maintenanceStatusPoll = null;
let modelCatalogPoll = null;
const maintenanceModelCatalog = createModelCatalog({ request: api, changed: refreshModelPickers });
let pagesPoll = null;
const PAGES_POLL_INTERVAL_MS = 15_000;
let maintenanceConvergenceActive = false;
const ZH_MESSAGES = {
  ...LOCAL_CLIENT_CONFIG_MESSAGES,
  "Unsaved changes": "有未保存更改",
  "Refresh permissions": "刷新权限",
  "Add local agent": "添加本机 Agent",
  "Check local setup": "核对本机接入",
  "Local agents": "本机 Agent",
  "Local agent setup": "本机 Agent 接入",
  "Give this agent its own identity and an explicit set of scopes.": "为此 Agent 建立独立身份，并明确指定可访问的范围。",
  "Agent name": "Agent 名称",
  "e.g. Research assistant": "例如：研究助手",
  "Read and contribute": "读取并贡献记忆",
  "Read memories in the selected scopes.": "读取所选范围内的记忆。",
  "Read memories and contribute to the selected scopes.": "读取所选范围内的记忆，并向这些范围贡献内容。",
  "Selected scopes": "指定范围",
  "Choose each scope explicitly. Other scopes are not included.": "请逐项选择授权范围，其他范围不会自动加入。",
  "Find a scope": "查找范围",
  "{count} scopes selected": "已选择 {count} 个范围",
  "No scopes are available for this Console.": "此 Console 没有可供授权的范围。",
  "Candidate and activity permissions are configured separately.": "候选提交和近况发布权限需单独配置。",
  "Register agent": "登记 Agent",
  "Resume registration": "继续登记",
  "Review permissions": "核对权限",
  "Authorize agent": "授权此 Agent",
  "Awaiting approval": "待授权",
  "Ready to connect": "可开始连接",
  "Access revoked": "访问已撤销",
  "Registration rejected": "登记已拒绝",
  "State unavailable": "状态暂不可用",
  "Outcome unknown": "结果待确认",
  "View setup": "查看接入",
  "This agent is awaiting approval. Review these permissions before authorizing it.": "此 Agent 正在等待授权。请核对以下权限，再批准接入。",
  "MCP configuration": "MCP 配置",
  "Credentials stay in a local file. This configuration refers to that file and works on this computer.": "凭据保存在本机文件中。此配置只引用该文件，供这台电脑使用。",
  "Copy configuration": "复制配置",
  "Download JSON": "下载 JSON",
  "Connection not verified. Start your agent with this configuration to connect.": "尚未验证 Agent 的实际连接。使用此配置启动 Agent 后即可接入。",
  "Connection not verified": "实际连接尚未验证",
  "Runtime session last opened": "Runtime 会话最近开启时间",
  "Check current state": "核对当前状态",
  "Checking local agent…": "正在核对本机 Agent…",
  "Local agent setup is unavailable.": "本机 Agent 接入暂不可用。",
  "Unexpected local agent response.": "本机 Agent 服务返回了无法识别的结果。",
  "The setup outcome is unknown. Check the current state before another action.": "接入操作结果待确认。请先核对当前状态，再进行其他操作。",
  "Enter an agent name and choose at least one available scope.": "请填写 Agent 名称，并至少选择一个可用范围。",
  "Agent name is too long.": "Agent 名称过长，请缩短后重试。",
  "The saved permissions differ from this setup. Check the permissions in Client access before proceeding.": "已保存的权限与本次接入不一致。请先在客户端权限中核对当前状态。",
  "No registration was found. Your draft is kept; review it before registering again.": "未找到登记记录。草稿已保留，请核对后再重新登记。",
  "The unknown setup outcome is kept while this Console stays open. Check the current state before authorizing again.": "只要此 Console 页面仍打开，待确认的接入状态就会保留。再次授权前请先核对当前状态。",
  "Discard local agent draft?": "丢弃本机 Agent 草稿？",
  "Your unregistered local agent draft will be discarded.": "将丢弃尚未登记的本机 Agent 草稿。",
  "Discard draft": "丢弃草稿",
  "MCP configuration copied.": "MCP 配置已复制。",
  "The action outcome is unknown. Refresh permissions and check the current state before another action.": "操作结果待确认。请先刷新权限并核对当前状态，再进行其他操作。",
  "The action completed, but permissions could not refresh. Refresh permissions before another action.": "操作已完成，但权限列表刷新失败。请先刷新权限，再进行其他操作。",
  "Loading automatic maintenance settings…": "正在加载自动维护设置…",
  "Automatic maintenance settings are unavailable for this Console.": "此 Console 无法修改自动维护设置。",
  "Could not load automatic maintenance settings.": "无法加载自动维护设置。",
  "Retry loading settings": "重新加载设置",
  "Check saved settings": "核对已保存设置",
  "Save outcome is unknown. Check saved settings before editing or saving again.": "保存结果待确认。请先核对已保存设置，再继续修改或保存。",
  "Saved settings refreshed; your draft is kept. Review it before saving again.": "已刷新服务端设置，草稿已保留。请核对后再保存。",
  "Current settings match your draft.": "当前已保存设置与草稿一致。",
  "Your maintenance settings draft will be discarded.": "将丢弃尚未保存的维护设置草稿。",
  "Close and check later?": "关闭并稍后核对？",
  "Close and check later": "关闭并稍后核对",
  "Your draft and unknown save outcome will be kept while this Console stays open. Check saved settings before saving again.": "只要此 Console 页面仍打开，草稿和待确认的保存状态就会保留。再次保存前请先核对已保存设置。",
  "Executed query": "已执行的查询",
  "Executed at": "执行时间",
  "No results": "没有结果",
  "Conditions changed; run the query again to update results.": "条件已修改，尚未重新查询。",
  "The latest query failed; the previous completed results remain below.": "最近一次查询失败；下方保留上次完成的结果。",
  "These results match the current conditions.": "这些结果对应当前查询条件。",
  "The current query is running; the previous completed results remain below.": "正在查询；下方保留上次完成的结果。",
  "Context inbox": "暂存与近况",
  "24 hours": "24 小时",
  "7 days": "7 天",
  "30 days": "30 天",
  "90 days": "90 天",
  "Access": "访问",
  "Access records": "访问记录",
  "Recent memory requests": "近期记忆请求",
  "Search and read": "检索与读取",
  "Durable capture": "长期留存",
  "Candidate submissions": "提交候选",
  "Temporary activity": "临时近况",
  "Retained request attempts, including failures and denials.": "统计已保留的请求，含失败和拒绝。",
  "ChatGPT and Codex share one audit identity.": "ChatGPT 与 Codex 共用一个审计身份。",
  "Refresh requests": "刷新请求",
  "Loading memory requests…": "正在加载记忆请求…",
  "Could not load memory requests.": "无法加载记忆请求。",
  "Through {time}": "截至 {time}",
  "Overview period": "概览时间范围",
  "Memory requests": "记忆请求",
  "Service and scope checks": "服务与范围检查",
  "Other requests": "其他请求",
  "Service check": "检查",
  "Retained matches": "保留的匹配记录",
  "Details for {operation}": "查看「{operation}」详情",
  "Retry": "重试",
  "Duration": "耗时",
  "All clients": "全部客户端",
  "Client access": "客户端访问记录",
  "Details": "详情",
  "Input": "输入",
  "Last access": "最近访问",
  "events": "条记录",
  "No matching access events": "没有符合条件的访问记录",
  "Show health checks": "显示健康检查",
  "Audit filters": "访问记录筛选",
  "All time": "全部时间",
  "Last 24 hours": "最近 24 小时",
  "Last 7 days": "最近 7 天",
  "Last 30 days": "最近 30 天",
  "Filter": "筛选",
  "Exact operation name": "操作名（精确匹配，留空表示全部）",
  "Counts cover all matching records, not only loaded events.": "统计覆盖全部匹配记录，不受已加载条数限制。",

  "Access audit": "访问审计",
  "{count} scopes in total": "共 {count} 个范围",
  "Unknown scope": "未知范围",
  "Client permissions": "客户端权限",
  "Result": "结果",
  "All operations": "所有操作",
  "Clear filters": "清除筛选",
  "Selected client": "所选客户端",
  "More operations ({count})": "更多操作（{count}）",
  "Session scopes": "会话授权范围",
  "Recorded request scopes": "请求记录的范围",
  "Read projections": "读取的内容字段",
  "These scopes describe the session's permissions. The request recorded zero per-scope storage operations.": "这里显示的是会话授权范围。本次请求记录的逐范围存储操作为零。",
  "These scopes are audit attribution. Internal operations show the recorded storage calls.": "此处是审计归属。实际记录的存储调用见底层操作。",
  "Manage client permissions and approved scopes here.": "在这里查看客户端权限和已批准的范围。",
  "Permissions and scopes": "权限与范围",
  "Requested permissions": "请求的权限",
  "Access mode": "访问方式",
  "Scope policy": "范围规则",
  "Scope access": "授权范围",
  "Give this agent its own identity and choose its scope access.": "为此 Agent 建立独立身份，并选择可访问的范围。",
  "Includes every current and future scope. Access follows the selected mode.": "包含当前和以后新增的所有范围，按所选访问方式生效。",
  "Read all scopes; other permissions remain scoped": "可读取所有当前与未来范围；其他权限仍受指定范围限制",
  "Permissions apply to listed scopes": "权限仅用于下列范围",
  "Configured scopes": "指定范围",
  "Personal memory": "个人记忆",
  "Reads all scopes": "可读取所有范围",
  "{count} configured scopes": "{count} 个指定范围",
  "{count} writable projects": "{count} 个可写项目",
  "Cross-scope derivation": "跨范围派生",
  "Register new projects": "登记新项目",
  "Not allowed": "未允许",
  "None": "无",
  "Observe service": "查看服务状态",
  "Inspect access records": "查看审计记录",
  "Contribute memories": "提交线索与记忆",
  "Write and revise memories": "写入与修订记忆",
  "Repair memories": "修复记忆",
  "Full administration": "完全管理",
  "Connection and identifiers": "连接信息与标识",
  "Revoke client access?": "撤销此客户端的访问权限？",
  "This client will lose its approved connection. Stored memories are retained.": "此客户端将无法再使用已批准的连接；已有记忆会保留。",
  "Candidate and activity permissions": "候选与近况权限",
  "Find a project or scope": "搜索项目或范围",
  "{shown} of {total} scopes": "{shown} / {total} 个范围",
  "No matching scopes": "没有匹配的范围",
  "Query activity and diagnostics": "查询活动与诊断",
  "Usage totals": "用量汇总",
  "Dismiss error": "关闭错误提示",
  "Review items that need your judgment and follow automatic maintenance.": "处理需要你判断的事项，查看自动维护进展。",
  "Run maintenance now, or review each stage manually.": "立即运行维护，或按阶段手动审阅。",
  "Changes restart the Runtime. Automatic writes follow the enabled review policies.": "保存设置会重启服务；自动写入遵循当前启用的审核规则。",
  "Consolidate memories": "融合记忆",
  "Apply feedback review": "应用反馈审核",
  "Submit memory feedback": "提交记忆反馈",
  "Review memory feedback": "审核记忆反馈",
  "Review candidate memories": "审阅候选记忆",
  "Register project scope": "登记项目范围",
  "Consolidated memory": "融合记忆",
  "Refresh models": "刷新模型列表",
  "active": "活跃",
  "Activity trend": "活动趋势",
  "A read-only dry run over historical Revisions. Current Page heads and sealed evidence cannot become candidates.": "对历史修订进行只读试算。当前页面头版本和已封存证据不会成为候选项。",
  "Structural signals are descriptive only. Scan evaluates the full eligible inventory before each maintenance phase.": "结构信号只用于描述。每个维护阶段开始前，扫描会检查全部符合条件的页面库存。",
  "All scopes": "所有范围",
  "Content role": "内容角色",
  "All content": "全部内容",
  "Condensed summary": "凝练摘要",
  "Secondary search source": "二线检索来源页",
  "A synthesized Page is a first-pass search route to its sources. Source Pages remain active and readable.": "凝聚页是来源页的首轮检索入口；来源页仍有效且可读取。",
  "This Page stays active and accessible through related Pages or exact search, but is omitted from first-pass search.": "此页仍有效，可沿关联页面或通过精确搜索找到，但不参加首轮检索。",
  "Other pages": "其他页面",
  "With attached summary": "含页面摘要",
  "Attached summary": "附属摘要",
  "Remove filter": "移除筛选",
  "Active page filters": "当前页面筛选",
  "A condensed Page used as the retrieval entry for its source Pages. Originals are retained.": "凝练出的独立页面，作为原文的检索入口；原文仍然保留。",
  "This current Revision is covered by a condensed summary. Original content is retained here.": "当前修订已被凝练摘要覆盖，这里保留原始内容。",
  "Attached summaries belong to a Page; they are not separate condensed Pages.": "附属摘要属于原页面，不是另一个凝练页面。",
  "Source Pages remain active and readable here. A visible Topic or complete consolidation can route first-pass search through a condensed Page.": "来源页仍有效并可在这里查看。可见的 Topic 或完整融合可让首轮搜索先经过凝聚页。",
  "Jump to page": "跳转到指定页",
  "Edit content": "编辑正文",
  "Edit summary": "编辑摘要",
  "Delete Page": "删除页面",
  "Save changes": "保存修改",
  "Cancel editing": "取消编辑",
  "Loading content": "正在加载正文",
  "Saving changes…": "正在保存修改…",
  "Saved": "已保存",
  "Deleting Page…": "正在删除页面…",
  "Delete this Page?": "删除这个页面？",
  "This Page will leave retrieval immediately. Other Pages are not deleted; history is retained.": "此页面会立即退出检索。不会连带删除其他页面，历史记录保留。",
  "Save to update this Page immediately. Sources stay unchanged.": "保存后立即更新此页面，来源信息保持不变。",
  "This Page changed. Your draft is kept; copy it before reopening the editor.": "页面已被更新，未保存你的修改。草稿已保留，请复制后重新打开编辑器。",
  "Discard unsaved changes?": "放弃未保存的修改？",
  "Your saved Page will not change.": "已保存的页面不会改变。",
  "Discard changes": "放弃修改",
  "All scopes (store-wide operator)": "所有范围（Store 级操作员）",
  "Analyze": "分析",
  "Analyze suggestions": "分析建议",
  "Pack maintenance": "打包维护",
  "Semantic maintenance": "语义维护",
  "Continue to semantic maintenance": "继续语义维护",
  "Analysis failed": "分析失败",
  "Analysis incomplete": "分析未完成",
  "Automatic maintenance": "自动维护",
  "Schedule and mode": "执行时机与模式",
  "Model policy": "模型策略",
  "Choose a model for each category; use individual overrides only where needed. Infer Runtime must authorize each deployment.": "为每类选择模型；仅在需要时设置单项覆盖。部署仍须获得 Infer Runtime 授权。",
  "Routing limits and optional upgrades": "路由限制与可选升级",
  "Review usage": "审阅用量",
  "Model routing by operation": "按操作配置模型路由",
  "Each operation has a deployment and reasoning effort. Deployment IDs must be authorized for PCP in Infer Runtime.": "每项操作可分别设置部署和推理强度。部署 ID 须已在 Infer Runtime 中授权给 PCP。",
  "Worker timeout (seconds)": "工作器超时（秒）",
  "Operations eligible for optional upgraded review": "可选升级审阅适用的操作",
  "Candidate synthesis review uses the Sol tier. Verification upgrades use required budget checks.": "候选记忆审阅使用 Sol 档位；维护验证的升级审阅遵循必需的预算检查。",
  "Enable Astra review": "启用 Astra 审阅",
  "Shared limits": "共享限制",
  "Sol effort": "Sol 推理强度",
  "Astra effort": "Astra 推理强度",
  "Concurrent reviews": "并发审阅数",
  "Maximum input bytes": "输入字节上限",
  "Output reservation tokens": "输出预占 token",
  "The output token value reserves budget for admission; it does not cap the provider response.": "输出 token 值仅用于准入预占，不限制模型实际响应。",
  "Baseline model routing": "基础模型路由",
  "Use deployment IDs authorized for PCP in Infer Runtime. An empty Relation override uses the reasoning deployment.": "填写 Infer Runtime 已授权给 PCP 的部署 ID。Relation 留空时使用推理部署。",
  "Summary deployment": "摘要部署",
  "Reasoning deployment": "推理部署",
  "Relation override (optional)": "Relation 覆盖部署（可选）",
  "Automatic maintenance in progress": "自动维护进行中",
  "Settings": "设置",
  "General": "通用",
  "Settings sections": "设置分区",
  "Upgraded review": "升级审阅",
  "Enable upgraded review": "启用升级审阅",
  "Enable Astra Low": "启用 Astra Low",
  "Rolling 24 hours. Saving or restarting preserves usage.": "按滚动 24 小时计量。保存或重启不会重置用量。",
  "Sol deployment": "Sol 部署",
  "Sol calls": "Sol 调用次数",
  "Sol total tokens": "Sol 总 token",
  "Astra deployment": "Astra 部署",
  "Astra calls": "Astra 调用次数",
  "Astra tokens (optional)": "Astra token 上限（可选）",
  "Token limit": "Token 限制方式",
  "The budget gates new calls using actual usage and reservations. Started calls finish normally; the final call may exceed the token threshold.": "预算按实际用量与预占控制新调用准入。已开始的调用正常完成，最后一笔可能超过 Token 阈值。",
  "Automatic maintenance settings": "自动维护设置",
  "Changes restart the Runtime. Suggested relations still require review.": "保存后会重启 Runtime；建议关联仍需人工审核。",
  "Enable automatic maintenance": "启用自动维护",
  "When disabled, Runtime records no automatic maintenance heartbeat.": "禁用时，Runtime 不会记录自动维护心跳。",
  "Mode": "模式",
  "Observe": "观察",
  "Apply": "应用",
  "New Pages": "新增页面数",
  "Quiet period (minutes)": "静默期（分钟）",
  "Maximum wait (minutes)": "最长等待（分钟）",
  "Maximum wait must be at least the quiet period, and all values must be positive.": "最长等待必须不小于静默期，且所有值必须为正数。",
  "Save and restart Runtime": "保存并重启 Runtime",
  "Runtime updates this status; relation proposals still require approval.": "状态由 Runtime 更新；关联提案仍需批准。",
  "Background maintenance and Run now use the same controller and persistent review inbox.": "后台维护与立即运行共用同一控制器和持久审阅箱。",
  "Maintain Pack boundaries, semantic structure, then topic Pages in order. Suggested links are never retrievable before approval.": "按顺序维护 Pack 边界、语义结构与主题页；建议关联仍需批准后才会参与检索。",
  "PCP advances maintenance one bounded job at a time. Safe structural work is applied automatically; uncertain semantic and governance decisions collect here for review.": "PCP 每次推进一个有界维护任务；安全的结构工作自动应用，不确定的语义与治理决策统一进入审阅箱。",
  "Not started": "尚未开始",
  "Waiting": "等待写入",
  "Running": "正在执行",
  "Failed": "失败",
  "Stale": "状态过期",
  "Disabled": "已禁用",
  "Maintenance inventory": "维护库存页",
  "Includes retained superseded Pages for maintenance review.": "包含仍保留供维护核查的已替代页面。",
  "Dirty regions": "待整理范围",
  "Ready regions": "已就绪范围",
  "Pending relation review": "待审关联",
  "Pending review": "待审决策",
  "Open proposals": "未结提案总数",
  "Human decisions": "需要人工决定",
  "No human decisions needed": "目前没有需要人工决定的事项",
  "Paused and background proposals": "已暂停与后台提案",
  "Awaiting upgraded review or application": "等待自动复核或应用",
  "Approved; waiting for accumulation": "已通过，等待资料积累",
  "Waiting for review budget": "等待审核预算",
  "Automatic processing paused": "自动处理已暂停",
  "Obsolete evidence; awaiting cleanup": "证据已变化，等待清理",
  "Source or target revisions changed; the old proposal will be retired.": "来源或目标版本已变化，旧提案将退出队列。",
  "This operation requires an explicit review decision.": "这项操作需要明确的人工决定。",
  "Automatic application is disabled; the proposal remains available for manual review.": "自动应用未启用；仍可手动审阅此提案。",
  "Model review passed; awaiting current-evidence checks and application.": "模型审核已通过，等待应用前的最新证据检查。",
  "Awaiting bounded upgraded review; the baseline has not established a need for human input.": "等待有限次数的升级复核；初审尚不足以确认必须由人工决定。",
  "Upgraded review is disabled; baseline uncertainty has not been resolved.": "升级审核未启用，初审的疑问尚未解决。",
  "No automatic verification is recorded for this proposal.": "此提案没有自动核验记录。",
  "Maintenance review inbox": "维护审阅箱",
  "Review decisions stay reversible in this session. Nothing changes in the Store until you finish and apply the review.": "审阅决定在本次会话中始终可以撤销；只有完成并应用审阅后，才会写入 Store。",
  "Review progress": "审阅进度",
  "Decided": "已决定",
  "Remaining": "待处理",
  "Pending commit": "等待提交",
  "Finish review and apply": "完成审阅并应用",
  "Finish this review session?": "完成本次审阅？",
  "The staged decisions below will now be applied. This is the point where they become persistent.": "下方暂存决定现在将被逐项应用；从这一步开始，它们会成为持久记录。",
  "Undo": "撤销",
  "Undo all": "全部撤销",
  "Accepted for this review": "本次接受",
  "Rejected for this review": "本次拒绝",
  "Deferred for now": "暂时延后",
  "Will be suppressed": "将不再建议",
  "Feedback reconciliation": "反馈协调",
  "Content update review": "内容更新审阅",
  "Current evidence": "原内容",
  "Earlier Page": "待核对的原页",
  "Later related Page": "后续相关页面",
  "Proposed replacement": "建议替代内容",
  "Correction evidence": "纠正证据",
  "Pending approval; original content is unchanged": "待批准；原内容尚未改变",
  "Keep original content": "保留原内容",
  "Qualify the claim": "补充原结论的成立条件",
  "Applicability boundary": "原结论在哪些条件下仍成立",
  "Review rationale": "后续内容改变了什么",
  "State the specific limit before accepting this qualification.": "请先指出原页哪项结论需要收窄。如果后续页面只是支持或补充原页，请拒绝这条建议。",
  "Please complete this field.": "请填写此项。",
  "Accept with this boundary": "确认这处限定",
  "New content may change an earlier claim. No validity change occurs until this proposal is approved.": "系统发现两页内容相关。请核对后续页面是否真的改变了原结论；确认前不会修改原页。",
  "Overlapping Pages may be better represented by complete fused or split Pages. Review every source's coverage before publication; existing Pages are unchanged.": "两页可能适合融合或按话题拆分。发布前请核对每个来源是否完整保留；现有页面尚未改变。",
  "The model suggested a navigation link between these Pages. Review it when useful; a fused or split Page may be a better choice.": "模型建议为这两页建立导航关联。需要时再审阅；如果内容重叠较多，融合或拆分页面可能更合适。",
  "Mark as disputed": "标记争议",
  "Replace with new content": "以新内容替代",
  "Retract the old claim": "撤回旧结论",
  "Cross-scope decision: approval changes the target's validity but does not grant access to the replacement. The decision rationale is stored in the target Scope.": "跨范围决定：批准会改变原内容的有效性，但不会授予新内容的读取权限。判定理由会存入原内容所在范围。",
  "Replacement preview unavailable; re-analyze before applying": "缺少替代内容预览，请重新分析后再应用",
  "Explicit feedback": "显式反馈",
  "Challenged Page": "被质疑页面",
  "Proposed disposition": "建议处置",
  "No source change": "来源无需变更",
  "Qualified": "限定有效",
  "Disputed": "存在争议",
  "Superseded": "已被取代",
  "Retracted": "已撤回",
  "Replacement Revision": "替代修订",
  "Validity caveat": "有效性提示",
  "Accept proposed decision": "接受建议处置",
  "Reject this proposal": "退回此建议",
  "No decision has been written yet.": "当前尚未写入任何决定。",
  "Review decisions were applied": "审阅决定已应用",
  "Some review decisions could not be applied and remain reversible.": "部分审阅决定未能应用，仍保留为可撤销状态。",
  "Converge memory maintenance": "收敛记忆维护",
  "Run now progressively processes one bounded job per response. You can review accumulated decisions immediately while the remaining work continues.": "立即运行会逐次处理任务，每次响应只推进一个有界工作单元；已有决策可立刻审阅，其余工作继续推进。",
  "Run now": "立即运行",
  "Awaiting run": "等待运行",
  "Run in progress": "正在运行",
  "Maintenance controller occupied": "维护控制器占用中",
  "Maintenance workspaces": "维护工作区",
  "Convergence maintenance": "收敛维护",
  "Awaiting review": "等待审阅",
  "Converged": "已收敛",
  "Needs attention": "需要处理",
  "Retry maintenance": "重试维护",
  "Maintenance run paused": "维护运行已暂停",
  "Relation analysis paused": "关联分析已暂停",
  "The model returned a Page pair outside the current candidate window. No relation was applied for this work unit.": "模型返回的页面组合不属于当前候选窗口；这个工作单元没有应用任何关联。",
  "The current maintenance run stopped before convergence. Completed work and accumulated reviews are preserved.": "本次维护在收敛前停止；已完成的工作和已经积累的审阅项均已保留。",
  "Manual staged review": "手动分阶段审阅",
  "Advanced manual archive review": "高级手动归档审阅",
  "Optional": "可选",
  "Model escalation": "模型升级",
  "Baseline model": "基础模型",
  "Escalated model": "升级模型",
  "Skip for now": "暂时跳过",
  "Review inbox is clear": "审阅箱已清空",
  "Maintenance converged": "维护已收敛",
  "Uncertain relation": "不确定关联",
  "Manual approval required": "需要人工批准",
  "Relation comparison": "关联内容对照",
  "Why this relation is worth review": "为什么值得建立这条关联",
  "No relation rationale was supplied.": "未提供关联判断依据。",
  "A relation comparison requires exactly two Pages.": "关联对照必须恰好包含两个页面。",
  "Left Page": "左侧页面",
  "Right Page": "右侧页面",
  "Compare Pages": "对照页面",
  "Review source Pages": "审阅来源页面",
  "Topic extraction review": "凝练新页审阅",
  "Topic Page proposal": "拟凝练主题页",
  "Why this Topic Page is worth creating": "为什么值得凝练为新页",
  "Why this Topic Page is worth refreshing": "为什么值得刷新现有主题页",
  "Refresh existing Topic Page": "刷新现有主题页",
  "Create new Topic Page": "新建主题页",
  "No Topic rationale was supplied.": "未提供凝练判断依据。",
  "A Topic extraction review requires at least two Pages.": "凝练新页审阅至少需要两个页面。",
  "Source Pages": "来源页面",
  "Expand all entries": "展开全部内容",
  "Collapse all entries": "收起全部内容",
  "Expand full Page": "展开完整页面",
  "Loading full Page…": "正在加载完整页面…",
  "Open in inspector": "在检查器中打开",
  "Write trigger": "写入触发条件",
  "Last completed": "最近完成",
  "Next automatic check": "下次自动检查",
  "Idle backoff": "空闲退避",
  "Write activity wakes Runtime early.": "新的写入会提前唤醒 Runtime。",
  "Consecutive failures": "连续失败",
  "Awaiting the first Runtime heartbeat.": "等待 Runtime 首次心跳。",
  "Approve": "批准",
  "Accept": "接受",
  "Accepted": "已接受",
  "Apply decisions": "应用决策",
  "Analyzing": "正在分析",
  "Optimizing": "正在应用",
  "Batches completed": "已完成批次",
  "Pages completed": "已完成页面",
  "Failed batches": "失败批次",
  "Failed pages": "失败页面",
  "Current Pages": "当前页面",
  "Appearance and language": "外观与语言",
  "Applications requesting access to this PCP Store": "正在请求访问此 PCP Store 的应用",
  "Writable projects": "可写项目",
  "Project registration enabled": "已允许自动登记项目",
  "Project registration disabled": "未允许自动登记项目",
  "Enable project registration": "允许自动登记项目",
  "Disable project registration": "停止登记新项目",
  "Approved clients": "已批准客户端",
  "Other approved clients": "其他已批准客户端",
  "Registered at": "登记时间",
  "Last connected": "最近连接",
  "Registration ID": "授权编号",
  "Not connected yet": "尚未连接",
  "Last connection time does not indicate whether this client is currently online.": "最近连接时间不代表客户端当前在线。",
  "Requested at": "申请时间",
  "Expires at": "到期时间",
  "Request ID": "申请编号",
  "Revoke": "撤销授权",
  "No pending requests": "暂无待批准请求",
  "No approved clients": "暂无已批准客户端",
  "No other approved clients": "暂无其他已批准客户端",
  "Auto": "自动",
  "Back": "返回",
  "Candidates": "候选项",
  "Proposals": "提案",
  "Cancel": "取消",
  "Capabilities": "能力",
  "Calls": "调用",
  "Query activity": "查询活动",
  "Semantic calls": "语义调用",
  "Intent calls": "意图调用",
  "Total Router tokens": "Router 总 token",
  "Query Router tokens": "查询 Router Token",
  "Model usage": "模型用量",
  "Model calls": "模型调用",
  "Token reporting": "Token 报告覆盖",
  "Reported tokens": "已报告 Token",
  "By workflow": "按工作流",
  "Reported / total calls": "已报告 / 总调用",
  "No token usage reported": "尚未报告 token 用量",
  "Intent matching": "意图匹配",
  "Manual maintenance": "手动维护",
  "Manual maintenance in progress": "分阶段维护进行中",
  "Automatic maintenance": "自动维护",
  "No model usage was observed in this window": "此时间范围内未记录模型用量",
  "Recent query calls": "最近查询调用",
  "privacy-preserving": "不保存查询文本或页面内容",
  "Change": "变更",
  "Chinese": "中文",
  "Client access": "客户端访问",
  "Close": "关闭",
  "Connected": "已连接",
  "Confirm action": "确认操作",
  "Your memory workspace": "记忆工作台",
  "Capture evidence, refine durable memories, recall them when needed.": "接收新线索，整理长期记忆，在需要时召回。",
  "Memory workflow": "记忆流程",
  "Capture and review": "接收与审阅",
  "Inspect new candidates and automatic writes. Unresolved evidence can keep accumulating.": "查看新候选与自动写入结果；尚未成熟的线索可以继续积累。",
  "Open context inbox": "查看候选记忆 →",
  "Refine existing memories": "整理已有记忆",
  "Follow background work and review decisions that need your judgment.": "了解后台进展，处理需要你判断的审阅事项。",
  "Open maintenance": "查看维护进展 →",
  "Recall and verify": "召回与验证",
  "Try a query and inspect the context that a model would receive.": "试一次查询，检查模型实际会得到的上下文。",
  "Try a query": "开始查询 →",
  "Connection and capabilities": "连接与能力详情",
  "Cycle details and schedule": "本轮明细与调度时间",
  "Restart Runtime?": "重启 Runtime？",
  "Active PCP calls may be interrupted. Stored memories are retained.": "正在进行的 PCP 调用可能中断，已保存的记忆会保留。",
  "Current content Pages": "当前有效内容页",
  "Default recall Pages": "默认可召回页",
  "Secondary search sources": "二线检索来源页",
  "Condensed Pages": "凝练页",
  "Includes active source Pages routed behind condensed Pages.": "包含通过凝聚页进入的有效来源页；不含已替代、撤回及附属摘要页。",
  "Eligible for default recall, not necessarily returned by every query.": "可参与默认检索；并非每次查询都会命中。",
  "Active Pages reachable through relations or exact search and available to maintenance.": "有效页面，可沿关联或精确搜索找到，也继续参与后台维护。",
  "Topic and consolidation outputs eligible for default recall.": "可参与默认召回的 Topic 与融合产出页。",
  "Stored content": "正文规模",
  "Memory scopes": "记忆范围",
  "Store integrity": "存储完整性",
  "Healthy": "正常",
  "Needs inspection": "需要检查",
  "Available for default recall": "参与默认检索的页面",
  "Text retained in retrievable Pages": "可检索页面保留的正文",
  "Authorized memory collections": "当前可访问的记忆集合",
  "Storage integrity check passed": "存储完整性检查通过",
  "Identifiers and implementation": "标识与实现详情",
  "Page identifiers": "页面标识",
  "Source details": "来源详情",
  "Client": "客户端",
  "Operation identifier": "操作标识",
  "Scope identifier": "范围标识",
  "Review execution details": "审核执行详情",
  "Read memories": "读取记忆",
  "Open memory": "打开记忆",
  "Browse memories": "浏览记忆",
  "Search memories": "搜索记忆",
  "Inspect service": "查看服务状态",
  "Health check": "健康检查",
  "Write memory": "写入记忆",
  "Create memory": "新增记忆",
  "Update memory": "更新记忆",
  "Write summary": "写入摘要",
  "Link memories": "关联记忆",
  "Capture evidence": "留存线索",
  "Submit candidate": "提交候选",
  "Submit candidates": "提交候选",
  "Organize candidates": "整理候选",
  "Review memory drafts": "审核记忆草案",
  "Extract topics": "提炼主题",
  "Review archive proposals": "审核归档建议",
  "Review memory updates": "审核记忆更新",
  "Verify memory relations": "核实记忆关联",
  "Find related memories": "查找记忆关联",
  "Summarize content": "生成内容摘要",
  "Pack source content": "整理原始内容",
  "Reconcile feedback": "处理反馈与纠正",
  "Review summaries": "审核摘要",
  "Review topics": "审核主题",
  "Publish activity": "发布近况",
  "Read activity": "读取近况",
  "Archive memory": "归档记忆",
  "Reviewed memory": "经审阅的记忆",
  "Conversation memory": "对话留存",
  "Topic summary": "主题摘要",
  "Document": "文档",
  "Conversation": "对话",
  "Source pack": "原始内容包",
  "Allowed": "已允许",
  "Denied": "已拒绝",
  "Active": "当前有效",
  "Client activity and recall": "客户端调用与召回",
  "See how memories are used, then inspect model usage and technical diagnostics.": "先了解客户端如何使用记忆，再查看模型用量与技术诊断。",
  "Operation diagnostics": "操作诊断",
  "Scope and storage counts": "范围与存储统计",
  "Browse remembered content. Open a memory to see its sources, revisions and related Pages.": "浏览已经记住的内容；打开页面可查看来源、修订和相关记忆。",
  "Queries return the memory content available to a model. Review the content and its inclusion reasons below.": "查看模型能够获得的记忆内容，以及每条内容被选入的原因。",
  "Review memory drafts in depth": "深入审核记忆草案",
  "Verify maintenance proposals": "复核维护提案",
  "Verify maintenance proposals in depth": "深入复核维护提案",
  "Characters": "字符",
  "Browse memory index": "浏览记忆索引",
  "Browse recall index": "浏览召回索引",
  "Explore memory connections": "查看记忆关联",
  "Inspect inbox summary": "查看暂存概况",
  "Inspect activity inbox": "查看近况列表",
  "Inspect context policies": "查看暂存策略",
  "Inspect candidate evidence": "查看候选证据",
  "Inspect synthesis evidence": "查看综合证据",
  "Count memory characters": "统计记忆字符数",
  "Inspect current revision": "查看当前修订",
  "Inspect retention leases": "查看保留租约",
  "Submit experience": "提交经验候选",
  "Import content": "导入内容",
  "Context inbox operations": "处理暂存与近况",
  "Inspect context inbox": "查看暂存与近况",
  "Check storage integrity": "检查存储完整性",
  "List memory scopes": "查看记忆范围",
  "Read access records": "查看访问记录",
  "Count memories": "统计记忆数量",
  "Inspect memory statistics": "查看记忆统计",
  "Inspect query statistics": "查看查询统计",
  "Connecting": "正在连接",
  "Connections": "关联",
  "Console controls": "控制台操作",
  "Console views": "控制台视图",
  "content": "内容",
  "Content": "内容",
  "Content governance": "内容治理",
  "Content governance state": "内容治理状态",
  "Archive removes a Page from default retrieval and graph expansion without deleting it. Direct reads remain available for review and restoration.": "归档会将页面从默认检索和图扩展中移除，但不会删除内容；仍可按 ID 审阅与恢复。",
  "Archive is a manual, reviewable lifecycle action. It removes a Page from default retrieval and graph expansion without deleting it.": "归档是手动、可审阅的生命周期操作：它会从默认检索和图扩展中移除页面，但不会删除内容。",
  "Review archive candidates": "审阅归档候选",
  "Candidates are conservatively identified from current structural evidence. PCP does not store per-Page access metrics, so no usage value is invented.": "候选项只根据当前结构证据保守识别。PCP 不保存逐页面访问数据，因此不会虚构使用价值判断。",
  "Archive review stages": "归档审阅阶段",
  "Archive selected": "归档所选",
  "Archive proposals": "归档提案",
  "Archive review complete": "归档审阅完成",
  "Archive review in progress": "归档审阅进行中",
  "Select all archive candidates": "选择全部归档候选",
  "Select archive candidate": "选择归档候选",
  "Available after maintenance": "将在当前维护会话结束后可用",
  "Continue analysis": "继续分析",
  "No archive proposals": "没有归档提案",
  "Archived": "已归档",
  "Retained": "保留",
  "Deferred": "延后",
  "Analyzed": "已分析",
  "Working": "处理中",
  "Scanning candidates": "正在扫描候选",
  "Archive selected Pages?": "归档所选页面？",
  "Archiving removes the selected Pages from default retrieval, graph expansion, and ordinary maintenance. It does not delete them; they remain available for direct review and restoration.": "归档会将所选页面从默认检索、图扩展和常规维护中移除，但不会删除；仍可直接审阅和恢复。",
  "Human-approved archive review": "人工批准的归档审阅",
  "Archiving": "正在归档",
  "Archive is reversible and auditable. It does not delete content, summaries, provenance, or asserted relations.": "归档可恢复且可审计；不会删除内容、摘要、溯源或已确认关联。",
  "Active Pages": "活跃页面",
  "Archived Pages": "已归档页面",
  "Archive": "归档",
  "Restore": "恢复",
  "Archive reason": "归档理由",
  "Restore reason": "恢复理由",
  "An archive reason is required": "请填写归档理由",
  "A restore reason is required": "请填写恢复理由",
  "Archive this Page?": "归档此页面？",
  "Restore this Page?": "恢复此页面？",
  "Archiving excludes this Page from default retrieval, graph expansion, and maintenance without deleting it.": "归档会将此页面排除在默认检索、图扩展和维护之外，但不会删除它。",
  "Restoring makes this Page eligible for default retrieval and graph expansion again.": "恢复后，此页面会重新参与默认检索和图扩展。",
  "Continue": "继续",
  "Created": "创建时间",
  "Current": "当前",
  "Dark": "深色",
  "days": "天",
  "deferred": "已延后",
  "Decision": "决策",
  "Decisions": "决策",
  "Degraded": "降级",
  "Eligible historical Revisions": "可处理的历史修订",
  "Eligible Pages": "可处理页面",
  "Eligibility requires both age and absence of every protection root. Preview rows only limits the tables below.": "候选项必须同时满足年龄条件且不存在任何保护根。预览行数只限制下方表格。",
  "English": "English",
  "Endpoint": "端点",
  "Estimated size": "估算大小",
  "Estimated calls": "预计调用",
  "estimated model calls": "预计模型调用",
  "Exact": "精确",
  "Expires": "到期时间",
  "Explicit retention leases": "显式保留租约",
  "Failures": "失败",
  "Follow system": "跟随系统",
  "Granted scopes": "授权范围",
  "Health": "运行状态",
  "Health analysis window": "健康分析范围",
  "History": "历史",
  "Historical revision cleanup": "历史版本回收",
  "historical Revisions may be reclaimable under current safeguards.": "个历史修订在当前保护条件下可能可回收。",
  "No historical Revision is reclaimable under current safeguards.": "当前保护条件下没有可回收的历史修订。",
  "Holder": "持有者",
  "Identity": "身份",
  "How clients retrieve, revise, and contract the current memory surface.": "客户端如何检索、修订和收缩当前记忆表面。",
  "Inputs": "输入",
  "Integrity": "完整性",
  "Issue": "问题",
  "issues": "个问题",
  "Keep newest per Page": "每页保留最新",
  "Kind": "类型",
  "Language": "语言",
  "Light": "浅色",
  "Load more": "加载更多",
  "Maintenance": "维护",
  "Meaning": "含义",
  "model calls": "次模型调用",
  "Minimum candidate age in days": "候选项最小年龄（天）",
  "Not loaded": "未加载",
  "Not scanned": "未扫描",
  "No events": "没有事件",
  "No eligible work": "没有可处理内容",
  "No pages": "没有页面",
  "No proposals": "没有提案",
  "Relation review queue": "关联审核队列",
  "These suggested links are not used for retrieval until you approve them.": "这些建议关联在你批准前不会参与检索。",
  "Review evidence": "审核依据",
  "Rejected for this review": "本次拒绝",
  "Skip for now": "本次跳过",
  "Skipped for now": "本次跳过",
  "Relation proposal": "关联提案",
  "Relation decision": "关联决策",
  "View relation Pages": "查看关联页面",
  "Analysis log": "分析日志",
  "Undo no-suggest": "撤销不再建议",
  "Will not be suggested when applied": "将在应用时不再建议",
  "Reject": "拒绝",
  "Do not suggest this relation again": "不再建议此关联",
  "No preview": "没有预览",
  "Preview unavailable": "预览暂不可用",
  "New Pack": "新建打包页",
  "no grants": "无授权范围",
  "Observed": "观测时间",
  "Overview": "概览",
  "Older than": "早于",
  "Operation": "操作",
  "Open": "打开",
  "Operational health": "运行状态",
  "Operations": "操作",
  "Optimize": "优化",
  "Optimization completed": "优化完成",
  "Origin": "来源",
  "Order pages": "页面排序",
  "Output": "输出",
  "Pack candidates": "Pack 候选项",
  "Pack": "打包",
  "Pack work": "打包工作",
  "Page": "页面",
  "Scope and source": "范围与源",
  "Page views": "页面视图",
  "Pages": "页面",
  "default recall Pages": "默认可召回页",
  "current content Pages": "当前有效内容页",
  "Browse current content Pages, including sources routed behind condensed Pages. Open a Page to inspect its sources and revisions.": "浏览当前有效内容页，包括由凝聚页引导的来源页；打开页面可查看来源与修订。",
  "Query": "查询",
  "Query failed": "查询失败",
  "No query yet": "尚未查询",
  "Search all authorized context, then review the deterministic context pack.": "检索所有已授权上下文，再审阅确定性组装的 Context Pack。",
  "Query intent": "查询意图",
  "Retrieval method": "检索方式",
  "Semantic search": "语义搜索",
  "Match intent": "意图匹配",
  "Retrieval effort": "检索投入",
  "Low": "低",
  "Medium": "中",
  "High": "高",
  "Describe what you need to recall": "描述你希望找回的内容",
  "All authorized scopes": "所有已授权范围",
  "Top results": "结果数量",
  "Build context pack": "组装 Context Pack",
  "Try again": "重试",
  "Matching intent…": "正在匹配意图…",
  "Searching context…": "正在检索上下文…",
  "Intent match in progress": "意图匹配进行中",
  "Semantic search in progress": "语义搜索进行中",
  "The Router is retrieving and reviewing bounded candidates.": "Router 正在受限预算内检索并审阅候选。",
  "Finding independently relevant pages.": "正在查找独立相关的页面。",
  "The previous completed context pack stays visible until this atomic request completes.": "在这次原子请求完成前，上一份完整 Context Pack 会继续保留在页面上。",
  "Ranking and budget assembly return as one stable context pack; unstable intermediate ranks are not shown.": "排序与预算组装会一次性返回稳定的 Context Pack；不会展示尚未稳定的中间排名。",
  "seconds": "秒",
  "Context pack review": "Context Pack 审阅",
  "Run a query to inspect the ranked context pack.": "执行查询以审阅按相关度排序的 Context Pack。",
  "Semantic retrieval returns independently relevant pages; asserted structure only makes bounded ranking adjustments.": "语义检索只返回独立相关的页面；已断言结构仅作受限排序加权。",
  "Intent matching lets the Router expand and review bounded candidates before it assembles a context pack.": "意图匹配允许 Router 在受限预算内扩展并审阅候选，再组装 Context Pack。",
  "Router selection": "Router 审阅选中",
  "Intent match audit": "意图匹配审计",
  "Router rounds": "Router 轮次",
  "Router token usage": "Router Token 用量",
  "Provider did not report token usage.": "提供方未报告 Token 用量。",
  "Input tokens": "输入 Token",
  "Output tokens": "输出 Token",
  "Cached tokens": "缓存 Token",
  "Reasoning tokens": "推理 Token",
  "Reported responses": "已报告响应",
  "tokens": "Token",
  "Candidates": "候选项",
  "Consulted Pages": "已 Consult 页面",
  "Relation leads reviewed": "已审阅关系线索",
  "Catalog Pages considered": "已检查目录页面",
  "Stopped": "停止原因",
  "Full payload": "完整内容",
  "Excerpt": "内容片段",
  "Current summary": "当前摘要",
  "Reference": "引用",
  "Anchor": "锚点",
  "anchors": "个锚点",
  "related": "个关联上下文",
  "Related context": "关联上下文",
  "Asserted relation": "明确关联",
  "from anchor": "来自锚点",
  "Incoming relation": "入边",
  "Outgoing relation": "出边",
  "Inclusion reason": "纳入理由",
  "Literal match in": "字面命中",
  "Ranked": "排名",
  "Focus layer": "重点层",
  "Vector similarity": "向量相似度",
  "Structure boost": "结构加权",
  "via": "通过",
  "vector documents": "条向量文档",
  "new": "新建",
  "Summary layer": "摘要层",
  "Reference layer": "引用层",
  "Current summary is tied to the selected revision.": "当前摘要已校验属于选中的 revision。",
  "Included as a reference after detailed context.": "详细上下文之后，作为引用保留。",
  "Open source page": "打开来源页面",
  "Reference and provenance": "引用与溯源",
  "Revision": "Revision",
  "Provenance": "溯源",
  "Context sent to model": "发送给模型的 Context",
  "context entries": "条上下文",
  "This is the exact deterministic context assembled by PCP for the model.": "这是 PCP 将实际交给模型的确定性 Context。",
  "Source projection was incomplete; PCP downgraded it before packing.": "来源 projection 未完整读取；PCP 已在组装前降级处理。",
  "results": "条结果",
  "char budget": "字符预算",
  "pages": "页",
  "Pending approval": "待批准",
  "Preparing": "正在准备",
  "Principal": "主体",
  "Principals": "主体",
  "Principal type": "主体类型",
  "Protocol": "协议",
  "proposals": "个提案",
  "Preview rows": "预览行数",
  "Protected historical Revisions": "受保护的历史修订",
  "Raw": "原始数据",
  "ready": "已就绪",
  "Re-analyze this phase": "重新分析此阶段",
  "Relation work": "关联工作",
  "Relations": "关联",
  "Explicit relation": "显式关联",
  "Reason": "原因",
  "Reasons": "原因",
  "Reasons overlap; one Revision can match several rows.": "保护原因可以重叠；一个修订可能匹配多行。",
  "Recent data quality sample": "近期数据质量样本",
  "Recent events": "近期事件",
  "Recently observed": "最近观察",
  "Earliest observed": "最早观察",
  "Recently updated": "最近更新",
  "Least recently updated": "最早更新",
  "Stored": "入库时间",
  "Most direct links": "直接关联最多",
  "Fewest direct links": "直接关联最少",
  "Largest content": "内容最大",
  "Source order": "源顺序",
  "Search results are ranked by relevance": "搜索结果按相关性排序",
  "Refresh": "刷新",
  "Restart Runtime": "重启运行时",
  "Retention": "保留",
  "Retention collection": "保留清理",
  "Retention leases": "保留租约",
  "Retention planning": "保留规划",
  "Revision retention plan": "修订保留计划",
  "Revisions": "修订",
  "Run dry run": "运行试算",
  "Runtime activity and stored-memory shape from metadata. These signals do not judge whether content is true or relevant.": "基于元数据展示运行时活动和已存记忆形态。这些信号不判断内容是否真实或相关。",
  "Runtime behavior": "运行时行为",
  "Runtime PID": "运行时 PID",
  "Runtime build": "运行时构建",
  "Console build": "Console 构建",
  "Uncommitted changes": "含未提交修改",
  "Clean source": "源码已提交",
  "Git state unknown": "Git 状态未知",
  "Build not reported": "未报告构建信息",
  "Runtime started": "运行时启动时间",
  "Restart the PCP Runtime managed by this Console": "重启由此 Console 管理的 PCP Runtime",
  "Sample findings": "样本发现",
  "Scan": "扫描",
  "Scan failed": "扫描失败",
  "Scanned": "已扫描",
  "Scanning": "正在扫描",
  "Scanning current Pages": "正在扫描当前页面",
  "Start maintenance": "开始维护",
  "Start a maintenance session": "发起维护会话",
  "A maintenance session scans the full eligible Store one stage at a time. Analysis and writes require your explicit action.": "维护会话会逐阶段扫描完整的可处理库存。分析和写入都需要你明确发起。",
  "Each maintenance type first scans structural candidates, then analyzes them with a model, then waits for your explicit application. Suggested links are never retrievable before approval.": "每类维护都会先扫描结构候选，再由模型分析，最后等待你明确应用；建议关联在批准前绝不参与检索。",
  "Maintenance policy": "维护策略",
  "Scheduled": "已调度",
  "Manual": "手动",
  "Stage": "阶段",
  "Waiting": "等待中",
  "Not started": "未开始",
  "Completed": "已完成",
  "Ready to analyze": "可开始分析",
  "Ready to apply": "可应用提案",
  "In progress": "进行中",
  "Selected": "已选",
  "Ready to continue": "可继续",
  "Scan complete": "扫描完成",
  "Scan candidates": "扫描候选",
  "Review and apply": "审阅应用",
  "Analyze Pack": "分析打包",
  "Analyze Summary": "分析摘要",
  "Extract Topic Page": "凝练新页",
  "Topic Page": "主题页",
  "Topic proposal": "凝练新页提案",
  "Analyze Relations": "分析关联",
  "Apply selected": "应用所选",
  "Continue to Summary": "继续到摘要",
  "Continue to Relations": "继续到关联",
  "Continue to Topic Page extraction": "继续到凝练新页",
  "Complete maintenance": "完成维护",
  "Rescan this stage": "重新扫描本阶段",
  "End session": "结束会话",
  "Maintenance report": "维护报告",
  "This session": "本次会话",
  "Applied": "已应用",
  "Skipped": "已跳过",
  "Skip this stage": "跳过本阶段",
  "No changes were applied": "没有应用变更",
  "Model calls": "模型调用",
  "Eligible work in this stage": "本阶段可处理库存",
  "Scanned candidate groups": "扫描到的候选组",
  "Scanned eligible pages": "扫描到的待处理页面",
  "Review diagnostics": "查看诊断",
  "Retry failed batches": "重试失败批次",
  "Retry failed pages": "重试失败页面",
  "Open page": "打开页面",
  "Relation evidence": "关联理由",
  "Summary proposal": "摘要提案",
  "Diagnostics are separate from the current maintenance step and do not start model work.": "诊断与当前维护步骤分离，不会发起模型工作。",
  "Current stage": "当前阶段",
  "Analysis completed. No changes are recommended for this stage. Continue when you are ready.": "分析完成：本阶段没有需要优化的内容。准备好后可继续。",
  "Review the proposals below, select the changes to apply, then continue to the next stage.": "复核下方提案，选择要应用的变更，再继续到下一阶段。",
  "End this maintenance session?": "结束本次维护会话？",
  "No additional Page writes will occur. Unapplied proposals remain unapplied.": "不会再写入页面；未应用的提案将保持未应用。",
  "Maintenance session started": "维护会话已开始",
  "Maintenance session completed": "维护会话已完成",
  "Maintenance proceeds from Pack boundaries, through summaries and relations, to Topic Pages on the refreshed inventory. Each stage scans candidates, analyzes suggestions, then waits for your explicit application.": "维护依次处理 Pack 边界、摘要与关联，最后在刷新后的库存上凝练新页。每一段都会扫描候选、分析建议，并等待你明确应用。",
  "Scope": "范围",
  "Scopes": "范围",
  "Search": "搜索",
  "Search method": "搜索方式",
  "Search pages": "搜索页面",
  "Searches": "搜索",
  "Session": "会话",
  "Select all candidates": "全选候选项",
  "Share of scanned": "扫描占比",
  "Size": "大小",
  "Source": "来源",
  "Source stream": "源流",
  "Stream": "流",
  "Summarized": "已摘要",
  "Technical pages": "技术页面",
  "This Console does not own the current Runtime": "此 Console 不拥有当前 Runtime",
  "Text": "文本",
  "Theme": "主题",
  "Switch to dark theme": "切换到深色主题",
  "Switch to light theme": "切换到浅色主题",
  "Time": "时间",
  "Updated": "更新时间",
  "Unavailable": "不可用",
  "Available": "可用",
  "Audit view": "审计视图",
  "API requests": "API 请求",
  "requests": "个请求",
  "Internal operations": "底层操作记录",
  "Uncorrelated operations": "未关联操作（历史 / 本地）",
  "Background operations": "后台维护操作",
  "reads": "次读取",
  "Batch reads": "批量读取",
  "Single reads": "单页读取",
  "Page visits": "页面访问次数",
  "Request ID": "请求 ID",
  "No retained internal operations": "没有保留的底层操作记录",
  "Audit timeline": "审计时间线",
  "Conversation pack": "对话 Pack",
  "explicit": "显式",
  "Image": "图像",
  "in": "入",
  "Isolated": "孤立",
  "loaded": "已加载",
  "shown": "已显示",
  "Loading": "正在加载",
  "Loading more": "正在加载更多",
  "Load failed": "加载失败",
  "Ascending": "正序",
  "Descending": "逆序",
  "Filter Pages": "筛选页面",
  "Next page": "下一页",
  "Page number": "页码",
  "Page results": "页面结果",
  "Pages pagination": "页面分页",
  "Previous page": "上一页",
  "Results per page": "每页展示条目",
  "Changing this reloads the current page list.": "更改后会重新加载当前页面列表。",
  "Sort by": "排序条件",
  "Sort direction": "排序方向",
  "Sort Pages": "排序页面",
  "Lossless page packing": "无损页面 Pack",
  "out": "出",
  "Signal": "信号",
  "Structure": "结构",
  "Direct links": "直接关联",
  "No direct links": "没有直接关联",
  "No recorded linkage": "未记录关联",
  "Source positions": "源位置",
  "Packed": "已打包",
  "Window": "时间范围",
  "All connections": "所有关联",
  "Created by": "创建者",
  "Explicit relations": "显式关联",
  "hop": "跳",
  "hops": "跳",
  "Mutability": "可变性",
  "No content projection": "没有内容投影",
  "No validity assessment": "没有有效性评估",
  "Node budget": "节点上限",
  "Status": "状态",
  "Summary": "摘要",
  "Summary route": "摘要路径",
  "Summary content": "摘要内容",
  "Summary page": "摘要页面",
  "Summary work": "摘要工作",
  "Summarizes": "摘要目标",
  "Traversal depth": "遍历深度",
  "Validity": "有效性",
  "Why Revisions are protected": "为什么修订受保护",
  "Writes": "写入",
  "Active temporary holds": "活跃临时保留",
  "Authorized client operations in this window": "所选时间范围内已授权的客户端操作",
  "A recent active Page sample for maintenance. These are routing and compression opportunities, not semantic verdicts.": "近期活跃页面的维护样本。这些是路由与压缩机会，不构成语义判断。",
  "A read-only plan over historical Revisions. No revision is deleted here; current Page heads, sealed evidence, and required provenance remain protected.": "对历史修订进行只读规划。此处不会删除修订；当前页面头版本、已封存证据和必要溯源仍受保护。",
  "calls": "次调用",
  "Collecting": "采集中",
  "Dense explicit-relation neighborhood": "显式关联过于密集",
  "denied calls need inspection.": "次拒绝调用需要检查。",
  "Estimated storage": "估算存储空间",
  "Explicit-relation coverage": "显式关联覆盖率",
  "Failed / denied": "失败 / 拒绝",
  "failed and": "次失败，",
  "failures": "次失败",
  "Finite holds on revision history": "历史修订上的有限期保留",
  "Historical revisions still required by a protection root": "仍被保护根要求保留的历史修订",
  "historical Revisions have no protection root under this preview policy.": "个历史修订在当前预览策略下没有保护根。",
  "historical Revisions remain protected.": "个历史修订仍受保护。",
  "Long Page has no explicit relation": "长页面没有显式关联",
  "Long Page has no Summary route": "长页面没有摘要路径",
  "Long-page Summary route": "长页面摘要路径",
  "Long Pages": "长页面",
  "Review summary": "复核摘要",
  "Review relation": "复核关联",
  "Action": "操作",
  "measured": "已测量",
  "measured calls": "次已测量调用",
  "Memory structure review": "记忆结构复核",
  "Memory maintenance": "记忆维护",
  "Measured response latency": "已测量的响应延迟",
  "most recent active Pages sampled": "个最近活跃页面已采样",
  "No active temporary holds": "没有活跃临时保留",
  "No historical Revision is reclaimable under this preview policy.": "当前预览策略下没有可回收的历史修订。",
  "No maintenance signals in the recent active sample": "近期活跃样本中没有维护信号",
  "No reclaimable historical Revisions under this policy": "此策略下没有可回收的历史修订",
  "No workload activity in this window": "此时间范围内没有工作负载活动",
  "No workload calls were observed in this window. Telemetry begins with the upgraded runtime.": "此时间范围内未观测到工作负载调用。遥测从升级后的运行时开始记录。",
  "No workload operations in this window": "此时间范围内没有工作负载操作",
  "Observed calls": "观测到的调用",
  "Observed client activity, latency, and telemetry coverage.": "客户端活动、延迟与遥测覆盖。",
  "Observed retrieval and revision traffic. Counts describe use, not recall quality.": "观测到的检索与修订流量。计数描述使用情况，不描述召回质量。",
  "Observed telemetry coverage and response latency.": "观测到的遥测覆盖率与响应延迟。",
  "of calls in this window include detailed telemetry.": "的调用包含详细遥测。",
  "of measured searches returned at least one Page. This does not establish relevance.": "的已测量搜索至少返回了一个页面。这不代表其相关。",
  "of measured searches returned no Page.": "的已测量搜索没有返回页面。",
  "p50 latency": "p50 延迟",
  "p95 latency": "p95 延迟",
  "Pages returned": "返回页面",
  "Plan failed": "规划失败",
  "Planning": "正在规划",
  "Open to check": "展开以检查",
  "Preview policy": "预览策略",
  "preview updated": "预览更新于",
  "Protected historical samples": "受保护的历史样本",
  "Protected history": "受保护历史",
  "Protection details": "保护详情",
  "Reclaimable historical revision content": "可回收的历史修订内容",
  "Reclaimable history": "可回收历史",
  "Reclaimable revision history": "可回收修订历史",
  "Recall activity": "召回活动",
  "Recall is issuing": "召回正在以每小时",
  "Recent active Pages": "近期活跃页面",
  "Request activity": "请求活动",
  "read calls per search. Check Access if the client should be idle.": "次读取调用/搜索。若客户端本应空闲，请检查访问审计。",
  "Retrieval volume and reach, not result quality.": "检索量与覆盖范围，不代表结果质量。",
  "Revision history remains protected unless no active dependency needs it. Cleanup remains an explicit local operator action.": "历史版本会持续受到保护，除非已没有任何活跃依赖需要它。实际回收仍是显式的本地操作。",
  "Revision storage": "修订存储",
  "Revision storage preview": "修订存储预览",
  "Review signals": "复核信号",
  "Runtime": "运行时",
  "Runtime activity": "运行时活动",
  "Runtime failures and authorization denials": "运行时失败和授权拒绝",
  "Runtime service": "运行时服务",
  "search": "搜索",
  "search/read calls per hour at": "次搜索/读取调用，平均每次搜索",
  "scope": "范围",
  "scopes": "范围",
  "shown of": "项，共",
  "Summary / detail reads": "摘要 / 详情读取",
  "Telemetry coverage": "遥测覆盖率",
  "This view computes a plan only. No revision is deleted.": "本视图只计算规划，不会删除任何修订。",
  "This check is read-only. No revision is deleted from the Console.": "此检查为只读；控制台不会删除任何修订。",
  "Storage safety": "存储安全",
  "Next phase": "下一阶段",
  "Run Scan to discover maintenance work": "先扫描以发现维护工作",
  "Run Scan to inspect this phase": "先扫描以检查此阶段",
  "work items": "个工作项",
  "estimated model calls": "预计模型调用",
  "groups": "组",
  "Extend Pack": "扩展打包页",
  "Merge Packs": "合并打包页",
  "entries": "条目",
  "total": "项",
  "Update preview": "更新预览",
  "window": "时间范围",
  "Why history remains protected": "为什么历史仍受保护",
  "Zero-result": "零结果",
  "Age cannot be proven safely": "无法安全证明其年龄",
  "Created less than": "创建于不足",
  "Current head": "当前头版本",
  "day ago": "天前",
  "days ago": "天前",
  "Exact version recorded at a Relation endpoint": "记录在关联端点上的精确版本",
  "Explicit retention lease": "显式保留租约",
  "Held by a finite retention lease": "受有限期保留租约持有",
  "Idempotency window": "幂等窗口",
  "Immutable source evidence": "不可变的源证据",
  "Invalid timestamp": "无效时间戳",
  "Minimum age window": "最小年龄窗口",
  "Needed to replay a recent write safely": "安全重放近期写入所需",
  "Newest": "最新",
  "Projection head": "投影头版本",
  "Provenance dependency": "溯源依赖",
  "Recent Revision window": "近期修订窗口",
  "Referenced by a Summary record": "被摘要记录引用",
  "Referenced by a Validity assessment": "被有效性评估引用",
  "Relation basis": "关联依据",
  "Relation endpoint": "关联端点",
  "Revision on each Page": "个页面修订",
  "Revisions on each Page": "个页面修订",
  "Sealed evidence": "已封存证据",
  "Store-defined protection root": "Store 定义的保护根",
  "Summary record": "摘要记录",
  "The Page version used by default reads": "默认读取所使用的页面版本",
  "Validity record": "有效性记录",
  "Current Summary or Validity projection": "当前摘要或有效性投影",
  "Evidence used to assert a Relation": "用于断言关联的证据",
};

const systemDarkTheme = window.matchMedia("(prefers-color-scheme: dark)");
let themeSetting = "system";
let languageSetting = "system";
let pageLimit = DEFAULT_PAGE_LIMIT;
let activePreferencesTab = "general";
let currentLanguage = "en";

function readPreference(key, fallback) {
  try { return window.localStorage.getItem(key) || fallback; } catch (_) { return fallback; }
}

function writePreference(key, value) {
  try { window.localStorage.setItem(key, value); } catch (_) {}
}

function readSessionValue(key) {
  try { return window.sessionStorage.getItem(key); } catch (_) { return null; }
}

function writeSessionValue(key, value) {
  try { window.sessionStorage.setItem(key, value); } catch (_) {}
}

function normalizedPageLimit(value) {
  const limit = Number(value);
  return PAGE_LIMIT_OPTIONS.has(limit) ? limit : DEFAULT_PAGE_LIMIT;
}

function setPageLimit(value) {
  pageLimit = normalizedPageLimit(value);
  writePreference(PAGE_LIMIT_STORAGE_KEY, String(pageLimit));
  byId("page-limit-setting").value = String(pageLimit);
  resetPages();
  if (state.pages.loaded) loadPages().catch(showError);
}

function resolvedLanguage() {
  if (languageSetting === "zh" || languageSetting === "en") return languageSetting;
  return navigator.language?.toLowerCase().startsWith("zh") ? "zh" : "en";
}

function t(value) {
  return currentLanguage === "zh" ? (ZH_MESSAGES[value] || value) : value;
}

const PAGE_ORDER_LABELS = {
  updated: "Recently updated",
  least_recently_updated: "Least recently updated",
  recent: "Recently observed",
  oldest: "Earliest observed",
  most_connected: "Most direct links",
  least_connected: "Fewest direct links",
  largest: "Largest content",
  source_order: "Source order",
};

function pageOrderLabel(value) {
  return t(PAGE_ORDER_LABELS[value] || PAGE_ORDER_LABELS.updated);
}

function pageOrderValue() {
  const key = state.pages.sortKey;
  const descending = byId("page-sort-direction").dataset.direction === "descending";
  return pageBrowseOrder(key, descending);
}

function pageMenuChoice(label, selected, dataset = {}) {
  const choice = element("button", `page-menu-choice${selected ? " selected" : ""}`);
  choice.type = "button";
  choice.setAttribute("aria-pressed", String(selected));
  Object.entries(dataset).forEach(([key, value]) => { choice.dataset[key] = value; });
  choice.append(element("span", "page-menu-check", selected ? "✓" : ""), element("span", "", label));
  return choice;
}

function renderPageScopeOptions(scopes = state.overview?.scopes || []) {
  const options = [{ namespace: "", displayName: t("All scopes") }, ...scopes];
  byId("page-filter-options").replaceChildren(...options.map((scope) => pageMenuChoice(
    scope.displayName || scope.namespace,
    scope.namespace === state.pages.scope,
    { pageScope: scope.namespace },
  )));
  byId("page-role-options").replaceChildren(...[["", "All content"], ...Object.entries(PAGE_ROLE_LABELS)].map(([role,label]) =>
    pageMenuChoice(t(label), role === state.pages.role, {pageRole:role}),
  ));
  byId("page-with-summary").checked = state.pages.withSummary;
  renderActivePageFilters();
}

function renderActivePageFilters() {
  const filters = [
    state.pages.scope && ["scope", scopeName(state.pages.scope)],
    state.pages.role && ["role", t(PAGE_ROLE_LABELS[state.pages.role])],
    state.pages.withSummary && ["withSummary", t("With attached summary")],
  ].filter(Boolean);
  byId("page-active-filters").hidden = filters.length === 0;
  byId("page-filter-toggle").classList.toggle("is-filtered", filters.length > 0);
  byId("page-active-filters").replaceChildren(...filters.map(([key,label]) => {
    const button = element("button", "page-filter-chip");
    button.type = "button";
    button.dataset.removeFilter = key;
    button.setAttribute("aria-label", `${t("Remove filter")}: ${label}`);
    button.append(element("span", "", label), icon("end"));
    return button;
  }));
}

function renderPageSortOptions() {
  const options = [["updated", "Updated"], ["observed", "Observed"], ["connections", "Direct links"]];
  byId("page-sort-options-list").replaceChildren(...options.map(([key, label]) => pageMenuChoice(
    t(label),
    key === state.pages.sortKey,
    { pageSortKey: key },
  )));
}

function setPageSortDirection(descending) {
  const control = byId("page-sort-direction");
  const label = t(descending ? "Descending" : "Ascending");
  control.dataset.direction = descending ? "descending" : "ascending";
  control.title = label;
  control.setAttribute("aria-label", label);
}

function closePageMenus() {
  for (const [triggerId, menuId] of [["page-filter-toggle", "page-filter-menu"], ["page-sort-options", "page-sort-menu"]]) {
    byId(menuId).hidden = true;
    byId(triggerId).setAttribute("aria-expanded", "false");
  }
}

function togglePageMenu(triggerId, menuId) {
  const menu = byId(menuId);
  const opening = menu.hidden;
  closePageMenus();
  menu.hidden = !opening;
  byId(triggerId).setAttribute("aria-expanded", String(opening));
}

function currentLocale() {
  return currentLanguage === "zh" ? "zh-CN" : "en-US";
}

function applyStaticTranslations() {
  document.documentElement.lang = currentLanguage === "zh" ? "zh-CN" : "en";
  for (const node of document.querySelectorAll("[data-i18n]")) node.textContent = t(node.dataset.i18n);
  for (const node of document.querySelectorAll("[data-i18n-placeholder]")) node.placeholder = t(node.dataset.i18nPlaceholder);
  for (const node of document.querySelectorAll("[data-i18n-title]")) node.title = t(node.dataset.i18nTitle);
  for (const node of document.querySelectorAll("[data-i18n-aria-label]")) node.setAttribute("aria-label", t(node.dataset.i18nAriaLabel));
}

function applyTheme() {
  if (themeSetting === "system") document.documentElement.removeAttribute("data-theme");
  else document.documentElement.dataset.theme = themeSetting;
  document.querySelectorAll("[data-theme-setting]").forEach((button) => {
    button.setAttribute("aria-pressed", String(button.dataset.themeSetting === themeSetting));
  });
  const dark = themeSetting === "dark" || (themeSetting === "system" && systemDarkTheme.matches);
  const toggle = byId("theme-toggle");
  toggle.dataset.nextTheme = dark ? "light" : "dark";
  toggle.setAttribute("aria-label", t(dark ? "Switch to light theme" : "Switch to dark theme"));
}

function setTheme(setting) {
  themeSetting = setting;
  writePreference(THEME_STORAGE_KEY, setting);
  applyTheme();
}

function applyPreferences({ initial = false } = {}) {
  const language = resolvedLanguage();
  const languageChanged = currentLanguage !== language;
  currentLanguage = language;
  if (initial || languageChanged) applyStaticTranslations();
  applyTheme();
  document.querySelectorAll("[data-language-setting], [data-header-language]").forEach((button) => {
    const { headerLanguage, languageSetting: option } = button.dataset;
    button.setAttribute("aria-pressed", String(headerLanguage ? headerLanguage === currentLanguage : option === languageSetting));
  });
  return languageChanged;
}

function initializeConsolePreferences() {
  const savedTheme = readPreference(THEME_STORAGE_KEY, "system");
  themeSetting = savedTheme === "light" || savedTheme === "dark" ? savedTheme : "system";
  languageSetting = readPreference(LANGUAGE_STORAGE_KEY, "system");
  pageLimit = normalizedPageLimit(readPreference(PAGE_LIMIT_STORAGE_KEY, String(DEFAULT_PAGE_LIMIT)));
  byId("page-limit-setting").value = String(pageLimit);
  applyPreferences({ initial: true });
  byId("preferences-open").addEventListener("click", openPreferences);
  byId("preferences-close").addEventListener("click", closePreferences);
  byId("preferences-dialog").addEventListener("cancel", event => { event.preventDefault(); void closePreferences(); });
  byId("preferences-dialog").addEventListener("close", () => {
    clearInterval(modelCatalogPoll); modelCatalogPoll = null;
    if (maintenanceSettingsSession.uncertain) maintenanceSettingsSession.suspend();
    else maintenanceSettingsSession.close();
  });
  byId("model-catalog-refresh").addEventListener("click", () => refreshModelCatalog(true));
  document.querySelectorAll("[data-preferences-tab]").forEach((button) => {
    button.addEventListener("click", () => {
      activePreferencesTab = button.dataset.preferencesTab;
      renderPreferencesTabs();
      scheduleSettingsCatalogPoll();
      if (activePreferencesTab === "maintenance") void loadMaintenancePreferences();
    });
  });
  document.querySelectorAll("[data-theme-setting]").forEach((button) => {
    button.addEventListener("click", () => setTheme(button.dataset.themeSetting));
  });
  const themeToggle = byId("theme-toggle");
  themeToggle.addEventListener("click", () => setTheme(themeToggle.dataset.nextTheme));
  systemDarkTheme.addEventListener("change", () => {
    if (themeSetting === "system") applyTheme();
  });
  document.querySelectorAll("[data-language-setting], [data-header-language]").forEach((button) => {
    button.addEventListener("click", () => {
      languageSetting = button.dataset.headerLanguage || button.dataset.languageSetting;
      writePreference(LANGUAGE_STORAGE_KEY, languageSetting);
      if (applyPreferences()) rerenderForLocale();
    });
  });
  byId("page-limit-setting").addEventListener("change", (event) => setPageLimit(event.target.value));
  window.addEventListener("languagechange", () => {
    if (languageSetting === "system" && applyPreferences()) rerenderForLocale();
  });
}

const byId = (id) => document.getElementById(id);
const PROJECTION_TRUNCATION_MARKER = "[projection truncated by host budget]";
const PREVIEW_FALLBACK_CONCURRENCY = 4;
initializeConsolePreferences();
const state = {
  overview: null,
  activeView: "overview",
  pages: {
    loaded: false,
    busy: false,
    scope: "",
    role: "",
    withSummary: false,
    sortKey: "updated",
    count: 0,
    total: 0,
    page: 1,
    pageCache: new Map(),
    pendingPage: null,
    pendingRefresh: false,
    appliedQuery: "",
    previewFallbacks: new Map(),
    previewGeneration: 0,
  },
  governance: {
    loaded: false,
    busy: false,
    status: "archived",
    scope: "",
    hits: [],
    cursor: null,
  },
  maintenance: {
    loaded: false,
    busy: false,
    workspaceTab: readPreference(MAINTENANCE_WORKSPACE_STORAGE_KEY, "convergence"),
    activity: null,
    status: null,
    session: {
      state: "idle",
      startedAt: null,
      completedAt: null,
      outcomes: {
        pack: null,
        summary: null,
        topic: null,
        relation: null,
      },
    },
    scan: null,
    pass: "pack",
    workflowStage: "scan",
    phase: "pack",
    analyses: { pack: null, summary: null, topic: null, relation: null },
    pendingCandidates: [],
    selected: new Set(),
    // Manual relation decisions remain local to the current review session until
    // the operator explicitly applies the selection.
    relationDraftStates: new Map(),
    relationReviewStates: new Map(),
    candidateReviewStates: new Map(),
    applyStates: new Map(),
    relationReviews: [],
    reviewBusy: new Set(),
    reviewDecisions: restoreReviewDecisions(readSessionValue(REVIEW_SESSION_STORAGE_KEY)),
    qualificationDrafts: new Map(),
    consolidationDrafts: new Map(),
    reviewCommitBusy: false,
    convergence: {
      running: false,
      report: null,
      steps: 0,
      completedAt: null,
      error: null,
    },
  },
  archive: {
    state: "idle",
    busy: false,
    activity: null,
    operation: null,
    operationProgress: null,
    scan: null,
    analyses: [],
    selected: new Set(),
    decisions: new Map(),
    applied: 0,
    retained: 0,
    deferred: 0,
    completedAt: null,
    issue: null,
  },
};
function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function setSemanticButton(button, label, iconName = button.dataset.icon, { iconOnly = false } = {}) {
  if (!iconName) throw new Error(`Missing semantic icon for ${button.id || label}`);
  button.dataset.icon = iconName;
  button.replaceChildren(icon(iconName));
  if (!iconOnly) button.append(element("span", "", label));
  if (iconOnly) {
    button.title = label;
    button.setAttribute("aria-label", label);
  }
}

function maintenanceControllerOwner() {
  return resolveMaintenanceControllerOwner({
    convergenceActive: maintenanceConvergenceActive,
    convergenceRunning: state.maintenance.convergence.running,
    manualSessionActive: maintenanceSessionActive(),
    manualBusy: state.maintenance.busy,
    archiveSessionActive: archiveSessionActive(),
    archiveBusy: state.archive.busy,
    automationState: state.maintenance.status?.automation?.state,
  });
}

function maintenanceOwnerLabel(owner) {
  return t({
    [MAINTENANCE_OWNER.CONVERGENCE]: "Run in progress",
    [MAINTENANCE_OWNER.MANUAL]: "Manual maintenance in progress",
    [MAINTENANCE_OWNER.ARCHIVE]: "Archive review in progress",
    [MAINTENANCE_OWNER.AUTOMATIC]: "Automatic maintenance in progress",
  }[owner] || "Maintenance controller occupied");
}

function maintenanceBlockedReason(target) {
  const owner = maintenanceControllerOwner();
  if (!maintenanceTargetBlocked(owner, target)) return null;
  const ownerLabel = maintenanceOwnerLabel(owner);
  return currentLanguage === "zh"
    ? `${ownerLabel}；完成后此操作会自动恢复`
    : `${ownerLabel}; this action becomes available when it finishes`;
}

function setIconAction(button, label, iconName, { loading = false } = {}) {
  setSemanticButton(button, label, iconName, { iconOnly: true });
  button.classList.add("compact-icon-button", "maintenance-action-icon-button");
  button.classList.toggle("is-loading", loading);
  button.setAttribute("aria-busy", loading ? "true" : "false");
}

function setEntryAvailability(button, label, { disabled = false, reason = null } = {}) {
  button.disabled = disabled;
  button.setAttribute("aria-label", reason ? `${label} · ${reason}` : label);
}

function renderOperationState(prefix, { active = false, title = "", detail = "", current = 0, total = 0 } = {}) {
  const node = byId(`${prefix}-operation-state`);
  node.hidden = !active;
  if (!active) return;
  byId(`${prefix}-operation-title`).textContent = title;
  byId(`${prefix}-operation-detail`).textContent = detail;
  const progress = byId(`${prefix}-operation-progress`);
  progress.hidden = !(total > 0);
  progress.textContent = total > 0 ? `${formatNumber(current)} / ${formatNumber(total)}` : "";
}

function setMaintenanceWorkspaceTab(nextTab, { focus = false } = {}) {
  const workspaceTab = nextTab === "governance" ? "governance" : "convergence";
  state.maintenance.workspaceTab = workspaceTab;
  writePreference(MAINTENANCE_WORKSPACE_STORAGE_KEY, workspaceTab);
  document.querySelectorAll("[data-maintenance-workspace]").forEach((tab) => {
    const selected = tab.dataset.maintenanceWorkspace === workspaceTab;
    tab.setAttribute("aria-selected", selected ? "true" : "false");
    tab.tabIndex = selected ? 0 : -1;
    if (selected && focus) tab.focus();
  });
  byId("maintenance-convergence-panel").hidden = workspaceTab !== "convergence";
  byId("maintenance-governance-panel").hidden = workspaceTab !== "governance";
}

function copyStatusPill(source, target) {
  target.textContent = source.textContent;
  target.className = source.className;
}

function renderMaintenanceControllerAvailability() {
  const owner = maintenanceControllerOwner();
  const convergenceReason = maintenanceBlockedReason(MAINTENANCE_OWNER.CONVERGENCE);
  const manualReason = maintenanceBlockedReason(MAINTENANCE_OWNER.MANUAL);
  const archiveReason = maintenanceBlockedReason(MAINTENANCE_OWNER.ARCHIVE);
  setEntryAvailability(byId("maintenance-start"), t("Run now"), {
    disabled: !maintenanceAvailable() || state.maintenance.busy || Boolean(convergenceReason),
    reason: convergenceReason,
  });
  setEntryAvailability(byId("maintenance-manual-start"), t("Manual staged review"), {
    disabled: !maintenanceAvailable() || state.maintenance.busy || Boolean(manualReason),
    reason: manualReason,
  });
  setEntryAvailability(byId("archive-start"), t("Scan candidates"), {
    disabled: state.archive.busy || Boolean(archiveReason),
    reason: archiveReason,
  });
  const entryReason = byId("maintenance-entry-reason");
  entryReason.hidden = !convergenceReason && !manualReason;
  entryReason.textContent = convergenceReason || manualReason || "";
  const availability = byId("maintenance-archive-availability");
  availability.className = `status-pill${archiveReason ? " status-warning" : archiveSessionActive() ? " status-info" : archiveSessionComplete() ? " status-positive" : ""}`;
  availability.textContent = archiveReason
    ? maintenanceOwnerLabel(owner)
    : archiveSessionActive()
      ? t("Archive review in progress")
      : archiveSessionComplete()
        ? t("Completed")
        : t("Optional");
  return owner;
}

function maintenanceKindIconName(kind) {
  return ({ pack: "pack", summary: "summary", relation: "relation", topic: "topic", archive: "archive", reconciliation: "reconciliation" })[kind] || "manual";
}

function maintenanceKindBadge(kind, label = t(maintenanceReviewKindLabel(kind))) {
  const badge = element("span", `maintenance-review-kind maintenance-review-kind-${kind || "unknown"}`);
  badge.append(icon(maintenanceKindIconName(kind)), element("span", "", label));
  return badge;
}

function maintenanceProposalKindBadge(kind, label) {
  const badge = element("span", "maintenance-proposal-kind");
  badge.append(icon(maintenanceKindIconName(kind)), element("span", "", label));
  return badge;
}

function formatNumber(value) {
  return new Intl.NumberFormat(currentLocale()).format(value || 0);
}

function formatSize(chars) {
  return `${compactQuantity(chars, currentLocale())} ${t("Characters")}`;
}

function formatCandidateGroups(value) {
  const count = Number(value) || 0;
  return `${formatNumber(count)} candidate group${count === 1 ? "" : "s"}`;
}

function formatTime(value) {
  return formatTimestamp(value, currentLocale());
}

function formatInterval(seconds) {
  const value = Math.max(0, Number(seconds) || 0);
  if (value >= 3600) return `${Math.round(value / 3600)}h`;
  if (value >= 60) return `${Math.round(value / 60)}m`;
  return `${Math.round(value)}s`;
}

function confirmAction({ title, description, confirmLabel = "Continue" }) {
  const dialog = byId("action-dialog");
  byId("action-dialog-title").textContent = title;
  byId("action-dialog-description").textContent = description;
  byId("action-dialog-confirm").textContent = confirmLabel;
  dialog.returnValue = "cancel";
  return new Promise((resolve) => {
    dialog.addEventListener("close", () => resolve(dialog.returnValue === "confirm"), { once: true });
    dialog.showModal();
    byId("action-dialog-cancel").focus();
  });
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: { Accept: "application/json", ...(options.headers || {}) },
  });
  if (!response.ok) {
    let message = `${response.status} ${response.statusText}`;
    let payload;
    try { payload = await response.json(); message = payload.error || message; } catch (_) {}
    const error = new Error(message);
    error.status = response.status;
    // Only this explicit pre-write response proves this attempt made no change.
    // Generic HTTP errors and broken/lost responses remain ambiguous.
    if (response.status === 422 && payload?.code === "consolidation_validation_failed"
        && payload?.mutationOutcome === "not_applied") error.mutationOutcome = "not_applied";
    if ([403, 409, 422].includes(response.status) && ["local_client_validation_failed", "local_client_operation_conflict", "local_client_mutation_header_required"].includes(payload?.code)
        && payload?.mutationOutcome === "not_applied") error.mutationOutcome = "not_applied";
    throw error;
  }
  return response.status === 204 ? null : response.json();
}

async function maintenanceMutation(path, body) {
  return api(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-PCP-Console": "1" },
    body: JSON.stringify(body),
  });
}

async function governanceMutation(path, body) {
  return api(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-PCP-Console": "1" },
    body: JSON.stringify(body),
  });
}

function showError(error) {
  const box = byId("error");
  byId("error-message").textContent = error.message || String(error);
  box.hidden = false;
}

const pageInspector = createPageInspector({
  request: api, mutate: governanceMutation, confirmAction, showError, formatTime, t, scopeName,
  onMutation: async () => {
    resetPages();
    state.pages.previewFallbacks.clear();
    state.governance.loaded = false;
    if (state.pages.busy) state.pages.reloadAfterBusy = true;
    await Promise.all([loadOverview(), loadPages({page:1}), loadRelationReviews()]);
  },
});
const queryView = createQueryView({
  request: api,
  byId,
  element,
  showError,
  t,
  formatNumber,
  formatTime,
  scopeName,
  searchIcon: () => icon("search"),
  openPageIcon: () => icon("open"),
  openPage: (pageId) => pageInspector.open(pageId),
});
const healthView = createHealthView({ request: api, showError, formatNumber, t, scopeName, locale: currentLocale });
const contextHub = createContextHub({ root: byId("view-context-hub"), request: api, mutate: maintenanceMutation,
  confirmAction, icon, formatTime, scopeName, onCommitted: loadOverview,
  language: () => currentLanguage, openPage: (id) => pageInspector.open(id) });
const localClientSetup = createLocalClientSetup({ api, mutate: maintenanceMutation, byId, element, t, scopeName, confirmAction,
  changed: () => clientAccessView.rerender(),
  committed: () => clientAccessView.load({ autoOpen: false, force: true }),
});
const clientAccessView = createClientAccessView({ api, mutate: maintenanceMutation, byId, element, t, scopeName, formatTime, showError, confirmAction, localSetup: localClientSetup });
const maintenanceSettingsSession = new MaintenanceSettingsSession({
  request: api, mutate: maintenanceMutation, readDraft: readMaintenanceSettings,
  populate: populateMaintenanceSettings, snapshotDraft: maintenanceSettingsFromStatus,
  changed: renderMaintenanceSettingsState,
});
let preferencesConfirming = false;
const overviewActions = createOverviewActions({
  root: byId("overview-actions"), request: api, language: () => currentLanguage,
  openView: view => activateView(view, { focus: true }),
  openClientAccess: () => clientAccessView.open(), formatTime,
});
const accessView = createAccessView({ api, byId, element, t, formatTime, formatNumber, showError, scopeName });
const requestActivity = createRequestActivity({
  request: api, byId, element, t, formatNumber, formatTime,
  openRequest: snapshot => {
    accessView.setOverviewRequest(snapshot);
    void activateView("access", { reload: true, focus: true }).catch(showError);
  },
});
const retentionView = createRetentionView({
  request: api,
  showError,
  formatNumber,
  formatTime,
  openPage: (pageId) => pageInspector.open(pageId),
  t,
});

function metric(label, value, tone = "", note = "") {
  const node = element("div", `metric${tone ? ` tone-${tone}` : ""}`);
  node.append(element("div", "metric-label", label), element("div", "metric-value", value));
  if (note) node.append(element("div", "metric-note", note));
  return node;
}

function protocolMetric(version) {
  const node = element("div", "metric protocol-metric");
  node.append(element("div", "metric-label", t("Protocol")));
  const value = element("div", "metric-value");
  const raw = String(version || "-");
  const separator = raw.indexOf("-");
  if (separator < 1 || separator === raw.length - 1) {
    value.textContent = raw;
  } else {
    value.append(
      element("span", "protocol-version-number", raw.slice(0, separator)),
      element("span", "protocol-version-channel", raw.slice(separator + 1)),
    );
    value.title = raw;
    value.setAttribute("aria-label", raw);
  }
  node.append(value);
  return node;
}

function decisionTone(decision) {
  const value = String(decision || "").toLowerCase();
  if (["allow", "allowed", "granted"].includes(value)) return "allowed";
  if (["deny", "denied", "rejected"].includes(value)) return "denied";
  return "other";
}

function scopeName(namespace) {
  const scope = state.overview?.scopes.find((item) => item.namespace === namespace);
  return scope?.displayName || namespace || t("All scopes");
}

function orderedScopes(scopes) {
  const byNamespace = new Map(scopes.map((scope) => [scope.namespace, scope]));
  const children = new Map();
  const roots = [];
  for (const scope of scopes) {
    if (scope.parentNamespace && byNamespace.has(scope.parentNamespace)) {
      const siblings = children.get(scope.parentNamespace) || [];
      siblings.push(scope);
      children.set(scope.parentNamespace, siblings);
    } else {
      roots.push(scope);
    }
  }
  const compare = (left, right) => (left.displayName || left.namespace).localeCompare(right.displayName || right.namespace);
  const output = [];
  const visited = new Set();
  function visit(scope, depth) {
    if (visited.has(scope.namespace)) return;
    visited.add(scope.namespace);
    output.push({ scope, depth });
    (children.get(scope.namespace) || []).sort(compare).forEach((child) => visit(child, depth + 1));
  }
  roots.sort(compare).forEach((scope) => visit(scope, 0));
  scopes.sort(compare).forEach((scope) => visit(scope, 0));
  return output;
}

function buildLabel(build) {
  if (!build) return t("Build not reported");
  const state = build.dirty === true ? t("Uncommitted changes")
    : build.dirty === false ? t("Clean source") : t("Git state unknown");
  return `${build.version} · ${build.gitRevision?.slice(0, 12) || "?"} · ${state} · ${build.sourceDigest?.slice(0, 12) || "?"}`;
}

function renderScopeRows() {
  if (!state.overview) return;
  const scopes = state.overview.scopes;
  const query = byId("scope-query").value.trim().toLocaleLowerCase();
  const visible = orderedScopes([...scopes]).filter(({scope}) => !query || [scope.displayName, scope.namespace].some(value => value?.toLocaleLowerCase().includes(query)));
  byId("scope-count").textContent = t("{shown} of {total} scopes").replace("{shown}", formatNumber(visible.length)).replace("{total}", formatNumber(scopes.length));
  const rows = visible.map(({ scope, depth }) => {
    const row = document.createElement("tr");
    const open = element("button", "icon-button");
    open.type = "button";
    open.title = t("Open");
    open.setAttribute("aria-label", t("Open"));
    open.append(icon("open"));
    open.addEventListener("click", () => openScope(scope.namespace));
    const action = element("td", "action-cell");
    action.append(open);
    const identity = element("td");
    const scopeCell = element("div", "scope-cell");
    scopeCell.style.setProperty("--scope-depth", depth);
    scopeCell.append(
      element("strong", "", scope.displayName || scope.namespace),
      technicalDetails(element, t("Scope identifier"), [[t("Scope"), scope.namespace]]),
    );
    if (scope.description) {
      const description = element("span", "scope-description", scope.description);
      description.title = scope.description;
      scopeCell.append(description);
    }
    identity.append(scopeCell);
    row.append(
      identity,
      element("td", "", formatNumber(scope.pageCount)),
      element("td", "", formatTime(scope.updatedAt)),
      action,
    );
    return row;
  });
  if (!rows.length) { const row = element("tr"), cell = element("td", "empty", t("No matching scopes")); cell.colSpan = 4; row.append(cell); rows.push(row); }
  byId("scope-rows").replaceChildren(...rows);
}

function renderOverview(data) {
  state.overview = data;
  scopeMetadata.markFresh();
  const counts = pageRecallBreakdown(data);
  refreshScopeLabels(document, scopeName);
  queryView.setScopes(data.scopes || []);
  const connected = data.integrity === "ok";
  byId("connection").textContent = connected ? t("Connected") : t("Degraded");
  byId("connection").classList.toggle("ready", connected);
  byId("connection").classList.toggle("degraded", !connected);
  byId("headline-pages").textContent = formatNumber(counts.defaultRecall ?? counts.current ?? 0);
  byId("headline-pages-label").textContent = t(counts.defaultRecall === null ? "current content Pages" : "default recall Pages");
  byId("headline-content").textContent = formatSize(data.contentChars);

  byId("metrics").replaceChildren(
    metric(t("Current content Pages"), formatNumber(counts.current ?? 0), "", t("Includes active source Pages routed behind condensed Pages.")),
    metric(t("Default recall Pages"), counts.defaultRecall === null ? t("Unavailable") : formatNumber(counts.defaultRecall), "", t("Eligible for default recall, not necessarily returned by every query.")),
    metric(t("Secondary search sources"), counts.secondarySearch === null ? t("Unavailable") : formatNumber(counts.secondarySearch), "", t("Active Pages reachable through relations or exact search and available to maintenance.")),
    metric(t("Condensed Pages"), counts.condensed === null ? t("Unavailable") : formatNumber(counts.condensed), "", t("Topic and consolidation outputs eligible for default recall.")),
  );

  renderScopeRows();

  const storeWide = (data.storePermissions || []).length > 0;
  const endpointRows = [
    [t("Protocol"), data.capabilities.protocolVersion],
    [t("Runtime PID"), data.runtime.pid],
    [t("Runtime started"), formatTime(data.runtime.startedAtUnixMs)],
    [t("Runtime build"), buildLabel(data.runtime.buildInfo)],
    [t("Console build"), buildLabel(data.consoleBuildInfo)],
    [t("Principal"), data.principal.principalId],
    [t("Principal type"), data.principal.principalType],
    [t("Identity"), data.identityId],
    [t("Session"), (data.grants.length || storeWide) ? t("active") : t("no grants")],
    [
      t("Granted scopes"),
      storeWide
        ? t("All scopes (store-wide operator)")
        : data.grants.map((grant) => grant.namespace).join(", "),
    ],
  ];
  byId("endpoint-details").replaceChildren(...endpointRows.flatMap(([label, value]) => [
    element("dt", "", label),
    element("dd", "mono", value),
  ]));

  const capabilities = data.capabilities;
  const features = new Set(capabilities.features || []);
  const capabilityRows = [
    [t("Access audit"), features.has("access_audit")],
    [t("Lossless page packing"), features.has("lossless_page_packing")],
    [t("Retention planning"), features.has("revision_retention_planning")],
    [t("Retention leases"), features.has("revision_retention_leases")],
    [t("Retention collection"), features.has("revision_retention")],
  ];
  byId("capability-details").replaceChildren(...capabilityRows.flatMap(([label, enabled]) => [
    element("dt", "", label),
    element("dd", enabled ? "capability-yes" : "capability-no", enabled ? t("Available") : t("Unavailable")),
  ]));

  renderPageScopeOptions(data.scopes);
  renderPageSortOptions();
  renderGovernanceScopeOptions(data.scopes);
}

function aggregatePanel(label, entries) {
  const panel = element("section", "aggregate-panel");
  panel.append(element("h3", "", label));
  for (const [name, count] of entries) {
    const row = element("div", "aggregate-row");
    if (label === "Decisions") row.classList.add(`decision-${decisionTone(name)}`);
    row.append(element("span", "mono", name), element("strong", "", formatNumber(count)));
    panel.append(row);
  }
  if (!entries.length) panel.append(element("div", "empty", t("No events")));
  return panel;
}

function topCounts(events, select) {
  const counts = new Map();
  for (const event of events) {
    const key = select(event) || "unknown";
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return [...counts.entries()].sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0])).slice(0, 6);
}

function pageResult(hit) {
  const result = element("article", "page-result");
  result.dataset.pageId = hit.pageId;
  const role = pageRoleBadge(hit);
  if (role) {
    const badge = element("span", `page-role-badge page-role-${role.role}`, t(role.label));
    badge.title = t(role.description);
    result.append(badge);
  }
  const open = element("button", "page-link");
  open.type = "button";
  const indicator = element("span", "page-open-indicator");
  indicator.append(icon("open"));
  open.append(element("span", "page-copy"), indicator);
  open.addEventListener("click", () => pageInspector.open(hit.pageId));
  result.append(open, pageResultMeta(hit));
  renderPageRowPreview(result, hit);
  return result;
}

function pageSnippet(hit) {
  if (hit.matchedProjection === "summary" || hit.matchedProjection === "facets") {
    return hit.snippet || t("No preview");
  }
  const payload = hit.previewPayload;
  if (hasBudgetTruncatedProjection(payload)) {
    return hit.snippet || t("Preview unavailable");
  }
  const presentation = describePagePayload(payload?.content, payload?.mediaType);
  if (presentation.type === "external_signal") {
    return presentation.title || presentation.summary || presentation.content || t("Signal");
  }
  if (presentation.type === "image_asset") return presentation.filename || t("Image");
  if (presentation.type === "packed_page" && presentation.entries.length) {
    return presentation.entries.find((entry) => entry.role === "user")?.content
      || presentation.entries[0].content
      || t("Conversation pack");
  }
  const preview = pagePayloadPreviewText(payload?.content, payload?.mediaType);
  if (payload?.mediaType === "application/vnd.pcp.packed-page+json" && preview.trimStart().startsWith("{")) {
    return hit.sourceSpan
      ? `${t("Source positions")} ${hit.sourceSpan.start}–${hit.sourceSpan.end}`
      : t("Conversation pack");
  }
  return preview || hit.snippet || t("No preview");
}

function hasBudgetTruncatedProjection(payload) {
  return typeof payload?.content === "string"
    && payload.content.trimEnd().endsWith(PROJECTION_TRUNCATION_MARKER);
}

function renderPageRowPreview(row, hit) {
  const copy = row.querySelector(".page-copy");
  const { title, excerpt } = pageListPreview(hit, pageSnippet(hit));
  copy.classList.toggle("has-title", Boolean(title));
  copy.replaceChildren();
  if (title) copy.append(element("span", "page-title", title));
  if (excerpt) copy.append(element("span", "page-excerpt", excerpt));
}

async function refreshTruncatedPagePreviews(entries, generation) {
  const pending = entries.filter(([hit]) => (
    hasBudgetTruncatedProjection(hit.previewPayload)
      && !state.pages.previewFallbacks.has(hit.pageId)
  ));
  let next = 0;
  const worker = async () => {
    while (next < pending.length) {
      const [hit, row] = pending[next++];
      try {
        const preview = await api(`/api/pages/${encodeURIComponent(hit.pageId)}/preview`);
        if (!preview.previewPayload || hasBudgetTruncatedProjection(preview.previewPayload)) continue;
        state.pages.previewFallbacks.set(hit.pageId, preview.previewPayload);
        hit.previewPayload = preview.previewPayload;
        if (state.pages.previewGeneration === generation && row.isConnected) {
          renderPageRowPreview(row, hit);
        }
      } catch (_) {
        // Background repair is opportunistic; leave the neutral list preview on failure.
      }
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(PREVIEW_FALLBACK_CONCURRENCY, pending.length) }, worker),
  );
}

function pageSourceLabel(hit) {
  let source = hit.namespace;
  if (hit.sourceSpan) {
    source += ` · ${t("Source positions")} ${hit.sourceSpan.start}–${hit.sourceSpan.end}`;
  }
  return source;
}

function pageStructureTags(hit) {
  const tags = [];
  if (hit.sourceSpan) tags.push([["M5 7h11", "m-3-3 3 3-3 3", "M19 17H8", "m3 3-3-3 3-3"], t("Source stream")]);
  if (hit.summaryRevisionId) tags.push([["M5 7h14", "M5 12h10", "M5 17h7"], t("Attached summary")]);
  if (hit.previewPayload?.mediaType === "application/vnd.pcp.packed-page+json") tags.push([["M4 5h16v14H4z", "M8 9h8", "M8 13h8", "M8 17h5"], t("Packed")]);
  return tags;
}

function pageRelationSignal(hit) {
  const stats = hit.relationStats;
  const signal = element("span", `page-signal${stats?.total ? "" : " page-signal-empty"}`);
  if (!stats) {
    signal.title = t("Unavailable");
    signal.append(pathIcon(["M8 8h8", "m-2-2 2 2-2 2", "M16 16H8", "m2 2-2-2 2-2"], "page-meta-icon"), element("span", "", "–"));
    return signal;
  }
  signal.title = stats.total > 0
    ? `${formatNumber(stats.total)} ${t("Direct links")} · ${formatNumber(stats.incoming)} ${t("in")} · ${formatNumber(stats.outgoing)} ${t("out")}`
    : t("No direct links");
  signal.append(
    pathIcon(["M8 8h8", "m-2-2 2 2-2 2", "M16 16H8", "m2 2-2-2 2-2"], "page-meta-icon"),
    element("strong", "", formatNumber(stats.total)),
    element("span", "page-signal-direction", `↓ ${formatNumber(stats.incoming)}`),
    element("span", "page-signal-direction", `↑ ${formatNumber(stats.outgoing)}`),
  );
  return signal;
}

function pageResultMeta(hit) {
  const meta = element("div", "page-result-meta");
  const entries = [
    [t("Kind"), kindLabel(hit.kind, t)],
    [t("Scope"), scopeLabel(element, [hit.namespace], scopeName)],
    ...pageTimeFields(hit).map(([label, value]) => [t(label), formatTime(value)]),
  ];
  meta.append(...entries.map(([label, value]) => {
    const item = element("span", "page-meta-item");
    item.append(element("span", "page-meta-label", label), typeof value === "object" ? value : document.createTextNode(value));
    return item;
  }));
  meta.append(pageRelationSignal(hit));
  meta.append(technicalDetails(element, t("Source details"), [
    [t("Page"), hit.pageId], [t("Kind"), hit.kind], [t("Source"), pageSourceLabel(hit)],
    [t("Revision"), hit.revisionId],
  ]));
  meta.append(...pageStructureTags(hit).map(([paths, label]) => {
    const tag = element("span", "page-structure-tag");
    tag.title = label;
    tag.append(pathIcon(paths, "page-meta-icon"), document.createTextNode(label));
    return tag;
  }));
  return meta;
}

function renderPages(data, page) {
  const results = byId("page-results");
  for (const hit of data.hits) {
    const cachedPreview = state.pages.previewFallbacks.get(hit.pageId);
    if (cachedPreview) hit.previewPayload = cachedPreview;
  }
  const rendered = data.hits.map((hit) => [hit, pageResult(hit)]);
  state.pages.page = page;
  state.pages.count = data.hits.length;
  state.pages.total = Number.isFinite(data.totalPages) ? data.totalPages : state.pages.count;
  state.pages.pageCache.set(page, data);
  state.pages.loaded = true;
  byId("pages-status").textContent = `${scopeName(state.pages.scope)} · ${pageOrderLabel(pageOrderValue())}`;
  byId("pages-loaded").textContent = `${formatNumber(state.pages.total)} ${t("Pages")}`;
  renderPagePager();

  if (state.pages.count === 0) {
    results.replaceChildren(element("div", "empty", t("No pages")));
  } else {
    results.replaceChildren(...rendered.map(([, result]) => result));
  }

  void refreshTruncatedPagePreviews(rendered, state.pages.previewGeneration);
}

function renderPagePager() {
  const count = pageCount(state.pages.total, pageLimit);
  byId("pages-pager").hidden = count <= 1;
  byId("pages-current").value = String(state.pages.page);
  byId("pages-current").max = String(count);
  byId("pages-total").textContent = formatNumber(count);
  byId("pages-current").disabled = byId("pages-jump-submit").disabled = state.pages.busy;
  byId("pages-previous").disabled = state.pages.busy || state.pages.page <= 1;
  byId("pages-next").disabled = state.pages.busy || state.pages.page >= count;
  byId("page-results").setAttribute("aria-busy", String(state.pages.busy));
}

async function loadOverview() {
  renderOverview(await api("/api/overview"));
}

const scopeMetadata = createScopeMetadataRefresh({
  load: async () => (await api("/api/scopes")).scopes,
  getScopes: () => state.overview?.scopes || [],
  apply: scopes => {
    if (!state.overview) return;
    const names = new Set(scopes.map(scope => scope.namespace));
    if (state.pages.scope && !names.has(state.pages.scope)) {
      state.pages.scope = "";
      state.pages.pendingRefresh = true;
      state.pages.pendingPage = 1;
    }
    if (state.governance.scope && !names.has(state.governance.scope)) state.governance.scope = "";
    renderOverview({ ...state.overview, scopes });
  },
});

function resetPages() {
  state.pages.page = 1;
  state.pages.count = 0;
  state.pages.total = 0;
  state.pages.pageCache.clear();
  state.pages.pendingPage = null;
  state.pages.pendingRefresh = false;
  state.pages.previewGeneration += 1;
}

async function loadPages({ page = state.pages.page, refresh = false, quiet = false } = {}) {
  if (!Number.isSafeInteger(page) || page < 1) return;
  if (state.pages.busy) {
    state.pages.pendingPage = page;
    state.pages.pendingRefresh ||= refresh;
    return;
  }
  const cached = state.pages.pageCache.get(page);
  if (cached && !refresh) {
    renderPages(cached, page);
    return;
  }
  state.pages.busy = true;
  const generation = state.pages.previewGeneration;
  if (!quiet) {
    byId("pages-status").textContent = t("Loading");
    renderPagePager();
  }
  try {
    const params = new URLSearchParams({ limit: String(pageLimit), page: String(page) });
    appendPageFilters(params, state.pages);
    const query = byId("query").value.trim();
    const scope = state.pages.scope;
    if (query) {
      params.set("q", query);
    }
    params.set("order", pageOrderValue());
    if (scope) params.set("scope", scope);
    const result = await api(`/api/pages?${params}`);
    // A long-lived page can receive new project content before its initial name table knows that project.
    await scopeMetadata.refresh(result.hits.map(hit => hit.namespace)).catch(() => {});
    if (generation === state.pages.previewGeneration) {
      const resultPage = result.pageNumber ?? page;
      if (refresh) state.pages.pageCache.clear();
      if (refresh && resultPage === state.pages.page && pageListSnapshotKey(cached) === pageListSnapshotKey(result)) {
        state.pages.pageCache.set(resultPage, result);
      } else {
        renderPages(result, resultPage);
      }
      state.pages.appliedQuery = query;
    }
  } catch (error) {
    if (generation === state.pages.previewGeneration) {
      if (!quiet) {
        showError(error);
        byId("pages-status").textContent = t("Load failed");
      }
    }
  } finally {
    state.pages.busy = false;
    const pending = state.pages.reloadAfterBusy ? 1 : state.pages.pendingPage;
    const pendingRefresh = state.pages.pendingRefresh;
    state.pages.reloadAfterBusy = false;
    state.pages.pendingPage = null;
    state.pages.pendingRefresh = false;
    renderPagePager();
    if (pending !== null) void loadPages({page:pending, refresh:pendingRefresh});
  }
}

function schedulePagesPoll() {
  if (pagesPoll !== null) window.clearTimeout(pagesPoll);
  pagesPoll = null;
  if (state.activeView !== "pages" || document.hidden) return;
  pagesPoll = window.setTimeout(async () => {
    try {
      if (!state.pages.busy && byId("query").value.trim() === state.pages.appliedQuery) {
        await loadPages({ refresh: true, quiet: true });
      }
    } finally {
      schedulePagesPoll();
    }
  }, PAGES_POLL_INTERVAL_MS);
}

function renderGovernanceScopeOptions(scopes = state.overview?.scopes || []) {
  const select = byId("governance-scope");
  if (!select) return;
  const selected = state.governance.scope;
  select.replaceChildren(
    new Option(t("All authorized scopes"), ""),
    ...orderedScopes([...scopes]).map(({ scope, depth }) => (
      new Option(`${"  ".repeat(depth)}${scope.displayName || scope.namespace}`, scope.namespace)
    )),
  );
  select.value = selected;
}

function governanceMeta(hit) {
  const meta = element("div", "governance-page-meta");
  meta.append(
    element("span", "", `${t("Kind")}: ${hit.kind}`),
    element("span", "", `${t("Scope")}: ${scopeName(hit.namespace)}`),
    ...pageTimeFields(hit).map(([label, value]) => element("span", "", `${t(label)}: ${formatTime(value)}`)),
  );
  return meta;
}

function governanceCard(hit) {
  const archived = state.governance.status === "archived";
  const card = element("article", "governance-page");
  const heading = element("div", "governance-page-heading");
  const copy = element("div", "governance-page-copy");
  copy.append(element("strong", "governance-page-title", pageSnippet(hit)), governanceMeta(hit));
  const open = element("button", "icon-button");
  open.type = "button";
  open.title = t("Open in inspector");
  open.setAttribute("aria-label", t("Open in inspector"));
  open.append(icon("open"));
  open.addEventListener("click", () => pageInspector.open(hit.pageId));
  heading.append(copy, open);

  const reason = document.createElement("input");
  reason.type = "text";
  reason.maxLength = 1200;
  reason.className = "governance-reason";
  reason.placeholder = archived ? t("Restore reason") : t("Archive reason");
  reason.setAttribute("aria-label", reason.placeholder);

  const action = element("button", archived ? "compact-button secondary-button" : "compact-button warning-button", archived ? t("Restore") : t("Archive"));
  action.type = "button";
  action.addEventListener("click", async () => {
    const reasonText = reason.value.trim();
    if (!reasonText) {
      reason.focus();
      showError(new Error(archived ? t("A restore reason is required") : t("An archive reason is required")));
      return;
    }
    const title = archived ? t("Restore this Page?") : t("Archive this Page?");
    const description = archived
      ? t("Restoring makes this Page eligible for default retrieval and graph expansion again.")
      : t("Archiving excludes this Page from default retrieval, graph expansion, and maintenance without deleting it.");
    if (!await confirmAction({ title, description, confirmLabel: archived ? t("Restore") : t("Archive") })) return;
    action.disabled = true;
    try {
      await governanceMutation(archived ? "/api/governance/restore" : "/api/governance/archive", {
        pageId: hit.pageId,
        expectedRevisionId: hit.revisionId,
        reason: reasonText,
      });
      await loadGovernance({ reload: true });
    } catch (error) {
      action.disabled = false;
      showError(error);
    }
  });
  const actions = element("div", "governance-page-actions");
  actions.append(reason, action);
  card.append(heading, actions);
  return card;
}

function renderGovernance(data, { append = false } = {}) {
  const hits = data.hits || [];
  state.governance.hits = append ? state.governance.hits.concat(hits) : hits;
  state.governance.cursor = data.nextCursor || null;
  state.governance.loaded = true;
  byId("governance-status").textContent = `${scopeName(state.governance.scope)} · ${t(state.governance.status === "archived" ? "Archived Pages" : "Active Pages")}`;
  byId("governance-archived")?.classList.toggle("active", state.governance.status === "archived");
  byId("governance-more").hidden = !state.governance.cursor;
  byId("governance-results").replaceChildren(
    ...(state.governance.hits.length
      ? state.governance.hits.map(governanceCard)
      : [element("div", "empty", t("No pages"))]),
  );
}

async function loadGovernance({ append = false, reload = false } = {}) {
  if (state.governance.busy) return;
  if (!reload && !append && state.governance.loaded) return;
  state.governance.busy = true;
  byId("governance-status").textContent = append ? t("Loading more") : t("Loading");
  byId("governance-more").disabled = true;
  try {
    const params = new URLSearchParams({ status: state.governance.status, limit: String(DEFAULT_PAGE_LIMIT) });
    if (state.governance.scope) params.set("scope", state.governance.scope);
    if (append && state.governance.cursor) params.set("cursor", state.governance.cursor);
    renderGovernance(await api(`/api/governance/pages?${params}`), { append });
  } catch (error) {
    showError(error);
    byId("governance-status").textContent = t("Load failed");
  } finally {
    state.governance.busy = false;
    byId("governance-more").disabled = false;
  }
}

function resetGovernance({ status = state.governance.status, scope = state.governance.scope } = {}) {
  state.governance.status = status;
  state.governance.scope = scope;
  state.governance.loaded = false;
  state.governance.hits = [];
  state.governance.cursor = null;
}

function archiveSessionActive() {
  return state.archive.state === "active";
}

function archiveSessionComplete() {
  return state.archive.state === "complete";
}

function resetArchiveSession() {
  state.archive.state = "idle";
  state.archive.busy = false;
  state.archive.activity = null;
  state.archive.operation = null;
  state.archive.operationProgress = null;
  state.archive.scan = null;
  state.archive.analyses = [];
  state.archive.selected.clear();
  state.archive.decisions.clear();
  state.archive.applied = 0;
  state.archive.retained = 0;
  state.archive.deferred = 0;
  state.archive.completedAt = null;
  state.archive.issue = null;
}

function archiveCandidates() {
  return state.archive.analyses
    .map(({ scanPage, analysis, applied, applyIssue }) => !applied && analysis?.candidate
      ? { ...analysis.candidate, scanPage, applyIssue }
      : null)
    .filter(Boolean);
}

function refreshArchiveAnalysisTotals() {
  state.archive.retained = state.archive.analyses.filter(({ analysis }) => analysis?.decision === "retain").length;
  state.archive.deferred = state.archive.analyses.filter(({ status, analysis }) => (
    status === "failed" || analysis?.decision === "defer"
  )).length;
}

function renderArchiveSteps(stage, { operation = null } = {}) {
  const states = {
    scan: [t("Completed"), t("Waiting"), t("Waiting")],
    analyze: [t("Completed"), t("Ready to analyze"), t("Waiting")],
    review: [t("Completed"), t("Completed"), t("Ready to apply")],
  };
  const runningStage = operation === "scan"
    ? "scan"
    : ["analyze", "retry"].includes(operation)
      ? "analyze"
      : operation === "apply"
        ? "review"
        : null;
  if (runningStage) states[stage][["scan", "analyze", "review"].indexOf(runningStage)] = t("In progress");
  const steps = ["scan", "analyze", "review"];
  steps.forEach((name, index) => {
    const node = byId(`archive-step-${name}`);
    node.classList.toggle("active", name === stage);
    node.classList.toggle("running", name === runningStage);
    node.classList.toggle("completed", operation !== "scan" && index < steps.indexOf(stage));
    byId(`archive-step-${name}-status`).textContent = states[stage][index];
  });
}

function archiveProposalCard(candidate) {
  const decision = state.archive.decisions.get(candidate.candidateId);
  if (decision) {
    const row = element("article", `maintenance-review-settled-row tone-${decision === "archive" ? "reject" : "defer"}`);
    const stateNode = element("span", "maintenance-review-settled-state");
    stateNode.append(
      icon(decision === "archive" ? "archive" : "retain"),
      element("strong", "", decision === "archive" ? t("Archive") : t("Retained")),
    );
    const summary = element("span", "maintenance-review-settled-summary", compactRelationReviewPreview(candidate.preview || candidate.pageId, 180));
    summary.title = summary.textContent;
    const record = state.archive.analyses.find(({ analysis }) => analysis?.candidate?.candidateId === candidate.candidateId);
    const pending = element(
      "span",
      `maintenance-review-settled-pending${record?.applyIssue ? " has-error" : ""}`,
      record?.applyIssue
        ? (currentLanguage === "zh" ? "应用失败，可撤销或重试" : "Apply failed; undo or retry")
        : t("Pending commit"),
    );
    if (record?.applyIssue) pending.title = record.applyIssue;
    const undo = element("button", "compact-button compact-icon-button maintenance-review-undo");
    undo.type = "button";
    setSemanticButton(undo, t("Undo"), "undo", { iconOnly: true });
    undo.disabled = state.archive.operation === "apply";
    undo.addEventListener("click", () => {
      state.archive.selected.delete(candidate.candidateId);
      state.archive.decisions.delete(candidate.candidateId);
      renderArchiveSession();
    });
    row.append(
      maintenanceKindBadge("archive", t("Archive")),
      stateNode,
      summary,
      pending,
      undo,
    );
    return row;
  }
  const card = element("article", "archive-candidate-card");
  const heading = element("div", "archive-candidate-heading");
  const copy = element("div", "archive-candidate-copy");
  copy.append(
    element("strong", "", `${candidate.kind} · ${scopeName(candidate.namespace)}`),
    element("span", "muted", `${formatTime(candidate.observedAt)} · ${formatSize(candidate.contentChars)}`),
  );
  const open = element("button", "icon-button");
  open.type = "button";
  open.title = t("Open in inspector");
  open.setAttribute("aria-label", t("Open in inspector"));
  open.append(icon("open"));
  open.addEventListener("click", () => pageInspector.open(candidate.pageId));
  heading.append(copy, open);
  const preview = element("p", "archive-candidate-preview", candidate.preview);
  const reason = element("p", "archive-candidate-reason", candidate.reason);
  const signals = element("div", "archive-candidate-signals");
  candidate.candidateSignals.forEach((signal) => signals.append(element("span", "status-pill", signal)));
  if (candidate.applyIssue) {
    const failed = element("span", "maintenance-apply-state failed", currentLanguage === "zh" ? "应用失败，可重试" : "Apply failed; retry available");
    failed.title = candidate.applyIssue;
    signals.append(failed);
  }
  const actions = element("div", "maintenance-proposal-actions");
  const archive = element("button", "compact-button compact-icon-button maintenance-proposal-reject");
  archive.type = "button";
  setSemanticButton(archive, t("Archive"), "archive", { iconOnly: true });
  archive.addEventListener("click", () => {
    state.archive.selected.add(candidate.candidateId);
    state.archive.decisions.set(candidate.candidateId, "archive");
    renderArchiveSession();
  });
  const retain = element("button", "compact-button compact-icon-button maintenance-proposal-skip");
  retain.type = "button";
  setSemanticButton(retain, t("Retained"), "retain", { iconOnly: true });
  retain.addEventListener("click", () => {
    state.archive.selected.delete(candidate.candidateId);
    state.archive.decisions.set(candidate.candidateId, "retain");
    renderArchiveSession();
  });
  actions.append(archive, retain);
  card.append(heading, preview, reason, signals, actions);
  return card;
}

function renderArchiveWorkflow() {
  const scan = state.archive.scan;
  const total = scan?.pages?.length || 0;
  const progress = batchProgress(state.archive.analyses);
  const analyzed = progress.processed;
  const attempts = state.archive.analyses.reduce((total, batch) => total + (batch.attempts || 0), 0);
  const candidates = archiveCandidates();
  const stage = state.archive.operation === "scan" ? "scan" : !scan ? "scan" : analyzed < total ? "analyze" : "review";
  const scanning = state.archive.operation === "scan";
  const selectedCount = candidates.filter((candidate) => state.archive.selected.has(candidate.candidateId)).length;
  const reviewedCount = candidates.filter((candidate) => state.archive.decisions.has(candidate.candidateId)).length;
  renderArchiveSteps(stage, { operation: state.archive.operation });
  byId("archive-scan-metrics").replaceChildren(
    metric(t("Candidates"), scanning ? "—" : formatNumber(total)),
    metric(t("Eligible Pages"), scanning ? "—" : formatNumber(scan?.eligiblePages || 0)),
    metric(t("Model calls"), `${formatNumber(attempts)} / ${formatNumber(scan?.estimatedModelCalls || 0)}`, attempts ? "info" : ""),
    metric(t("Archive proposals"), formatNumber(candidates.length), candidates.length ? "warning" : "", analyzed ? `${formatNumber(state.archive.retained)} ${t("Retained")} · ${formatNumber(state.archive.deferred)} ${t("Deferred")}` : ""),
  );
  const issue = byId("archive-issue");
  const batchIssues = state.archive.analyses
    .filter((batch) => batch.issue || batch.applyIssue)
    .map((batch) => `${currentLanguage === "zh" ? "页面" : "Page"} ${formatNumber(batch.batchIndex + 1)}: ${batch.applyIssue || batch.issue}`);
  const issueText = [state.archive.issue, ...batchIssues].filter(Boolean).join("\n");
  issue.hidden = !issueText;
  issue.textContent = issueText;
  byId("archive-status").textContent = state.archive.busy
    ? state.archive.activity || t("Working")
    : stage === "review"
      ? `${formatNumber(candidates.length)} ${t("Archive proposals")}`
      : scanning
        ? t("Scanning candidates")
        : `${formatNumber(analyzed)} / ${formatNumber(total)} ${t("Analyzed")}`;
  const operationLabel = {
    scan: t("Scanning candidates"),
    analyze: t("Analyze suggestions"),
    retry: t("Retry failed batches"),
    apply: t("Archive selected"),
  }[state.archive.operation] || t("Working");
  renderOperationState("archive", {
    active: state.archive.busy,
    title: operationLabel,
    detail: state.archive.activity || (currentLanguage === "zh" ? "正在占用内容治理维护控制器" : "Using the content-governance maintenance controller"),
    current: state.archive.operationProgress?.current || 0,
    total: state.archive.operationProgress?.total || 0,
  });
  const analyze = byId("archive-analyze");
  analyze.disabled = state.archive.busy || !scan || !state.archive.analyses.some((batch) => batch.status === "pending");
  setIconAction(analyze, analyzed ? t("Continue analysis") : t("Analyze suggestions"), "analyze", {
    loading: state.archive.operation === "analyze",
  });
  const apply = byId("archive-apply");
  apply.disabled = state.archive.busy || stage !== "review" || selectedCount === 0;
  setIconAction(apply, `${t("Archive selected")} (${formatNumber(selectedCount)})`, "archive", {
    loading: state.archive.operation === "apply",
  });
  const rescan = byId("archive-rescan");
  rescan.disabled = state.archive.busy;
  setIconAction(rescan, t("Rescan this stage"), "rescan", { loading: state.archive.operation === "scan" });
  const finish = byId("archive-finish");
  finish.disabled = state.archive.busy || stage !== "review";
  setIconAction(finish, t("End session"), "end");
  const retry = byId("archive-retry-failed");
  retry.hidden = progress.failed === 0;
  retry.disabled = state.archive.busy || progress.failed === 0;
  setIconAction(retry, `${t("Retry failed batches")} (${formatNumber(progress.failed)})`, "retry", {
    loading: state.archive.operation === "retry",
  });
  const analysisLog = byId("archive-analysis-log");
  analysisLog.hidden = !state.archive.analyses.length;
  byId("archive-analysis-log-summary").textContent = currentLanguage === "zh"
    ? `分析进度：${formatNumber(progress.completed)} 个完成，${formatNumber(progress.failed)} 个失败，共 ${formatNumber(progress.total)} 个。`
    : `Analysis progress: ${formatNumber(progress.completed)} complete, ${formatNumber(progress.failed)} failed, ${formatNumber(progress.total)} total.`;
  byId("archive-analysis-log-body").textContent = state.archive.analyses
    .filter((batch) => batch.status !== "pending" || batch.issue)
    .map((batch) => `${currentLanguage === "zh" ? "页面" : "Page"} ${formatNumber(batch.batchIndex + 1)} · ${batch.status}${batch.analysis?.decision ? ` · ${batch.analysis.decision}` : ""}${batch.issue ? ` · ${batch.issue}` : ""}${batch.applyIssue ? ` · ${batch.applyIssue}` : ""}`)
    .join("\n");
  const proposals = byId("archive-proposals");
  proposals.hidden = !["analyze", "review"].includes(stage) || candidates.length === 0;
  proposals.classList.toggle("is-live", stage === "analyze");
  if (!proposals.hidden) {
    byId("archive-selection-status").textContent = stage === "analyze"
      ? (currentLanguage === "zh"
        ? `分析仍在继续 · 已审 ${formatNumber(reviewedCount)} / ${formatNumber(candidates.length)} · 完成前不能应用`
        : `Analysis is still running · ${formatNumber(reviewedCount)} of ${formatNumber(candidates.length)} reviewed · applying is locked`)
      : (currentLanguage === "zh"
        ? `已审 ${formatNumber(reviewedCount)} / ${formatNumber(candidates.length)} · ${formatNumber(candidates.length - reviewedCount)} 待定`
        : `${formatNumber(reviewedCount)} of ${formatNumber(candidates.length)} reviewed · ${formatNumber(candidates.length - reviewedCount)} remaining`);
    byId("archive-cards").replaceChildren(
      ...(candidates.length ? candidates.map(archiveProposalCard) : [element("div", "empty", t("No archive proposals"))]),
    );
  }
}

function renderArchiveReport() {
  byId("archive-status").textContent = t("Archive review complete");
  byId("archive-report-status").textContent = formatTime(state.archive.completedAt);
  byId("archive-report-metrics").replaceChildren(
    metric(t("Archived"), formatNumber(state.archive.applied), state.archive.applied ? "positive" : ""),
    metric(t("Retained"), formatNumber(state.archive.retained)),
    metric(t("Deferred"), formatNumber(state.archive.deferred), state.archive.deferred ? "warning" : ""),
  );
}

function renderArchiveSession() {
  const owner = renderMaintenanceControllerAvailability();
  renderMaintenanceConvergenceState();
  const blocked = maintenanceTargetBlocked(owner, MAINTENANCE_OWNER.ARCHIVE);
  const blockedReason = blocked ? maintenanceBlockedReason(MAINTENANCE_OWNER.ARCHIVE) : null;
  byId("archive-idle").hidden = !(!archiveSessionActive() && !archiveSessionComplete());
  byId("archive-workflow").hidden = !archiveSessionActive();
  byId("archive-report").hidden = !archiveSessionComplete();
  if (!archiveSessionActive() && !archiveSessionComplete()) {
    byId("archive-status").textContent = blocked ? blockedReason : "";
    renderOperationState("archive", { active: false });
  }
  if (archiveSessionActive()) renderArchiveWorkflow();
  if (archiveSessionComplete()) renderArchiveReport();
}

async function scanArchiveCandidates() {
  if (state.archive.busy) return;
  state.archive.busy = true;
  state.archive.activity = t("Scanning candidates");
  state.archive.operation = "scan";
  state.archive.operationProgress = { current: 0, total: 1 };
  state.archive.issue = null;
  renderArchiveSession();
  try {
    const scan = await maintenanceMutation("/api/maintenance/archive/scan", {});
    state.archive.operationProgress.current = 1;
    state.archive.scan = scan;
    state.archive.analyses = (scan.pages || []).map((scanPage, batchIndex) => ({
      batchIndex,
      scanPage,
      status: "pending",
      attempts: 0,
      analysis: null,
      issue: null,
      applyIssue: null,
      applied: false,
    }));
    state.archive.selected.clear();
    state.archive.decisions.clear();
    state.archive.retained = 0;
    state.archive.deferred = 0;
    if (!(scan.pages || []).length) {
      state.archive.state = "complete";
      state.archive.completedAt = new Date().toISOString();
    }
  } catch (error) {
    state.archive.issue = error.message || String(error);
    showError(error);
  } finally {
    state.archive.busy = false;
    state.archive.activity = null;
    state.archive.operation = null;
    state.archive.operationProgress = null;
    renderArchiveSession();
  }
}

async function startArchiveSession() {
  if (state.archive.busy || maintenanceTargetBlocked(maintenanceControllerOwner(), MAINTENANCE_OWNER.ARCHIVE)) return;
  resetArchiveSession();
  state.archive.state = "active";
  renderArchiveSession();
  await scanArchiveCandidates();
}

async function analyzeArchiveCandidates({ retryFailed = false } = {}) {
  const scan = state.archive.scan;
  if (!archiveSessionActive() || state.archive.busy || !scan) return;
  const indexes = runnableBatchIndexes(state.archive.analyses, { retryFailed });
  if (!indexes.length) return;
  state.archive.busy = true;
  state.archive.operation = retryFailed ? "retry" : "analyze";
  state.archive.operationProgress = { current: 0, total: indexes.length };
  state.archive.issue = null;
  for (const [progressIndex, batchIndex] of indexes.entries()) {
    const batch = state.archive.analyses[batchIndex];
    if (!batch) continue;
    const page = batch.scanPage;
    beginBatch(batch);
    batch.applyIssue = null;
    state.archive.activity = `${t("Analyzing")} ${formatNumber(progressIndex + 1)} / ${formatNumber(indexes.length)}`;
    state.archive.operationProgress.current = progressIndex;
    renderArchiveSession();
    try {
      const analysis = await maintenanceMutation("/api/maintenance/archive/analyze", {
        scanId: scan.scanId,
        pageId: page.pageId,
        revisionId: page.revisionId,
      });
      completeBatch(batch, { analysis });
    } catch (error) {
      failBatch(batch, error);
    }
    refreshArchiveAnalysisTotals();
    state.archive.operationProgress.current = progressIndex + 1;
    renderArchiveSession();
  }
  state.archive.busy = false;
  state.archive.activity = null;
  state.archive.operation = null;
  state.archive.operationProgress = null;
  renderArchiveSession();
}

async function applyArchiveSelection() {
  const selected = archiveCandidates().filter((candidate) => state.archive.selected.has(candidate.candidateId));
  if (!selected.length || state.archive.busy) return;
  const confirmed = await confirmAction({
    title: t("Archive selected Pages?"),
    description: t("Archiving removes the selected Pages from default retrieval, graph expansion, and ordinary maintenance. It does not delete them; they remain available for direct review and restoration."),
    confirmLabel: t("Archive"),
  });
  if (!confirmed) return;
  state.archive.busy = true;
  state.archive.operation = "apply";
  state.archive.operationProgress = { current: 0, total: selected.length };
  state.archive.issue = null;
  const failures = [];
  for (const [index, candidate] of selected.entries()) {
    state.archive.activity = `${t("Archiving")} ${formatNumber(index + 1)} / ${formatNumber(selected.length)}`;
    state.archive.operationProgress.current = index;
    renderArchiveSession();
    const record = state.archive.analyses.find(({ analysis }) => analysis?.candidate?.candidateId === candidate.candidateId);
    try {
      await maintenanceMutation("/api/maintenance/archive/apply", {
        pageId: candidate.pageId,
        expectedRevisionId: candidate.revisionId,
        reason: `${t("Human-approved archive review")}: ${candidate.reason}`,
      });
      state.archive.applied += 1;
      if (record) {
        record.applied = true;
        record.applyIssue = null;
      }
      state.archive.selected.delete(candidate.candidateId);
      state.archive.decisions.delete(candidate.candidateId);
    } catch (error) {
      const message = error.message || String(error);
      if (record) record.applyIssue = message;
      failures.push({ candidateId: candidate.candidateId, message });
    }
    state.archive.operationProgress.current = index + 1;
    renderArchiveSession();
  }
  try {
    resetGovernance({ status: "archived", scope: state.governance.scope });
  } finally {
    state.archive.busy = false;
    state.archive.activity = null;
    state.archive.operation = null;
    state.archive.operationProgress = null;
    state.archive.issue = failures.length
      ? (currentLanguage === "zh"
        ? `${formatNumber(failures.length)} 个归档提案未能应用；成功项已保留，失败项仍可重试。`
        : `${formatNumber(failures.length)} archive proposals could not be applied. Successful items were kept and failed items remain available to retry.`)
      : null;
    renderArchiveSession();
  }
}

async function finishArchiveSession() {
  if (!archiveSessionActive() || state.archive.busy) return;
  const candidates = archiveCandidates();
  const unresolved = candidates.filter((candidate) => !state.archive.decisions.has(candidate.candidateId));
  if (unresolved.length) {
    const confirmed = await confirmAction({
      title: currentLanguage === "zh" ? "保留未审归档提案？" : "Retain unreviewed archive proposals?",
      description: currentLanguage === "zh"
        ? `还有 ${formatNumber(unresolved.length)} 个提案未审；结束后它们会保持原状，不会归档。`
        : `${formatNumber(unresolved.length)} proposals remain unreviewed. They will stay unchanged and will not be archived.`,
      confirmLabel: t("End session"),
    });
    if (!confirmed) return;
  }
  state.archive.retained += candidates.filter((candidate) => (
    state.archive.decisions.get(candidate.candidateId) === "retain"
      || !state.archive.decisions.has(candidate.candidateId)
  )).length;
  state.archive.state = "complete";
  state.archive.completedAt = new Date().toISOString();
  renderArchiveSession();
}

async function loadAccess(options) { return accessView.load(options); }

function emptyMaintenanceOutcome() {
  return {
    scannedAt: null,
    analyzedAt: null,
    workItems: 0,
    modelCalls: 0,
    proposals: 0,
    applied: 0,
    rejected: 0,
    suppressed: 0,
    skipped: 0,
    completed: false,
    issues: [],
  };
}

function resetMaintenanceSession() {
  state.maintenance.session = {
    state: "idle",
    startedAt: null,
    completedAt: null,
    outcomes: {
      pack: emptyMaintenanceOutcome(),
      summary: emptyMaintenanceOutcome(),
      topic: emptyMaintenanceOutcome(),
      relation: emptyMaintenanceOutcome(),
    },
  };
  state.maintenance.pass = "pack";
  state.maintenance.workflowStage = "scan";
  state.maintenance.phase = "pack";
  state.maintenance.scan = null;
  state.maintenance.analyses = { pack: null, summary: null, topic: null, relation: null };
  state.maintenance.pendingCandidates = [];
  state.maintenance.selected.clear();
  state.maintenance.relationDraftStates.clear();
  state.maintenance.relationReviewStates.clear();
  state.maintenance.candidateReviewStates.clear();
  state.maintenance.applyStates.clear();
}

function reconcileMaintenanceConvergence(status) {
  state.maintenance.convergence = reconcileConvergenceStatus(state.maintenance.convergence, {
    operationActive: maintenanceConvergenceActive,
    automationState: status.automation?.state,
    pendingReviewCount: Math.max(
      state.maintenance.relationReviews.length,
      status.automation?.pendingReviewCount || 0,
    ),
    observedAt: new Date().toISOString(),
  });
}

function renderMaintenanceStatus(status) {
  state.maintenance.status = status;
  state.maintenance.loaded = true;
  reconcileMaintenanceConvergence(status);
  renderAutomationStatus();
  renderMaintenanceSession();
}

function maintenanceSceneError() {
  if (state.maintenance.convergence.error) return state.maintenance.convergence.error;
  if (state.maintenance.convergence.running) return null;
  if (state.maintenance.convergence.completedAt) return null;
  const message = state.maintenance.status?.automation?.lastError;
  return message ? { message } : null;
}

function maintenanceSceneErrorCopy(error) {
  const detail = error?.message || String(error || "");
  if (detail.includes("invalid relation pair")) {
    return {
      title: t("Relation analysis paused"),
      summary: t("The model returned a Page pair outside the current candidate window. No relation was applied for this work unit."),
      detail,
    };
  }
  return {
    title: t("Maintenance run paused"),
    summary: t("The current maintenance run stopped before convergence. Completed work and accumulated reviews are preserved."),
    detail,
  };
}

function renderMaintenanceConvergenceState() {
  const error = maintenanceSceneError();
  const owner = maintenanceControllerOwner();
  const occupiedOwner = !state.maintenance.convergence.running
    && owner
    && owner !== MAINTENANCE_OWNER.CONVERGENCE;
  const phase = error
    ? "failed"
    : occupiedOwner
      ? "occupied"
    : convergencePhase(state.maintenance.convergence, state.maintenance.relationReviews.length);
  const labels = {
    waiting: "Awaiting run",
    running: "Run in progress",
    review: "Awaiting review",
    settled: "Converged",
    failed: "Needs attention",
    occupied: "Maintenance controller occupied",
  };
  const tones = {
    waiting: "warning",
    running: "info",
    review: "warning",
    settled: "positive",
    failed: "warning",
    occupied: "info",
  };
  const stateNode = byId("maintenance-convergence-state");
  stateNode.textContent = occupiedOwner ? maintenanceOwnerLabel(occupiedOwner) : t(labels[phase]);
  stateNode.className = `status-pill status-${tones[phase]}`;
  copyStatusPill(stateNode, byId("maintenance-convergence-tab-state"));

  const alert = byId("maintenance-scene-alert");
  alert.hidden = !error;
  byId("maintenance-scene-alert-retry").disabled = state.maintenance.busy || !maintenanceAvailable() || archiveSessionActive();
  if (!error) return;
  const copy = maintenanceSceneErrorCopy(error);
  byId("maintenance-scene-alert-title").textContent = copy.title;
  byId("maintenance-scene-alert-summary").textContent = copy.summary;
  byId("maintenance-scene-alert-detail").textContent = copy.detail;
}

function automationStateLabel(status) {
  if (!status.enabled) return t("Disabled");
  const labels = {
    not_started: "Not started",
    waiting: "Waiting",
    running: "Running",
    failed: "Failed",
    stale: "Stale",
  };
  return t(labels[status.automation?.state] || "Not started");
}

function automationStateTone(status) {
  if (!status.enabled || status.automation?.state === "not_started") return "warning";
  if (["failed", "stale"].includes(status.automation?.state)) return "danger";
  if (status.automation?.state === "running") return "info";
  return "positive";
}

function renderMaintenanceAutomationChart(status) {
  const automation = status.automation || {};
  const chart = byId("maintenance-automation-chart");
  const queueValues = [
    [t("Dirty regions"), automation.dirtyRegionCount || 0, "warning"],
    [t("Ready regions"), automation.readyRegionCount || 0, "accent"],
    [t("Open proposals"), automation.pendingReviewCount || 0, "positive"],
  ];
  const queueMax = Math.max(1, ...queueValues.map(([, value]) => value));
  const queue = element("section", "maintenance-chart-card maintenance-queue-chart");
  queue.append(element("strong", "maintenance-chart-title", currentLanguage === "zh" ? "工作负载" : "Workload"));
  for (const [label, value, tone] of queueValues) {
    const row = element("div", "maintenance-chart-row");
    const track = element("span", "maintenance-chart-track");
    const fill = element("span", `maintenance-chart-fill tone-${tone}`);
    fill.style.setProperty("--chart-value", value ? `${Math.max(3, (value / queueMax) * 100)}%` : "0%");
    track.append(fill);
    row.append(element("span", "maintenance-chart-label", label), track, element("strong", "maintenance-chart-value", formatNumber(value)));
    queue.append(row);
  }

  const baseInterval = Math.max(1, status.intervalSeconds || 1);
  const maxInterval = Math.max(baseInterval, status.maxIntervalSeconds || baseInterval);
  const scheduledInterval = Math.min(
    maxInterval,
    baseInterval * (2 ** Math.min(Math.max(0, (automation.idleCycles || 0) - 1), 20)),
  );
  const cadence = element("section", "maintenance-chart-card maintenance-cadence-chart");
  const ring = element("div", "maintenance-cadence-ring");
  ring.style.setProperty("--chart-progress", `${Math.max(4, (scheduledInterval / maxInterval) * 100)}%`);
  ring.append(
    element("strong", "", formatInterval(scheduledInterval)),
    element("span", "", currentLanguage === "zh" ? "当前间隔" : "current"),
  );
  const cadenceCopy = element("div", "maintenance-cadence-copy");
  cadenceCopy.append(
    element("strong", "maintenance-chart-title", currentLanguage === "zh" ? "自适应节奏" : "Adaptive cadence"),
    element("span", "muted", currentLanguage === "zh"
      ? `基础 ${formatInterval(baseInterval)} · 上限 ${formatInterval(maxInterval)}`
      : `Base ${formatInterval(baseInterval)} · ceiling ${formatInterval(maxInterval)}`),
    element("span", "muted", t("Write activity wakes Runtime early.")),
  );
  cadence.append(ring, cadenceCopy);
  chart.replaceChildren(queue, cadence);
}

function renderAutomationStatus() {
  const status = state.maintenance.status;
  const section = byId("maintenance-automation-status");
  section.hidden = !status?.available;
  if (section.hidden) return;
  const automation = status.automation || {};
  const stateNode = byId("maintenance-automation-state");
  stateNode.textContent = automationStateLabel(status);
  stateNode.className = `status-pill status-${automationStateTone(status)}`;
  byId("maintenance-automation-metrics").replaceChildren(
    metric(
      t("Maintenance inventory"),
      formatNumber(automation.observedPageCount),
      "",
      t("Includes retained superseded Pages for maintenance review."),
    ),
    metric(t("Dirty regions"), formatNumber(automation.dirtyRegionCount), automation.dirtyRegionCount ? "warning" : ""),
    metric(t("Ready regions"), formatNumber(automation.readyRegionCount), automation.readyRegionCount ? "info" : ""),
    metric(t("Open proposals"), formatNumber(automation.pendingReviewCount)),
    metric(t("Human decisions"), formatNumber(partitionReviewQueues(state.maintenance.relationReviews).human.length)),
  );
  renderMaintenanceAutomationChart(status);
  const convergence = state.maintenance.convergence;
  const showConvergence = convergence.running || (!automation.currentReport && convergence.completedAt
    && (!automation.lastCompletedAt || Date.parse(convergence.completedAt) > Date.parse(automation.lastCompletedAt)));
  const currentReport = showConvergence
    ? convergence.report
    : automation.currentReport || automation.lastReport;
  const progress = byId("maintenance-automation-progress");
  progress.hidden = !currentReport;
  if (currentReport) {
    const proposed = (currentReport.summariesProposed || 0)
      + (currentReport.packsProposed || 0)
      + (currentReport.relationsProposed || 0)
      + (currentReport.topicsProposed || 0)
      + (currentReport.archivesProposed || 0)
      + (currentReport.reconciliationsProposed || 0)
      + (currentReport.retentionLeasesProposed || 0);
    const committed = (currentReport.summariesWritten || 0)
      + (currentReport.packsCommitted || 0)
      + (currentReport.relationsCommitted || 0)
      + (currentReport.topicsWritten || 0)
      + (currentReport.reconciliationsCommitted || 0)
      + (currentReport.retentionLeasesWritten || 0);
    byId("maintenance-automation-progress-title").textContent = convergence.running
      ? (currentLanguage === "zh" ? `立即运行 · 已推进 ${formatNumber(convergence.steps)} 个工作单元` : `Run now · ${formatNumber(convergence.steps)} bounded jobs advanced`)
      : automation.state === "running"
      ? (currentLanguage === "zh" ? "本轮实时进度" : "Live cycle progress")
      : showConvergence && convergence.completedAt
        ? t("Maintenance converged")
        : automation.currentReport
          ? (currentLanguage === "zh" ? "上次失败前的部分进度" : "Partial progress before the last failure")
          : (currentLanguage === "zh" ? (currentReport.periodicReview ? "上次旧页复查" : "上次自动巡检") : (currentReport.periodicReview ? "Last periodic review" : "Last automatic check"));
    byId("maintenance-automation-progress-metrics").replaceChildren(
      metric(t("Maintenance inventory"), formatNumber(currentReport.inspectedPages)),
      metric(t("Model calls"), formatNumber(currentReport.workerCalls), currentReport.workerCalls ? "info" : ""),
      metric(t("Proposals"), formatNumber(proposed), proposed ? "warning" : ""),
      metric(currentLanguage === "zh" ? "避免重复／无增量" : "Duplicates / no increment avoided", formatNumber((currentReport.duplicateTopicsSkipped || 0) + (currentReport.unchangedTopicsSkipped || 0))),
      ...(currentReport.topicBacklogPaused ? [metric(currentLanguage === "zh" ? "主题发现" : "Topic discovery", currentLanguage === "zh" ? "等待审阅减负" : "Waiting for review capacity")] : []),
      metric(t("Applied"), formatNumber(committed), committed ? "positive" : "", `${formatNumber(currentReport.deferred || 0)} ${t("Deferred")} · ${formatNumber(currentReport.escalatedDecisions || 0)} ${t("Model escalation")}`),
    );
  }
  let issueList = byId("maintenance-job-issues");
  if (!issueList) {
    issueList = element("div", "maintenance-review-evidence"); issueList.id = "maintenance-job-issues";
    byId("maintenance-automation-detail").after(issueList);
  }
  renderMaintenanceJobIssues(issueList, automation, status.reviewBudget);
  const completed = automation.lastCompletedAt;
  const started = automation.lastStartedAt;
  const nextWake = automation.nextWakeAt;
  const schedule = [
    [currentLanguage === "zh" ? "最近开始" : "Last started", started],
    [t("Last completed"), completed],
    [currentLanguage === "zh" ? "最近模型分析" : "Last model analysis", automation.lastAnalysisAt],
    [currentLanguage === "zh" ? "最近内容写入" : "Last content change", automation.lastContentChangeAt],
    [currentLanguage === "zh" ? "下次旧页复查" : "Next periodic review", automation.nextPeriodicReviewAt],
    [t("Next automatic check"), nextWake],
  ].filter(([, value]) => value);
  byId("maintenance-automation-detail").replaceChildren(...schedule.flatMap(([label, value]) => [
    element("dt", "", label), element("dd", "", formatTime(value)),
  ]));
  const error = byId("maintenance-automation-error");
  // Operation failures are owned by the scene-level alert above the workflow.
  // Keeping the old footer hidden avoids two competing error locations.
  error.hidden = true;
  error.textContent = "";
  renderMaintenanceControllerAvailability();
  renderMaintenanceConvergenceState();
}

function groupMaintenanceJobIssues(issues) {
  const groups = new Map();
  for (const issue of issues) {
    const kind = maintenanceFailureKind(issue.reason, issue.failureKind);
    if (!groups.has(kind)) groups.set(kind, []);
    groups.get(kind).push(issue);
  }
  return [...groups].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
}

function renderMaintenanceJobIssues(container, automation, reviewBudget) {
  const active = automation.jobIssues || [];
  const history = automation.jobIssueHistory || [];
  const signature = JSON.stringify([currentLanguage, active, history, automation.archivedJobIssueCount, reviewBudget]);
  // Polling must not collapse an operator's open details or steal keyboard focus.
  if (container.dataset.signature === signature) return;
  const open = new Set([...container.querySelectorAll("details[open]")].map((node) => node.dataset.issueKey));
  const focused = container.contains(document.activeElement) ? document.activeElement?.dataset.issueKey : null;
  const zh = currentLanguage === "zh";
  const label = (kind) => maintenanceFailureLabel(kind, currentLanguage);
  const disclosure = (key, title) => {
    const node = element("details", "");
    node.dataset.issueKey = key;
    node.open = open.has(key);
    const summary = element("summary", "", title);
    summary.dataset.issueKey = key;
    summary.style.cursor = "pointer";
    summary.style.paddingBlock = "6px";
    node.append(summary);
    return node;
  };
  const section = (issues, key, title) => {
    const node = disclosure(key, title);
    for (const [kind, records] of groupMaintenanceJobIssues(issues)) {
      const group = disclosure(`${key}:${kind}`, `${label(kind)} · ${records.length}`);
      if (kind === "waiting_budget") {
        for (const reason of new Set(records.map(issue => issue.reason).filter(Boolean))) group.append(element("p", "", reason));
      }
      for (const issue of records) {
        const ids = issue.sourceRevisionIds || [];
        const itemKey = `${key}:${issue.operation}:${[...ids].sort().join(",")}:${issue.closedAt || ""}`;
        const item = disclosure(itemKey, kind === "waiting_budget" ? (zh
          ? `${issue.operation} · ${ids.length} 个来源 · 预算准入等待`
          : `${issue.operation} · ${ids.length} sources · budget admission wait`) : zh
          ? `${issue.operation} · ${ids.length} 个来源 · ${issue.attempts} 次调用尝试`
          : `${issue.operation} · ${ids.length} sources · ${issue.attempts} call attempts`);
        if (kind !== "waiting_budget") item.append(element("p", "", issue.reason || ""));
        item.append(element("p", "", issue.closedAt
          ? `${zh ? "归档时间" : "Archived"}: ${formatTime(issue.closedAt)} · ${issue.disposition || ""}`
          : issue.automaticRetryExhausted
            ? (zh ? "自动重试已停止，等待新证据。" : "Automatic retries stopped; waiting for new evidence.")
          : `${kind === "waiting_budget" ? (zh ? "下次准入检查" : "Next admission check") : (zh ? "下次重试检查" : "Next retry check")}: ${formatTime(issue.retryAt)}${issue.deferredChecks ? (zh ? " · 暂未选中，已延长检查间隔" : " · Not selected yet; checks backed off") : ""}`));
        const sources = element("p", "", ids.join(", "));
        sources.style.overflowWrap = "anywhere";
        item.append(sources);
        group.append(item);
      }
      node.append(group);
    }
    return node;
  };
  const nodes = [];
  const budgetWaits = active.filter(issue => maintenanceFailureKind(issue.reason, issue.failureKind) === "waiting_budget");
  const failures = active.filter(issue => maintenanceFailureKind(issue.reason, issue.failureKind) !== "waiting_budget");
  if (budgetWaits.length) {
    const waiting = section(budgetWaits, "budget", zh ? `预算等待记录 ${budgetWaits.length} 项` : `${budgetWaits.length} budget admission waits`);
    const total = reviewBudget?.status?.total;
    const numeric = value => typeof value === "number" && Number.isFinite(value);
    if (!reviewBudget?.error && numeric(total?.remainingCalls) && numeric(total?.remainingTokens)) {
      const calls = numeric(total.maxCalls) ? `${total.remainingCalls}/${total.maxCalls}` : String(total.remainingCalls);
      const remaining = total.remainingTokens.toLocaleString(zh ? "zh-CN" : "en-US");
      waiting.append(element("p", "", zh ? `当前剩余 ${calls} 次调用 · ${remaining} tokens` : `Currently remaining: ${calls} calls · ${remaining} tokens`));
      waiting.append(element("p", "muted", total.remainingCalls === 0 || total.remainingTokens === 0
        ? (zh ? "当前额度等待释放；后续按调度检查准入。" : "Current allowance awaits release; admission will be checked on schedule.")
        : (zh ? "当前仍有额度；这些记录不代表此刻耗尽。后续按调度及请求大小、档位和预占检查准入。" : "Allowance remains; these records do not establish current exhaustion. Scheduled admission also checks request size, tier and reservations.")));
    } else {
      waiting.append(element("p", "muted", zh ? "当前预算未读取；旧等待记录不代表此刻已耗尽。" : "Current budget is unavailable; earlier waits do not establish current exhaustion."));
    }
    nodes.push(waiting);
  }
  if (failures.length) {
    const counts = groupMaintenanceJobIssues(failures).map(([kind, issues]) => `${label(kind)} ${issues.length}`).join(" · ");
    const stopped = failures.filter(issue => issue.automaticRetryExhausted).length;
    nodes.push(section(failures, "active", stopped ? (zh
      ? `等待重试 ${failures.length - stopped} 项 · 等待新证据 ${stopped} 项 · ${counts}`
      : `${failures.length - stopped} awaiting retry · ${stopped} waiting for new evidence · ${counts}`) : (zh
      ? `等待重试 ${failures.length} 项 · ${counts}`
      : `${failures.length} awaiting retry · ${counts}`)));
  }
  if (history.length) {
    const total = automation.archivedJobIssueCount || history.length;
    const historyNode = section(history, "history", zh
      ? `历史诊断 · 最近 ${history.length} 项／累计 ${total} 项`
      : `Diagnostic history · latest ${history.length} of ${total}`);
    historyNode.append(element("p", "", zh
      ? "历史诊断不触发重试，保留最近 128 项；待审阅内容和审阅历史另行保留。归档不一定表示上游已恢复。"
      : "Historical diagnostics do not trigger retries. The latest 128 are retained separately from pending reviews and review history. Archival does not necessarily mean upstream recovery."));
    nodes.push(historyNode);
  }
  container.replaceChildren(...nodes);
  container.hidden = !nodes.length;
  container.dataset.signature = signature;
  if (focused) [...container.querySelectorAll("summary")].find((node) => node.dataset.issueKey === focused)?.focus();
}

function populateMaintenanceSettings(status) {
  const configurable = Boolean(status?.configurable);
  if (!configurable) return;
  renderModelRoutingSettings(status.modelRouting);
  renderReviewBudgetSettings(status.reviewBudget);
  const trigger = status.writeTrigger || {};
  byId("maintenance-settings-enabled").checked = Boolean(status.enabled);
  byId("maintenance-settings-mode").value = status.mode || "observe";
  byId("maintenance-settings-min-pages").value = trigger.minNewPages || 8;
  byId("maintenance-settings-quiet").value = Math.max(1, Math.round((trigger.quietPeriodSeconds || 600) / 60));
  byId("maintenance-settings-max-wait").value = Math.max(1, Math.round((trigger.maxWaitSeconds || 3600) / 60));
  updateMaintenanceSettingsSummaries();
}

function updateMaintenanceSettingsSummaries() {
  const zh = currentLanguage === "zh";
  const mode = byId("maintenance-settings-mode").value === "apply" ? (zh ? "应用" : "Apply") : (zh ? "观察" : "Observe");
  byId("maintenance-trigger-summary").textContent = `${mode} · ${byId("maintenance-settings-min-pages").value} ${zh ? "页" : "pages"}`;
  const deployments = [...byId("model-routing-rows").querySelectorAll(".model-route-group-deployment")].map(modelDeploymentValue);
  const distinct = [...new Set(deployments)];
  byId("model-policy-summary").textContent = distinct.length === 1
    ? `${deployments.length} ${zh ? "类" : "categories"} · ${modelDeploymentLabel(distinct[0])}`
    : `${deployments.length} ${zh ? "类" : "categories"} · ${distinct.length} ${zh ? "个部署" : "deployments"}`;
  const enabled = byId("review-budget-enabled").checked;
  const astra = byId("review-budget-astra-enabled").checked;
  byId("review-budget-summary").textContent = enabled
    ? `${modelDeploymentLabel(modelDeploymentValue(byId("review-budget-sol-deployment")) || "Sol")}${astra ? ` · ${modelDeploymentLabel(modelDeploymentValue(byId("review-budget-astra-deployment")) || "Astra")}` : ""}`
    : (zh ? "已关闭" : "Off");
}

function renderModelRoutingSettings(routing) {
  byId("model-routing-disclosure").hidden = !routing;
  byId("model-routing-settings").hidden = !routing;
  byId("model-routing-settings").disabled = !routing;
  if (!routing) return;
  const host = byId("model-routing-rows"); host.replaceChildren();
  for (const group of summarizeModelRouteGroups(routing.routes || {}, routing.route_groups || {}, routing.operation_overrides || {})) {
    if (!group.defaultRoute) continue;
    const card = element("section", "model-route-group");
    card.dataset.group = group.id;
    const main = element("div", "model-route-group-main");
    const heading = element("div", "model-route-group-heading");
    heading.append(element("strong", "", modelRouteGroupLabel(group.id)));
    heading.append(element("small", "muted", group.operations.map(modelOperationLabel).join(" · ")));
    const deployment = document.createElement("select");
    deployment.className = "model-route-group-deployment";
    deployment.dataset.modelIntent = group.id === "summary" ? "language.respond" : "reasoning.solve";
    deployment.setAttribute("aria-label", `${modelRouteGroupLabel(group.id)} ${currentLanguage === "zh" ? "默认部署" : "default deployment"}`);
    const effort = modelEffortSelect(group.defaultRoute.effort, group.defaultRoute.deployment_id);
    const deploymentPicker = modelDeploymentPicker(deployment, group.defaultRoute.deployment_id,
      () => populateModelEffortSelect(effort, modelDeploymentValue(deployment)));
    effort.className = "model-route-group-effort";
    effort.setAttribute("aria-label", `${modelRouteGroupLabel(group.id)} ${currentLanguage === "zh" ? "默认推理强度" : "default effort"}`);
    main.append(heading, deploymentPicker, effort);
    const details = document.createElement("details");
    details.className = "model-route-overrides";
    const summary = document.createElement("summary");
    const rows = element("div", "model-route-override-rows");
    const updateCount = () => {
      const count = rows.querySelectorAll("input[type=checkbox]:checked").length;
      summary.textContent = currentLanguage === "zh" ? `单项覆盖 · ${count} 项` : `Individual overrides · ${count}`;
    };
    for (const operation of group.operations) {
      const route = routing.routes?.[operation];
      if (!route) continue;
      const row = element("div", "model-route-override-row");
      row.dataset.operation = operation;
      const toggleLabel = document.createElement("label");
      const toggle = document.createElement("input");
      toggle.type = "checkbox";
      toggle.checked = Object.hasOwn(group.overrides, operation);
      toggleLabel.append(toggle, document.createTextNode(modelOperationLabel(operation)));
      const input = document.createElement("select");
      input.className = "model-route-override-deployment";
      input.dataset.modelIntent = group.id === "summary" ? "language.respond" : "reasoning.solve";
      input.setAttribute("aria-label", `${modelOperationLabel(operation)} ${currentLanguage === "zh" ? "部署" : "deployment"}`);
      const select = modelEffortSelect(route.effort, route.deployment_id);
      const picker = modelDeploymentPicker(input, route.deployment_id,
        () => populateModelEffortSelect(select, modelDeploymentValue(input)));
      setModelDeploymentDisabled(input, !toggle.checked);
      select.className = "model-route-override-effort";
      select.disabled = !toggle.checked;
      select.setAttribute("aria-label", `${modelOperationLabel(operation)} ${currentLanguage === "zh" ? "推理强度" : "effort"}`);
      toggle.addEventListener("change", () => {
        setModelDeploymentDisabled(input, !toggle.checked);
        select.disabled = !toggle.checked;
        if (toggle.checked && !modelDeploymentValue(input)) input.value = deployment.value;
        updateCount();
      });
      row.append(toggleLabel, picker, select);
      rows.append(row);
    }
    updateCount();
    details.append(summary, rows);
    card.append(main, details);
    host.append(card);
  }
  byId("model-routing-timeout").value = routing.timeout_seconds;
  const escalation = byId("model-routing-escalation"); escalation.replaceChildren();
  for (const operation of ["reconcile_feedback", "select_packing", "analyze_packing", "select_relation", "extract_topic", "assess_archive"]) {
    const label = document.createElement("label");
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.dataset.operation = operation;
    checkbox.checked = (routing.escalation_operations || []).includes(operation);
    label.append(checkbox, document.createTextNode(modelOperationLabel(operation)));
    escalation.append(label);
  }
}

function modelRouteGroupLabel(group) {
  const names = currentLanguage === "zh"
    ? { summary: "摘要", organization: "整理与打包", knowledge: "关联与主题", verification: "验证与留存", feedback: "反馈与更新" }
    : { summary: "Summaries", organization: "Organization and packing", knowledge: "Relations and topics", verification: "Verification and retention", feedback: "Feedback and updates" };
  return names[group] || group;
}

function modelOperationLabel(operation) {
  if (currentLanguage !== "zh") return operation.replaceAll("_", " ");
  return ({
    review_candidate_synthesis: "候选记忆审阅",
    organize_candidates: "整理候选",
    summarize_page: "单页摘要",
    summarize_pages: "批量摘要",
    select_packing: "打包选择",
    analyze_packing: "打包分析",
    select_relation: "关联判断",
    extract_topic: "主题提取",
    verify_maintenance: "维护验证",
    assess_archive: "归档评估",
    reconcile_feedback: "反馈对账",
    review_update: "更新审阅",
    select_retention_milestones: "保留里程碑",
  })[operation] || operation;
}

function modelEffortSelect(value, deploymentId) {
  const select = document.createElement("select");
  populateModelEffortSelect(select, deploymentId, value);
  return select;
}

function populateModelEffortSelect(select, deploymentId, value = select.value) {
  const { efforts, verified } = modelEffortsForDeployment(deploymentId, maintenanceModelCatalog.snapshot);
  select.replaceChildren();
  for (const effort of efforts) {
    const option = document.createElement("option");
    option.value = option.textContent = effort;
    select.append(option);
  }
  const unsupported = Boolean(value) && !efforts.includes(value);
  if (unsupported) {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = currentLanguage === "zh" ? `${value}（当前部署不支持）` : `${value} (unsupported by this deployment)`;
    select.append(option);
  }
  select.value = value;
  select.setCustomValidity(unsupported
    ? (currentLanguage === "zh" ? "请选择当前部署支持的推理强度" : "Choose an effort supported by this deployment")
    : "");
  select.title = verified ? "" : (currentLanguage === "zh" ? "此部署的推理强度尚未通过最新目录确认" : "Supported efforts have not been confirmed by a current model catalog");
  select.onchange = () => populateModelEffortSelect(select, deploymentId);
}

const CUSTOM_MODEL_DEPLOYMENT = "__custom_deployment__";

function modelDeploymentPicker(select, value, onDeploymentChange = null) {
  const picker = element("span", "model-deployment-picker");
  const custom = document.createElement("input");
  custom.className = "model-deployment-custom";
  custom.setAttribute("aria-label", currentLanguage === "zh" ? "自定义部署 ID" : "Custom deployment ID");
  picker.append(select, custom);
  populateModelDeploymentPicker(select, value, onDeploymentChange);
  return picker;
}

function populateModelDeploymentPicker(select, value, onDeploymentChange = null) {
  const choices = modelDeploymentOptions(maintenanceModelCatalog.snapshot, select.dataset.modelIntent || "reasoning.solve", value);
  select.modelDeploymentChanged = onDeploymentChange;
  select.replaceChildren();
  for (const choice of choices) {
    const id = choice.id;
    const option = document.createElement("option");
    option.value = id;
    const suffix = choice.configured ? (currentLanguage === "zh" ? "（当前配置，未确认）" : " (configured, unconfirmed)")
      : choice.unavailable ? (currentLanguage === "zh" ? "（暂不可用）" : " (unavailable)")
      : choice.stale ? (currentLanguage === "zh" ? "（上次结果）" : " (last known)") : "";
    option.textContent = `${modelDeploymentLabel(id)}${suffix}`;
    option.disabled = choice.unavailable && id !== value;
    option.title = id;
    select.append(option);
  }
  const other = document.createElement("option");
  other.value = CUSTOM_MODEL_DEPLOYMENT;
  other.textContent = currentLanguage === "zh" ? "其他部署…" : "Other deployment…";
  select.append(other);
  select.value = value || CUSTOM_MODEL_DEPLOYMENT;
  select.required = true;
  const custom = select.parentElement.querySelector(".model-deployment-custom");
  const update = () => {
    custom.hidden = select.value !== CUSTOM_MODEL_DEPLOYMENT;
    custom.required = !custom.hidden;
    if (!custom.hidden) custom.focus();
    onDeploymentChange?.();
    updateMaintenanceSettingsSummaries();
  };
  select.onchange = update;
  custom.hidden = select.value !== CUSTOM_MODEL_DEPLOYMENT;
  custom.required = !custom.hidden;
  custom.oninput = () => {
    onDeploymentChange?.();
    updateMaintenanceSettingsSummaries();
  };
}

function modelDeploymentValue(select) {
  return select.value === CUSTOM_MODEL_DEPLOYMENT
    ? select.parentElement.querySelector(".model-deployment-custom").value.trim()
    : select.value.trim();
}

function setModelDeploymentDisabled(select, disabled) {
  select.disabled = disabled;
  select.parentElement.querySelector(".model-deployment-custom").disabled = disabled;
}

function readModelRoutingSettings() {
  if (!maintenanceSettingsSession.snapshot?.modelRouting) return null;
  const groups = [...byId("model-routing-rows").children].map((card) => {
    const definition = MODEL_ROUTE_GROUPS.find((group) => group.id === card.dataset.group);
    const overrides = {};
    for (const row of card.querySelectorAll(".model-route-override-row")) {
      if (!row.querySelector("input[type=checkbox]").checked) continue;
      overrides[row.dataset.operation] = {
        deployment_id: modelDeploymentValue(row.querySelector(".model-route-override-deployment")),
        effort: row.querySelector(".model-route-override-effort").value,
      };
    }
    return {
      ...definition,
      defaultRoute: {
        deployment_id: modelDeploymentValue(card.querySelector(".model-route-group-deployment")),
        effort: card.querySelector(".model-route-group-effort").value,
      },
      overrides,
    };
  });
  const originalOverrides = maintenanceSettingsSession.snapshot.modelRouting.operation_overrides || {};
  const operationOverrides = {};
  if (originalOverrides.review_candidate_synthesis) operationOverrides.review_candidate_synthesis = originalOverrides.review_candidate_synthesis;
  for (const group of groups) Object.assign(operationOverrides, group.overrides);
  return {
    route_groups: Object.fromEntries(groups.map((group) => [group.id, group.defaultRoute])),
    operation_overrides: operationOverrides,
    escalation_operations: [...byId("model-routing-escalation").querySelectorAll("input:checked")].map((node) => node.dataset.operation),
    timeout_seconds: Number(byId("model-routing-timeout").value),
  };
}

function renderReviewBudgetSettings(budget) {
  byId("review-budget-disclosure").hidden = !budget;
  byId("review-usage-disclosure").hidden = !budget;
  byId("review-budget-settings").hidden = !budget;
  byId("review-budget-settings").disabled = !budget;
  if (!budget) return;
  const c = budget.config;
  byId("review-budget-enabled").checked = c.enabled;
  byId("review-budget-astra-enabled").checked = c.astra_enabled;
  for (const tier of ["sol", "astra"]) {
    const deployment = byId(`review-budget-${tier}-deployment`);
    deployment.dataset.modelIntent = "reasoning.solve";
    const effort = byId(`review-budget-${tier}-effort`);
    populateModelEffortSelect(effort, c[`${tier}_deployment_id`], c[`${tier}_effort`]);
    populateModelDeploymentPicker(deployment, c[`${tier}_deployment_id`],
      () => populateModelEffortSelect(effort, modelDeploymentValue(deployment)));
  }
  [["sol-calls", "sol_max_calls"], ["sol-tokens", "sol_max_tokens"], ["astra-calls", "astra_max_calls"], ["astra-tokens", "astra_max_tokens"], ["max-in-flight", "max_in_flight"], ["max-input-bytes", "max_input_bytes"], ["max-output-tokens", "max_output_tokens"]].forEach(([id,key]) => { byId(`review-budget-${id}`).value = c[key] ?? ""; });
  const host = byId("review-budget-status"); host.replaceChildren();
  if (budget.error) {
    byId("review-usage-summary").textContent = currentLanguage === "zh" ? "账本不可用" : "Ledger unavailable";
    host.append(element("p", "error", budget.error));
    return;
  }
  const status = budget.status;
  const zh = currentLanguage === "zh";
  const total = status.total;
  const tierSummary = "Sol " + status.sol.usedCalls + "/" + status.sol.maxCalls + " · Astra " + status.astra.usedCalls + "/" + status.astra.maxCalls;
  byId("review-usage-summary").textContent = total
    ? (zh ? "全部维护 " : "All maintenance ") + total.usedCalls + "/" + total.maxCalls + " · " + tierSummary
    : tierSummary;
  const tiers = total ? [{ ...total, tier: zh ? "全部维护（含初筛）" : "All maintenance (including baseline)" }, status.sol, status.astra] : [status.sol, status.astra];
  for (const tier of tiers) {
    const tokens = tier.remainingTokens == null ? "—" : compactQuantity(tier.remainingTokens, currentLocale());
    host.append(element("p", "", `${tier.tier.toUpperCase()}: ${tier.usedCalls}/${tier.maxCalls} ${zh ? "次调用" : "calls"} · ${zh ? "实际" : "actual"} ${compactQuantity(tier.actualTokens, currentLocale())} tokens · ${zh ? "预占" : "reserved"} ${compactQuantity(tier.reservedTokens, currentLocale())} · ${zh ? "剩余" : "remaining"} ${tokens}`));
    host.lastElementChild.title = `${tier.actualTokens.toLocaleString(currentLocale())} tokens · ${tier.reservedTokens.toLocaleString(currentLocale())} reserved · ${tier.remainingTokens == null ? "—" : tier.remainingTokens.toLocaleString(currentLocale())} remaining`;
    if (tier.nextReleaseAtMs) host.append(element("small", "muted", `${zh ? "最早释放" : "Next release"}: ${new Date(tier.nextReleaseAtMs).toLocaleString()}`));
  }
  host.append(element("p", "muted", `${zh ? "未结请求" : "Unsettled"}: ${status.inFlight}`));
}

function readReviewBudgetSettings() {
  const previous = maintenanceSettingsSession.snapshot?.reviewBudget?.config;
  if (!previous) return null;
  return { ...previous,
    enabled: byId("review-budget-enabled").checked,
    astra_enabled: byId("review-budget-astra-enabled").checked,
    sol_deployment_id: modelDeploymentValue(byId("review-budget-sol-deployment")),
    astra_deployment_id: modelDeploymentValue(byId("review-budget-astra-deployment")),
    sol_effort: byId("review-budget-sol-effort").value,
    astra_effort: byId("review-budget-astra-effort").value,
    sol_max_calls: Number(byId("review-budget-sol-calls").value),
    sol_max_tokens: Number(byId("review-budget-sol-tokens").value),
    astra_max_calls: Number(byId("review-budget-astra-calls").value),
    astra_max_tokens: byId("review-budget-astra-tokens").value ? Number(byId("review-budget-astra-tokens").value) : null,
    max_in_flight: Number(byId("review-budget-max-in-flight").value),
    max_input_bytes: Number(byId("review-budget-max-input-bytes").value),
    max_output_tokens: Number(byId("review-budget-max-output-tokens").value),
    token_limit_mode: "admission",
  };
}

function renderPreferencesTabs() {
  document.querySelectorAll("[data-preferences-tab]").forEach((button) => {
    const active = button.dataset.preferencesTab === activePreferencesTab && !button.hidden;
    button.classList.toggle("active", active);
    button.setAttribute("aria-selected", String(active));
  });
  document.querySelectorAll("[data-preferences-panel]").forEach((panel) => {
    panel.classList.toggle("active", panel.dataset.preferencesPanel === activePreferencesTab && !panel.hidden);
  });
}

function openPreferences() {
  maintenanceSettingsSession.open();
  activePreferencesTab = "general";
  renderPreferencesTabs();
  renderMaintenanceSettingsState();
  byId("preferences-dialog").showModal();
}

async function closePreferences() {
  if (maintenanceSettingsSession.saving || preferencesConfirming) return false;
  if (maintenanceSettingsSession.uncertain || maintenanceSettingsSession.dirty) {
    preferencesConfirming = true;
    renderMaintenanceSettingsState();
    let discard;
    try {
      discard = await confirmAction(maintenanceSettingsSession.uncertain
        ? { title: t("Close and check later?"), description: t("Your draft and unknown save outcome will be kept while this Console stays open. Check saved settings before saving again."), confirmLabel: t("Close and check later") }
        : { title: t("Discard unsaved changes?"), description: t("Your maintenance settings draft will be discarded."), confirmLabel: t("Discard changes") });
    } finally { preferencesConfirming = false; renderMaintenanceSettingsState(); }
    if (!discard) return false;
  }
  byId("preferences-dialog").close();
  return true;
}

function scheduleSettingsCatalogPoll() {
  clearInterval(modelCatalogPoll);
  modelCatalogPoll = activePreferencesTab === "maintenance" && byId("preferences-dialog").open
    ? setInterval(() => { if (!document.hidden) void refreshModelCatalog(); }, 60_000) : null;
}

async function loadMaintenancePreferences({ reconcile = false } = {}) {
  if (!maintenanceSettingsSession.active) return;
  const settings = (!maintenanceSettingsSession.uncertain && (!maintenanceSettingsSession.loaded || (maintenanceSettingsSession.error && !maintenanceSettingsSession.dirty))) || reconcile
    ? maintenanceSettingsSession.load({ reconcile }) : Promise.resolve(maintenanceSettingsSession.snapshot);
  await Promise.all([settings, refreshModelCatalog()]);
}

function renderMaintenanceSettingsState() {
  const session = maintenanceSettingsSession;
  const configurable = session.loaded && Boolean(session.snapshot.configurable);
  byId("preferences-dialog").setAttribute("aria-busy", String(session.saving || session.loading));
  byId("preferences-close").disabled = session.saving || preferencesConfirming;
  byId("maintenance-settings-load").hidden = configurable;
  byId("maintenance-settings-load-message").textContent = session.loading
    ? t("Loading automatic maintenance settings…")
    : session.error && !session.loaded ? t("Could not load automatic maintenance settings.")
    : session.loaded ? t("Automatic maintenance settings are unavailable for this Console.") : "";
  byId("maintenance-settings-retry").hidden = session.loading || !session.error;
  byId("maintenance-settings-form").hidden = !configurable;
  byId("maintenance-settings-fields").disabled = session.saving || session.loading || session.uncertain || preferencesConfirming;
  byId("maintenance-settings-save").disabled = !configurable || !session.dirty || session.saving || session.loading || session.uncertain;
  byId("maintenance-settings-save").classList.toggle("is-loading", session.saving);
  byId("maintenance-settings-draft-status").hidden = !session.dirty;
  byId("maintenance-settings-draft-status").textContent = t("Unsaved changes");
  byId("maintenance-settings-notice").hidden = !session.notice;
  byId("maintenance-settings-notice").textContent = t(session.notice);
  byId("maintenance-settings-error").hidden = !session.error && !session.uncertain;
  byId("maintenance-settings-error-message").textContent = `${session.uncertain ? `${t("Save outcome is unknown. Check saved settings before editing or saving again.")}\n` : ""}${session.error ? session.error.message || String(session.error) : ""}`;
  byId("maintenance-settings-check").hidden = !session.uncertain;
  byId("maintenance-settings-check").disabled = session.loading;
}

function maintenanceSettingsFromStatus(status) {
  if (!status || typeof status.configurable !== "boolean") throw new Error("Unexpected maintenance settings response");
  if (!status.configurable) return null;
  const trigger = status.writeTrigger || {}, routing = status.modelRouting;
  let modelRouting = null;
  if (routing) {
    const groups = summarizeModelRouteGroups(routing.routes || {}, routing.route_groups || {}, routing.operation_overrides || {}).filter(group => group.defaultRoute);
    const operationOverrides = {};
    if (routing.operation_overrides?.review_candidate_synthesis) operationOverrides.review_candidate_synthesis = routing.operation_overrides.review_candidate_synthesis;
    for (const group of groups) Object.assign(operationOverrides, group.overrides);
    modelRouting = {
      route_groups: Object.fromEntries(groups.map(group => [group.id, group.defaultRoute])),
      operation_overrides: operationOverrides,
      escalation_operations: routing.escalation_operations || [],
      timeout_seconds: routing.timeout_seconds,
    };
  }
  return {
    enabled: Boolean(status.enabled), mode: status.mode || "observe",
    minNewPages: trigger.minNewPages || 8,
    quietPeriodSeconds: Math.max(1, Math.round((trigger.quietPeriodSeconds || 600) / 60)) * 60,
    maxWaitSeconds: Math.max(1, Math.round((trigger.maxWaitSeconds || 3600) / 60)) * 60,
    modelRouting, reviewBudget: status.reviewBudget?.config || null,
  };
}

function readMaintenanceSettings() {
  if (!maintenanceSettingsSession.snapshot?.configurable) return null;
  return {
    enabled: byId("maintenance-settings-enabled").checked,
    mode: byId("maintenance-settings-mode").value,
    minNewPages: Number(byId("maintenance-settings-min-pages").value),
    quietPeriodSeconds: Number(byId("maintenance-settings-quiet").value) * 60,
    maxWaitSeconds: Number(byId("maintenance-settings-max-wait").value) * 60,
    modelRouting: readModelRoutingSettings(), reviewBudget: readReviewBudgetSettings(),
  };
}

async function refreshModelCatalog(force = false) {
  if (!byId("preferences-dialog").open || activePreferencesTab !== "maintenance") return;
  const button = byId("model-catalog-refresh");
  button.disabled = true;
  byId("model-catalog-status").textContent = currentLanguage === "zh" ? "正在更新模型列表…" : "Updating model list…";
  try { await maintenanceModelCatalog.refresh({ force }); }
  finally { button.disabled = false; }
}

function refreshModelPickers(catalog) {
  if (!byId("preferences-dialog").open || activePreferencesTab !== "maintenance") return;
  // Catalog polls update availability without replacing a draft's controls.
  if (!maintenanceSettingsSession.protected) for (const select of byId("preferences-dialog").querySelectorAll(".model-deployment-picker select")) {
    const value = select.value === CUSTOM_MODEL_DEPLOYMENT ? "" : select.value;
    const changed = select.modelDeploymentChanged;
    populateModelDeploymentPicker(select, value, changed);
    changed?.();
  }
  const zh = currentLanguage === "zh";
  byId("model-catalog-status").textContent = catalog.available && !catalog.stale
    ? (zh ? `已从 Infer Runtime 获取 ${catalog.models.length} 个模型 · 自动更新` : `${catalog.models.length} models from Infer Runtime · updates automatically`)
    : catalog.stale ? (zh ? "模型列表暂时无法更新，显示上次结果；当前选择已保留" : "Model list could not update; showing last results and preserving selections")
    : (zh ? "暂时无法获取模型列表；当前选择和自定义入口仍可使用" : "Model list is unavailable; current selections and custom entry remain available");
}

async function saveMaintenanceSettings(event) {
  event.preventDefault();
  if (maintenanceSettingsSession.saving || maintenanceSettingsSession.uncertain || maintenanceSettingsSession.loading) return;
  const minNewPages = Number(byId("maintenance-settings-min-pages").value);
  const quietPeriodSeconds = Number(byId("maintenance-settings-quiet").value) * 60;
  const maxWaitSeconds = Number(byId("maintenance-settings-max-wait").value) * 60;
  if (!Number.isInteger(minNewPages) || minNewPages < 1 || !Number.isInteger(quietPeriodSeconds) || quietPeriodSeconds < 60 || !Number.isInteger(maxWaitSeconds) || maxWaitSeconds < quietPeriodSeconds) {
    maintenanceSettingsSession.error = new Error(t("Maximum wait must be at least the quiet period, and all values must be positive."));
    renderMaintenanceSettingsState();
    byId("maintenance-settings-error").focus();
    return;
  }
  if (await maintenanceSettingsSession.save()) {
    byId("preferences-dialog").close();
    await refresh();
  } else if (maintenanceSettingsSession.error) {
    activePreferencesTab = "maintenance";
    renderPreferencesTabs();
    byId("maintenance-settings-error").focus();
  }
}

function compactRelationReviewPreview(value, limit = 220) {
  const normalized = String(value || "").replace(/\s+/g, " ").trim();
  return normalized.length <= limit ? normalized : `${normalized.slice(0, limit - 1)}…`;
}

function relationComparisonButton(proposal, className = "secondary-button", {
  iconOnly = false,
  onAccept = null,
  onReject = null,
  onSkip = null,
  accepted = false,
  rejected = false,
  skipped = false,
} = {}) {
  const label = t("Compare Pages");
  const compare = element("button", className, iconOnly ? undefined : label);
  compare.type = "button";
  if (iconOnly) compare.append(icon("compare"));
  compare.title = label;
  compare.setAttribute("aria-label", label);
  compare.addEventListener("click", () => {
    pageInspector.compareRelation({
      pages: proposal.pages,
      relationReason: proposal.relationReason,
      reviewReason: proposal.reviewReason,
      onAccept,
      onReject,
      onSkip,
      accepted,
      rejected,
      skipped,
    }).catch(() => {});
  });
  return compare;
}

function topicExtractionReviewButton(candidate, className = "secondary-button") {
  const review = element("button", `${className} semantic-button`);
  review.type = "button";
  review.append(icon("compare"), element("span", "", t("Review source Pages")));
  review.addEventListener("click", () => {
    pageInspector.reviewTopic(candidate).catch(() => {});
  });
  return review;
}

function renderRelationReviews() {
  const section = byId("maintenance-relation-review");
  const reviews = state.maintenance.relationReviews;
  section.hidden = !maintenanceAvailable();
  if (section.hidden) return;
  const { pending, staged } = partitionReviewSession(reviews, state.maintenance.reviewDecisions);
  const { human, background } = partitionReviewQueues(pending);
  persistMaintenanceReviewSession();
  const total = human.length + staged.length;
  const stagedCount = staged.length;
  const jump = byId("maintenance-review-jump");
  jump.hidden = human.length + staged.length === 0;
  jump.textContent = currentLanguage === "zh"
    ? `前往审阅 · ${human.length} 需人工 · ${staged.length} 待提交 ↓`
    : `Go to review · ${human.length} need input · ${staged.length} staged ↓`;
  byId("maintenance-relation-review-count").textContent = currentLanguage === "zh"
    ? `${formatNumber(human.length)} 需人工 · ${formatNumber(background.length)} 已暂停／后台 · ${formatNumber(stagedCount)} 待提交`
    : `${formatNumber(human.length)} human · ${formatNumber(background.length)} paused / background · ${formatNumber(stagedCount)} staged`;

  const progress = byId("maintenance-review-progress");
  progress.hidden = total === 0;
  if (total) {
    const ring = element("div", "maintenance-review-progress-ring");
    ring.style.setProperty("--chart-progress", `${(stagedCount / total) * 100}%`);
    ring.append(element("strong", "", `${formatNumber(stagedCount)}/${formatNumber(total)}`), element("span", "", t("Decided")));
    const copy = element("div", "maintenance-review-progress-copy");
    copy.append(
      element("strong", "", t("Review progress")),
      element("span", "muted", `${t("Remaining")} ${formatNumber(human.length)} · ${t("Pending commit")} ${formatNumber(stagedCount)}`),
    );
    const legend = element("div", "maintenance-review-progress-legend");
    const counts = reviewDecisionCounts(state.maintenance.reviewDecisions);
    [
      ["accept", t("Accepted for this review")],
      ["reject", t("Rejected for this review")],
      ["defer", t("Deferred for now")],
      ["suppress", t("Will be suppressed")],
    ].forEach(([decision, label]) => {
      if (counts[decision]) legend.append(element("span", `tone-${decision}`, `${label} ${formatNumber(counts[decision])}`));
    });
    copy.append(legend);
    progress.replaceChildren(ring, copy);
  }

  byId("maintenance-relation-review-cards").replaceChildren(
    ...(human.length
      ? groupReviewProposals(human).map((group) => {
          if (group.length === 1) {
            const review = group[0];
            if (!["topic", "relation"].includes(review.payload.kind)) return maintenanceReviewCard(review);
            const detail = element("details", "maintenance-review-topic-group");
            detail.append(element("summary", "", `${t(maintenanceReviewKindLabel(review.payload.kind))} · ${maintenanceReviewSummary(review)}`));
            detail.addEventListener("toggle", () => {
              if (detail.open && detail.children.length === 1) detail.append(maintenanceReviewCard(review));
            });
            return detail;
          }
          const details = element("details", "maintenance-review-topic-group");
          const kind = group[0].payload.kind;
          const summary = element("summary", "", currentLanguage === "zh"
            ? `${kind === "topic" ? "交叉 Topic 提案" : "交叉内容提案"} · ${group.length} 项，先核对整体方案`
            : `${kind === "topic" ? "Overlapping Topic drafts" : "Overlapping content drafts"} · ${group.length}; review the whole set`);
          details.append(summary, element("p", "maintenance-review-evidence", currentLanguage === "zh"
            ? "这些提案使用了交叉来源；可分别拒绝或延后，但接受前请先核对是否需要一次融合、拆分或刷新。"
            : "These drafts share sources. Compare the whole set before accepting, and decide whether one fusion, split, or refresh is needed."), ...group.map(maintenanceReviewCard));
          return details;
        })
      : total
        ? []
        : [element("div", "maintenance-review-empty", t("No human decisions needed"))]),
  );
  const automatic = byId("maintenance-review-background");
  automatic.hidden = background.length === 0;
  const summary = element("summary", "", `${t("Paused and background proposals")} · ${formatNumber(background.length)}`);
  const cards = element("div", "maintenance-relation-review-cards");
  // Keep this secondary list compact; each proposal is independently inspectable.
  for (const review of background) {
    const detail = element("details", "maintenance-review-topic-group");
    detail.append(element("summary", "", `${maintenanceReviewQueueLabel(review)} · ${maintenanceReviewSummary(review)}`));
    detail.addEventListener("toggle", () => {
      if (detail.open && detail.children.length === 1) detail.append(maintenanceReviewCard(review));
    });
    cards.append(detail);
  }
  automatic.replaceChildren(summary, cards);
  byId("maintenance-review-settled").replaceChildren(
    ...staged.map(({ review, decision }) => maintenanceReviewSettledRow(review, decision)),
  );
  const sessionActions = byId("maintenance-review-session-actions");
  sessionActions.hidden = stagedCount === 0;
  if (stagedCount) {
    const counts = reviewDecisionCounts(state.maintenance.reviewDecisions);
    byId("maintenance-review-session-summary").textContent = currentLanguage === "zh"
      ? `${formatNumber(counts.total)} 个决定尚未写入；完成前均可撤销。`
      : `${formatNumber(counts.total)} decisions are not written yet and remain reversible until completion.`;
    setSemanticButton(byId("maintenance-review-commit"), `${t("Finish review and apply")} (${formatNumber(counts.total)})`, "apply");
    byId("maintenance-review-commit").disabled = state.maintenance.reviewCommitBusy;
    byId("maintenance-review-undo-all").disabled = state.maintenance.reviewCommitBusy;
  }
}

function maintenanceReviewKindLabel(kind) {
  return {
    pack: "Pack",
    summary: "Summary",
    relation: "Relations",
    topic: "Extract Topic Page",
    archive: "Archive",
    reconciliation: "Feedback reconciliation",
  }[kind] || kind;
}

function maintenanceReviewQueueLabel(review) {
  return t({
    human: "Human decisions",
    automatic: "Awaiting upgraded review or application",
    waiting_accumulation: "Approved; waiting for accumulation",
    waiting_budget: "Waiting for review budget",
    paused: "Automatic processing paused",
    stale: "Obsolete evidence; awaiting cleanup",
  }[review.queue?.state] || "Human decisions");
}

function maintenanceReviewContent(review) {
  const payload = review.payload || {};
  const candidate = payload.candidate || {};
  const body = element("div", `maintenance-review-content maintenance-review-${payload.kind || "unknown"}`);
  if (payload.kind === "relation") {
    const pages = element("div", "maintenance-relation-review-pages");
    (candidate.pages || []).forEach((page, index) => {
      const pageCard = element("button", "maintenance-relation-review-page");
      pageCard.type = "button";
      pageCard.append(
        element("span", "mono muted", page.pageId),
        element("span", "maintenance-relation-review-preview", compactRelationReviewPreview(page.preview)),
        element("span", "mono muted", page.revisionId),
      );
      pageCard.addEventListener("click", () => pageInspector.compareRelation({
        pages: candidate.pages,
        relationReason: candidate.relationReason,
        reviewReason: review.reason,
      }).catch(() => {}));
      pages.append(pageCard);
      if (index === 0) pages.append(element("span", "maintenance-relation-review-link", "↔"));
    });
    if (candidate.relationReason) body.append(element("p", "maintenance-review-evidence", candidate.relationReason));
    body.append(pages);
  } else if (payload.kind === "topic") {
    const topicOperation = candidate.refreshTarget
      ? `${t("Refresh existing Topic Page")} · ${candidate.refreshTarget.title}`
      : t("Create new Topic Page");
    body.append(
      element("span", "status-pill", topicOperation),
      element("strong", "maintenance-review-title", candidate.title),
      element("p", "maintenance-review-preview", candidate.content),
      element("span", "muted", `${formatNumber(candidate.pages?.length || 0)} ${t("Source Pages")}`),
    );
  } else if (payload.kind === "summary") {
    body.append(
      element("span", "mono muted", candidate.pageId),
      element("p", "maintenance-review-preview", candidate.content),
    );
  } else if (payload.kind === "pack") {
    body.append(element("span", "muted", `${formatNumber(candidate.inputPageCount || candidate.pages?.length || 0)} ${t("Pages")} · ${formatNumber(candidate.contentChars || 0)} chars`));
    const pages = element("div", "maintenance-review-source-list");
    (candidate.pages || []).slice(0, 4).forEach((page) => pages.append(
      element("p", "maintenance-review-source", compactRelationReviewPreview(page.preview)),
    ));
    body.append(pages);
  } else if (payload.kind === "archive") {
    body.append(
      element("span", "mono muted", candidate.pageId),
      element("p", "maintenance-review-preview", candidate.preview),
      element("p", "maintenance-review-evidence", candidate.reason),
    );
    const signals = element("div", "maintenance-review-signals");
    (candidate.candidateSignals || []).forEach((signal) => signals.append(element("span", "status-pill", signal)));
    body.append(signals);
  } else if (payload.kind === "reconciliation") {
    const view = reconciliationView(candidate);
    const disposition = {
      no_source_change: "Keep original content",
      qualified: "Qualify the claim",
      disputed: "Mark as disputed",
      superseded: "Replace with new content",
      retracted: "Retract the old claim",
    }[candidate.disposition] || candidate.disposition;
    const decision = element("div", `maintenance-reconciliation-decision disposition-${candidate.disposition || "unknown"}`);
    decision.append(
      element("span", "muted", t("Proposed disposition")),
      element("strong", "", candidate.suggestedConsolidation
        ? (currentLanguage === "zh" ? "建议融合／拆分页面" : "Propose merged / split Pages")
        : t(disposition)),
    );
    body.append(decision, element("p", "muted", t("Pending approval; original content is unchanged")));
    if (candidate.feedback) {
      const feedback = element("section", "maintenance-reconciliation-panel");
      feedback.append(element("span", "maintenance-reconciliation-label", t("Explicit feedback")),
        element("p", "maintenance-review-preview", candidate.feedback.content || candidate.feedback.summary || "—"));
      body.append(feedback);
    }
    const comparison = element("div", "maintenance-reconciliation-comparison");
    for (const {label, page} of view.panels) {
      const panel = element("section", "maintenance-reconciliation-panel");
      panel.append(element("span", "maintenance-reconciliation-label", t(label)),
        element("p", "maintenance-review-preview", page.content || page.summary || "—"),
        element("span", "mono muted", `${page.namespace || ""} · ${page.revisionId || ""}`));
      comparison.append(panel);
    }
    body.append(comparison);
    if (candidate.suggestedConsolidation?.outputs?.length) {
      const suggestion = element("div", "maintenance-consolidation-suggestion");
      suggestion.append(element("strong", "", currentLanguage === "zh" ? "新页草稿" : "Suggested new Pages"));
      candidate.suggestedConsolidation.outputs.forEach((output) => suggestion.append(
        element("p", "maintenance-review-evidence", `${output.title} · ${output.content.slice(0, 180)}${output.content.length > 180 ? "…" : ""}`),
      ));
      body.append(suggestion);
    }
    if (candidate.disposition !== "qualified") body.append(element("p", "maintenance-review-evidence", candidate.rationale));
    if (view.crossScope) body.append(element("p", "notice warning", t("Cross-scope decision: approval changes the target's validity but does not grant access to the replacement. The decision rationale is stored in the target Scope.")));
    if (view.replacementUnavailable) body.append(element("p", "notice warning", t("Replacement preview unavailable; re-analyze before applying")));
    if (candidate.scope && candidate.disposition !== "qualified") body.append(element("span", "status-pill", candidate.scope));
    if (candidate.replacement?.revisionId) {
      body.append(element("p", "maintenance-review-evidence", `${t("Replacement Revision")} · ${candidate.replacement.revisionId}`));
    }
  }
  return body;
}

function reviewDecisionLabel(decision) {
  return t({
    accept: "Accepted for this review",
    reject: "Rejected for this review",
    defer: "Deferred for now",
    suppress: "Will be suppressed",
  }[decision] || decision);
}

function maintenanceReviewSummary(review) {
  const candidate = review.payload?.candidate || {};
  if (review.payload?.kind === "reconciliation") {
    return `${candidate.target?.pageId || review.candidateId} · ${candidate.disposition || ""}`;
  }
  if (candidate.title) return candidate.title;
  if (candidate.pageId) return candidate.pageId;
  if (review.payload?.kind === "relation" && candidate.pages?.length) {
    return candidate.pages.map((page) => compactRelationReviewPreview(page.preview).slice(0, 55)).join(" ↔ ");
  }
  if (candidate.pages?.length) {
    return candidate.pages.map((page) => page.pageId).join(" ↔ ");
  }
  return review.candidateId;
}

function maintenanceReviewSettledRow(review, staged) {
  const row = element("article", `maintenance-review-settled-row tone-${staged.decision}`);
  const stateNode = element("span", "maintenance-review-settled-state");
  stateNode.append(
    icon(staged.decision === REVIEW_DECISION.ACCEPT ? "accept"
      : staged.decision === REVIEW_DECISION.DEFER ? "defer"
        : staged.decision === REVIEW_DECISION.SUPPRESS ? "suppress"
          : "reject"),
    element("strong", "", reviewDecisionLabel(staged.decision)),
  );
  const summary = element("span", "maintenance-review-settled-summary", maintenanceReviewSummary(review));
  summary.title = summary.textContent;
  const pending = element("span", "maintenance-review-settled-pending", staged.error || t("Pending commit"));
  if (staged.error) pending.classList.add("has-error");
  const undo = element("button", "compact-button compact-icon-button maintenance-review-undo");
  undo.type = "button";
  setSemanticButton(undo, t("Undo"), "undo", { iconOnly: true });
  undo.disabled = state.maintenance.reviewCommitBusy;
  undo.addEventListener("click", () => undoMaintenanceReview(review.candidateId));
  row.append(
    maintenanceKindBadge(review.payload?.kind, review.payload?.kind === "reconciliation"
      ? t(reconciliationView(review.payload.candidate).title)
      : t(maintenanceReviewKindLabel(review.payload?.kind))),
    stateNode,
    summary,
    pending,
    undo,
  );
  if (staged.decision === REVIEW_DECISION.ACCEPT && staged.kind === "reconciliation" && staged.qualificationScope) {
    const qualification = element("div", "maintenance-review-settled-qualification");
    qualification.append(
      element("strong", "", `${t("Applicability boundary")}：`),
      element("span", "", staged.qualificationScope),
      element("p", "", `${t("Review rationale")}：${staged.qualificationRationale}`),
    );
    row.append(qualification);
  }
  return row;
}

function reviewDecisionButton(review, decision, label, iconNode, tone = "", { iconOnly = true, details = null } = {}) {
  const button = element("button", `compact-button maintenance-review-decision${iconOnly ? " compact-icon-button" : ""}${tone ? ` tone-${tone}` : ""}`);
  button.type = "button";
  button.disabled = state.maintenance.reviewCommitBusy;
  button.append(iconNode);
  if (iconOnly) {
    button.title = label;
    button.setAttribute("aria-label", label);
  } else {
    button.append(element("span", "", label));
  }
  button.addEventListener("click", () => {
    const decisionDetails = details ? details() : {};
    if (decisionDetails !== null) stageMaintenanceReview(review, decision, decisionDetails);
  });
  return button;
}

function qualificationReviewEditor(review) {
  const candidate = review.payload.candidate;
  const saved = state.maintenance.qualificationDrafts.get(review.candidateId);
  const draft = saved?.proposedAt === review.proposedAt
    ? saved
    : { proposedAt: review.proposedAt, scope: candidate.scope || "", rationale: candidate.rationale || "" };
  const section = element("section", "maintenance-qualification-editor");
  section.append(element("p", "muted", t("State the specific limit before accepting this qualification.")));
  const fields = [];
  for (const [key, label, limit, rows] of [
    ["scope", "Applicability boundary", 1000, 2],
    ["rationale", "Review rationale", 2000, 3],
  ]) {
    const wrapper = element("label", "maintenance-qualification-field");
    const input = element("textarea");
    input.value = draft[key];
    input.required = true;
    input.maxLength = limit;
    input.rows = rows;
    input.addEventListener("input", () => {
      draft[key] = input.value;
      input.setCustomValidity("");
      state.maintenance.qualificationDrafts.set(review.candidateId, draft);
    });
    wrapper.append(element("span", "", t(label)), input);
    section.append(wrapper);
    fields.push(input);
  }
  return {
    node: section,
    details: () => {
      for (const field of fields) {
        field.setCustomValidity(field.value.trim() ? "" : t("Please complete this field."));
        if (!field.reportValidity()) return null;
      }
      return { qualificationScope: fields[0].value.trim(), qualificationRationale: fields[1].value.trim() };
    },
  };
}

function consolidationReviewEditor(review) {
  const zh = currentLanguage === "zh";
  const candidate = review.payload.candidate;
  const sources = [candidate.target, ...(candidate.evidence || [])]
    .filter((page, index, pages) => page?.pageId && pages.findIndex((item) => item?.pageId === page.pageId) === index);
  const sameScope = sources.length > 0 && sources.every((page) => page.namespace === sources[0].namespace);
  const saved = state.maintenance.consolidationDrafts.get(review.candidateId);
  const suggestion = candidate.suggestedConsolidation;
  const draft = saved?.proposedAt === review.proposedAt ? saved : {
    proposedAt: review.proposedAt,
    outputs: suggestion?.outputs?.map((output) => ({
      title: output.title || "", content: output.content || "",
      sourceIndexes: [...(output.sourceIndexes || [])],
    })) || [{ title: "", content: "", sourceIndexes: sources.map((_, index) => index) }],
    coverage: sources.map((_, sourceIndex) => ({
      complete: false,
      explanation: suggestion?.coverage?.find((item) => item.sourceIndex === sourceIndex)?.explanation || "",
    })),
    submitted: false,
    failed: false,
    uncertain: false,
    busy: false,
    error: "",
  };
  state.maintenance.consolidationDrafts.set(review.candidateId, draft);
  const details = element("details", "maintenance-consolidation-editor");
  const summary = element("summary", "", zh ? "改为融合／拆分页面" : "Create merged / split Pages");
  details.append(summary);
  if (!sameScope) {
    details.append(element("p", "notice warning", zh
      ? "来源跨越不同范围，当前不能将它们作为一组退出召回。请分别处理各范围。"
      : "Sources span different Scopes. Consolidate them separately before changing recall."));
    return details;
  }
  const body = element("div", "maintenance-consolidation-body");
  details.append(body);

  function rerender() {
    body.replaceChildren();
    body.append(element("p", "muted", zh
      ? "每个新页面写完整的同一话题；混合话题可拆成多个页面。只有确认该来源的事实、时间、转折和限定均已覆盖，才勾选退出默认召回；发布前至少确认一个来源完整覆盖。「此页取自」仅表示使用了哪些材料。原修订仍可按 ID 读取。"
      : "Write a complete Page for each subject. Split mixed subjects into several Pages. Remove a source from default recall only after its claims, timing, changes, and limits are fully covered. Confirm full coverage for at least one source before publishing. “Sources for this Page” only identifies the materials used. Its exact Revision remains readable."));
    const coverageChecks = [];
    const sourceList = element("div", "maintenance-consolidation-sources");
    sources.forEach((source, index) => {
      const section = element("section", "maintenance-consolidation-source");
      section.append(
        element("strong", "", `${zh ? "来源" : "Source"} ${index + 1} · ${source.namespace}`),
        element("span", "mono muted", `${source.pageId} · ${source.revisionId}`),
        element("p", "maintenance-review-preview", `${(source.content || source.summary || "—").slice(0, 180)}${(source.content || source.summary || "").length > 180 ? "…" : ""}`),
      );
      const explanation = element("textarea", "");
      explanation.value = draft.coverage[index].explanation;
      explanation.disabled = draft.submitted;
      explanation.rows = 2;
      explanation.maxLength = 2000;
      explanation.placeholder = zh ? "说明保留了哪些事实、时间、限定；未覆盖的部分是什么" : "Explain retained claims, timing, limits, and any uncovered part";
      explanation.addEventListener("input", () => { draft.coverage[index].explanation = explanation.value; });
      const field = element("label", "maintenance-consolidation-field");
      field.append(element("span", "", zh ? "覆盖说明" : "Coverage explanation"), explanation);
      const retirement = element("label", "maintenance-consolidation-check");
      const checkbox = element("input", ""); checkbox.type = "checkbox";
      checkbox.checked = draft.coverage[index].complete;
      coverageChecks.push(checkbox);
      checkbox.disabled = draft.submitted;
      checkbox.addEventListener("change", () => { draft.coverage[index].complete = checkbox.checked; });
      retirement.append(checkbox, element("span", "", zh ? "已完整覆盖，旧页仅作来源，不参与默认召回" : "Fully covered; retain old Page as provenance only"));
      section.append(field, retirement);
      sourceList.append(section);
    });
    body.append(sourceList);

    const outputList = element("div", "maintenance-consolidation-outputs");
    draft.outputs.forEach((output, outputIndex) => {
      const section = element("section", "maintenance-consolidation-output");
      const heading = element("div", "maintenance-consolidation-output-heading");
      heading.append(element("strong", "", `${zh ? "新页面" : "New Page"} ${outputIndex + 1}`));
      if (draft.outputs.length > 1) {
        const remove = element("button", "compact-button secondary-button", zh ? "移除" : "Remove");
        remove.type = "button";
        remove.disabled = draft.submitted;
        remove.addEventListener("click", () => { draft.outputs.splice(outputIndex, 1); rerender(); });
        heading.append(remove);
      }
      section.append(heading);
      for (const [key, label, rows] of [["title", zh ? "标题" : "Title", 1], ["content", zh ? "完整内容" : "Complete content", 7]]) {
        const field = element("label", "maintenance-consolidation-field");
        const input = key === "title" ? element("input", "") : element("textarea", "");
        input.value = output[key];
        input.disabled = draft.submitted;
        input.maxLength = key === "title" ? 160 : 64000;
        if (key === "content") input.rows = rows;
        input.addEventListener("input", () => { output[key] = input.value; });
        field.append(element("span", "", label), input);
        section.append(field);
      }
      const membership = element("div", "maintenance-consolidation-membership");
      membership.append(element("span", "muted", zh ? "此页取自" : "Sources for this Page"));
      sources.forEach((_, sourceIndex) => {
        const label = element("label", "maintenance-consolidation-check");
        const checkbox = element("input", ""); checkbox.type = "checkbox";
        checkbox.checked = output.sourceIndexes.includes(sourceIndex);
        checkbox.disabled = draft.submitted;
        checkbox.addEventListener("change", () => {
          output.sourceIndexes = checkbox.checked
            ? [...output.sourceIndexes, sourceIndex].sort((a, b) => a - b)
            : output.sourceIndexes.filter((index) => index !== sourceIndex);
        });
        label.append(checkbox, element("span", "", `${zh ? "来源" : "Source"} ${sourceIndex + 1}`));
        membership.append(label);
      });
      section.append(membership);
      outputList.append(section);
    });
    body.append(outputList);
    const controls = element("div", "maintenance-consolidation-controls");
    const add = element("button", "compact-button secondary-button", zh ? "添加拆分页面" : "Add split Page");
    add.type = "button";
    add.disabled = draft.outputs.length >= 8 || draft.busy || draft.submitted;
    add.addEventListener("click", () => {
      draft.outputs.push({ title: "", content: "", sourceIndexes: [] });
      rerender();
    });
    const publish = element("button", "compact-button primary-button", draft.failed
      ? (zh ? "重试同一方案" : "Retry same plan")
      : (zh ? "发布融合页面" : "Publish consolidated Pages"));
    publish.type = "button";
    publish.disabled = draft.busy || (draft.submitted && !draft.failed);
    publish.addEventListener("click", async () => {
      if (draft.busy || (draft.submitted && !draft.failed)) return;
      const outputs = draft.outputs.map((output) => ({
        title: output.title.trim(), content: output.content.trim(), sourceIndexes: [...output.sourceIndexes],
      }));
      const coverage = draft.coverage.map((decision, sourceIndex) => ({
        sourceIndex,
        outputIndexes: outputs.flatMap((output, index) => output.sourceIndexes.includes(sourceIndex) ? [index] : []),
        explanation: decision.explanation.trim(),
        complete: decision.complete,
      }));
      if (outputs.some((output) => !output.title || !output.content || !output.sourceIndexes.length)
          || coverage.some((decision) => !decision.explanation || !decision.outputIndexes.length)) {
        draft.error = zh ? "填写每个新页的标题、完整内容、来源，以及每个旧页的覆盖说明。" : "Complete each new Page and every source coverage explanation.";
        error.textContent = draft.error;
        return;
      }
      if (!coverage.some((decision) => decision.complete)) {
        draft.error = zh ? "请先核对来源，并至少勾选一项「已完整覆盖」。下方「此页取自」不代表完整覆盖。"
          : "Confirm full coverage for at least one source. “Sources for this Page” does not confirm coverage.";
        error.textContent = draft.error;
        coverageChecks[0]?.focus();
        return;
      }
      draft.busy = true; draft.submitted = true; draft.failed = false; draft.error = "";
      for (const control of body.querySelectorAll("input, textarea, button")) control.disabled = true;
      error.textContent = "";
      try {
        const result = await maintenanceMutation("/api/maintenance/consolidations", {
          reviewCandidateId: review.candidateId,
          namespace: sources[0].namespace,
          sourcePages: sources.map((source) => ({ pageId: source.pageId, revisionId: source.revisionId })),
          outputs, coverage,
        });
        state.maintenance.consolidationDrafts.delete(review.candidateId);
        try { await Promise.all([loadRelationReviews(), loadOverview()]); }
        catch (refreshFailure) { showError(refreshFailure); }
        if (result.outputs?.[0]?.pageId) pageInspector.open(result.outputs[0].pageId);
      } catch (failure) {
        draft.error = failure.message || String(failure);
        if (failure.mutationOutcome === "not_applied" && !draft.uncertain) {
          draft.submitted = false;
          draft.failed = false;
          draft.error = (zh ? "方案未发布，可修改后重新提交。" : "Nothing was published; edit and submit again. ") + draft.error;
        } else {
          // A later rejected retry cannot prove an earlier lost write failed.
          // Keep the exact plan frozen until its outcome is recovered.
          draft.uncertain = true;
          draft.failed = true;
          draft.error = (zh ? "发布结果尚未确认，请重试同一方案。" : "Publication outcome is unconfirmed; retry the same plan. ") + draft.error;
        }
      } finally {
        draft.busy = false;
        if (state.maintenance.consolidationDrafts.get(review.candidateId) === draft) rerender();
      }
    });
    controls.append(add, publish);
    const error = element("p", "notice warning", draft.error);
    body.append(controls, error);
  }
  rerender();
  return details;
}

function maintenanceReviewCard(review) {
  const payload = review.payload || {};
  const candidate = payload.candidate || {};
  const card = element("article", "maintenance-relation-review-card maintenance-review-card");
  const heading = element("div", "maintenance-relation-review-card-heading");
  const metadata = element("div", "maintenance-review-metadata");
  metadata.append(
    payload.kind === "reconciliation" ? element("span", "status-pill", t(reconciliationView(candidate).title)) : maintenanceKindBadge(payload.kind),
    element("span", "muted", review.origin === "automatic" ? t("Automatic maintenance") : t("Manual maintenance")),
    element("span", "muted", formatTime(review.proposedAt)),
  );
  const model = element("span", `status-pill ${review.escalated ? "status-warning" : ""}`, review.escalated
    ? `${t("Escalated model")} · ${formatNumber(review.modelAttempts)}`
    : `${t("Baseline model")} · ${formatNumber(review.modelAttempts)}`);
  heading.append(metadata, model);
  const legacyRelationReason = "The selected Pages are not a continuous Pack boundary with a shared protected identifier.";
  const reviewReason = payload.kind === "relation" && review.reason === legacyRelationReason
    ? "The model suggested a navigation link between these Pages. Review it when useful; a fused or split Page may be a better choice."
    : review.reason;
  const reason = element("p", "maintenance-relation-review-reason muted", t(reviewReason));
  const actions = element("div", "maintenance-relation-review-actions");
  const qualification = payload.kind === "reconciliation" && candidate.disposition === "qualified"
    ? qualificationReviewEditor(review)
    : null;
  if (payload.kind === "relation") {
    actions.append(relationComparisonButton({
      pages: candidate.pages,
      relationReason: candidate.relationReason,
      reviewReason: review.reason,
    }, "compact-button compact-icon-button", {
      iconOnly: true,
      onAccept: () => stageMaintenanceReview(review, REVIEW_DECISION.ACCEPT),
      onReject: () => stageMaintenanceReview(review, REVIEW_DECISION.REJECT),
      onSkip: () => stageMaintenanceReview(review, REVIEW_DECISION.DEFER),
    }));
  } else if (payload.kind === "topic") {
    actions.append(topicExtractionReviewButton(candidate, "compact-button secondary-button"));
  }
  const accept = reviewDecisionButton(
    review,
    REVIEW_DECISION.ACCEPT,
    t(payload.kind === "archive" ? "Archive" : qualification ? "Accept with this boundary" : payload.kind === "reconciliation" ? "Accept proposed decision" : "Accept"),
    icon(payload.kind === "archive" ? "archive" : "accept"),
    payload.kind === "archive" ? "archive" : "accept",
    { iconOnly: payload.kind !== "reconciliation", details: qualification?.details },
  );
  const reject = reviewDecisionButton(review, REVIEW_DECISION.REJECT, t(payload.kind === "reconciliation" ? "Reject this proposal" : "Reject"), icon("reject"), "reject", { iconOnly: payload.kind !== "reconciliation" });
  if (payload.kind === "reconciliation" && reconciliationView(candidate).replacementUnavailable) accept.disabled = true;
  if (candidate.suggestedConsolidation) accept.disabled = true;
  const defer = reviewDecisionButton(review, REVIEW_DECISION.DEFER, t("Skip for now"), icon("defer"), "defer", { iconOnly: payload.kind !== "reconciliation" });
  if (!candidate.suggestedConsolidation) actions.append(accept);
  actions.append(reject, defer);
  if (payload.kind === "relation") {
    const suppress = reviewDecisionButton(
      review,
      REVIEW_DECISION.SUPPRESS,
      t("Do not suggest this relation again"),
      icon("suppress"),
      "suppress",
      { iconOnly: false },
    );
    actions.append(suppress);
  }
  card.append(heading, reason);
  if (payload.kind === "relation") {
    card.append(element("p", "maintenance-review-evidence", currentLanguage === "zh"
      ? "批准后只新增页面间的导航关系，不改变两页内容或有效性。"
      : "Approval adds a navigation relation; neither Page's content or validity changes."));
  } else if (payload.kind === "topic") {
    card.append(element("p", "maintenance-review-evidence", currentLanguage === "zh"
      ? `批准后${candidate.refreshTarget ? "刷新" : "创建"} Topic；来源页仍有效，首轮检索由 Topic 引导。`
      : `Approval ${candidate.refreshTarget ? "refreshes" : "creates"} a Topic; source Pages remain in default retrieval.`));
  } else if (payload.kind === "reconciliation") {
    const zh = currentLanguage === "zh";
    const effect = candidate.suggestedConsolidation
      ? (zh ? "发布融合页面后，只有逐项确认完整覆盖的来源才退出默认召回。" : "Publishing a consolidation retires only sources individually confirmed fully covered.")
      : candidate.disposition === "superseded"
        ? (zh ? "批准后原页退出默认召回；后续页面作为替代，历史仍保留。" : "Approval removes the earlier Page from default retrieval and retains its history.")
        : (zh ? "批准后会追加原页的有效性判定；页面正文不变。" : "Approval appends a validity assessment to the earlier Page; its content remains unchanged.");
    card.append(element("p", "maintenance-review-evidence", effect));
  }
  if (review.queue) {
    const a = review.queue.accumulation;
    const detail = a ? (currentLanguage === "zh"
      ? `${a.sourcePages} 页来源、${formatNumber(a.sourceChars)} 字符；自动凝聚门槛为 ${a.minimumPages} 页或 ${formatNumber(a.minimumChars)} 字符。继续等待资料积累。`
      : `${a.sourcePages} source Pages / ${formatNumber(a.sourceChars)} characters; automatic synthesis requires ${a.minimumPages} Pages or ${formatNumber(a.minimumChars)} characters. No human approval is needed to reach this threshold.`)
      : t(review.queue.reason);
    card.append(element("p", "maintenance-review-evidence", `${maintenanceReviewQueueLabel(review)} · ${detail}`));
  }
  if (candidate.verification) {
    const verification = candidate.verification;
    const evidence = element("div", "maintenance-review-evidence");
    [
      [currentLanguage === "zh" ? "新增信息／检索价值" : "New information / retrieval value", verification.addedInformation],
      [currentLanguage === "zh" ? "保留的边界" : "Preserved boundaries", verification.preservedBoundaries],
      [currentLanguage === "zh" ? "需要判断" : "Needs judgment", (verification.concerns || []).join(" · ")],
    ].forEach(([label, value]) => { if (value) evidence.append(element("p", "", `${label}：${value}`)); });
    if (verification.reviewState || verification.reviewSteps?.length) evidence.append(technicalDetails(element, t("Review execution details"), [
      [t("Status"), verification.reviewState],
      ...(verification.reviewSteps || []).map(step => [`${step.tier} / ${step.stage}`, `${step.state} · ${step.actualTokens ?? "usage unknown"} tokens · ${step.reason || ""}${step.requestId ? ` (${step.requestId})` : ""}`]),
    ]));
    card.append(evidence);
  }
  card.append(maintenanceReviewContent(review));
  if (qualification) card.append(qualification.node);
  if (payload.kind === "reconciliation") card.append(consolidationReviewEditor(review));
  if (payload.kind === "topic") {
    const label = element("label", "muted", currentLanguage === "zh" ? "拒绝原因（可选） " : "Rejection reason (optional) ");
    const select = element("select", "");
    [["", "未指定", "Not specified"], ["duplicate", "同题重复", "Duplicate subject"], ["no_increment", "没有新增信息", "No new information"], ["attribution_or_time", "归属、时效或事实不准确", "Attribution, time or factual drift"], ["lost_boundaries", "丢失原有信息或限定", "Lost information or qualifications"], ["uncertain", "证据不足", "Insufficient evidence"]].forEach(([value, zh, en]) => {
      const option = element("option", "", currentLanguage === "zh" ? zh : en); option.value = value; select.append(option);
    });
    select.value = review.decisionNote || "";
    select.addEventListener("change", () => { review.decisionNote = select.value; });
    label.append(select); card.append(label);
  }
  card.append(actions);
  return card;
}

async function loadRelationReviews({ onlyIfChanged = false } = {}) {
  if (!maintenanceAvailable()) {
    state.maintenance.relationReviews = [];
    renderRelationReviews();
    return;
  }
  const response = await api("/api/maintenance/reviews");
  const reviews = response.reviews || [];
  if (onlyIfChanged) {
    const signature = (items) => items.map((item) => [item.candidateId, item.updatedAt, item.queue?.state].join("|")).join("\n");
    if (signature(reviews) === signature(state.maintenance.relationReviews)) return;
  }
  state.maintenance.relationReviews = reviews;
  for (const [candidateId, draft] of state.maintenance.qualificationDrafts) {
    if (!state.maintenance.relationReviews.some((review) => review.candidateId === candidateId && review.proposedAt === draft.proposedAt)) {
      state.maintenance.qualificationDrafts.delete(candidateId);
    }
  }
  for (const [candidateId, draft] of state.maintenance.consolidationDrafts) {
    if (!state.maintenance.relationReviews.some((review) => review.candidateId === candidateId && review.proposedAt === draft.proposedAt)) {
      state.maintenance.consolidationDrafts.delete(candidateId);
    }
  }
  renderRelationReviews();
  renderAutomationStatus();
}

function persistMaintenanceReviewSession() {
  writeSessionValue(
    REVIEW_SESSION_STORAGE_KEY,
    serializeReviewDecisions(state.maintenance.reviewDecisions),
  );
}

function stageMaintenanceReview(review, decision, details = {}) {
  if (state.maintenance.reviewCommitBusy) return;
  const staged = stageReviewDecision(state.maintenance.reviewDecisions, review, decision, new Date().toISOString(), details);
  if (decision === REVIEW_DECISION.REJECT && review.decisionNote) staged.reason = review.decisionNote;
  persistMaintenanceReviewSession();
  renderRelationReviews();
}

function undoMaintenanceReview(candidateId) {
  if (state.maintenance.reviewCommitBusy) return;
  const staged = state.maintenance.reviewDecisions.get(candidateId);
  const review = state.maintenance.relationReviews.find((item) => item.candidateId === candidateId);
  if (staged?.qualificationScope && review) {
    state.maintenance.qualificationDrafts.set(candidateId, {
      proposedAt: review.proposedAt,
      scope: staged.qualificationScope,
      rationale: staged.qualificationRationale,
    });
  }
  undoReviewDecision(state.maintenance.reviewDecisions, candidateId);
  persistMaintenanceReviewSession();
  renderRelationReviews();
}

function undoAllMaintenanceReviews() {
  if (state.maintenance.reviewCommitBusy) return;
  for (const candidateId of state.maintenance.reviewDecisions.keys()) {
    const staged = state.maintenance.reviewDecisions.get(candidateId);
    const review = state.maintenance.relationReviews.find((item) => item.candidateId === candidateId);
    if (staged?.qualificationScope && review) {
      state.maintenance.qualificationDrafts.set(candidateId, {
        proposedAt: review.proposedAt,
        scope: staged.qualificationScope,
        rationale: staged.qualificationRationale,
      });
    }
  }
  state.maintenance.reviewDecisions.clear();
  persistMaintenanceReviewSession();
  renderRelationReviews();
}

async function commitMaintenanceReviewSession() {
  if (state.maintenance.reviewCommitBusy) return;
  const { staged } = partitionReviewSession(
    state.maintenance.relationReviews,
    state.maintenance.reviewDecisions,
  );
  if (!staged.length) return;
  const counts = reviewDecisionCounts(state.maintenance.reviewDecisions);
  const summary = currentLanguage === "zh"
    ? `接受 ${formatNumber(counts.accept)} · 拒绝 ${formatNumber(counts.reject)} · 延后 ${formatNumber(counts.defer)} · 不再建议 ${formatNumber(counts.suppress)}`
    : `${formatNumber(counts.accept)} accept · ${formatNumber(counts.reject)} reject · ${formatNumber(counts.defer)} defer · ${formatNumber(counts.suppress)} suppress`;
  const confirmed = await confirmAction({
    title: t("Finish this review session?"),
    description: `${t("The staged decisions below will now be applied. This is the point where they become persistent.")} ${summary}`,
    confirmLabel: t("Finish review and apply"),
  });
  if (!confirmed) return;

  state.maintenance.reviewCommitBusy = true;
  renderRelationReviews();
  const failures = [];
  for (const { review, decision } of staged) {
    state.maintenance.reviewBusy.add(review.candidateId);
    try {
      await maintenanceMutation(
        `/api/maintenance/reviews/${encodeURIComponent(review.candidateId)}/${decision.decision}`,
        reviewDecisionBody(review, decision),
      );
      state.maintenance.reviewDecisions.delete(review.candidateId);
      state.maintenance.qualificationDrafts.delete(review.candidateId);
      state.maintenance.relationReviews = state.maintenance.relationReviews
        .filter((item) => item.candidateId !== review.candidateId);
    } catch (error) {
      decision.error = error.message || String(error);
      failures.push(decision.error);
    } finally {
      state.maintenance.reviewBusy.delete(review.candidateId);
      persistMaintenanceReviewSession();
      renderRelationReviews();
    }
  }
  state.maintenance.reviewCommitBusy = false;
  try {
    await Promise.all([loadRelationReviews(), loadOverview()]);
    renderMaintenanceStatus(await api("/api/maintenance"));
    if (failures.length) showError(new Error(t("Some review decisions could not be applied and remain reversible.")));
  } finally {
    renderRelationReviews();
  }
}

function maintenanceAvailable() {
  return Boolean(state.maintenance.status?.available);
}

const MAINTENANCE_PHASES = {
  pack: { label: "Pack", scanKey: "packing", operation: "pack", next: "summary", order: 1 },
  summary: { label: "Summary", scanKey: "summary", operation: "summary", next: "relation", order: 2 },
  relation: { label: "Relations", scanKey: "relation", operation: "relation", next: "topic", order: 3 },
  topic: { label: "Extract Topic Page", scanKey: "topic", operation: "topic", next: null, order: 4 },
};

const MAINTENANCE_STAGES = {
  scan: { label: "Scan candidates", order: 1 },
  analyze: { label: "Analyze suggestions", order: 2 },
  review: { label: "Review and apply", order: 3 },
};

const MAINTENANCE_PASSES = {
  pack: { label: "Pack maintenance", phases: ["pack"], order: 1 },
  semantic: { label: "Semantic maintenance", phases: ["summary", "relation"], order: 2 },
  topic: { label: "Extract Topic Page", phases: ["topic"], order: 3 },
};

function maintenancePass() {
  return state.maintenance.pass;
}

function maintenancePassConfig(pass = maintenancePass()) {
  return MAINTENANCE_PASSES[pass];
}

function maintenancePassPhases(pass = maintenancePass()) {
  return maintenancePassConfig(pass).phases;
}

function maintenanceWorkflowStage() {
  return state.maintenance.workflowStage;
}

function maintenanceStageConfig(stage = maintenanceWorkflowStage()) {
  return MAINTENANCE_STAGES[stage];
}

function maintenancePhase() {
  return state.maintenance.phase;
}

function maintenancePhaseConfig(phase = maintenancePhase()) {
  return MAINTENANCE_PHASES[phase];
}

function maintenanceSessionActive() {
  return state.maintenance.session.state === "active";
}

function maintenanceSessionComplete() {
  return state.maintenance.session.state === "complete";
}

function maintenanceOutcome(phase = maintenancePhase()) {
  return state.maintenance.session.outcomes[phase];
}

function maintenanceScanForPhase(phase = maintenancePhase()) {
  const config = maintenancePhaseConfig(phase);
  return state.maintenance.scan?.[config.scanKey] || null;
}

function maintenanceWorkCount(phase = maintenancePhase()) {
  const scan = maintenanceScanForPhase(phase);
  if (!scan) return 0;
  if (phase === "summary") return scan.eligiblePages || 0;
  return scan.candidateGroupCount || 0;
}

function maintenancePassWorkCount(pass = maintenancePass()) {
  return maintenancePassPhases(pass)
    .reduce((total, phase) => total + maintenanceWorkCount(phase), 0);
}

function maintenanceWorkLabel(phase = maintenancePhase()) {
  return phase === "summary" ? t("Scanned eligible pages") : t("Scanned candidate groups");
}

function maintenanceEstimatedCalls(phase = maintenancePhase()) {
  return maintenanceScanForPhase(phase)?.estimatedModelCalls || 0;
}

function maintenanceCandidates() {
  const passPhases = new Set(maintenancePassPhases());
  return state.maintenance.pendingCandidates
    .filter((candidate) => passPhases.has(candidate.operation));
}

function candidateReviewState(candidate) {
  if (candidate.operation === "relation") return relationReviewState(candidate);
  return state.maintenance.candidateReviewStates.get(candidate.candidateId) || null;
}

function acceptMaintenanceCandidate(candidate) {
  if (candidate.operation === "relation") {
    acceptRelationCandidate(candidate);
    return;
  }
  state.maintenance.selected.add(candidate.candidateId);
  state.maintenance.candidateReviewStates.set(candidate.candidateId, "accepted");
  renderMaintenanceSession();
}

function skipMaintenanceCandidate(candidate) {
  if (candidate.operation === "relation") {
    skipRelationCandidate(candidate);
    return;
  }
  state.maintenance.selected.delete(candidate.candidateId);
  state.maintenance.candidateReviewStates.set(candidate.candidateId, "skipped");
  renderMaintenanceSession();
}

function undoMaintenanceCandidateDecision(candidate) {
  state.maintenance.selected.delete(candidate.candidateId);
  state.maintenance.candidateReviewStates.delete(candidate.candidateId);
  state.maintenance.relationReviewStates.delete(candidate.candidateId);
  state.maintenance.relationDraftStates.delete(candidate.candidateId);
  renderMaintenanceSession();
}

function maintenanceApplyStateNode(candidate) {
  const applyState = state.maintenance.applyStates.get(candidate.candidateId);
  if (!applyState) return null;
  const label = applyState.status === "running"
    ? (currentLanguage === "zh" ? "正在应用" : "Applying")
    : (currentLanguage === "zh" ? "应用失败，可重试" : "Apply failed; retry available");
  const node = element("span", `maintenance-apply-state ${applyState.status}`, label);
  if (applyState.message) node.title = applyState.message;
  return node;
}

function relationDraftState(candidate) {
  return state.maintenance.relationDraftStates.get(candidate.candidateId) || null;
}

function relationReviewState(candidate) {
  return state.maintenance.relationReviewStates.get(candidate.candidateId) || null;
}

function acceptRelationCandidate(candidate) {
  if (candidate.operation !== "relation" || relationDraftState(candidate) === "suppressed") return;
  stageRelationDecision(
    state.maintenance.selected,
    state.maintenance.relationReviewStates,
    candidate.candidateId,
    RELATION_DECISION.ACCEPT,
  );
  renderMaintenanceSession();
}

function rejectRelationCandidate(candidate) {
  if (candidate.operation !== "relation" || relationDraftState(candidate) === "suppressed") return;
  stageRelationDecision(
    state.maintenance.selected,
    state.maintenance.relationReviewStates,
    candidate.candidateId,
    RELATION_DECISION.REJECT,
  );
  renderMaintenanceSession();
}

function skipRelationCandidate(candidate) {
  if (candidate.operation !== "relation" || relationDraftState(candidate) === "suppressed") return;
  stageRelationDecision(
    state.maintenance.selected,
    state.maintenance.relationReviewStates,
    candidate.candidateId,
    RELATION_DECISION.SKIP,
  );
  renderMaintenanceSession();
}

function toggleRelationCandidateSuppression(candidate) {
  if (candidate.operation !== "relation") return;
  if (relationDraftState(candidate) === "suppressed") {
    state.maintenance.relationDraftStates.delete(candidate.candidateId);
  } else {
    state.maintenance.relationDraftStates.set(candidate.candidateId, "suppressed");
    state.maintenance.selected.delete(candidate.candidateId);
    state.maintenance.relationReviewStates.delete(candidate.candidateId);
  }
  renderMaintenanceSession();
}

function maintenanceApplySelection() {
  return partitionMaintenanceDecisions(
    maintenanceCandidates(),
    state.maintenance.selected,
    state.maintenance.relationReviewStates,
    state.maintenance.relationDraftStates,
  );
}

function maintenanceReviewedCandidates() {
  return maintenanceCandidates().filter((candidate) => (
    candidateReviewState(candidate) || relationDraftState(candidate) === "suppressed"
  ));
}

function maintenanceUnresolvedCandidates() {
  return maintenanceCandidates().filter((candidate) => (
    !candidateReviewState(candidate) && relationDraftState(candidate) !== "suppressed"
  ));
}

function maintenanceProposalKind(candidate) {
  if (candidate.operation === "summary") return t("Summary proposal");
  if (candidate.operation === "relation") return t("Relation proposal");
  if (candidate.operation === "topic") return t("Extract Topic Page");
  const mergesPacks = candidate.pages?.length === 2
    && candidate.pages.every((page) => page.mediaType === "application/vnd.pcp.packed-page+json");
  return t(mergesPacks ? "Merge Packs" : candidate.extendsExistingPack ? "Extend Pack" : "New Pack");
}

function maintenanceProposalSummary(candidate) {
  if (candidate.operation === "summary") return compactRelationReviewPreview(candidate.content, 180);
  if (candidate.operation === "relation") return compactRelationReviewPreview(candidate.relationReason, 180);
  if (candidate.operation === "topic") return compactRelationReviewPreview(candidate.title || candidate.content, 180);
  return `${formatNumber(candidate.inputPageCount)} ${t("Pages")} → ${formatNumber(candidate.resultingEntryCount)} ${t("entries")}`;
}

function maintenanceProposalSettledRow(candidate, decision) {
  const visualDecision = decision === "suppressed" ? "suppress" : decision === "skipped" ? "defer" : decision.replace(/ed$/, "");
  const row = element("article", `maintenance-review-settled-row tone-${visualDecision}`);
  const stateNode = element("span", "maintenance-review-settled-state");
  stateNode.append(
    icon(visualDecision === "accept" ? "accept"
      : visualDecision === "defer" ? "defer"
        : visualDecision === "suppress" ? "suppress"
          : "reject"),
    element("strong", "", decision === "accepted"
      ? t("Accepted")
      : decision === "rejected"
        ? t("Rejected for this review")
        : decision === "suppressed"
          ? t("Will not be suggested when applied")
          : t("Skipped for now")),
  );
  const summary = element("span", "maintenance-review-settled-summary", maintenanceProposalSummary(candidate));
  summary.title = summary.textContent;
  const applyState = state.maintenance.applyStates.get(candidate.candidateId);
  const pending = element(
    "span",
    `maintenance-review-settled-pending${applyState?.status === "failed" ? " has-error" : ""}`,
    applyState?.status === "running"
      ? (currentLanguage === "zh" ? "正在应用" : "Applying")
      : applyState?.status === "failed"
        ? (currentLanguage === "zh" ? "应用失败，可撤销或重试" : "Apply failed; undo or retry")
        : t("Pending commit"),
  );
  if (applyState?.message) pending.title = applyState.message;
  const undo = element("button", "compact-button compact-icon-button maintenance-review-undo");
  undo.type = "button";
  setSemanticButton(undo, t("Undo"), "undo", { iconOnly: true });
  undo.addEventListener("click", () => undoMaintenanceCandidateDecision(candidate));
  row.append(
    maintenanceKindBadge(candidate.operation, maintenanceProposalKind(candidate)),
    stateNode,
    summary,
    pending,
    undo,
  );
  return row;
}

function maintenanceProposalActions(candidate, { allowReject = false } = {}) {
  const actions = element("div", "maintenance-proposal-actions");
  const accept = element("button", "compact-button compact-icon-button maintenance-proposal-accept");
  accept.type = "button";
  setSemanticButton(accept, t("Accept"), "accept", { iconOnly: true });
  accept.addEventListener("click", () => acceptMaintenanceCandidate(candidate));
  actions.append(accept);
  if (allowReject) {
    const reject = element("button", "compact-button compact-icon-button maintenance-proposal-reject");
    reject.type = "button";
    setSemanticButton(reject, t("Reject"), "reject", { iconOnly: true });
    reject.addEventListener("click", () => rejectRelationCandidate(candidate));
    actions.append(reject);
  }
  const skip = element("button", "compact-button compact-icon-button maintenance-proposal-skip");
  skip.type = "button";
  setSemanticButton(skip, t("Skip for now"), "defer", { iconOnly: true });
  skip.addEventListener("click", () => skipMaintenanceCandidate(candidate));
  actions.append(skip);
  return actions;
}

function summaryProposalCard(candidate) {
  const reviewState = candidateReviewState(candidate);
  if (reviewState) return maintenanceProposalSettledRow(candidate, reviewState);
  const card = element("article", "maintenance-summary-card");
  const heading = element("div", "maintenance-summary-card-heading");
  const label = maintenanceProposalKindBadge("summary", t("Summary proposal"));
  const source = element("div", "maintenance-summary-source");
  source.append(
    element("strong", "", candidate.namespace),
    element("span", "mono muted", candidate.pageId),
  );
  const open = element("button", "compact-button compact-icon-button");
  open.type = "button";
  open.title = t("Open page");
  open.setAttribute("aria-label", t("Open page"));
  open.append(icon("open"));
  open.addEventListener("click", () => pageInspector.open(candidate.pageId));
  heading.append(label, source, open);
  const metadata = element("div", "maintenance-summary-metadata");
  metadata.textContent = `${t("Summary route")} · ${formatSize(candidate.contentChars)} ${t("Page")}`;
  const applyState = maintenanceApplyStateNode(candidate);
  if (applyState) metadata.append(" · ", applyState);
  card.append(heading, metadata, element("div", "maintenance-summary-content", candidate.content), maintenanceProposalActions(candidate));
  return card;
}

function relationProposalCard(candidate) {
  const draftState = relationDraftState(candidate);
  const reviewState = relationReviewState(candidate);
  if (draftState === "suppressed") return maintenanceProposalSettledRow(candidate, "suppressed");
  if (reviewState) return maintenanceProposalSettledRow(candidate, reviewState);
  const card = element("article", "maintenance-relation-proposal");
  const aside = element("div", "maintenance-relation-proposal-aside");
  aside.append(
    maintenanceProposalKindBadge("relation", t("Relation proposal")),
    element("strong", "", candidate.namespace),
    element("span", "muted", `${candidate.pages.length} ${t("Pages")}`),
  );
  const applyState = maintenanceApplyStateNode(candidate);
  if (applyState) aside.append(applyState);

  const body = element("div", "maintenance-relation-proposal-body");
  const pages = element("div", "maintenance-relation-proposal-pages");
  candidate.pages.forEach((page, index) => {
    const item = element("div", "maintenance-relation-proposal-page");
    const heading = element("div", "maintenance-relation-proposal-page-heading");
    heading.append(
      element("strong", "", `${t("Page")} ${index + 1}`),
      element("span", "mono muted", page.pageId),
    );
    item.append(heading, element("div", "maintenance-relation-proposal-preview", compactRelationReviewPreview(page.preview || t("No preview"), 300)));
    pages.append(item);
  });
  const rationale = element("div", "maintenance-relation-proposal-reason");
  rationale.append(
    element("span", "maintenance-relation-evidence-label", t("Relation evidence")),
    element("span", "", candidate.relationReason || t("No relation rationale was supplied.")),
  );
  const actions = element("div", "maintenance-relation-proposal-actions");
  const view = relationComparisonButton(candidate, "icon-button maintenance-relation-action-button maintenance-relation-view", {
    iconOnly: true,
    onAccept: () => acceptRelationCandidate(candidate),
    onReject: () => rejectRelationCandidate(candidate),
    onSkip: () => skipRelationCandidate(candidate),
  });
  view.title = t("View relation Pages");
  view.setAttribute("aria-label", view.title);
  view.replaceChildren(icon("compare"));
  const suppress = element("button", "maintenance-relation-no-suggest semantic-button");
  suppress.type = "button";
  suppress.append(icon("suppress"), element("span", "", t("Do not suggest this relation again")));
  suppress.addEventListener("click", () => toggleRelationCandidateSuppression(candidate));
  actions.append(suppress, view, maintenanceProposalActions(candidate, { allowReject: true }));
  body.append(pages, rationale, actions);
  card.append(aside, body);
  return card;
}

function genericProposalCard(candidate) {
  const reviewState = candidateReviewState(candidate);
  if (reviewState) return maintenanceProposalSettledRow(candidate, reviewState);
  const card = element("article", "maintenance-generic-card");
  const header = element("div", "maintenance-generic-card-heading");
  const title = element("div", "maintenance-generic-card-title");
  title.append(
    maintenanceProposalKindBadge(candidate.operation, maintenanceProposalKind(candidate)),
    element("strong", "", candidate.operation === "topic" ? candidate.title : candidate.namespace),
  );
  const meta = candidate.operation === "topic"
    ? `${candidate.pages.length} ${t("Pages")}`
    : `${t("Stream")} ${candidate.sourceSpan.start}–${candidate.sourceSpan.end} · ${formatSize(candidate.contentChars)}`;
  header.append(title, element("span", "muted", meta));
  const body = element("div", "maintenance-generic-card-body");
  if (candidate.operation === "topic") {
    const topicOperation = candidate.refreshTarget
      ? `${t("Refresh existing Topic Page")} · ${candidate.refreshTarget.title}`
      : t("Create new Topic Page");
    body.append(element("span", "status-pill", topicOperation));
    if (candidate.reason) {
      const rationale = element("div", "maintenance-relation-proposal-reason");
      rationale.append(
        element("span", "maintenance-relation-evidence-label", t(candidate.refreshTarget
          ? "Why this Topic Page is worth refreshing"
          : "Why this Topic Page is worth creating")),
        element("span", "", candidate.reason),
      );
      body.append(rationale);
    }
    body.append(element("div", "maintenance-generic-preview", compactRelationReviewPreview(candidate.content, 360)));
    body.append(topicExtractionReviewButton(candidate));
  } else {
    const pages = element("div", "maintenance-generic-pages");
    for (const page of candidate.pages) {
      const item = element("div", "maintenance-generic-page");
      item.append(
        element("span", "mono muted", `${page.sourceSpan.start}–${page.sourceSpan.end}`),
        element("span", "maintenance-preview", compactRelationReviewPreview(page.preview || page.pageId, 220)),
      );
      pages.append(item);
    }
    body.append(
      element("strong", "maintenance-generic-outcome", maintenanceProposalSummary(candidate)),
      pages,
    );
  }
  const applyState = maintenanceApplyStateNode(candidate);
  if (applyState) body.append(applyState);
  card.append(header, body, maintenanceProposalActions(candidate));
  return card;
}

function renderMaintenanceProposals(candidates) {
  const summaryCandidates = candidates.filter((candidate) => candidate.operation === "summary");
  const relationCandidates = candidates.filter((candidate) => candidate.operation === "relation");
  const genericCandidates = candidates.filter((candidate) => candidate.operation !== "summary" && candidate.operation !== "relation");
  const summaryCards = byId("maintenance-summary-cards");
  const relationCards = byId("maintenance-relation-cards");
  const genericCards = byId("maintenance-generic-cards");
  summaryCards.hidden = summaryCandidates.length === 0;
  relationCards.hidden = relationCandidates.length === 0;
  genericCards.hidden = genericCandidates.length === 0;
  if (summaryCandidates.length) summaryCards.replaceChildren(...summaryCandidates.map(summaryProposalCard));
  if (relationCandidates.length) relationCards.replaceChildren(...relationCandidates.map(relationProposalCard));
  if (genericCandidates.length) genericCards.replaceChildren(...genericCandidates.map(genericProposalCard));
}

function maintenanceActionIcon(action, activity) {
  if (activity?.kind === "scan") return "scan";
  if (activity?.kind === "analyze") return "analyze";
  if (activity?.kind === "optimize") return "apply";
  return ({ start: "run", scan: "scan", analyze: "analyze", apply: "apply", advance: "skip" })[action] || "run";
}

function updateMaintenanceButton(button, label, loading, activity, action) {
  const progress = loading && activity?.total > 0
    ? ` ${formatNumber(activity.current)} of ${formatNumber(activity.total)}`
    : "";
  const activeLabel = t({ scan: "Scanning", analyze: "Analyzing", optimize: "Optimizing" }[activity?.kind]) || label;
  setIconAction(
    button,
    loading ? `${activeLabel}${progress}` : label,
    maintenanceActionIcon(action, activity),
    { loading },
  );
}

function maintenanceStepStatus(phase) {
  const phaseConfig = maintenancePhaseConfig(phase);
  if (maintenanceSessionComplete()) return t("Completed");
  if (!maintenanceSessionActive()) return phase === "pack" ? t("Not started") : t("Waiting");
  const current = maintenancePhaseConfig();
  if (phaseConfig.order < current.order) return t("Completed");
  if (phaseConfig.order > current.order) return t("Waiting");
  if (state.maintenance.busy) return currentLanguage === "zh" ? "处理中" : "Working";
  const scan = maintenanceScanForPhase();
  if (!scan) return t("Waiting");
  const analysis = state.maintenance.analyses[phase];
  if (!analysis) return maintenanceWorkCount() ? t("Ready to analyze") : t("Ready to continue");
  if (maintenanceWorkflowStage() === "review" && maintenanceFailedBatches().length) return t("Analysis incomplete");
  const { candidates, rejections, suppressions } = maintenanceApplySelection();
  return candidates.length + rejections.length + suppressions.length ? t("Ready to apply") : t("Ready to continue");
}

function maintenancePhaseDescription() {
  const phase = maintenancePhase();
  const scan = maintenanceScanForPhase();
  const analysis = state.maintenance.analyses[phase];
  if (!scan) return currentLanguage === "zh"
    ? "正在等待扫描完整的可处理库存。"
    : "Waiting to scan the full eligible inventory.";
  if (!analysis && maintenanceWorkCount() === 0) {
    const next = maintenancePassConfig().order < Object.keys(MAINTENANCE_PASSES).length;
    return currentLanguage === "zh"
      ? (next
        ? "没有发现候选；无需调用模型，可直接继续下一维护段。"
        : "没有发现候选；无需调用模型，可直接完成维护。")
      : (next
        ? "No candidates found. No model call is needed; continue directly to the next pass."
        : "No candidates found. No model call is needed; complete maintenance directly.");
  }
  if (!analysis) return currentLanguage === "zh"
      ? `扫描已发现 ${formatNumber(maintenanceWorkCount())} 个结构候选。它们不是已建议的变更；点击分析后才会调用模型判断是否应合并、摘要、凝练新页或关联。`
      : `The scan found ${formatNumber(maintenanceWorkCount())} structural candidates. They are not recommendations yet: analysis calls a model to decide whether to pack, summarize, extract a Topic Page, or relate them.`;
  const failedBatches = maintenanceFailedBatches();
  if (failedBatches.length) return currentLanguage === "zh"
    ? `${formatNumber(failedBatches.length)} 个分析批次未完成。其他批次的提案仍然保留；可单独重试失败批次，或继续审阅已有结果。`
    : `${formatNumber(failedBatches.length)} analysis batch${failedBatches.length === 1 ? " is" : "es are"} incomplete. Proposals from other batches remain available; retry only the failed batches or continue reviewing the available results.`;
  if (maintenanceCandidates().length) return currentLanguage === "zh"
    ? "逐项接受、拒绝或跳过。决定会先在本次会话内暂存，应用前仍可撤销。"
    : "Accept, reject, or skip each proposal. Decisions are staged in this session and remain undoable until applying.";
  return t("Analysis completed. No changes are recommended for this stage. Continue when you are ready.");
}

function currentMaintenanceAction() {
  if (!maintenanceSessionActive()) return "start";
  const stage = maintenanceWorkflowStage();
  if (stage === "scan") return "scan";
  if (stage === "analyze") return "analyze";
  const { candidates, rejections, suppressions } = maintenanceApplySelection();
  return candidates.length + rejections.length + suppressions.length ? "apply" : "advance";
}

function maintenancePrimaryLabel(action = currentMaintenanceAction()) {
  if (action === "start") return t("Start maintenance");
  if (action === "scan") return t("Scan candidates");
  if (action === "analyze") return t("Analyze suggestions");
  if (action === "apply") {
    const { candidates, rejections, suppressions } = maintenanceApplySelection();
    const count = candidates.length + rejections.length + suppressions.length;
    return `${t("Apply decisions")} (${formatNumber(count)})`;
  }
  if (maintenancePass() === "pack") return t("Continue to semantic maintenance");
  if (maintenancePass() === "semantic") return t("Continue to Topic Page extraction");
  return t("Complete maintenance");
}

function phaseIssue(phase) {
  const analysisIssues = state.maintenance.analyses[phase]?.issues || [];
  // The phase outcome snapshots analysis issues for the report. Prefer the
  // live analysis list so the same worker failure is not shown twice.
  const issues = analysisIssues.length ? analysisIssues : (maintenanceOutcome(phase)?.issues || []);
  if (!issues.length) return null;
  return issues.map((issue) => {
    const message = issue.message || String(issue);
    if (!Number.isInteger(issue.batchIndex)) return message;
    const item = phase === "summary"
      ? (currentLanguage === "zh" ? "页面" : "Page")
      : (currentLanguage === "zh" ? "批次" : "Batch");
    return `${item} ${formatNumber(issue.batchIndex + 1)}: ${message}`;
  }).join("\n");
}

function renderMaintenanceSteps() {
  const activeStage = maintenanceWorkflowStage();
  for (const stage of Object.keys(MAINTENANCE_STAGES)) {
    const step = byId(`maintenance-step-${stage}`);
    const config = maintenanceStageConfig(stage);
    const activeConfig = maintenanceStageConfig();
    const running = maintenanceSessionActive() && stage === activeStage && state.maintenance.busy;
    step.classList.toggle("active", maintenanceSessionActive() && stage === activeStage);
    step.classList.toggle("running", running);
    step.classList.toggle("completed", maintenanceSessionComplete() || (maintenanceSessionActive() && config.order < activeConfig.order));
    const status = maintenanceSessionComplete() || config.order < activeConfig.order
      ? t("Completed")
      : stage === activeStage && state.maintenance.busy
        ? (currentLanguage === "zh" ? "处理中" : "Working")
        : stage === activeStage
          ? (stage === "review" ? t("Ready to apply") : t("Ready to continue"))
          : t("Waiting");
    byId(`maintenance-step-${stage}-status`).textContent = status;
  }
}

function renderMaintenancePasses() {
  const currentPass = maintenancePass();
  const currentConfig = maintenancePassConfig();
  const sessionComplete = maintenanceSessionComplete();
  const active = maintenanceSessionActive();

  byId("maintenance-flow-kicker").textContent = currentLanguage === "zh"
    ? "维护会话 · 三段流程"
    : "Maintenance session · three-stage flow";
  byId("maintenance-flow-title").textContent = currentLanguage === "zh"
    ? "先确定边界，再建立语义，最后凝练主题页"
    : "Set boundaries, establish semantics, then extract Topic Pages";
  byId("maintenance-flow-description").textContent = currentLanguage === "zh"
    ? "每一段都会在上一段应用或跳过后重新扫描；凝练新页因此使用已经确认的关系结构。"
    : "Each stage rescans after the prior stage is applied or skipped, so Topic Pages use the confirmed relation structure.";

  for (const [pass, config] of Object.entries(MAINTENANCE_PASSES)) {
    const item = byId(`maintenance-pass-${pass}`);
    const title = byId(`maintenance-pass-${pass}-title`);
    const detail = byId(`maintenance-pass-${pass}-detail`);
    const status = byId(`maintenance-pass-${pass}-status`);
    const completed = sessionComplete || (active && config.order < currentConfig.order);
    const isActive = active && pass === currentPass;
    const waiting = !completed && !isActive;
    item.classList.toggle("active", isActive);
    item.classList.toggle("completed", completed);
    item.classList.toggle("waiting", waiting);
    title.textContent = t(config.label);
    detail.textContent = currentLanguage === "zh"
      ? (pass === "pack"
        ? "Pack 边界与合并"
        : pass === "semantic"
          ? "摘要与关系建议"
          : "基于已确认关系凝练主题页")
      : (pass === "pack"
        ? "Pack boundaries and merges"
        : pass === "semantic"
          ? "Summary and relation proposals"
          : "Extract from confirmed relations");
    status.textContent = completed
      ? t("Completed")
      : isActive && state.maintenance.busy
        ? (currentLanguage === "zh" ? "处理中" : "Working")
        : isActive
          ? (currentLanguage === "zh" ? "当前阶段" : "Current pass")
          : t("Waiting");
  }

  byId("maintenance-stage-track-kicker").textContent = currentLanguage === "zh"
    ? `第 ${currentConfig.order} 段 · 当前工作流`
    : `Pass ${currentConfig.order} · current workflow`;
  byId("maintenance-stage-track-title").textContent = t(currentConfig.label);
  byId("maintenance-stage-track-status").textContent = sessionComplete
    ? t("Completed")
    : state.maintenance.busy
      ? (currentLanguage === "zh" ? "处理中" : "Working")
      : `${maintenanceStageConfig().order} / 3`;
}

function renderMaintenanceWorkflow() {
  const stage = maintenanceWorkflowStage();
  const stageConfig = maintenanceStageConfig();
  const pass = maintenancePass();
  const passConfig = maintenancePassConfig();
  const scans = state.maintenance.scan || {};
  const scanGroups = maintenancePassPhases().reduce((count, phase) => count + (phase === "summary"
    ? 0
    : maintenanceScanForPhase(phase)?.candidateGroupCount || 0), 0);
  const scanPages = pass === "semantic" ? scans.summary?.eligiblePages || 0 : 0;
  const estimatedCalls = maintenancePassPhases()
    .reduce((count, phase) => count + maintenanceEstimatedCalls(phase), 0);
  const analyses = maintenancePassPhases()
    .map((phase) => state.maintenance.analyses[phase])
    .filter(Boolean);
  const modelCalls = analyses.reduce((sum, analysis) => sum + (analysis.workerCalls || 0), 0);
  const issues = analyses.flatMap((analysis) => analysis.issues || []);
  const candidates = maintenanceCandidates();
  const reviewedCount = maintenanceReviewedCandidates().length;
  const unresolvedCount = Math.max(0, candidates.length - reviewedCount);

  renderMaintenancePasses();
  renderMaintenanceSteps();
  byId("maintenance-phase-order").textContent = currentLanguage === "zh"
    ? `第 ${passConfig.order} 段 · ${t(passConfig.label)} · 第 ${stageConfig.order} 步，共 3 步`
    : `Pass ${passConfig.order}: ${t(passConfig.label)} · Step ${stageConfig.order} of 3`;
  byId("maintenance-phase-title").textContent = t(passConfig.label);
  byId("maintenance-phase-description").textContent = stage === "scan"
    ? (currentLanguage === "zh"
      ? "读取完整可处理库存，生成结构候选；这一阶段不调用模型，也不写入任何页面。"
      : "Read the full eligible inventory and form structural candidates. This stage makes no model calls or Page writes.")
    : stage === "analyze" && pass === "pack"
      ? (currentLanguage === "zh"
        ? "只分析 Pack 合并建议；不会分析摘要或关联。应用或跳过本段后，才会基于刷新后的库存启动语义维护。"
        : "Analyze only Pack merge proposals. Summary and relation analysis wait until this pass is applied or skipped and the inventory is refreshed.")
    : stage === "analyze" && pass === "semantic"
      ? (currentLanguage === "zh"
        ? "模型逐批评估摘要与关联候选；提案一旦返回即可先审阅，但全部批次结束前不能应用，也不会写入页面。"
        : "The model evaluates summary and relation candidates batch by batch. Returned proposals can be reviewed immediately, but applying stays locked and no Page is written until every batch finishes.")
    : stage === "analyze"
      ? (currentLanguage === "zh"
        ? "模型逐批评估提案；已返回的内容可以先审阅，但全部批次结束前不能应用。"
        : "The model evaluates proposals batch by batch. Returned proposals can be reviewed immediately, but applying stays locked until every batch finishes.")
      : stage === "review" && candidates.length === 0
        ? (currentLanguage === "zh"
          ? (issues.length
            ? "分析已结束，但没有形成可应用提案；失败批次可单独重试，其余批次没有建议变更。"
            : "分析已结束，没有建议变更；可直接继续下一维护段。")
          : (issues.length
            ? "Analysis finished without an applicable proposal. Failed batches can be retried independently; the remaining batches recommended no change."
            : "Analysis finished with no recommended change; continue directly to the next pass."))
      : (currentLanguage === "zh"
        ? "统一审阅所有建议。每个决定先暂存在本次会话；应用前可撤销，写入时会重新校验当前版本。"
        : "Review every suggestion together. Each decision is staged for this session, remains undoable before applying, and revalidates the current revision when written.");

  const metrics = stage === "scan"
    ? [
      metric(t("Scanned candidate groups"), formatNumber(scanGroups)),
      metric(t("Scanned eligible pages"), formatNumber(scanPages)),
      metric(t("Estimated calls"), formatNumber(estimatedCalls)),
    ]
    : [
      metric(t("Scanned candidate groups"), formatNumber(scanGroups)),
      metric(t("Scanned eligible pages"), formatNumber(scanPages)),
      metric(
        t("Model calls"),
        formatNumber(modelCalls),
        modelCalls ? "info" : "",
        currentLanguage === "zh"
          ? "包含成功、失败与重试的调用尝试；各批次结果见下方日志。"
          : "Includes successful, failed, and retried attempts; see the batch log below.",
      ),
      metric(t("Proposals"), formatNumber(candidates.length), candidates.length ? "positive" : ""),
    ];
  const metricGrid = byId("maintenance-scan-metrics");
  metricGrid.classList.toggle("four-columns", metrics.length === 4);
  metricGrid.replaceChildren(...metrics);
  byId("maintenance-candidate-status").textContent = stage === "review"
    ? `${formatNumber(candidates.length)} ${t("proposals")} · ${formatNumber(reviewedCount)} ${currentLanguage === "zh" ? "已审" : "reviewed"} · ${formatNumber(unresolvedCount)} ${currentLanguage === "zh" ? "待定" : "remaining"}`
    : stage === "analyze"
      ? (currentLanguage === "zh"
        ? `已处理 ${formatNumber(maintenanceProcessedCalls())} / ${formatNumber(estimatedCalls)} 批 · ${formatNumber(candidates.length)} 个提案可审阅`
        : `${formatNumber(maintenanceProcessedCalls())} of ${formatNumber(estimatedCalls)} batches processed · ${formatNumber(candidates.length)} proposals available to review`)
      : `${formatNumber(scanGroups + scanPages)} ${currentLanguage === "zh" ? "扫描项" : "scanned items"}`;

  const failedBatches = maintenanceFailedBatches();
  const issueDetails = issues.map((item) => item.message || String(item)).join("\n");
  const failureProgress = failedBatches.length
    ? (currentLanguage === "zh"
      ? `${formatNumber(failedBatches.length)} 个批次失败；成功批次的提案已保留${state.maintenance.busy ? "，其余批次仍在继续。" : "。"}`
      : `${formatNumber(failedBatches.length)} batches failed. Proposals from successful batches were retained${state.maintenance.busy ? " while remaining batches continue." : "."}`)
    : "";
  const issue = [failureProgress, issueDetails].filter(Boolean).join("\n");
  const issueNode = byId("maintenance-issue");
  issueNode.hidden = !issue;
  issueNode.textContent = issue ? `${t("Analysis incomplete")}: ${issue}` : "";

  const analysisLog = byId("maintenance-analysis-log");
  const analysisLogSummary = byId("maintenance-analysis-log-summary");
  const analysisLogBody = byId("maintenance-analysis-log-body");
  const logLines = [];
  for (const phase of maintenancePassPhases()) {
    const analysis = state.maintenance.analyses[phase];
    if (!analysis?.batches?.length) continue;
    const progress = batchProgress(analysis.batches);
    const phaseLabel = t(maintenancePhaseConfig(phase).label);
    logLines.push(currentLanguage === "zh"
      ? `${phaseLabel}：${formatNumber(progress.completed)} 个完成，${formatNumber(progress.failed)} 个失败，${formatNumber(progress.running)} 个处理中，共 ${formatNumber(progress.total)} 个。`
      : `${phaseLabel}: ${formatNumber(progress.completed)} complete, ${formatNumber(progress.failed)} failed, ${formatNumber(progress.running)} running, ${formatNumber(progress.total)} total.`);
    const noteworthy = analysis.batches.filter((batch) => batch.status !== "completed" || batch.issue);
    const visible = noteworthy.length
      ? noteworthy.slice(0, 16)
      : analysis.batches.slice(Math.max(0, analysis.batches.length - 5));
    const itemLabel = phase === "summary"
      ? (currentLanguage === "zh" ? "页面" : "Page")
      : (currentLanguage === "zh" ? "批次" : "Batch");
    for (const batch of visible) {
      const stateLabel = currentLanguage === "zh"
        ? ({ pending: "等待", running: "处理中", completed: "完成", failed: "失败" }[batch.status] || batch.status)
        : batch.status;
      const decisionLabel = currentLanguage === "zh"
        ? ({ candidate: "形成提案", defer: "延后", no_candidate: "无提案", none: "无提案" }[batch.decision] || batch.decision)
        : batch.decision;
      const label = currentLanguage === "zh"
        ? `第 ${batch.batchIndex + 1} ${itemLabel} · ${stateLabel}${decisionLabel ? ` · ${decisionLabel}` : ""}${batch.issue ? ` · ${batch.issue}` : ""}`
        : `${itemLabel} ${batch.batchIndex + 1} · ${batch.status}${batch.decision ? ` · ${batch.decision}` : ""}${batch.issue ? ` · ${batch.issue}` : ""}`;
      logLines.push(label);
    }
    if (noteworthy.length > visible.length) {
      logLines.push(currentLanguage === "zh"
        ? `另有 ${formatNumber(noteworthy.length - visible.length)} 个待处理或失败批次未展开。`
        : `${formatNumber(noteworthy.length - visible.length)} additional pending or failed batches are not expanded.`);
    }
  }
  analysisLog.hidden = logLines.length === 0;
  analysisLogSummary.textContent = logLines.length ? logLines[0] : "";
  analysisLogBody.textContent = logLines.slice(1).join("\n");

  const proposals = byId("maintenance-proposals");
  proposals.hidden = !["analyze", "review"].includes(stage) || candidates.length === 0;
  if (!proposals.hidden) {
    proposals.classList.toggle("is-live", stage === "analyze");
    renderMaintenanceProposals(candidates);
    byId("maintenance-selection-status").textContent = stage === "analyze"
      ? (currentLanguage === "zh"
        ? `分析仍在继续 · 已审 ${formatNumber(reviewedCount)} / ${formatNumber(candidates.length)} · 完成前不能应用`
        : `Analysis is still running · ${formatNumber(reviewedCount)} of ${formatNumber(candidates.length)} reviewed · applying is locked`)
      : (currentLanguage === "zh"
        ? `已审 ${formatNumber(reviewedCount)} / ${formatNumber(candidates.length)} · ${formatNumber(unresolvedCount)} 待定`
        : `${formatNumber(reviewedCount)} of ${formatNumber(candidates.length)} reviewed · ${formatNumber(unresolvedCount)} remaining`);
  }

  const activity = state.maintenance.activity && typeof state.maintenance.activity === "object"
    ? state.maintenance.activity
    : null;
  const operationTitle = activity
    ? (t({ scan: "Scanning", analyze: "Analyzing", optimize: "Optimizing" }[activity.kind]) || t("Working"))
    : "";
  renderOperationState("maintenance", {
    active: state.maintenance.busy,
    title: operationTitle,
    detail: currentLanguage === "zh"
      ? `${t(passConfig.label)} · ${t(stageConfig.label)}正在执行；完成后其他操作会自动恢复`
      : `${t(passConfig.label)} · ${t(stageConfig.label)} is running; other actions resume when it finishes`,
    current: activity?.current || 0,
    total: activity?.total || 0,
  });
  const primary = byId("maintenance-primary");
  const action = currentMaintenanceAction();
  const primaryLoading = state.maintenance.busy && !["retry", "rescan"].includes(activity?.trigger);
  updateMaintenanceButton(primary, maintenancePrimaryLabel(action), primaryLoading, activity, action);
  primary.disabled = !maintenanceAvailable() || state.maintenance.busy;
  const rescan = byId("maintenance-rescan");
  rescan.disabled = state.maintenance.busy;
  setIconAction(rescan, t("Rescan this stage"), "rescan", {
    loading: state.maintenance.busy && activity?.trigger === "rescan",
  });
  const skip = byId("maintenance-skip");
  skip.hidden = stage !== "review" || candidates.length === 0;
  skip.disabled = state.maintenance.busy;
  setIconAction(skip, t("Skip this stage"), "skip");
  const retryFailed = byId("maintenance-retry-failed");
  const failedBatchCount = maintenanceFailedBatches().length;
  retryFailed.hidden = stage !== "review" || failedBatchCount === 0;
  retryFailed.disabled = state.maintenance.busy || failedBatchCount === 0;
  setIconAction(retryFailed, `${t("Retry failed batches")} (${formatNumber(failedBatchCount)})`, "retry", {
    loading: state.maintenance.busy && activity?.trigger === "retry",
  });
  const cancel = byId("maintenance-cancel");
  cancel.disabled = state.maintenance.busy;
  setIconAction(cancel, t("End session"), "end");
  if (!state.maintenance.busy) {
    byId("maintenance-status").textContent = `${t(stageConfig.label)} · ${stage === "review" && candidates.length ? t("Ready to apply") : t("Ready to continue")}`;
  }
}

function renderMaintenanceReport() {
  renderMaintenancePasses();
  const outcomes = state.maintenance.session.outcomes;
  const totalCalls = Object.values(outcomes).reduce((sum, outcome) => sum + outcome.modelCalls, 0);
  const totalSkipped = Object.values(outcomes).reduce((sum, outcome) => sum + outcome.skipped, 0);
  byId("maintenance-report-status").textContent = `${t("Maintenance session completed")} · ${formatTime(state.maintenance.session.completedAt)}`;
  byId("maintenance-report-metrics").replaceChildren(
    metric(t("Pack"), `${formatNumber(outcomes.pack.applied)} ${t("Applied")}`, outcomes.pack.applied ? "positive" : ""),
    metric(t("Summary"), `${formatNumber(outcomes.summary.applied)} ${t("Applied")}`, outcomes.summary.applied ? "positive" : ""),
    metric(
      t("Relations"),
      currentLanguage === "zh"
        ? `${formatNumber(outcomes.relation.applied)} 接受 · ${formatNumber(outcomes.relation.rejected)} 拒绝 · ${formatNumber(outcomes.relation.suppressed)} 不再建议`
        : `${formatNumber(outcomes.relation.applied)} accepted · ${formatNumber(outcomes.relation.rejected)} rejected · ${formatNumber(outcomes.relation.suppressed)} suppressed`,
      outcomes.relation.applied || outcomes.relation.rejected || outcomes.relation.suppressed ? "positive" : "",
    ),
    metric(t("Extract Topic Page"), `${formatNumber(outcomes.topic.applied)} ${t("Applied")}`, outcomes.topic.applied ? "positive" : ""),
    metric(t("Model calls"), formatNumber(totalCalls), totalCalls ? "info" : ""),
    metric(t("Skipped"), formatNumber(totalSkipped), totalSkipped ? "warning" : ""),
  );
  byId("maintenance-status").textContent = t("Maintenance session completed");
}

function renderMaintenanceSession() {
  renderMaintenanceConvergenceState();
  const idle = !maintenanceSessionActive() && !maintenanceSessionComplete();
  const owner = renderMaintenanceControllerAvailability();
  byId("maintenance-idle").hidden = !idle;
  byId("maintenance-idle").classList.toggle("is-occupied", Boolean(idle && owner));
  byId("maintenance-workflow").hidden = !maintenanceSessionActive();
  byId("maintenance-report").hidden = !maintenanceSessionComplete();
  if (idle) {
    const convergence = state.maintenance.convergence;
    byId("maintenance-status").textContent = convergence.running
      ? state.maintenance.activity || t("Working")
      : owner
        ? maintenanceOwnerLabel(owner)
      : maintenanceSceneError()
        ? t("Needs attention")
      : convergence.completedAt
        ? `${t(state.maintenance.relationReviews.length ? "Awaiting review" : "Maintenance converged")} · ${formatTime(convergence.completedAt)}`
        : maintenanceAvailable()
          ? t("Awaiting run")
          : t("Unavailable");
    return;
  }
  if (maintenanceSessionActive()) renderMaintenanceWorkflow();
  if (maintenanceSessionComplete()) renderMaintenanceReport();
}

function emptyMaintenanceAnalysis(scan) {
  return {
    analyzedAt: null,
    scanId: scan.scanId,
    batchCount: scan.estimatedModelCalls,
    batchesCompleted: 0,
    candidateGroupCount: scan.candidateGroupCount,
    analyzedGroupCount: 0,
    workerCalls: 0,
    overlapRetries: 0,
    noCandidateGroups: 0,
    deferredGroups: 0,
    candidates: [],
    issues: [],
    batches: Array.from({ length: scan.estimatedModelCalls }, (_, batchIndex) => ({
      batchIndex,
      status: "pending",
      attempts: 0,
      workerCalls: 0,
      analyzedGroupCount: 0,
      overlapRetries: 0,
      noCandidateGroups: 0,
      deferredGroups: 0,
      candidateIds: [],
      candidates: [],
      issues: [],
      issue: null,
    })),
  };
}

function refreshMaintenanceAnalysisTotals(analysis) {
  const progress = batchProgress(analysis.batches);
  analysis.batchesCompleted = progress.processed;
  analysis.workerCalls = analysis.batches.reduce((total, batch) => total + (batch.workerCalls || 0), 0);
  analysis.analyzedGroupCount = analysis.batches.reduce((total, batch) => total + (batch.analyzedGroupCount || 0), 0);
  analysis.overlapRetries = analysis.batches.reduce((total, batch) => total + (batch.overlapRetries || 0), 0);
  analysis.noCandidateGroups = analysis.batches.reduce((total, batch) => total + (batch.noCandidateGroups || 0), 0);
  analysis.deferredGroups = analysis.batches.reduce((total, batch) => total + (batch.deferredGroups || 0), 0);
  analysis.candidates = analysis.batches.flatMap((batch) => batch.candidates || []);
  analysis.issues = analysis.batches.flatMap((batch) => batch.issues || []);
}

async function loadMaintenance({ reload = false } = {}) {
  if (!state.maintenance.loaded || reload) renderMaintenanceStatus(await api("/api/maintenance"));
  else renderMaintenanceSession();
  renderArchiveSession();
  await loadRelationReviews();
  scheduleMaintenanceStatusPoll();
}

function scheduleMaintenanceStatusPoll() {
  if (maintenanceStatusPoll != null) window.clearTimeout(maintenanceStatusPoll);
  maintenanceStatusPoll = null;
  if (state.activeView !== "maintenance") return;
  const delay = state.maintenance.status?.automation?.state === "running" ? 2_000 : 15_000;
  maintenanceStatusPoll = window.setTimeout(async () => {
    try {
      state.maintenance.status = await api("/api/maintenance");
      state.maintenance.loaded = true;
      reconcileMaintenanceConvergence(state.maintenance.status);
      renderAutomationStatus();
      if (!state.maintenance.reviewCommitBusy) await loadRelationReviews({ onlyIfChanged: true });
    } catch (_) {
      // A status poll is advisory; the next scheduled read can recover without
      // replacing the operator's current review state with an error screen.
    } finally {
      scheduleMaintenanceStatusPoll();
    }
  }, delay);
}

async function requestMaintenanceScan() {
  return maintenanceMutation("/api/maintenance/scan", {});
}

async function applyMaintenanceCandidates(candidates, onProgress) {
  let applied = 0;
  const appliedCandidateIds = [];
  const skipped = [];
  for (const [index, candidate] of candidates.entries()) {
    onProgress?.({ index, total: candidates.length, applied, skipped, candidate, status: "running" });
    try {
      if (candidate.operation === "summary") {
        await maintenanceMutation("/api/maintenance/summaries/apply", {
          candidateId: candidate.candidateId,
          pageId: candidate.pageId,
          revisionId: candidate.revisionId,
          expectedSummaryRevisionId: candidate.expectedSummaryRevisionId,
          content: candidate.content,
        });
      } else if (candidate.operation === "relation") {
        await maintenanceMutation("/api/maintenance/relations/apply", {
          candidateId: candidate.candidateId,
          pages: candidate.pages.map((page) => ({ pageId: page.pageId, revisionId: page.revisionId })),
        });
      } else if (candidate.operation === "topic") {
        await maintenanceMutation("/api/maintenance/topics/apply", {
          candidateId: candidate.candidateId,
          title: candidate.title,
          content: candidate.content,
          refreshTarget: candidate.refreshTarget
            ? { pageId: candidate.refreshTarget.pageId, revisionId: candidate.refreshTarget.revisionId }
            : undefined,
          pages: candidate.pages.map((page) => ({ pageId: page.pageId, revisionId: page.revisionId })),
        });
      } else {
        await maintenanceMutation("/api/maintenance/packs/apply", {
          candidateId: candidate.candidateId,
          pages: candidate.pages.map((page) => ({ pageId: page.pageId, revisionId: page.revisionId })),
        });
      }
      applied += 1;
      appliedCandidateIds.push(candidate.candidateId);
      onProgress?.({ index: index + 1, total: candidates.length, applied, skipped, candidate, status: "applied" });
    } catch (error) {
      const failure = { candidateId: candidate.candidateId, message: error.message || String(error) };
      skipped.push(failure);
      onProgress?.({ index: index + 1, total: candidates.length, applied, skipped, candidate, status: "failed", error: failure.message });
    }
  }
  return { applied, appliedCandidateIds, skipped };
}

async function applyRelationRejections(candidates, onProgress) {
  let applied = 0;
  const appliedCandidateIds = [];
  const skipped = [];
  for (const [index, candidate] of candidates.entries()) {
    onProgress?.({ index, total: candidates.length, applied, skipped, candidate, status: "running" });
    try {
      await maintenanceMutation("/api/maintenance/relations/reject", {
        candidateId: candidate.candidateId,
        pages: candidate.pages.map((page) => ({ pageId: page.pageId, revisionId: page.revisionId })),
      });
      applied += 1;
      appliedCandidateIds.push(candidate.candidateId);
      onProgress?.({ index: index + 1, total: candidates.length, applied, skipped, candidate, status: "applied" });
    } catch (error) {
      const failure = { candidateId: candidate.candidateId, message: error.message || String(error) };
      skipped.push(failure);
      onProgress?.({ index: index + 1, total: candidates.length, applied, skipped, candidate, status: "failed", error: failure.message });
    }
  }
  return { applied, appliedCandidateIds, skipped };
}

async function applyRelationSuppressions(candidates, onProgress) {
  let applied = 0;
  const appliedCandidateIds = [];
  const skipped = [];
  for (const [index, candidate] of candidates.entries()) {
    onProgress?.({ index, total: candidates.length, applied, skipped, candidate, status: "running" });
    try {
      await maintenanceMutation("/api/maintenance/relations/suppress", {
        candidateId: candidate.candidateId,
        pages: candidate.pages.map((page) => ({ pageId: page.pageId, revisionId: page.revisionId })),
      });
      applied += 1;
      appliedCandidateIds.push(candidate.candidateId);
      onProgress?.({ index: index + 1, total: candidates.length, applied, skipped, candidate, status: "applied" });
    } catch (error) {
      const failure = { candidateId: candidate.candidateId, message: error.message || String(error) };
      skipped.push(failure);
      onProgress?.({ index: index + 1, total: candidates.length, applied, skipped, candidate, status: "failed", error: failure.message });
    }
  }
  return { applied, appliedCandidateIds, skipped };
}

function maintenanceBatches(items, batchSize = SUMMARY_REVIEW_BATCH_SIZE) {
  const batches = [];
  for (let index = 0; index < items.length; index += batchSize) {
    batches.push(items.slice(index, index + batchSize));
  }
  return batches;
}

function appendMaintenanceCandidates(operation, candidates) {
  const candidateIds = [];
  for (const candidate of candidates || []) {
    const proposal = { ...candidate, operation };
    const existing = state.maintenance.pendingCandidates.findIndex((item) => item.candidateId === proposal.candidateId);
    if (existing >= 0) state.maintenance.pendingCandidates.splice(existing, 1, proposal);
    else state.maintenance.pendingCandidates.push(proposal);
    candidateIds.push(proposal.candidateId);
  }
  return candidateIds;
}

function replaceMaintenanceBatchCandidates(operation, batch, candidates) {
  const previousCandidateIds = new Set(batch.candidateIds || []);
  const candidateIds = appendMaintenanceCandidates(operation, candidates);
  const nextCandidateIds = new Set(candidateIds);
  for (const candidateId of previousCandidateIds) {
    if (nextCandidateIds.has(candidateId)) continue;
    state.maintenance.pendingCandidates = state.maintenance.pendingCandidates
      .filter((candidate) => candidate.candidateId !== candidateId);
    state.maintenance.selected.delete(candidateId);
    state.maintenance.relationDraftStates.delete(candidateId);
    state.maintenance.relationReviewStates.delete(candidateId);
    state.maintenance.candidateReviewStates.delete(candidateId);
  }
  batch.candidateIds = candidateIds;
}

function emptySummaryAnalysis(scan) {
  const batches = maintenanceBatches(scan.pages);
  return {
    analyzedAt: null,
    scanId: scan.scanId,
    batchCount: batches.length,
    batchesCompleted: 0,
    workerCalls: 0,
    noCandidatePages: 0,
    deferredPages: 0,
    issues: [],
    batches: batches.map((pages, batchIndex) => ({
      batchIndex,
      pageCount: pages.length,
      status: "pending",
      attempts: 0,
      workerCalls: 0,
      noCandidatePages: 0,
      deferredPages: 0,
      candidateIds: [],
      issues: [],
    })),
  };
}

function summaryFailedBatches() {
  return (state.maintenance.analyses.summary?.batches || [])
    .filter((batch) => batch.status === "failed");
}

function packFailedBatches() {
  return (state.maintenance.analyses.pack?.batches || [])
    .filter((batch) => batch.status === "failed");
}

function relationFailedBatches() {
  return (state.maintenance.analyses.relation?.batches || [])
    .filter((batch) => batch.status === "failed");
}

function topicFailedBatches() {
  return (state.maintenance.analyses.topic?.batches || [])
    .filter((batch) => batch.status === "failed");
}

function maintenanceFailedBatches() {
  return [
    ...packFailedBatches(),
    ...summaryFailedBatches(),
    ...relationFailedBatches(),
    ...topicFailedBatches(),
  ];
}

function maintenanceProcessedCalls() {
  return maintenancePassPhases().reduce((total, phase) => {
    const analysis = state.maintenance.analyses[phase];
    if (!analysis) return total;
    if (Array.isArray(analysis.batches)) {
      return total + analysis.batches.filter((batch) => (
        batch.status === "completed" || batch.status === "failed"
      )).length;
    }
    return total + (analysis.batchesCompleted || 0);
  }, 0);
}

function syncMaintenanceAnalyzeProgress() {
  if (state.maintenance.activity?.kind !== "analyze" || state.maintenance.activity.retry) return;
  state.maintenance.activity.current = maintenanceProcessedCalls();
}

function refreshSummaryAnalysisTotals(analysis) {
  analysis.batchesCompleted = batchProgress(analysis.batches).processed;
  analysis.workerCalls = analysis.batches.reduce((total, batch) => total + batch.workerCalls, 0);
  analysis.noCandidatePages = analysis.batches.reduce((total, batch) => total + batch.noCandidatePages, 0);
  analysis.deferredPages = analysis.batches.reduce((total, batch) => total + batch.deferredPages, 0);
  analysis.issues = analysis.batches.flatMap((batch) => batch.issues);
}

function emptyRelationAnalysis(scan) {
  return {
    analyzedAt: null,
    batchCount: scan.estimatedModelCalls,
    batchesCompleted: 0,
    workerCalls: 0,
    noCandidateGroups: 0,
    deferredGroups: 0,
    issues: [],
    batches: scan.groups.map((group, batchIndex) => ({
      batchIndex,
      groupId: group.groupId,
      status: "pending",
      attempts: 0,
      workerCalls: 0,
      decision: null,
      candidateIds: [],
      issue: null,
    })),
  };
}

function emptyTopicAnalysis(scan) {
  return {
    analyzedAt: null,
    scanId: scan.scanId,
    batchCount: scan.estimatedModelCalls,
    batchesCompleted: 0,
    workerCalls: 0,
    noCandidateGroups: 0,
    deferredGroups: 0,
    issues: [],
    batches: scan.groups.map((group, batchIndex) => ({
      batchIndex,
      groupId: group.groupId,
      status: "pending",
      attempts: 0,
      workerCalls: 0,
      decision: null,
      candidateIds: [],
      issue: null,
    })),
  };
}

function refreshGroupAnalysisTotals(analysis) {
  analysis.batchesCompleted = batchProgress(analysis.batches).processed;
  analysis.workerCalls = analysis.batches.reduce((total, batch) => total + (batch.workerCalls || 0), 0);
  analysis.noCandidateGroups = analysis.batches.filter((batch) => (
    batch.status === "completed" && ["none", "no_candidate"].includes(batch.decision)
  )).length;
  analysis.deferredGroups = analysis.batches.filter((batch) => (
    batch.status === "failed" || batch.decision === "defer"
  )).length;
  analysis.issues = analysis.batches
    .filter((batch) => batch.issue)
    .map((batch) => ({ batchIndex: batch.batchIndex, groupId: batch.groupId, message: batch.issue }));
}

function resetCurrentMaintenanceWork() {
  state.maintenance.scan = null;
  state.maintenance.analyses = { pack: null, summary: null, topic: null, relation: null };
  state.maintenance.pendingCandidates = [];
  state.maintenance.selected.clear();
  state.maintenance.relationDraftStates.clear();
  state.maintenance.relationReviewStates.clear();
  state.maintenance.candidateReviewStates.clear();
  state.maintenance.applyStates.clear();
}

async function scanMaintenance({ trigger = "primary" } = {}) {
  if (state.maintenance.busy || !maintenanceAvailable()) return;
  resetCurrentMaintenanceWork();
  state.maintenance.busy = true;
  state.maintenance.activity = { kind: "scan", current: 0, total: 1, trigger };
  byId("maintenance-status").textContent = `${t("Scanning")} ${t(maintenancePassConfig().label)}`;
  renderMaintenanceSession();
  try {
    const scan = await requestMaintenanceScan();
    state.maintenance.activity.current = 1;
    state.maintenance.scan = scan;
    for (const phase of maintenancePassPhases()) {
      const outcome = maintenanceOutcome(phase);
      outcome.scannedAt = scan.capturedAt;
      outcome.workItems = maintenanceWorkCount(phase);
    }
    state.maintenance.phase = maintenancePassPhases()[0];
    state.maintenance.workflowStage = maintenancePassWorkCount() ? "analyze" : "review";
    byId("maintenance-status").textContent = `${t("Scan complete")} · ${formatTime(scan.capturedAt)}`;
  } catch (error) {
    byId("maintenance-status").textContent = `${t("Scan failed")}: ${error.message || String(error)}`;
    showError(error);
  } finally {
    state.maintenance.busy = false;
    state.maintenance.activity = null;
    renderMaintenanceSession();
  }
}

async function analyzePackingPhase(scan, { retryFailed = false } = {}) {
  let analysis = state.maintenance.analyses.pack;
  if (!retryFailed || !analysis || analysis.scanId !== scan.scanId) {
    analysis = emptyMaintenanceAnalysis(scan);
    state.maintenance.analyses.pack = analysis;
  }
  // Mechanical Pack merges are valid proposals with zero model calls. Keep
  // them in the same review queue as model-selected Pack candidates so a zero
  // worker count can never look like this pass was skipped.
  const indexes = runnableBatchIndexes(analysis.batches, { retryFailed });
  const retryStart = retryFailed ? state.maintenance.activity.current : 0;
  for (const [progressIndex, batchIndex] of indexes.entries()) {
    const batchState = analysis.batches[batchIndex];
    if (!batchState) continue;
    beginBatch(batchState);
    batchState.issues = [];
    batchState.candidates = [];
    state.maintenance.activity.current = retryFailed ? retryStart + progressIndex : maintenanceProcessedCalls();
    byId("maintenance-status").textContent = `${t("Analyzing")} ${t("Pack")} ${formatNumber(batchIndex + 1)} / ${formatNumber(analysis.batchCount)}`;
    renderMaintenanceSession();
    try {
      const result = await maintenanceMutation("/api/maintenance/analyze", {
        scanId: scan.scanId,
        batchIndex,
      });
      replaceMaintenanceBatchCandidates("pack", batchState, result.candidates || []);
      analysis.analyzedAt = result.analyzedAt;
      batchState.workerCalls += result.workerCalls || 0;
      batchState.analyzedGroupCount = result.analyzedGroupCount || 0;
      batchState.overlapRetries = result.overlapRetries || 0;
      batchState.noCandidateGroups = result.noCandidateGroups || 0;
      batchState.deferredGroups = result.deferredGroups || 0;
      batchState.candidates = result.candidates || [];
      batchState.issues = result.issue
        ? [{ ...result.issue, batchIndex, message: result.issue.message || String(result.issue) }]
        : [];
      if (batchState.issues.length) failBatch(batchState, batchState.issues[0].message);
      else completeBatch(batchState);
    } catch (error) {
      batchState.workerCalls += 1;
      batchState.deferredGroups = 1;
      batchState.issues = [{ batchIndex, message: error.message || String(error) }];
      failBatch(batchState, error);
    }
    refreshMaintenanceAnalysisTotals(analysis);
    if (retryFailed) state.maintenance.activity.current = retryStart + progressIndex + 1;
    else syncMaintenanceAnalyzeProgress();
    renderMaintenanceSession();
  }
}

async function analyzeSummaryPhase(scan, { retryFailed = false } = {}) {
  let analysis = state.maintenance.analyses.summary;
  if (!retryFailed || !analysis || analysis.scanId !== scan.scanId) {
    analysis = emptySummaryAnalysis(scan);
    state.maintenance.analyses.summary = analysis;
  }
  const batches = maintenanceBatches(scan.pages);
  const batchIndexes = runnableBatchIndexes(analysis.batches, { retryFailed });
  const retryStart = retryFailed ? state.maintenance.activity.current : 0;
  for (const [progressIndex, index] of batchIndexes.entries()) {
    const batch = batches[index];
    const batchState = analysis.batches[index];
    if (!batch || !batchState) continue;
    beginBatch(batchState);
    batchState.issues = [];
    batchState.deferredPages = 0;
    batchState.noCandidatePages = 0;
    state.maintenance.activity.current = retryFailed ? retryStart + progressIndex : maintenanceProcessedCalls();
    byId("maintenance-status").textContent = `${t("Analyzing")} ${t("Summary")} ${formatNumber(index + 1)} / ${formatNumber(batches.length)}`;
    renderMaintenanceSession();
    try {
      const result = await maintenanceMutation("/api/maintenance/summaries/analyze-batch", {
        scanId: scan.scanId,
        pages: batch.map((item) => ({ pageId: item.pageId, revisionId: item.revisionId })),
      });
      replaceMaintenanceBatchCandidates("summary", batchState, result.candidates);
      analysis.analyzedAt = result.analyzedAt;
      batchState.workerCalls += result.workerCalls || 0;
      batchState.noCandidatePages = result.noCandidatePages || 0;
      batchState.deferredPages = result.deferredPages || 0;
      batchState.issues = (result.issues || []).map((issue) => ({
        ...issue,
        batchIndex: index,
        message: issue.message || String(issue),
      }));
      if (batchState.issues.length) failBatch(batchState, batchState.issues[0].message);
      else completeBatch(batchState);
    } catch (error) {
      batchState.workerCalls += 1;
      batchState.deferredPages = batch.length;
      batchState.issues = [{ batchIndex: index, message: error.message || String(error) }];
      failBatch(batchState, error);
    }
    refreshSummaryAnalysisTotals(analysis);
    if (retryFailed) state.maintenance.activity.current = retryStart + progressIndex + 1;
    else syncMaintenanceAnalyzeProgress();
    renderMaintenanceSession();
  }
}

async function analyzeRelationPhase(scan, { retryFailed = false } = {}) {
  let analysis = state.maintenance.analyses.relation;
  if (!retryFailed || !analysis) {
    analysis = emptyRelationAnalysis(scan);
    state.maintenance.analyses.relation = analysis;
  }
  const indexes = runnableBatchIndexes(analysis.batches, { retryFailed });
  const retryStart = retryFailed ? state.maintenance.activity.current : 0;
  for (const [progressIndex, index] of indexes.entries()) {
    const group = scan.groups[index];
    const batch = analysis.batches[index];
    if (!group || !batch) continue;
    beginBatch(batch);
    batch.decision = null;
    batch.issue = null;
    analysis.issues = analysis.issues.filter((issue) => issue.batchIndex !== index);
    state.maintenance.activity.current = retryFailed ? retryStart + progressIndex : maintenanceProcessedCalls();
    byId("maintenance-status").textContent = `${t("Analyzing")} ${t("Relations")} ${formatNumber(index + 1)} / ${formatNumber(scan.groups.length)}`;
    renderMaintenanceSession();
    try {
      const result = await maintenanceMutation("/api/maintenance/relations/analyze", {
        scanId: scan.scanId,
        groupId: group.groupId,
      });
      analysis.analyzedAt = result.analyzedAt;
      batch.workerCalls = (batch.workerCalls || 0) + 1;
      if (result.candidate) {
        replaceMaintenanceBatchCandidates("relation", batch, [result.candidate]);
        batch.decision = "candidate";
      } else if (result.decision === "defer") {
        replaceMaintenanceBatchCandidates("relation", batch, []);
        batch.decision = "defer";
      } else {
        replaceMaintenanceBatchCandidates("relation", batch, []);
        batch.decision = result.decision || "none";
      }
      completeBatch(batch);
    } catch (error) {
      batch.workerCalls = (batch.workerCalls || 0) + 1;
      failBatch(batch, error);
    }
    refreshGroupAnalysisTotals(analysis);
    if (retryFailed) state.maintenance.activity.current = retryStart + progressIndex + 1;
    else syncMaintenanceAnalyzeProgress();
    renderMaintenanceSession();
  }
}

async function analyzeTopicPhase(scan, { retryFailed = false } = {}) {
  let analysis = state.maintenance.analyses.topic;
  if (!retryFailed || !analysis || analysis.scanId !== scan.scanId) {
    analysis = emptyTopicAnalysis(scan);
    state.maintenance.analyses.topic = analysis;
  }
  const indexes = runnableBatchIndexes(analysis.batches, { retryFailed });
  const retryStart = retryFailed ? state.maintenance.activity.current : 0;
  for (const [progressIndex, index] of indexes.entries()) {
    const group = scan.groups[index];
    const batch = analysis.batches[index];
    if (!group || !batch) continue;
    beginBatch(batch);
    batch.decision = null;
    state.maintenance.activity.current = retryFailed ? retryStart + progressIndex : maintenanceProcessedCalls();
    byId("maintenance-status").textContent = `${t("Analyzing")} ${t("Extract Topic Page")} ${formatNumber(index + 1)} / ${formatNumber(scan.groups.length)}`;
    renderMaintenanceSession();
    try {
      const result = await maintenanceMutation("/api/maintenance/topics/analyze", {
        scanId: scan.scanId,
        groupId: group.groupId,
      });
      analysis.analyzedAt = result.analyzedAt;
      batch.workerCalls += 1;
      if (result.candidate) {
        replaceMaintenanceBatchCandidates("topic", batch, [result.candidate]);
        batch.decision = "candidate";
      } else {
        replaceMaintenanceBatchCandidates("topic", batch, []);
        batch.decision = result.decision === "defer" ? "defer" : (result.decision || "none");
      }
      completeBatch(batch);
    } catch (error) {
      batch.workerCalls += 1;
      failBatch(batch, error);
    }
    refreshGroupAnalysisTotals(analysis);
    if (retryFailed) state.maintenance.activity.current = retryStart + progressIndex + 1;
    else syncMaintenanceAnalyzeProgress();
    renderMaintenanceSession();
  }
}

async function analyzeMaintenance() {
  if (state.maintenance.busy || !state.maintenance.scan || maintenanceWorkflowStage() !== "analyze") return;
  state.maintenance.busy = true;
  const total = maintenancePassPhases()
    .reduce((count, phase) => count + maintenanceEstimatedCalls(phase), 0);
  state.maintenance.activity = { kind: "analyze", current: 0, total, trigger: "primary" };
  byId("maintenance-status").textContent = t("Preparing");
  renderMaintenanceSession();
  try {
    for (const phase of maintenancePassPhases()) {
      state.maintenance.phase = phase;
      const scan = maintenanceScanForPhase(phase);
      if (!scan || maintenanceWorkCount(phase) === 0) continue;
      if (phase === "pack") await analyzePackingPhase(scan);
      else if (phase === "summary") await analyzeSummaryPhase(scan);
      else if (phase === "topic") await analyzeTopicPhase(scan);
      else await analyzeRelationPhase(scan);
      const analysis = state.maintenance.analyses[phase];
      const outcome = maintenanceOutcome(phase);
      outcome.analyzedAt = analysis?.analyzedAt || new Date().toISOString();
      outcome.modelCalls += analysis?.workerCalls || 0;
      outcome.proposals = phase === "pack"
        ? (analysis?.candidates.length || 0)
        : state.maintenance.pendingCandidates.filter((candidate) => candidate.operation === phase).length;
      outcome.issues = [...(analysis?.issues || [])];
    }
    state.maintenance.workflowStage = "review";
    state.maintenance.phase = maintenancePassPhases()[0];
  } catch (error) {
    const analysis = state.maintenance.analyses[maintenancePhase()];
    if (analysis) analysis.issues.push({ message: error.message || String(error) });
    byId("maintenance-status").textContent = `${t("Analysis failed")}: ${error.message || String(error)}`;
    showError(error);
  } finally {
    state.maintenance.busy = false;
    state.maintenance.activity = null;
    renderMaintenanceSession();
  }
}

async function retryFailedMaintenanceBatches() {
  if (state.maintenance.busy || maintenanceWorkflowStage() !== "review") return;
  const packFailures = packFailedBatches();
  const summaryFailures = summaryFailedBatches();
  const relationFailures = relationFailedBatches();
  const topicFailures = topicFailedBatches();
  if (packFailures.length + summaryFailures.length + relationFailures.length + topicFailures.length === 0) return;
  state.maintenance.busy = true;
  state.maintenance.activity = {
    kind: "analyze",
    current: 0,
    total: packFailures.length + summaryFailures.length + relationFailures.length + topicFailures.length,
    retry: true,
    trigger: "retry",
  };
  byId("maintenance-status").textContent = t("Preparing");
  renderMaintenanceSession();
  try {
    const previousCalls = new Map(maintenancePassPhases().map((phase) => [
      phase,
      state.maintenance.analyses[phase]?.workerCalls || 0,
    ]));
    if (packFailures.length) {
      const scan = maintenanceScanForPhase("pack");
      if (scan) await analyzePackingPhase(scan, { retryFailed: true });
    }
    if (summaryFailures.length) {
      const scan = maintenanceScanForPhase("summary");
      if (scan) await analyzeSummaryPhase(scan, { retryFailed: true });
    }
    if (relationFailures.length) {
      const scan = maintenanceScanForPhase("relation");
      if (scan) await analyzeRelationPhase(scan, { retryFailed: true });
    }
    if (topicFailures.length) {
      const scan = maintenanceScanForPhase("topic");
      if (scan) await analyzeTopicPhase(scan, { retryFailed: true });
    }
    for (const phase of maintenancePassPhases()) {
      const analysis = state.maintenance.analyses[phase];
      const outcome = maintenanceOutcome(phase);
      if (!analysis || !outcome) continue;
      outcome.analyzedAt = analysis.analyzedAt || outcome.analyzedAt || new Date().toISOString();
      outcome.modelCalls += Math.max(0, (analysis.workerCalls || 0) - (previousCalls.get(phase) || 0));
      outcome.proposals = state.maintenance.pendingCandidates
        .filter((candidate) => candidate.operation === phase).length;
      outcome.issues = [...(analysis.issues || [])];
    }
  } catch (error) {
    byId("maintenance-status").textContent = `${t("Analysis failed")}: ${error.message || String(error)}`;
    showError(error);
  } finally {
    state.maintenance.busy = false;
    state.maintenance.activity = null;
    renderMaintenanceSession();
  }
}

async function optimizeMaintenanceSelection() {
  if (state.maintenance.busy) return;
  const { candidates, rejections, suppressions } = maintenanceApplySelection();
  const totalCandidates = [...candidates, ...rejections, ...suppressions];
  if (totalCandidates.length === 0) return;
  const candidateCount = formatNumber(totalCandidates.length);
  const singular = totalCandidates.length === 1;
  const phaseLabel = t(maintenancePhaseConfig().label);
  const confirmed = await confirmAction({
    title: currentLanguage === "zh"
      ? `应用 ${candidateCount} 个${phaseLabel}决策？`
      : `Apply ${candidateCount} ${phaseLabel} decision${singular ? "" : "s"}?`,
    description: currentLanguage === "zh"
      ? "会提交已选择的变更、接受或拒绝的关联，以及标为不再建议的关联；本次跳过的项目不会写入。每项都会在写入前重新校验当前版本。"
      : "Selected changes, accepted or rejected relations, and staged suppressions will be committed. Items skipped for now are left untouched. Every decision revalidates the current revision before writing.",
    confirmLabel: t("Apply decisions"),
  });
  if (!confirmed) return;

  state.maintenance.busy = true;
  state.maintenance.activity = { kind: "optimize", current: 0, total: totalCandidates.length, trigger: "primary" };
  byId("maintenance-status").textContent = `Optimizing 0 of ${formatNumber(totalCandidates.length)}`;
  renderMaintenanceSession();
  let result = { applied: 0, appliedCandidateIds: [], skipped: [] };
  try {
    const reportProgress = (index, applied, skipped) => {
      state.maintenance.activity.current = index;
      byId("maintenance-status").textContent = `Optimizing ${formatNumber(index)} of ${formatNumber(totalCandidates.length)} · ${formatNumber(applied)} applied · ${formatNumber(skipped.length)} skipped`;
      renderMaintenanceSession();
    };
    const reflectCandidateProgress = ({ candidate, status, error }) => {
      if (!candidate) return;
      if (status === "applied") {
        state.maintenance.applyStates.delete(candidate.candidateId);
        state.maintenance.selected.delete(candidate.candidateId);
        state.maintenance.pendingCandidates = state.maintenance.pendingCandidates
          .filter((item) => item.candidateId !== candidate.candidateId);
        const packAnalysis = state.maintenance.analyses.pack;
        if (packAnalysis) packAnalysis.candidates = packAnalysis.candidates
          .filter((item) => item.candidateId !== candidate.candidateId);
        state.maintenance.relationDraftStates.delete(candidate.candidateId);
        state.maintenance.relationReviewStates.delete(candidate.candidateId);
        state.maintenance.candidateReviewStates.delete(candidate.candidateId);
      } else {
        state.maintenance.applyStates.set(candidate.candidateId, { status, message: error || null });
      }
    };
    const appliedResult = await applyMaintenanceCandidates(candidates, ({ index, applied, skipped, candidate, status, error }) => {
      reflectCandidateProgress({ candidate, status, error });
      reportProgress(index, applied, skipped);
    });
    const rejectionResult = await applyRelationRejections(rejections, ({ index, applied, skipped, candidate, status, error }) => {
      reflectCandidateProgress({ candidate, status, error });
      reportProgress(candidates.length + index, appliedResult.applied + applied, [
        ...appliedResult.skipped,
        ...skipped,
      ]);
    });
    const suppressionResult = await applyRelationSuppressions(suppressions, ({ index, applied, skipped, candidate, status, error }) => {
      reflectCandidateProgress({ candidate, status, error });
      reportProgress(candidates.length + rejections.length + index, appliedResult.applied + rejectionResult.applied + applied, [
        ...appliedResult.skipped,
        ...rejectionResult.skipped,
        ...skipped,
      ]);
    });
    result = {
      applied: appliedResult.applied + rejectionResult.applied + suppressionResult.applied,
      appliedCandidateIds: [
        ...appliedResult.appliedCandidateIds,
        ...rejectionResult.appliedCandidateIds,
        ...suppressionResult.appliedCandidateIds,
      ],
      skipped: [
        ...appliedResult.skipped,
        ...rejectionResult.skipped,
        ...suppressionResult.skipped,
      ],
    };
    const byCandidateId = new Map(totalCandidates.map((candidate) => [candidate.candidateId, candidate]));
    for (const candidateId of appliedResult.appliedCandidateIds) {
      const candidate = byCandidateId.get(candidateId);
      if (candidate) maintenanceOutcome(candidate.operation).applied += 1;
    }
    maintenanceOutcome("relation").rejected += rejectionResult.applied;
    maintenanceOutcome("relation").suppressed += suppressionResult.applied;
    for (const skipped of result.skipped) {
      const candidate = byCandidateId.get(skipped.candidateId);
      if (candidate) {
        const outcome = maintenanceOutcome(candidate.operation);
        outcome.skipped += 1;
        outcome.issues.push(skipped);
      }
    }
    await loadOverview();
    const outcomeText = `${formatNumber(result.applied)} applied · ${formatNumber(result.skipped.length)} skipped`;
    byId("maintenance-status").textContent = `${t("Optimization completed")} · ${outcomeText}`;
    if (result.skipped.length > 0) {
      showError(new Error(`${result.skipped.length} maintenance proposal${result.skipped.length === 1 ? " was" : "s were"} skipped. First issue: ${result.skipped[0].message}`));
    }
  } catch (error) {
    byId("maintenance-status").textContent = `Optimization failed after ${formatNumber(result.applied)} applied · ${formatNumber(result.skipped.length)} skipped`;
    showError(error);
  } finally {
    state.maintenance.busy = false;
    state.maintenance.activity = null;
    renderMaintenanceSession();
  }
}

async function runMaintenanceConvergence() {
  if (
    maintenanceConvergenceActive
    || state.maintenance.busy
    || !maintenanceAvailable()
    || maintenanceTargetBlocked(maintenanceControllerOwner(), MAINTENANCE_OWNER.CONVERGENCE)
  ) return;
  maintenanceConvergenceActive = true;
  state.maintenance.busy = true;
  state.maintenance.activity = t("Working");
  state.maintenance.convergence = { running: true, report: null, steps: 0, completedAt: null, error: null };
  const maxSteps = 512;
  try {
    renderMaintenanceSession();
    renderAutomationStatus();
    for (let step = 0; step < maxSteps; step += 1) {
      state.maintenance.activity = currentLanguage === "zh"
        ? `正在推进第 ${formatNumber(step + 1)} 个工作单元`
        : `Advancing bounded job ${formatNumber(step + 1)}`;
      byId("maintenance-status").textContent = state.maintenance.activity;
      const response = await maintenanceMutation("/api/maintenance/converge", {});
      state.maintenance.convergence.steps += response.report?.jobsAdvanced || 0;
      state.maintenance.convergence.report = mergeConvergenceReport(
        state.maintenance.convergence.report,
        response.report || {},
      );
      state.maintenance.relationReviews = response.reviews || [];
      renderRelationReviews();
      renderAutomationStatus();
      await new Promise((resolve) => window.requestAnimationFrame(resolve));
      if (convergenceSettled(response)) {
        state.maintenance.convergence.running = false;
        state.maintenance.convergence.completedAt = new Date().toISOString();
        break;
      }
    }
    if (state.maintenance.convergence.running) {
      state.maintenance.convergence.running = false;
      throw new Error(currentLanguage === "zh"
        ? "本次已达到 512 个工作单元的安全上限；可以再次点击立即运行继续收敛。"
        : "This run reached the 512-job safety bound; choose Run now again to continue convergence.");
    }
    await Promise.all([loadRelationReviews(), loadOverview()]);
    renderMaintenanceStatus(await api("/api/maintenance"));
  } catch (error) {
    state.maintenance.convergence.error = {
      message: error.message || String(error),
      occurredAt: new Date().toISOString(),
    };
  } finally {
    state.maintenance.convergence.running = false;
    maintenanceConvergenceActive = false;
    state.maintenance.busy = false;
    state.maintenance.activity = null;
    renderMaintenanceSession();
    renderAutomationStatus();
  }
}

async function startMaintenanceSession() {
  if (
    state.maintenance.busy
    || !maintenanceAvailable()
    || maintenanceTargetBlocked(maintenanceControllerOwner(), MAINTENANCE_OWNER.MANUAL)
  ) return;
  resetMaintenanceSession();
  state.maintenance.session.state = "active";
  state.maintenance.session.startedAt = new Date().toISOString();
  byId("maintenance-status").textContent = t("Maintenance session started");
  renderMaintenanceSession();
  await scanMaintenance({ trigger: "primary" });
}

async function advanceMaintenancePhase() {
  if (!maintenanceSessionActive() || state.maintenance.busy) return;
  const candidates = maintenanceCandidates();
  const unresolved = maintenanceUnresolvedCandidates();
  if (unresolved.length > 0) {
    const confirmed = await confirmAction({
      title: currentLanguage === "zh" ? "跳过未应用的提案？" : "Continue without applying remaining proposals?",
      description: currentLanguage === "zh"
        ? `本段还有 ${formatNumber(unresolved.length)} 个未审提案。它们会按跳过处理且不会写入；下一维护段会重新扫描实际库存。`
        : `${formatNumber(unresolved.length)} proposals remain unreviewed. They will be skipped and not written; the next maintenance pass will rescan the actual inventory.`,
      confirmLabel: t("Continue"),
    });
    if (!confirmed) return;
  }
  await completeMaintenancePhase({ skippedProposals: candidates.length });
}

async function skipMaintenancePhase() {
  if (!maintenanceSessionActive() || state.maintenance.busy) return;
  const pass = maintenancePassConfig();
  const candidates = maintenanceCandidates();
  const confirmed = await confirmAction({
    title: currentLanguage === "zh" ? `跳过${t(pass.label)}？` : `Skip ${t(pass.label)}?`,
    description: currentLanguage === "zh"
      ? "不会再调用模型或写入页面。本段未应用提案将被丢弃；下一维护段会重新扫描实际库存。"
      : "No additional model call or Page write will occur. Unapplied proposals in this pass are discarded; the next pass rescans the actual inventory.",
    confirmLabel: t("Skip this stage"),
  });
  if (!confirmed) return;
  await completeMaintenancePhase({ skippedProposals: candidates.length });
}

async function completeMaintenancePhase({ skippedProposals = 0 } = {}) {
  const candidates = maintenanceCandidates();
  const skippedByOperation = new Map();
  for (const candidate of candidates) {
    skippedByOperation.set(candidate.operation, (skippedByOperation.get(candidate.operation) || 0) + 1);
  }
  for (const phase of maintenancePassPhases()) {
    const outcome = maintenanceOutcome(phase);
    outcome.skipped += skippedByOperation.get(phase) || 0;
    outcome.completed = true;
  }
  const passOrder = maintenancePassConfig().order;
  const nextPass = Object.entries(MAINTENANCE_PASSES)
    .find(([, config]) => config.order === passOrder + 1)?.[0];
  if (nextPass) {
    state.maintenance.pass = nextPass;
    state.maintenance.phase = maintenancePassPhases(nextPass)[0];
    state.maintenance.workflowStage = "scan";
    resetCurrentMaintenanceWork();
    renderMaintenanceSession();
    await scanMaintenance();
    return;
  }
  state.maintenance.session.state = "complete";
  state.maintenance.session.completedAt = new Date().toISOString();
  renderMaintenanceSession();
}

async function rescanMaintenancePhase() {
  if (!maintenanceSessionActive() || state.maintenance.busy) return;
  const hasAnalysis = Boolean(state.maintenance.analyses[maintenancePhase()]);
  if (hasAnalysis) {
    const confirmed = await confirmAction({
      title: currentLanguage === "zh" ? "重新扫描本阶段？" : "Rescan this stage?",
      description: currentLanguage === "zh"
        ? "重新扫描会丢弃本阶段尚未应用的提案，并从当前 Store 重建工作集。"
        : "Rescanning discards unapplied proposals for this stage and rebuilds the work set from the current Store.",
      confirmLabel: t("Rescan this stage"),
    });
    if (!confirmed) return;
  }
  await scanMaintenance({ trigger: "rescan" });
}

async function cancelMaintenanceSession() {
  if (!maintenanceSessionActive() || state.maintenance.busy) return;
  const confirmed = await confirmAction({
    title: t("End this maintenance session?"),
    description: t("No additional Page writes will occur. Unapplied proposals remain unapplied."),
    confirmLabel: t("End session"),
  });
  if (!confirmed) return;
  resetMaintenanceSession();
  renderMaintenanceSession();
}

async function runMaintenancePrimaryAction() {
  const action = currentMaintenanceAction();
  if (action === "start") return startMaintenanceSession();
  if (action === "scan") return scanMaintenance();
  if (action === "analyze") return analyzeMaintenance();
  if (action === "apply") return optimizeMaintenanceSelection();
  return advanceMaintenancePhase();
}

async function activateView(name, { reload = false, history = true, focus = false } = {}) {
  const previous = state.activeView;
  name = navigation.select(name, { history, focus });
  state.activeView = name;
  overviewActions.setActive(name === "overview");
  scheduleMaintenanceStatusPoll();
  schedulePagesPoll();
  if (name === "overview" && (reload || previous !== name)) await requestActivity.load();
  if (name === "pages" && (!state.pages.loaded || byId("query").value.trim() === state.pages.appliedQuery)) {
    await loadPages({ refresh: reload || state.pages.loaded, quiet: state.pages.loaded && !reload });
  }
  if (name === "query") await queryView.load({ reload });
  if (name === "maintenance") await loadMaintenance({ reload });
  if (name === "context-hub") await contextHub.load();
  if (name === "health") {
    await healthView.load({ reload });
  }
  if (name === "access" && (reload || !accessView.loaded)) await loadAccess();
}

async function openScope(namespace) {
  state.pages.scope = namespace;
  byId("query").value = "";
  renderPageScopeOptions();
  resetPages();
  await activateView("pages", { reload: true });
}

async function refresh({ initial = false } = {}) {
  const name = state.activeView;
  try {
    await Promise.all([loadRuntimeControl(), loadOverview(), (async () => {
      if (name === "overview") await Promise.all([
        requestActivity.load(),
        initial ? Promise.resolve() : overviewActions.load({ force: true }),
      ]);
      if (name === "pages") { resetPages(); await loadPages(); }
      if (name === "query") await queryView.load({ reload: true });
      if (name === "maintenance") await loadMaintenance({ reload: true });
      if (name === "context-hub") await contextHub.load();
      if (name === "health") {
        await healthView.load({ reload: true });
        await retentionView.refreshIfOpen();
      }
      if (name === "access") await loadAccess();
    })()]);
  } catch (error) { showError(error); }
}

function rerenderForLocale() {
  localClientSetup.rerender();
  clientAccessView.rerender();
  pageInspector.rerender();
  overviewActions.render();
  requestActivity.render();
  renderMaintenanceSettingsState();
  if (maintenanceSettingsSession.loaded) updateMaintenanceSettingsSummaries();
  accessView.render();
  contextHub.render();
  if (state.overview) renderOverview(state.overview);
  const currentPage = state.pages.pageCache.get(state.pages.page);
  if (currentPage) renderPages(currentPage, state.pages.page);
  if (state.governance.loaded) renderGovernance({ hits: state.governance.hits, nextCursor: state.governance.cursor });
  queryView.rerender();
  if (state.maintenance.loaded) {
    renderAutomationStatus();
    renderMaintenanceSession();
    renderRelationReviews();
  }
  renderArchiveSession();
  healthView.rerender();
  retentionView.rerender();
}

async function loadRuntimeControl() {
  const control = byId("runtime-restart");
  const status = await api("/api/runtime");
  control.hidden = !status.lifecycle.managed;
  control.disabled = !status.lifecycle.ownsProcess;
  control.title = status.lifecycle.ownsProcess
    ? t("Restart the PCP Runtime managed by this Console")
    : t("This Console does not own the current Runtime");
  control.setAttribute("aria-label", control.title);
}

async function restartRuntime() {
  if (!await confirmAction({ title: t("Restart Runtime?"), description: t("Active PCP calls may be interrupted. Stored memories are retained."), confirmLabel: t("Restart Runtime") })) return;
  const control = byId("runtime-restart");
  control.disabled = true;
  control.classList.add("is-loading");
  try {
    await api("/api/runtime/restart", {
      method: "POST",
      headers: { "X-PCP-Console": "1" },
    });
    await refresh();
  } catch (error) {
    showError(error);
    await loadRuntimeControl().catch(() => {});
  } finally {
    control.classList.remove("is-loading");
  }
}

async function refreshFromControl() {
  const control = byId("refresh");
  control.disabled = true;
  control.classList.add("is-loading");
  try {
    await refresh();
  } finally {
    control.classList.remove("is-loading");
    control.disabled = false;
  }
}

const navigation = createConsoleNavigation({
  tabs: [...document.querySelectorAll(".tabs .tab")], views: [...document.querySelectorAll("main > .view")],
  host: window, onNavigate: activateView, onError: showError,
});
state.activeView = navigation.select(navigation.locationView(), { history: false });
overviewActions.setActive(state.activeView === "overview");
schedulePagesPoll();
document.addEventListener("visibilitychange", () => {
  schedulePagesPoll();
  if (!document.hidden && state.activeView === "pages" && state.pages.loaded
    && byId("query").value.trim() === state.pages.appliedQuery) {
    void loadPages({ refresh: true, quiet: true });
  }
});
document.querySelectorAll("[data-open-view]").forEach(button => {
  button.addEventListener("click", () => activateView(button.dataset.openView).catch(showError));
});
byId("maintenance-review-jump").addEventListener("click", () => {
  const section = byId("maintenance-relation-review");
  section.tabIndex = -1; section.focus({ preventScroll: true });
  section.scrollIntoView({ behavior: "smooth", block: "start" });
});
window.addEventListener("beforeunload", event => {
  if (contextHub.hasUnsavedChanges() || pageInspector.hasUnsavedChanges() || maintenanceSettingsSession.protected
      || clientAccessView.hasPendingAction() || state.maintenance.reviewCommitBusy
      || state.maintenance.reviewDecisions.size || state.maintenance.consolidationDrafts.size) {
    event.preventDefault(); event.returnValue = "";
  }
});
document.querySelectorAll("[data-maintenance-workspace]").forEach((tab) => {
  tab.addEventListener("click", () => setMaintenanceWorkspaceTab(tab.dataset.maintenanceWorkspace));
  tab.addEventListener("keydown", (event) => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const tabs = [...document.querySelectorAll("[data-maintenance-workspace]")];
    const current = tabs.indexOf(tab);
    const target = event.key === "Home"
      ? 0
      : event.key === "End"
        ? tabs.length - 1
        : (current + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
    setMaintenanceWorkspaceTab(tabs[target].dataset.maintenanceWorkspace, { focus: true });
  });
});
byId("refresh").addEventListener("click", () => refreshFromControl().catch(showError));
byId("runtime-restart").addEventListener("click", restartRuntime);
byId("enrollment-open").addEventListener("click", () => clientAccessView.open());
byId("access-client-settings").addEventListener("click", () => clientAccessView.open());
byId("client-context-permissions").addEventListener("click", async () => {
  byId("enrollment-dialog").close();
  await activateView("context-hub");
  contextHub.openPolicies();
});
byId("scope-query").addEventListener("input", renderScopeRows);
byId("error-dismiss").addEventListener("click", () => { byId("error").hidden = true; });
byId("enrollment-close").addEventListener("click", () => byId("enrollment-dialog").close());
byId("page-search").addEventListener("submit", (event) => {
  event.preventDefault();
  resetPages();
  loadPages().catch(showError);
});
byId("page-sort-direction").addEventListener("click", () => {
  setPageSortDirection(byId("page-sort-direction").dataset.direction !== "descending");
  resetPages();
  loadPages().catch(showError);
});
byId("page-filter-toggle").addEventListener("click", () => togglePageMenu("page-filter-toggle", "page-filter-menu"));
byId("page-sort-options").addEventListener("click", () => togglePageMenu("page-sort-options", "page-sort-menu"));
byId("page-filter-options").addEventListener("click", (event) => {
  const choice = event.target.closest("button[data-page-scope]");
  if (!choice) return;
  state.pages.scope = choice.dataset.pageScope;
  renderPageScopeOptions();
  closePageMenus();
  resetPages();
  loadPages().catch(showError);
});
byId("page-role-options").addEventListener("click", (event) => {
  const choice = event.target.closest("button[data-page-role]");
  if (!choice) return;
  state.pages.role = choice.dataset.pageRole;
  renderPageScopeOptions();
  closePageMenus();
  resetPages();
  loadPages().catch(showError);
});
byId("page-with-summary").addEventListener("change", (event) => {
  state.pages.withSummary = event.target.checked;
  renderPageScopeOptions();
  resetPages();
  loadPages().catch(showError);
});
byId("page-active-filters").addEventListener("click", (event) => {
  const key = event.target.closest("button[data-remove-filter]")?.dataset.removeFilter;
  if (!["scope", "role", "withSummary"].includes(key)) return;
  state.pages[key] = key === "withSummary" ? false : "";
  renderPageScopeOptions();
  resetPages();
  loadPages().catch(showError);
});
byId("page-sort-options-list").addEventListener("click", (event) => {
  const choice = event.target.closest("button[data-page-sort-key]");
  if (!choice) return;
  state.pages.sortKey = choice.dataset.pageSortKey;
  renderPageSortOptions();
  closePageMenus();
  resetPages();
  loadPages().catch(showError);
});
byId("governance-scope").addEventListener("change", (event) => {
  resetGovernance({ status: "archived", scope: event.target.value });
  loadGovernance().catch(showError);
});
byId("governance-refresh").addEventListener("click", () => loadGovernance({ reload: true }).catch(showError));
byId("governance-more").addEventListener("click", () => loadGovernance({ append: true }).catch(showError));
byId("maintenance-archive-library").addEventListener("toggle", (event) => {
  if (event.target.open) loadGovernance().catch(showError);
});
document.addEventListener("click", (event) => {
  if (!event.target.closest(".page-control-menu")) closePageMenus();
});
byId("pages-previous").addEventListener("click", () => loadPages({ page: state.pages.page - 1 }).catch(showError));
byId("pages-next").addEventListener("click", () => loadPages({ page: state.pages.page + 1 }).catch(showError));
byId("pages-jump").addEventListener("submit", (event) => {
  event.preventDefault();
  const page = pageJump(byId("pages-current").value, state.pages.total, pageLimit);
  if (page !== null) loadPages({page}).catch(showError);
});
byId("maintenance-start").addEventListener("click", () => runMaintenanceConvergence().catch(showError));
byId("maintenance-scene-alert-retry").addEventListener("click", () => runMaintenanceConvergence().catch(showError));
byId("maintenance-review-undo-all").addEventListener("click", undoAllMaintenanceReviews);
byId("maintenance-review-commit").addEventListener("click", () => commitMaintenanceReviewSession().catch(showError));
byId("maintenance-manual-start").addEventListener("click", () => startMaintenanceSession().catch(showError));
byId("maintenance-primary").addEventListener("click", () => runMaintenancePrimaryAction().catch(showError));
byId("maintenance-skip").addEventListener("click", () => skipMaintenancePhase().catch(showError));
byId("maintenance-retry-failed").addEventListener("click", () => retryFailedMaintenanceBatches().catch(showError));
byId("maintenance-rescan").addEventListener("click", () => rescanMaintenancePhase().catch(showError));
byId("maintenance-cancel").addEventListener("click", () => cancelMaintenanceSession().catch(showError));
byId("maintenance-start-new").addEventListener("click", () => runMaintenanceConvergence().catch(showError));
byId("archive-start").addEventListener("click", () => startArchiveSession().catch(showError));
byId("archive-analyze").addEventListener("click", () => analyzeArchiveCandidates().catch(showError));
byId("archive-retry-failed").addEventListener("click", () => analyzeArchiveCandidates({ retryFailed: true }).catch(showError));
byId("archive-apply").addEventListener("click", () => applyArchiveSelection().catch(showError));
byId("archive-rescan").addEventListener("click", () => scanArchiveCandidates().catch(showError));
byId("archive-finish").addEventListener("click", () => finishArchiveSession().catch(showError));
byId("archive-start-new").addEventListener("click", () => startArchiveSession().catch(showError));
byId("maintenance-settings-form").addEventListener("submit", saveMaintenanceSettings);
byId("maintenance-settings-form").addEventListener("invalid", (event) => {
  for (let parent = event.target.parentElement; parent; parent = parent.parentElement) {
    if (parent.tagName === "DETAILS") parent.open = true;
  }
  maintenanceSettingsSession.error = new Error(event.target.validationMessage);
  renderMaintenanceSettingsState();
}, true);
byId("maintenance-settings-form").addEventListener("input", () => { updateMaintenanceSettingsSummaries(); maintenanceSettingsSession.touch(); });
byId("maintenance-settings-form").addEventListener("change", () => { updateMaintenanceSettingsSummaries(); maintenanceSettingsSession.touch(); });
byId("maintenance-settings-retry").addEventListener("click", () => loadMaintenancePreferences());
byId("maintenance-settings-check").addEventListener("click", () => loadMaintenancePreferences({ reconcile: true }));
byId("health-window").addEventListener("change", () => healthView.load({ reload: true }).catch(showError));
setMaintenanceWorkspaceTab(state.maintenance.workspaceTab);
refresh({ initial: true });
clientAccessView.load();
window.setInterval(() => {
  clientAccessView.load();
  if (!document.hidden) scopeMetadata.refresh().catch(() => {});
}, 3000);
