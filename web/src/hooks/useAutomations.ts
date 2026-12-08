"use client";

import { useReducer, useTable } from "spacetimedb/react";
import { reducers, tables } from "@/src/module_bindings";

import { useScopedTable } from "@/src/hooks/useScopedTable";
import type { AutomationEventQueue, AutomationRule } from "@/src/module_bindings/types";

export function useAutomationRules() {
  return useScopedTable<AutomationRule>(tables.automation_rule, "SELECT * FROM automation_rule", () => true);
}

export function useAutomationControlData() {
  const { rows: rules, ready: isReady } = useAutomationRules();
  const [actions] = useTable(tables.automation_action);
  const [conditions] = useTable(tables.automation_condition);
  const [capabilities] = useTable(tables.automation_capability);
  const { rows: events, ready: eventsReady } = useScopedTable<AutomationEventQueue>(
    tables.automation_event_queue, "SELECT * FROM automation_event_queue", () => true,
  );
  const [runLogs] = useTable(tables.automation_run_log);

  return { rules, actions, conditions, capabilities, events, runLogs, isReady, eventsReady };
}

export function useValidateAutomation() {
  return useReducer(reducers.validateAutomation);
}

export function useSetAutomationMode() {
  return useReducer(reducers.setAutomationMode);
}

export function useEnableAutomation() {
  return useReducer(reducers.enableAutomation);
}

export function useDisableAutomation() {
  return useReducer(reducers.disableAutomation);
}

export function useInvokeAutomation() {
  return useReducer(reducers.invokeAutomation);
}

export type AutomationControlData = ReturnType<typeof useAutomationControlData>;
export type AutomationRuleRow = AutomationControlData["rules"][number];
export type AutomationActionRow = AutomationControlData["actions"][number];
export type AutomationConditionRow = AutomationControlData["conditions"][number];
export type AutomationCapabilityRow = AutomationControlData["capabilities"][number];
export type AutomationEventRow = AutomationControlData["events"][number];
export type AutomationRunLogRow = AutomationControlData["runLogs"][number];
