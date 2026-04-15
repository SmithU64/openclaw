import { describe, expect, it } from "vitest";
import { withEnvAsync } from "../test-utils/env.js";
import type { AuthProfileStore } from "./auth-profiles.js";
import { resolveModelCandidateAdmissibility } from "./model-admissibility.js";

const codexOauthStore: AuthProfileStore = {
  version: 1,
  profiles: {
    "openai-codex:default": {
      type: "oauth",
      provider: "openai-codex",
      access: "access-token",
      refresh: "refresh-token",
      expires: Date.now() + 60_000,
      accountId: "acct_123",
    },
  },
};

describe("resolveModelCandidateAdmissibility", () => {
  it("accepts a candidate with compatible auth context", async () => {
    const store: AuthProfileStore = {
      version: 1,
      profiles: {
        "anthropic:default": {
          type: "api_key",
          provider: "anthropic",
          key: "sk-anthropic",
        },
      },
    };

    const result = await resolveModelCandidateAdmissibility({
      candidate: { provider: "anthropic", model: "claude-sonnet-4-6" },
      store,
    });

    expect(result.admissible).toBe(true);
    expect(result.candidate).toEqual({
      provider: "anthropic",
      model: "claude-sonnet-4-6",
    });
    expect(result.reasons).toEqual([]);
    expect(result.auth).toMatchObject({
      mode: "api-key",
      source: "profile:anthropic:default",
      profileId: "anthropic:default",
    });
  });

  it("rejects an openai candidate when only openai-codex oauth is available", async () => {
    await withEnvAsync({ OPENAI_API_KEY: undefined }, async () => {
      const result = await resolveModelCandidateAdmissibility({
        candidate: { provider: "openai", model: "gpt-5.4" },
        store: codexOauthStore,
      });

      expect(result.admissible).toBe(false);
      expect(result.reasons).toHaveLength(1);
      expect(result.reasons[0]?.code).toBe("provider_account_mismatch");
      expect(result.reasons[0]?.message).toContain("authenticated with OpenAI Codex OAuth");
    });
  });

  it("rejects a review-lane fallback candidate when the worker is explicitly pinned", async () => {
    const store: AuthProfileStore = {
      version: 1,
      profiles: {
        "openai:default": {
          type: "api_key",
          provider: "openai",
          key: "sk-openai",
        },
      },
    };

    const result = await resolveModelCandidateAdmissibility({
      candidate: { provider: "openai", model: "gpt-5.4-mini" },
      store,
      laneConstraint: {
        lane: "review",
        pinSource: "user",
        pinnedProvider: "anthropic",
        pinnedModel: "claude-opus-4-6",
      },
    });

    expect(result.admissible).toBe(false);
    expect(result.reasons).toHaveLength(1);
    expect(result.reasons[0]).toMatchObject({
      code: "task_lane_provider_pinned",
      detail: {
        lane: "review",
        pinSource: "user",
        pinnedProvider: "anthropic",
      },
    });
  });
});
