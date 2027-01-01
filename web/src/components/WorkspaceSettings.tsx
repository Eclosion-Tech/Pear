"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { DisplayModeSettings } from "./DisplayMode";
import { useTheme } from "next-themes";
import { useAutomationRules } from "@/src/hooks/useAutomations";
import { useAiUserProfiles } from "@/src/hooks/useAiUsers";
import {
  settingsHref,
  settingsSections,
  type SettingsSection,
} from "@/src/lib/settingsNavigation";
import { AgentPolicySettings } from "@/src/components/AgentPolicySettings";
import { AiUsersSettings } from "@/src/components/AiUsersSettings";
import { ApiEndpointsSettings } from "@/src/components/ApiEndpointsSettings";
import { ExtensionsSettings } from "@/src/components/ExtensionsSettings";
import { MembersSettings } from "@/src/components/MembersSettings";
import { WorkspaceConnectionsPanel } from "@/src/components/WorkspaceConnectionsPanel";
import { NotionImportPanel } from "@/src/components/NotionImportPanel";
import { StorageUsagePanel } from "@/src/components/StorageUsagePanel";
import { AutomationsSettings } from "@/src/components/AutomationsSettings";
import { WorkspaceHealthSettings } from "@/src/components/WorkspaceHealthSettings";
import { GoogleCalendarSettings } from "@/src/components/GoogleCalendarSettings";
import { MailSettings } from "@/src/components/MailSettings";

type Props = {
  workspacePath: string;
  showHealth?: boolean;
  memberInvitations?: React.ReactNode;
};

export function WorkspaceSettings(props: Props) {
  return (
    <Suspense fallback={<p className="p-6 text-sm">Loading settings…</p>}>
      <SettingsLayout {...props} />
    </Suspense>
  );
}

function SettingsLayout({ workspacePath, showHealth = false, memberInvitations }: Props) {
  const params = useSearchParams();
  const requested = params?.get("section");
  const sections = settingsSections.filter(
    (section) => section.id !== "health" || showHealth,
  );
  const section =
    sections.find((item) => item.id === requested)?.id ?? "automations";
  const settingsPath = workspacePath + "/settings";
  return (
    <div data-workspace-settings className="h-full overflow-auto bg-white text-neutral-900 dark:bg-neutral-950 dark:text-neutral-100 md:flex md:overflow-hidden">
      <aside
        className={`${requested ? "hidden md:flex" : "flex"} w-full shrink-0 flex-col border-neutral-200 bg-neutral-50/70 dark:border-neutral-800 dark:bg-neutral-900/40 md:w-64 md:overflow-y-auto md:border-r`}
      >
        <div className="px-5 pb-2 pt-6">
          <Link
            href={workspacePath}
            className="text-xs text-neutral-500 hover:underline dark:text-neutral-400"
          >
            ← Back to workspace
          </Link>
          <h1 className="mt-4 text-2xl font-semibold tracking-tight">
            Settings
          </h1>
        </div>
        <SettingsNavigation
          key={params?.toString()}
          sections={sections}
          active={section}
        />
      </aside>
      <main
        data-settings-section={section}
        key={params?.toString()}
        className={`${requested ? "block" : "hidden md:block"} min-w-0 flex-1 md:overflow-y-auto`}
      >
        <div className="mx-auto w-full max-w-4xl px-4 py-5 sm:px-7 md:py-9 lg:px-10">
          <Link
            href={settingsPath}
            className="mb-5 inline-block text-sm text-neutral-500 hover:underline md:hidden"
          >
            ← All settings
          </Link>
          {section === "automations" && (
            <AutomationsSettings
              ruleId={params?.get("rule")}
              runId={params?.get("run")}
            />
          )}
          {section === "ai-users" && (
            <AiUsersSettings selectedUser={params?.get("user")} />
          )}
          {section === "agent-policy" && <AgentPolicySettings />}
          {section === "members" && <MembersSettings invitations={memberInvitations} />}
          {section === "workspaces" && <WorkspaceConnectionsPanel />}
          {section === "storage" && <StorageUsagePanel />}
          {section === "imports" && <NotionImportPanel />}
          {section === "health" && <WorkspaceHealthSettings />}
          {section === "calendar" && <GoogleCalendarSettings workspacePath={workspacePath} />}
          {section === "mail" && <MailSettings pageBasePath={workspacePath} />}
          {section === "extensions" && <ExtensionsSettings />}
          {section === "api" && <ApiEndpointsSettings />}
          {section === "appearance" && <Appearance />}
          {section === "about" && (
            <section>
              <h2 className="text-lg font-semibold">About Pear</h2>
              <p className="mt-2 text-sm text-neutral-500">
                Pear — self-hosted, relational-first workspace.
              </p>
            </section>
          )}
        </div>
      </main>
    </div>
  );
}

type Section = (typeof settingsSections)[number];
const navLink =
  "block rounded-md px-3 py-2 text-sm hover:bg-neutral-200/60 focus-visible:outline-offset-[-2px] dark:hover:bg-neutral-800";

function SettingsNavigation({
  sections,
  active,
}: {
  sections: Section[];
  active: SettingsSection;
}) {
  const [search, setSearch] = useState("");
  const query = search.trim().toLowerCase();
  const visible = sections.filter((s) =>
    (s.name + " " + s.terms + " " + s.group).toLowerCase().includes(query),
  );
  return (
    <nav aria-label="Settings" className="px-4 pb-5">
      <input
        aria-label="Search settings"
        type="search"
        placeholder="Search settings"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") setSearch("");
        }}
        className="my-3 w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm dark:border-neutral-700 dark:bg-neutral-950"
      />
      {Array.from(new Set(visible.map((s) => s.group))).map((group) => (
        <div key={group} className="mt-3">
          {group && (
            <h2 className="px-3 pb-1 text-xs font-semibold text-neutral-500 dark:text-neutral-400">
              {group}
            </h2>
          )}
          {visible
            .filter((s) => s.group === group)
            .map((s) => (
              <Link
                key={s.id}
                href={settingsHref(s.id)}
                aria-current={active === s.id ? "page" : undefined}
                onClick={() => setSearch("")}
                className={
                  navLink +
                  (active === s.id
                    ? " bg-neutral-200/70 font-semibold dark:bg-neutral-800"
                    : "")
                }
              >
                {s.name}
              </Link>
            ))}
        </div>
      ))}
      {query && (
        <ItemSearch
          query={query}
          hasSections={visible.length > 0}
          clear={() => setSearch("")}
        />
      )}
    </nav>
  );
}

function ItemSearch({
  query,
  hasSections,
  clear,
}: {
  query: string;
  hasSections: boolean;
  clear: () => void;
}) {
  const { rows: rules, ready: rulesReady } = useAutomationRules();
  const { profiles, isReady: profilesReady } = useAiUserProfiles();
  const matches = [
    ...rules.map((r) => ({
      name: r.name,
      kind: "Automation",
      href: settingsHref("automations", { rule: r.id }),
    })),
    ...profiles.map((p) => ({
      name: p.displayName,
      kind: "AI user",
      href: settingsHref("ai-users", { user: p.aiUserId }),
    })),
  ]
    .filter((item) => item.name.toLowerCase().includes(query))
    .sort((a, b) => a.name.localeCompare(b.name));
  if (!matches.length)
    return hasSections ? null : (
      <p role="status" className="p-3 text-sm text-neutral-500">
        {rulesReady && profilesReady
          ? "No matching settings or items."
          : "Searching workspace items…"}
      </p>
    );
  return (
    <div className="mt-4">
      <h2 className="px-3 pb-1 text-xs font-semibold text-neutral-500">
        Workspace items
      </h2>
      {matches.map((item) => (
        <Link
          key={item.href}
          href={item.href}
          onClick={clear}
          className={navLink}
        >
          <span className="block break-words">{item.name}</span>
          <span className="text-xs text-neutral-500">{item.kind}</span>
        </Link>
      ))}
    </div>
  );
}

function Appearance() {
  const { resolvedTheme, setTheme } = useTheme();
  return (
    <section className="mb-10">
      <h2 className="text-sm font-medium text-neutral-500 dark:text-neutral-400 uppercase tracking-wide mb-4">
        Appearance
      </h2>
      <div className="flex items-center justify-between py-3 border-b border-neutral-200 dark:border-neutral-800">
        <span className="text-neutral-700 dark:text-neutral-300">Theme</span>
        <div className="flex items-center gap-1 bg-neutral-100 dark:bg-neutral-800 rounded p-0.5">
          <button
            onClick={() => setTheme("light")}
            className={`px-3 py-1.5 rounded text-sm transition-colors ${resolvedTheme === "light" ? "bg-white dark:bg-neutral-700 shadow text-neutral-900 dark:text-white" : "text-neutral-500 hover:text-neutral-700 dark:hover:text-neutral-300"}`}
          >
            Light
          </button>
          <button
            onClick={() => setTheme("dark")}
            className={`px-3 py-1.5 rounded text-sm transition-colors ${resolvedTheme === "dark" ? "bg-white dark:bg-neutral-700 shadow text-neutral-900 dark:text-white" : "text-neutral-500 hover:text-neutral-700 dark:hover:text-neutral-300"}`}
          >
            Dark
          </button>
        </div>
      </div>
      <DisplayModeSettings />
    </section>
  );
}
