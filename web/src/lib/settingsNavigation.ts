export const settingsSections = [
  {
    id: "automations",
    name: "Automations",
    group: "AI & automation",
    terms: "rules schedules cron history failed runs",
  },
  {
    id: "ai-users",
    name: "AI users",
    group: "AI & automation",
    terms: "models providers bridge device prompts memory routines",
  },
  {
    id: "agent-policy",
    name: "Agent policy",
    group: "AI & automation",
    terms: "permissions agents delegation",
  },
  {
    id: "members",
    name: "Members",
    group: "Workspace",
    terms: "people invite roles access",
  },
  {
    id: "workspaces",
    name: "Workspaces",
    group: "Workspace",
    terms: "connections switch add",
  },
  {
    id: "storage",
    name: "Storage",
    group: "Workspace",
    terms: "files attachments usage quota",
  },
  {
    id: "imports",
    name: "Imports",
    group: "Workspace",
    terms: "Notion import pages",
  },
  {
    id: "health",
    name: "Workspace health",
    group: "Workspace",
    terms: "findings sensors",
  },
  { id: "calendar", name: "Google Calendar", group: "Integrations", terms: "events dates agenda import sync" },
  {
    id: "mail",
    name: "Mail",
    group: "Integrations",
    terms: "email mailbox IMAP inbox password",
  },
  {
    id: "extensions",
    name: "Extensions",
    group: "Integrations",
    terms: "MCP servers tools plugins grants",
  },
  {
    id: "api",
    name: "API endpoints",
    group: "Integrations",
    terms: "developer API keys routes",
  },
  {
    id: "appearance",
    name: "Appearance",
    group: "Personal",
    terms: "theme dark mode light mode display mode touch mode touchscreen standard",
  },
  { id: "about", name: "About Pear", group: "", terms: "about" },
] as const;

export type SettingsSection = (typeof settingsSections)[number]["id"];

export function settingsHref(
  section: SettingsSection,
  ids: { rule?: bigint; run?: bigint; user?: bigint } = {},
) {
  const params = new URLSearchParams({ section });
  for (const [key, id] of Object.entries(ids)) params.set(key, String(id));
  return "?" + params.toString();
}
