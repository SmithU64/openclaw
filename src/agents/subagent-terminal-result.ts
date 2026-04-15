import type { SubagentRunOutcome } from "./subagent-announce.js";
import {
  SUBAGENT_ENDED_REASON_COMPLETE,
  SUBAGENT_ENDED_REASON_ERROR,
  type SubagentLifecycleEndedReason,
} from "./subagent-lifecycle-events.js";
import { loadSubagentRegistryFromDisk } from "./subagent-registry.store.js";
import type { SubagentRunRecord } from "./subagent-registry.types.js";

export type SubagentTerminalResultLookup = {
  runId?: string;
  childSessionKey?: string;
};

type SubagentTerminalResultBase = {
  runId: string;
  childSessionKey: string;
  endedAt?: number;
  outcome?: SubagentRunOutcome;
  endedReason?: SubagentLifecycleEndedReason;
};

export type SubagentTerminalErrorResult = SubagentTerminalResultBase & {
  phase: "error";
  error: string;
};

export type SubagentTerminalTerminatedWithoutFinalEventResult = SubagentTerminalResultBase & {
  phase: "terminated_without_final_event";
};

export type SubagentTerminalResult =
  | SubagentTerminalErrorResult
  | SubagentTerminalTerminatedWithoutFinalEventResult;

function selectRunRecord(
  runs: Map<string, SubagentRunRecord>,
  lookup: SubagentTerminalResultLookup,
): SubagentRunRecord | undefined {
  const runId = lookup.runId?.trim();
  const childSessionKey = lookup.childSessionKey?.trim();

  if (runId) {
    const direct = runs.get(runId);
    if (!direct) {
      return undefined;
    }
    if (childSessionKey && direct.childSessionKey !== childSessionKey) {
      return undefined;
    }
    return direct;
  }

  if (!childSessionKey) {
    return undefined;
  }

  let best: SubagentRunRecord | undefined;
  for (const entry of runs.values()) {
    if (entry.childSessionKey !== childSessionKey) {
      continue;
    }
    if (!best || entry.createdAt > best.createdAt) {
      best = entry;
    }
  }
  return best;
}

function hasTerminalState(entry: SubagentRunRecord): boolean {
  return (
    typeof entry.endedAt === "number" || entry.outcome !== undefined || entry.endedReason !== undefined
  );
}

function buildTerminalResult(entry: SubagentRunRecord): SubagentTerminalResult | undefined {
  if (!hasTerminalState(entry)) {
    return undefined;
  }

  const base: SubagentTerminalResultBase = {
    runId: entry.runId,
    childSessionKey: entry.childSessionKey,
    endedAt: entry.endedAt,
    outcome: entry.outcome,
    endedReason: entry.endedReason,
  };

  if (
    entry.outcome?.status === "error" ||
    entry.endedReason === SUBAGENT_ENDED_REASON_ERROR
  ) {
    return {
      ...base,
      phase: "error",
      error: entry.outcome?.error?.trim() || "unknown error",
    };
  }

  if (
    entry.outcome?.status === "ok" &&
    entry.endedReason === SUBAGENT_ENDED_REASON_COMPLETE
  ) {
    return undefined;
  }

  return {
    ...base,
    phase: "terminated_without_final_event",
  };
}

export function resolveSubagentTerminalResultFromRuns(
  runs: Map<string, SubagentRunRecord>,
  lookup: SubagentTerminalResultLookup,
): SubagentTerminalResult | undefined {
  const entry = selectRunRecord(runs, lookup);
  if (!entry) {
    return undefined;
  }
  return buildTerminalResult(entry);
}

export function readSubagentTerminalResult(
  lookup: SubagentTerminalResultLookup,
): SubagentTerminalResult | undefined {
  try {
    return resolveSubagentTerminalResultFromRuns(loadSubagentRegistryFromDisk(), lookup);
  } catch {
    return undefined;
  }
}
