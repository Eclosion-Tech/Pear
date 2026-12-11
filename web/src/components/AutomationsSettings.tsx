"use client";

import Link from "next/link";
import { settingsHref } from "@/src/lib/settingsNavigation";
import { useMemo, useState } from "react";
import { useSpacetimeDB, useTable } from "spacetimedb/react";
import { tables } from "@/src/module_bindings";
import {
  useAutomationControlData,
  useDisableAutomation,
  useEnableAutomation,
  useSetAutomationMode,
  useValidateAutomation,
  type AutomationActionRow,
  type AutomationCapabilityRow,
  type AutomationConditionRow,
  type AutomationEventRow,
  type AutomationRuleRow,
  type AutomationRunLogRow,
} from "@/src/hooks/useAutomations";
import { useCurrentUser } from "@/src/hooks/useUser";
import { useOrchaJobs, type OrchaJobRow } from "@/src/hooks/useOrcha";
import { OrchaJobCard } from "@/src/components/OrchaJobCard";
import {
  canManageAutomation,
  liveAutomationBlockers,
  prettyAutomationJson,
} from "@/src/lib/automationControl";

type RuleControl = "validate" | "approve" | "dry-run" | "enable" | "disable";

export function AutomationsSettings({ ruleId, runId }: { ruleId?: string | null; runId?: string | null } = {}) {
  const data = useAutomationControlData();
  const { identity } = useSpacetimeDB();
  const { user } = useCurrentUser();
  const [people] = useTable(tables.user);
  const [aiProfiles] = useTable(tables.ai_user_profile);

  const rules = useMemo(
    () =>
      data.rules
        .slice()
        .sort((a, b) =>
          a.updatedAt.microsSinceUnixEpoch < b.updatedAt.microsSinceUnixEpoch
            ? 1
            : -1,
        ),
    [data.rules],
  );

  function principalName(hex: string): string {
    const ai = aiProfiles.find((profile) => profile.identity.toHexString() === hex);
    if (ai) return ai.displayName;
    const person = people.find((candidate) => candidate.identity.toHexString() === hex);
    return person?.name || person?.email || `${hex.slice(0, 8)}…`;
  }

  const latestByRule = useMemo(() => {
    const latest = new Map<bigint, AutomationEventRow>();
    for (const event of data.events) {
      const previous = latest.get(event.automationId);
      if (!previous || newestEventFirst(event, previous) < 0) {
        latest.set(event.automationId, event);
      }
    }
    return latest;
  }, [data.events]);

  const rule = rules.find(row => String(row.id) === ruleId);
  function renderView() {
    if (!data.isReady) return <p role="status">Loading automations…</p>;
    if (ruleId != null || runId != null) {
      if (!rule) return <p>Automation unavailable.</p>;
      const events = data.events.filter(event => event.automationId === rule.id)
        .sort(newestEventFirst);
      if (runId != null) {
        if (!data.eventsReady) return <p role="status">Loading run…</p>;
        const event = events.find(event => String(event.id) === runId);
        if (!event) return <p>This run is unavailable for this automation.</p>;
        return <>
          <Link href={settingsHref("automations", { rule: rule.id })} className="text-sm hover:underline">{rule.name}</Link>
          <h3 className="my-3 text-lg font-semibold">Run #{runId}</h3>
          <AutomationHistory events={[event]} logs={data.runLogs.filter(log => log.queueId === event.id)} />
        </>;
      }
      return <AutomationRuleCard key={ruleId} rule={rule}
        actions={data.actions.filter(row => row.automationId === rule.id).sort((a, b) => a.order - b.order)}
        conditions={data.conditions.filter(row => row.automationId === rule.id).sort((a, b) => a.order - b.order)}
        capabilities={data.capabilities.filter(row => row.automationId === rule.id)}
        events={events}
        manageable={canManageAutomation({ currentIdentityHex: identity?.toHexString(), createdByHex: rule.createdBy.toHexString(), isAdmin: user?.isAdmin ?? false })}
        creatorName={principalName(rule.createdBy.toHexString())} runAsName={principalName(rule.runAs.toHexString())}
      />;
    }
    if (!rules.length) return <p>No automation drafts yet. Ask an AI user to draft one for review.</p>;
    return <ul className="divide-y divide-neutral-200 border-y border-neutral-200 dark:divide-neutral-800 dark:border-neutral-800">
      {rules.map(rule => {
        const latest = latestByRule.get(rule.id);
        return <li key={String(rule.id)} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 py-3 sm:grid-cols-[minmax(0,1fr)_6rem_7rem]">
          <Link className="min-w-0 hover:underline" href={settingsHref("automations", { rule: rule.id })}>
            <span className="block break-words font-semibold">{rule.name}</span>
            <span className="mt-0.5 block text-xs text-neutral-500 dark:text-neutral-400">{scheduleLabel(rule)}</span>
          </Link>
          <span className="text-xs">{rule.enabled ? "Enabled" : "Disabled"}{rule.mode.tag === "DryRun" && " · Dry run"}</span>
          {latest ? <Link href={settingsHref("automations", { rule: rule.id, run: latest.id })}
            className="w-fit rounded hover:underline" aria-label={`${rule.name}, latest run: ${latest.status.tag}`}>
            <RunStatus event={latest} />
          </Link> : <span className="text-xs text-neutral-500">{data.eventsReady ? "No runs yet" : "Loading runs…"}</span>}
        </li>;
      })}
    </ul>;
  }

  return <section className="text-sm">
    {ruleId != null || runId != null
      ? <Link className="mb-4 inline-block text-neutral-500 hover:underline" href={settingsHref("automations")}>← Automations</Link>
      : <h2 className="mb-5 text-xl font-semibold tracking-tight">Automations</h2>}
    {renderView()}
  </section>;
}

function newestEventFirst(a: AutomationEventRow, b: AutomationEventRow) {
  const time = b.createdAt.microsSinceUnixEpoch - a.createdAt.microsSinceUnixEpoch;
  if (time !== 0n) return time > 0n ? 1 : -1;
  return a.id === b.id ? 0 : a.id > b.id ? -1 : 1;
}

function scheduleLabel(rule: AutomationRuleRow): string {
  const kind = rule.scheduleKind.tag;
  if (kind === "None") return rule.triggerKind.tag;
  try {
    const config = JSON.parse(rule.scheduleConfig);
    if (kind === "Cron" && typeof config.expression === "string") {
      const daily = /^(\d{1,2}) (\d{1,2}) \* \* \*$/.exec(config.expression.trim());
      if (daily) return `Daily at ${daily[2].padStart(2, "0")}:${daily[1].padStart(2, "0")} · ${rule.timezone}`;
      return `${config.expression} · ${rule.timezone}`;
    }
    if (kind === "Interval" && config.interval_seconds) return `Every ${config.interval_seconds}s`;
    if (kind === "OneShot" && config.run_at_micros) return new Date(Number(config.run_at_micros) / 1000).toLocaleString();
  } catch {
    // Older drafts can contain incomplete schedule configurations.
  }
  return kind;
}

function RunStatus({ event }: { event: AutomationEventRow }) {
  const status = event.status.tag;
  const tone = status === "Failed" ? "error" : status === "Completed" ? "enabled" : status === "Running" ? "running" : "disabled";
  return <StatusBadge tone={tone}>{status}</StatusBadge>;
}

function AutomationRuleCard({
  rule,
  actions,
  conditions,
  capabilities,
  events,
  manageable,
  creatorName,
  runAsName,
}: {
  rule: AutomationRuleRow;
  actions: AutomationActionRow[];
  conditions: AutomationConditionRow[];
  capabilities: AutomationCapabilityRow[];
  events: AutomationEventRow[];
  manageable: boolean;
  creatorName: string;
  runAsName: string;
}) {
  const validateAutomation = useValidateAutomation();
  const setAutomationMode = useSetAutomationMode();
  const enableAutomation = useEnableAutomation();
  const disableAutomation = useDisableAutomation();
  const [expanded, setExpanded] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [busy, setBusy] = useState<RuleControl | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const blockers = liveAutomationBlockers(actions);
  const isLive = rule.mode.tag === "Live";

  async function runControl(control: RuleControl) {
    setBusy(control);
    setError(null);
    setNotice(null);
    try {
      if (control === "validate") {
        await validateAutomation({ automationId: rule.id });
        setNotice("Validation passed.");
        return;
      }

      if (control === "approve") {
        if (blockers.length > 0) {
          throw new Error(
            `${blockers.join(", ")} cannot run Live until the worker executor exists.`,
          );
        }
        const actionSummary = actions
          .map((action) => `• ${action.actionKind.tag}`)
          .join("\n");
        const capabilitySummary = capabilities.length
          ? capabilities
              .map((capability) => `• ${capability.capabilityKind.tag}`)
              .join("\n")
          : "• None recorded";
        const confirmed = window.confirm(
          `Approve “${rule.name}” for Live execution?\n\n${rule.canonicalDescription}` +
            `\n\nActions:\n${actionSummary || "• None"}` +
            `\n\nCapabilities:\n${capabilitySummary}` +
            "\n\nApproval does not enable the rule.",
        );
        if (!confirmed) return;
        // Never turn a running DryRun rule live in place. Stop it first, then
        // require a separate explicit Enable action after approval.
        if (rule.enabled) {
          await disableAutomation({ automationId: rule.id });
        }
        await validateAutomation({ automationId: rule.id });
        await setAutomationMode({
          automationId: rule.id,
          mode: { tag: "Live" },
        });
        setNotice("Approved for Live execution. The rule remains disabled.");
        return;
      }

      if (control === "dry-run") {
        if (rule.enabled) {
          await disableAutomation({ automationId: rule.id });
        }
        await setAutomationMode({
          automationId: rule.id,
          mode: { tag: "DryRun" },
        });
        setNotice("Returned to DryRun. The rule remains disabled.");
        return;
      }

      if (control === "enable") {
        if (isLive) {
          const confirmed = window.confirm(
            `Enable Live automation “${rule.name}”? It can make workspace changes using ${runAsName}’s authority.`,
          );
          if (!confirmed) return;
        }
        await validateAutomation({ automationId: rule.id });
        await enableAutomation({ automationId: rule.id });
        setNotice(isLive ? "Live automation enabled." : "Dry-run automation enabled.");
        return;
      }

      await disableAutomation({ automationId: rule.id });
      setNotice("Automation disabled.");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  }

  return (
    <article className="overflow-hidden rounded-lg border border-neutral-200 bg-white dark:border-neutral-800 dark:bg-neutral-950">
      <div className="p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="truncate text-sm font-semibold text-neutral-900 dark:text-white">
                {rule.name}
              </h3>
              <StatusBadge tone={isLive ? "live" : "dry"}>{rule.mode.tag}</StatusBadge>
              <StatusBadge tone={rule.enabled ? "enabled" : "disabled"}>
                {rule.enabled ? "Enabled" : "Disabled"}
              </StatusBadge>
            </div>
            <p className="mt-1 text-sm text-neutral-600 dark:text-neutral-400">
              {rule.canonicalDescription || "No review description supplied."}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setExpanded((value) => !value)}
            className="shrink-0 rounded px-2 py-1 text-xs text-neutral-500 hover:bg-neutral-100 hover:text-neutral-800 dark:hover:bg-neutral-800 dark:hover:text-neutral-200"
          >
            {expanded ? "Hide graph" : "Review graph"}
          </button>
        </div>

        <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-xs sm:grid-cols-4">
          <Metadata label="Trigger" value={rule.triggerKind.tag} />
          <Metadata
            label="Schedule"
            value={
              rule.scheduleKind.tag === "None"
                ? "—"
                : `${rule.scheduleKind.tag} · ${rule.timezone}`
            }
          />
          <Metadata label="Created by" value={creatorName} />
          <Metadata label="Runs as" value={runAsName} />
        </dl>

        {blockers.length > 0 && (
          <p className="mt-3 rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
            Live blocked: {blockers.join(", ")} requires the off-module worker executor.
          </p>
        )}

        {expanded && (
          <div className="mt-4 space-y-4 border-t border-neutral-100 pt-4 dark:border-neutral-800">
            <ConfigBlock title="Trigger config" raw={rule.triggerConfig} />
            {rule.scheduleKind.tag !== "None" && (
              <ConfigBlock title="Schedule config" raw={rule.scheduleConfig} />
            )}
            <GraphRows
              title="Actions"
              empty="No actions — validation will fail."
              rows={actions.map((action) => ({
                id: action.id,
                label: action.actionKind.tag,
                raw: action.config,
              }))}
            />
            <GraphRows
              title="Conditions"
              empty="No conditions. Every matching trigger may run this rule."
              rows={conditions.map((condition) => ({
                id: condition.id,
                label: condition.conditionKind.tag,
                raw: condition.config,
              }))}
            />
            <GraphRows
              title="Capabilities"
              empty="No explicit capabilities recorded."
              rows={capabilities.map((capability) => ({
                id: capability.id,
                label: capability.capabilityKind.tag,
                raw: capability.scopeConfig,
              }))}
            />
          </div>
        )}

        <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-neutral-100 pt-3 dark:border-neutral-800">
          <ControlButton
            label="Validate"
            busy={busy === "validate"}
            disabled={!manageable || busy !== null}
            onClick={() => void runControl("validate")}
          />
          {!isLive ? (
            <ControlButton
              label="Approve Live"
              busy={busy === "approve"}
              disabled={!manageable || busy !== null || blockers.length > 0}
              strong
              onClick={() => void runControl("approve")}
            />
          ) : (
            <ControlButton
              label="Return to DryRun"
              busy={busy === "dry-run"}
              disabled={!manageable || busy !== null}
              onClick={() => void runControl("dry-run")}
            />
          )}
          {rule.enabled ? (
            <ControlButton
              label="Disable"
              busy={busy === "disable"}
              disabled={!manageable || busy !== null}
              onClick={() => void runControl("disable")}
            />
          ) : (
            <ControlButton
              label={isLive ? "Enable Live" : "Enable DryRun"}
              busy={busy === "enable"}
              disabled={!manageable || busy !== null}
              strong={isLive}
              onClick={() => void runControl("enable")}
            />
          )}
          <button
            type="button"
            onClick={() => setHistoryOpen((value) => !value)}
            className="ml-auto rounded px-2 py-1 text-xs text-neutral-500 hover:bg-neutral-100 hover:text-neutral-800 dark:hover:bg-neutral-800 dark:hover:text-neutral-200"
          >
            {historyOpen ? "Hide history" : `History (${events.length})`}
          </button>
        </div>

        {!manageable && (
          <p className="mt-2 text-xs text-neutral-400 dark:text-neutral-500">
            Only the creator or a workspace admin can manage this automation.
          </p>
        )}
        {notice && (
          <p className="mt-2 text-xs text-green-700 dark:text-green-400" role="status">
            {notice}
          </p>
        )}
        {error && (
          <p className="mt-2 text-xs text-red-700 dark:text-red-400" role="alert">
            {error}
          </p>
        )}
      </div>

      {historyOpen && <div className="border-t border-neutral-200 p-4 dark:border-neutral-800">
        {!events.length && <p className="text-xs text-neutral-500">No runs yet.</p>}
        <ul className="divide-y divide-neutral-100 dark:divide-neutral-800">
          {events.map(event => <li key={String(event.id)}>
            <Link href={settingsHref("automations", { rule: rule.id, run: event.id })}
              className="flex flex-wrap items-center gap-3 py-2 text-xs hover:underline">
              <RunStatus event={event} />Run #{String(event.id)} · {formatTimestamp(event.createdAt.microsSinceUnixEpoch)}
            </Link>
          </li>)}
        </ul>
      </div>}
    </article>
  );
}

/**
 * Job reference an `OrchaJob` action's run log carries in `result_json`
 * (`{ nonce, page_id, job_id }` when queued; `{ job_id, nonce, status, tasks }`
 * when the job finishes). The nonce is the stable link — older module builds
 * logged only the nonce, and a job row is found by it either way.
 */
function jobNonceFromLog(log: AutomationRunLogRow): string | null {
  try {
    const parsed = JSON.parse(log.resultJson) as { nonce?: unknown };
    return typeof parsed?.nonce === "string" && parsed.nonce.startsWith("automation-")
      ? parsed.nonce
      : null;
  } catch {
    return null;
  }
}

function AutomationHistory({
  events,
  logs,
}: {
  events: AutomationEventRow[];
  logs: AutomationRunLogRow[];
}) {
  const logsByQueue = new Map<bigint, AutomationRunLogRow[]>();
  for (const log of logs) {
    const list = logsByQueue.get(log.queueId) ?? [];
    list.push(log);
    logsByQueue.set(log.queueId, list);
  }
  // Run logs arrive newest-first; within one run read them in execution order.
  for (const list of logsByQueue.values()) {
    list.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }

  const { jobs } = useOrchaJobs();
  const jobsByNonce = useMemo(() => {
    const map = new Map<string, OrchaJobRow>();
    for (const job of jobs) {
      if (job.nonce) map.set(job.nonce, job);
    }
    return map;
  }, [jobs]);

  return (
    <div className="border-t border-neutral-200 bg-neutral-50 px-4 py-3 dark:border-neutral-800 dark:bg-neutral-900/40">
      {events.length === 0 ? (
        <p className="text-xs text-neutral-500 dark:text-neutral-400">No runs yet.</p>
      ) : (
        <ol className="space-y-3">
          {events.slice(0, 10).map((event) => (
            <li key={String(event.id)} className="text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <RunStatus event={event} />
                <span className="font-medium text-neutral-700 dark:text-neutral-300">
                  {event.triggerKind.tag}
                </span>
                <span className="text-neutral-400">
                  {formatTimestamp(event.createdAt.microsSinceUnixEpoch)}
                </span>
                {event.invokedBy && (
                  <span
                    className="text-neutral-400"
                    title={event.invokedBy.toHexString()}
                  >
                    by {event.invokedBy.toHexString().slice(0, 8)}…
                  </span>
                )}
                {event.idempotencyKey && (
                  <span className="text-neutral-400" title={event.idempotencyKey}>
                    retry {event.idempotencyKey.slice(0, 18)}
                    {event.idempotencyKey.length > 18 ? "…" : ""}
                  </span>
                )}
              </div>
              {event.error && (
                <p className="mt-1 text-red-700 dark:text-red-400">{event.error}</p>
              )}
              {(logsByQueue.get(event.id) ?? []).map((log) => (
                <div
                  key={String(log.id)}
                  className="mt-1 border-l-2 border-neutral-200 pl-2 text-neutral-500 dark:border-neutral-700 dark:text-neutral-400"
                >
                  <span className={log.success ? "" : "text-red-700 dark:text-red-400"}>
                    {log.dryRun ? "DryRun · " : "Live · "}
                    {log.message}
                  </span>
                  <span className="ml-2 text-neutral-400 dark:text-neutral-500">
                    {formatTimestamp(log.createdAt.microsSinceUnixEpoch)}
                  </span>
                </div>
              ))}
              {/* One card per job this run spawned — the actual work, with
                  task results/errors and each LLM task's tool-call trace. */}
              {[
                ...new Set(
                  (logsByQueue.get(event.id) ?? [])
                    .map(jobNonceFromLog)
                    .filter((nonce): nonce is string => nonce !== null),
                ),
              ].map((nonce) => {
                const job = jobsByNonce.get(nonce);
                return (
                  <div key={nonce} className="mt-2">
                    {job ? (
                      <OrchaJobCard job={job} defaultExpanded={job.status !== "complete"} />
                    ) : (
                      <p className="text-neutral-400 dark:text-neutral-500">
                        Job {nonce} not found — it may have been pruned, or its row
                        hasn&apos;t synced yet.
                      </p>
                    )}
                  </div>
                );
              })}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

function Metadata({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-neutral-400 dark:text-neutral-500">{label}</dt>
      <dd className="truncate font-medium text-neutral-700 dark:text-neutral-300" title={value}>
        {value}
      </dd>
    </div>
  );
}

function ConfigBlock({ title, raw }: { title: string; raw: string }) {
  return (
    <div>
      <h4 className="mb-1 text-xs font-semibold text-neutral-700 dark:text-neutral-300">
        {title}
      </h4>
      <pre className="max-h-40 overflow-auto rounded bg-neutral-100 p-2 text-[11px] text-neutral-600 dark:bg-neutral-900 dark:text-neutral-400">
        {prettyAutomationJson(raw)}
      </pre>
    </div>
  );
}

function GraphRows({
  title,
  empty,
  rows,
}: {
  title: string;
  empty: string;
  rows: Array<{ id: bigint; label: string; raw: string }>;
}) {
  return (
    <div>
      <h4 className="mb-1 text-xs font-semibold text-neutral-700 dark:text-neutral-300">
        {title}
      </h4>
      {rows.length === 0 ? (
        <p className="text-xs text-neutral-400 dark:text-neutral-500">{empty}</p>
      ) : (
        <div className="space-y-2">
          {rows.map((row) => (
            <div key={String(row.id)} className="rounded bg-neutral-50 p-2 dark:bg-neutral-900/60">
              <p className="text-xs font-medium text-neutral-700 dark:text-neutral-300">
                {row.label}
              </p>
              <pre className="mt-1 overflow-auto text-[11px] text-neutral-500 dark:text-neutral-400">
                {prettyAutomationJson(row.raw)}
              </pre>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function ControlButton({
  label,
  busy,
  disabled,
  strong = false,
  onClick,
}: {
  label: string;
  busy: boolean;
  disabled: boolean;
  strong?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={
        strong
          ? "rounded-md bg-neutral-900 px-2.5 py-1 text-xs font-medium text-white hover:bg-neutral-700 disabled:opacity-40 dark:bg-white dark:text-neutral-900 dark:hover:bg-neutral-200"
          : "rounded-md border border-neutral-200 px-2.5 py-1 text-xs text-neutral-700 hover:bg-neutral-50 disabled:opacity-40 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-800"
      }
    >
      {busy ? "Working…" : label}
    </button>
  );
}

function StatusBadge({
  children,
  tone,
}: {
  children: string;
  tone: "live" | "dry" | "enabled" | "disabled" | "error" | "running";
}) {
  const colors = {
    live: "bg-rose-100 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300",
    running: "bg-amber-100 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300",
    dry: "bg-sky-100 text-sky-700 dark:bg-sky-950/50 dark:text-sky-300",
    enabled: "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300",
    disabled: "bg-neutral-100 text-neutral-500 dark:bg-neutral-800 dark:text-neutral-400",
    error: "bg-red-100 text-red-700 dark:bg-red-950/50 dark:text-red-300",
  } as const;
  return (
    <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${colors[tone]}`}>
      {children}
    </span>
  );
}

function formatTimestamp(micros: bigint): string {
  return new Date(Number(micros / 1000n)).toLocaleString();
}
