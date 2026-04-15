import { describe, expect, it } from "vitest";
import {
  SUBAGENT_ENDED_REASON_COMPLETE,
  SUBAGENT_ENDED_REASON_ERROR,
} from "./subagent-lifecycle-events.js";
import { resolveSubagentTerminalResultFromRuns } from "./subagent-terminal-result.js";
import type { SubagentRunRecord } from "./subagent-registry.types.js";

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

describe("subagent terminal result error-only child runs", () => {
  it("returns an error phase for a single terminal provider failure with no answer text", () => {
    const run = buildRunRecord({
      runId: "run-error",
      endedAt: 25,
      outcome: { status: "error", error: "provider failed" },
      endedReason: SUBAGENT_ENDED_REASON_ERROR,
    });

    expect(
      resolveSubagentTerminalResultFromRuns(new Map([[run.runId, run]]), {
        runId: "run-error",
        childSessionKey: "agent:main:subagent:worker",
      }),
    ).toEqual({
      phase: "error",
      runId: "run-error",
      childSessionKey: "agent:main:subagent:worker",
      endedAt: 25,
      outcome: { status: "error", error: "provider failed" },
      endedReason: SUBAGENT_ENDED_REASON_ERROR,
      error: "provider failed",
    });
  });

  it("prefers the latest matching child run when multiple error attempts exist without answer text", () => {
    const older = buildRunRecord({
      runId: "run-attempt-1",
      createdAt: 10,
      endedAt: 20,
      outcome: { status: "error", error: "first failure" },
      endedReason: SUBAGENT_ENDED_REASON_ERROR,
    });
    const newer = buildRunRecord({
      runId: "run-attempt-2",
      createdAt: 30,
      endedAt: 40,
      outcome: { status: "error", error: "second failure" },
      endedReason: SUBAGENT_ENDED_REASON_ERROR,
    });

    expect(
      resolveSubagentTerminalResultFromRuns(
        new Map([
          [older.runId, older],
          [newer.runId, newer],
        ]),
        {
          childSessionKey: "agent:main:subagent:worker",
        },
      ),
    ).toEqual({
      phase: "error",
      runId: "run-attempt-2",
      childSessionKey: "agent:main:subagent:worker",
      endedAt: 40,
      outcome: { status: "error", error: "second failure" },
      endedReason: SUBAGENT_ENDED_REASON_ERROR,
      error: "second failure",
    });
  });

  it("treats a run that stopped before a final lifecycle result as terminated_without_final_event", () => {
    const run = buildRunRecord({
      runId: "run-early-stop",
      childSessionKey: "agent:main:subagent:worker-early",
      endedAt: 42,
    });

    expect(
      resolveSubagentTerminalResultFromRuns(new Map([[run.runId, run]]), {
        childSessionKey: "agent:main:subagent:worker-early",
      }),
    ).toEqual({
      phase: "terminated_without_final_event",
      runId: "run-early-stop",
      childSessionKey: "agent:main:subagent:worker-early",
      endedAt: 42,
    });
  });

  it("keeps a silent successful completion undefined", () => {
    const run = buildRunRecord({
      runId: "run-silent",
      childSessionKey: "agent:main:subagent:worker-silent",
      endedAt: 75,
      outcome: { status: "ok" },
      endedReason: SUBAGENT_ENDED_REASON_COMPLETE,
    });

    expect(
      resolveSubagentTerminalResultFromRuns(new Map([[run.runId, run]]), {
        runId: "run-silent",
      }),
    ).toBeUndefined();
  });
});
