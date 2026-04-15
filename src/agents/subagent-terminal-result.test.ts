import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  SUBAGENT_ENDED_REASON_COMPLETE,
  SUBAGENT_ENDED_REASON_ERROR,
} from "./subagent-lifecycle-events.js";
import type { SubagentRunRecord } from "./subagent-registry.types.js";

const { loadSubagentRegistryFromDiskMock } = vi.hoisted(() => ({
  loadSubagentRegistryFromDiskMock: vi.fn(() => new Map<string, SubagentRunRecord>()),
}));

vi.mock("./subagent-registry.store.js", () => ({
  loadSubagentRegistryFromDisk: loadSubagentRegistryFromDiskMock,
}));

import {
  readSubagentTerminalResult,
  resolveSubagentTerminalResultFromRuns,
} from "./subagent-terminal-result.js";

function buildRunRecord(overrides: Partial<SubagentRunRecord> = {}): SubagentRunRecord {
  return {
    runId: "run-1",
    childSessionKey: "agent:main:subagent:worker",
    requesterSessionKey: "agent:main:main",
    requesterDisplayKey: "main",
    task: "do thing",
    cleanup: "keep",
    createdAt: 10,
    ...overrides,
  };
}

describe("subagent terminal result", () => {
  beforeEach(() => {
    loadSubagentRegistryFromDiskMock.mockReset();
    loadSubagentRegistryFromDiskMock.mockReturnValue(new Map<string, SubagentRunRecord>());
  });

  it("returns lifecycle error state from persisted terminal registry data", () => {
    const run = buildRunRecord({
      runId: "run-error",
      endedAt: 25,
      outcome: { status: "error", error: "tool crashed" },
      endedReason: SUBAGENT_ENDED_REASON_ERROR,
    });
    loadSubagentRegistryFromDiskMock.mockReturnValue(new Map([[run.runId, run]]));

    expect(
      readSubagentTerminalResult({
        runId: "run-error",
        childSessionKey: "agent:main:subagent:worker",
      }),
    ).toEqual({
      phase: "error",
      runId: "run-error",
      childSessionKey: "agent:main:subagent:worker",
      endedAt: 25,
      outcome: { status: "error", error: "tool crashed" },
      endedReason: SUBAGENT_ENDED_REASON_ERROR,
      error: "tool crashed",
    });
  });

  it("returns terminated_without_final_event when the run ended without a final assistant result", () => {
    const run = buildRunRecord({
      runId: "run-timeout",
      childSessionKey: "agent:main:subagent:worker-timeout",
      endedAt: 50,
      outcome: { status: "timeout" },
      endedReason: SUBAGENT_ENDED_REASON_COMPLETE,
    });

    expect(
      resolveSubagentTerminalResultFromRuns(new Map([[run.runId, run]]), {
        childSessionKey: "agent:main:subagent:worker-timeout",
      }),
    ).toEqual({
      phase: "terminated_without_final_event",
      runId: "run-timeout",
      childSessionKey: "agent:main:subagent:worker-timeout",
      endedAt: 50,
      outcome: { status: "timeout" },
      endedReason: SUBAGENT_ENDED_REASON_COMPLETE,
    });
  });

  it("returns undefined for a silent successful completion", () => {
    const run = buildRunRecord({
      endedAt: 75,
      outcome: { status: "ok" },
      endedReason: SUBAGENT_ENDED_REASON_COMPLETE,
    });

    expect(
      resolveSubagentTerminalResultFromRuns(new Map([[run.runId, run]]), {
        runId: run.runId,
      }),
    ).toBeUndefined();
  });
});
