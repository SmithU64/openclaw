import { beforeEach, describe, expect, it, vi } from "vitest";

const { callGatewayMock, readSubagentTerminalResultMock, logWarnMock } = vi.hoisted(() => ({
  callGatewayMock: vi.fn(),
  readSubagentTerminalResultMock: vi.fn(),
  logWarnMock: vi.fn(),
}));

vi.mock("../../gateway/call.js", () => ({
  callGateway: (opts: unknown) => callGatewayMock(opts),
}));

vi.mock("../../logger.js", () => ({
  logWarn: (message: string) => logWarnMock(message),
}));

vi.mock("../subagent-terminal-result.js", () => ({
  readSubagentTerminalResult: (lookup: unknown) => readSubagentTerminalResultMock(lookup),
}));

import { readLatestAssistantReply, runAgentStep } from "./agent-step.js";

describe("readLatestAssistantReply", () => {
  beforeEach(() => {
    callGatewayMock.mockClear();
    readSubagentTerminalResultMock.mockReset();
    logWarnMock.mockReset();
  });

  it("returns the most recent assistant message when compaction markers trail history", async () => {
    callGatewayMock.mockResolvedValue({
      messages: [
        {
          role: "assistant",
          content: [{ type: "text", text: "All checks passed and changes were pushed." }],
        },
        { role: "toolResult", content: [{ type: "text", text: "tool output" }] },
        { role: "system", content: [{ type: "text", text: "Compaction" }] },
      ],
    });

    const result = await readLatestAssistantReply({ sessionKey: "agent:main:child" });

    expect(result).toBe("All checks passed and changes were pushed.");
    expect(callGatewayMock).toHaveBeenCalledWith({
      method: "chat.history",
      params: { sessionKey: "agent:main:child", limit: 50 },
    });
  });

  it("falls back to older assistant text when latest assistant has no text", async () => {
    callGatewayMock.mockResolvedValue({
      messages: [
        { role: "assistant", content: [{ type: "text", text: "older output" }] },
        { role: "assistant", content: [] },
        { role: "system", content: [{ type: "text", text: "Compaction" }] },
      ],
    });

    const result = await readLatestAssistantReply({ sessionKey: "agent:main:child" });

    expect(result).toBe("older output");
  });
});

describe("runAgentStep", () => {
  beforeEach(() => {
    callGatewayMock.mockClear();
    readSubagentTerminalResultMock.mockReset();
  });

  it("returns an explicit failure string when the run ended with an error but no assistant text", async () => {
    callGatewayMock.mockImplementation(async (opts: { method: string }) => {
      if (opts.method === "agent") {
        return { runId: "run-error" };
      }
      if (opts.method === "agent.wait") {
        return { status: "error" };
      }
      if (opts.method === "chat.history") {
        return {
          messages: [{ role: "system", content: [{ type: "text", text: "Compaction" }] }],
        };
      }
      return undefined;
    });
    readSubagentTerminalResultMock.mockReturnValue({
      phase: "error",
      runId: "run-error",
      childSessionKey: "agent:main:child",
      error: "tool crashed",
    });

    const result = await runAgentStep({
      sessionKey: "agent:main:child",
      message: "do the thing",
      extraSystemPrompt: "be helpful",
      timeoutMs: 5_000,
    });

    expect(result).toBe("Subagent failed: tool crashed");
    expect(readSubagentTerminalResultMock).toHaveBeenCalledWith({
      runId: "run-error",
      childSessionKey: "agent:main:child",
    });
  });

  it("returns a stable message when the run terminated without a final event", async () => {
    callGatewayMock.mockImplementation(async (opts: { method: string }) => {
      if (opts.method === "agent") {
        return { runId: "run-timeout" };
      }
      if (opts.method === "agent.wait") {
        return { status: "timeout" };
      }
      if (opts.method === "chat.history") {
        return { messages: [] };
      }
      return undefined;
    });
    readSubagentTerminalResultMock.mockReturnValue({
      phase: "terminated_without_final_event",
      runId: "run-timeout",
      childSessionKey: "agent:main:child",
    });

    const result = await runAgentStep({
      sessionKey: "agent:main:child",
      message: "do the thing",
      extraSystemPrompt: "be helpful",
      timeoutMs: 5_000,
    });

    expect(result).toBe("Subagent terminated without a final event.");
    expect(readSubagentTerminalResultMock).toHaveBeenCalledWith({
      runId: "run-timeout",
      childSessionKey: "agent:main:child",
    });
  });

  it("uses childSessionKey-only lookup when the gateway omits runId", async () => {
    callGatewayMock.mockImplementation(async (opts: { method: string }) => {
      if (opts.method === "agent") {
        return {};
      }
      if (opts.method === "agent.wait") {
        return { status: "timeout" };
      }
      if (opts.method === "chat.history") {
        return { messages: [] };
      }
      return undefined;
    });
    readSubagentTerminalResultMock.mockReturnValue({
      phase: "terminated_without_final_event",
      runId: "run-fallback",
      childSessionKey: "agent:main:child",
    });

    const result = await runAgentStep({
      sessionKey: "agent:main:child",
      message: "do the thing",
      extraSystemPrompt: "be helpful",
      timeoutMs: 5_000,
    });

    expect(result).toBe("Subagent terminated without a final event.");
    expect(logWarnMock).toHaveBeenCalledWith(
      "agent-step: gateway response omitted runId; using childSessionKey lookup for terminal result",
    );
    expect(readSubagentTerminalResultMock).toHaveBeenCalledWith({
      childSessionKey: "agent:main:child",
    });
  });
});
