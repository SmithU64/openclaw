import type { OpenClawConfig } from "../config/config.js";
import {
  ensureAuthProfileStore,
  type AuthProfileCredential,
  type AuthProfileStore,
} from "./auth-profiles.js";
import {
  resolveApiKeyForProvider,
  resolveModelAuthMode,
  type ModelAuthMode,
} from "./model-auth.js";
import { normalizeModelRef, normalizeProviderId, type ModelRef } from "./model-selection.js";

export type ModelCandidateRef = {
  provider: string;
  model: string;
};

export type ModelCandidateLaneConstraint = {
  lane?: string;
  pinSource?: "user" | "worker";
  pinnedProvider?: string;
  pinnedModel?: string;
};

export type ModelCandidateAdmissibilityReasonCode =
  | "locked_profile_missing"
  | "locked_profile_provider_mismatch"
  | "provider_account_mismatch"
  | "provider_auth_unavailable"
  | "task_lane_provider_pinned"
  | "task_lane_model_pinned";

export type ModelCandidateAdmissibilityReason = {
  code: ModelCandidateAdmissibilityReasonCode;
  message: string;
  detail?: Record<string, string | undefined>;
};

export type ModelCandidateAdmissibilityResult = {
  candidate: ModelRef;
  admissible: boolean;
  reasons: ModelCandidateAdmissibilityReason[];
  auth: {
    mode?: ModelAuthMode;
    source?: string;
    profileId?: string;
    lockedProfileId?: string;
  };
};

export type ResolveModelCandidateAdmissibilityParams = {
  candidate: ModelCandidateRef;
  cfg?: OpenClawConfig;
  agentDir?: string;
  store?: AuthProfileStore;
  authProfileId?: string;
  authProfileIdSource?: "auto" | "user";
  laneConstraint?: ModelCandidateLaneConstraint;
};

function buildLockedProfileReason(params: {
  candidate: ModelRef;
  lockedProfileId: string;
  lockedProfile?: AuthProfileCredential;
}): ModelCandidateAdmissibilityReason {
  if (!params.lockedProfile) {
    return {
      code: "locked_profile_missing",
      message: `Auth profile "${params.lockedProfileId}" is not available for ${params.candidate.provider}/${params.candidate.model}.`,
      detail: {
        lockedProfileId: params.lockedProfileId,
        candidateProvider: params.candidate.provider,
        candidateModel: params.candidate.model,
      },
    };
  }

  return {
    code: "locked_profile_provider_mismatch",
    message: `Auth profile "${params.lockedProfileId}" is locked to ${params.lockedProfile.provider} and cannot run ${params.candidate.provider}/${params.candidate.model}.`,
    detail: {
      lockedProfileId: params.lockedProfileId,
      lockedProvider: params.lockedProfile.provider,
      candidateProvider: params.candidate.provider,
      candidateModel: params.candidate.model,
    },
  };
}

function buildLaneConstraintReasons(params: {
  candidate: ModelRef;
  laneConstraint: ModelCandidateLaneConstraint;
}): ModelCandidateAdmissibilityReason[] {
  const reasons: ModelCandidateAdmissibilityReason[] = [];
  const lockedProvider = params.laneConstraint.pinnedProvider?.trim();
  const lockedModel = params.laneConstraint.pinnedModel?.trim();
  const lane = params.laneConstraint.lane?.trim();
  const pinSource = params.laneConstraint.pinSource?.trim();

  if (lockedProvider) {
    const normalizedLockedProvider = normalizeProviderId(lockedProvider);
    if (normalizedLockedProvider !== params.candidate.provider) {
      reasons.push({
        code: "task_lane_provider_pinned",
        message: `Task lane${lane ? ` "${lane}"` : ""} is pinned to provider "${normalizedLockedProvider}" and cannot fall back to ${params.candidate.provider}/${params.candidate.model}.`,
        detail: {
          lane,
          pinSource,
          pinnedProvider: normalizedLockedProvider,
          candidateProvider: params.candidate.provider,
          candidateModel: params.candidate.model,
        },
      });
      return reasons;
    }
  }

  if (lockedModel) {
    const normalizedLocked = normalizeModelRef(lockedProvider ?? params.candidate.provider, lockedModel);
    if (
      normalizedLocked.provider !== params.candidate.provider ||
      normalizedLocked.model !== params.candidate.model
    ) {
      reasons.push({
        code: "task_lane_model_pinned",
        message: `Task lane${lane ? ` "${lane}"` : ""} is pinned to ${normalizedLocked.provider}/${normalizedLocked.model} and cannot fall back to ${params.candidate.provider}/${params.candidate.model}.`,
        detail: {
          lane,
          pinSource,
          pinnedProvider: normalizedLocked.provider,
          pinnedModel: normalizedLocked.model,
          candidateProvider: params.candidate.provider,
          candidateModel: params.candidate.model,
        },
      });
    }
  }

  return reasons;
}

function classifyAuthError(params: {
  candidate: ModelRef;
  error: unknown;
}): ModelCandidateAdmissibilityReason {
  const message = params.error instanceof Error ? params.error.message : String(params.error);
  const normalized = message.toLowerCase();
  const code = normalized.includes("authenticated with openai codex oauth")
    ? "provider_account_mismatch"
    : "provider_auth_unavailable";

  return {
    code,
    message: `Candidate ${params.candidate.provider}/${params.candidate.model} is not admissible: ${message}`,
    detail: {
      candidateProvider: params.candidate.provider,
      candidateModel: params.candidate.model,
    },
  };
}

export async function resolveModelCandidateAdmissibility(
  params: ResolveModelCandidateAdmissibilityParams,
): Promise<ModelCandidateAdmissibilityResult> {
  const candidate = normalizeModelRef(params.candidate.provider, params.candidate.model);
  const store =
    params.store ?? ensureAuthProfileStore(params.agentDir, { allowKeychainPrompt: false });
  const authMode = resolveModelAuthMode(candidate.provider, params.cfg, store);
  const lockedProfileId =
    params.authProfileIdSource === "user" ? params.authProfileId?.trim() : undefined;
  const reasons: ModelCandidateAdmissibilityReason[] = [];

  if (lockedProfileId) {
    const lockedProfile = store.profiles[lockedProfileId];
    if (!lockedProfile) {
      reasons.push(
        buildLockedProfileReason({
          candidate,
          lockedProfileId,
        }),
      );
    } else if (normalizeProviderId(lockedProfile.provider) !== candidate.provider) {
      reasons.push(
        buildLockedProfileReason({
          candidate,
          lockedProfileId,
          lockedProfile,
        }),
      );
    }
  }

  if (params.laneConstraint) {
    reasons.push(
      ...buildLaneConstraintReasons({
        candidate,
        laneConstraint: params.laneConstraint,
      }),
    );
  }

  if (reasons.length > 0) {
    return {
      candidate,
      admissible: false,
      reasons,
      auth: {
        mode: authMode,
        lockedProfileId,
      },
    };
  }

  try {
    const resolvedAuth = await resolveApiKeyForProvider({
      provider: candidate.provider,
      cfg: params.cfg,
      profileId: lockedProfileId,
      preferredProfile: lockedProfileId ? undefined : params.authProfileId,
      store,
      agentDir: params.agentDir,
    });
    return {
      candidate,
      admissible: true,
      reasons: [],
      auth: {
        mode: authMode,
        source: resolvedAuth.source,
        profileId: resolvedAuth.profileId,
        lockedProfileId,
      },
    };
  } catch (error) {
    return {
      candidate,
      admissible: false,
      reasons: [classifyAuthError({ candidate, error })],
      auth: {
        mode: authMode,
        lockedProfileId,
      },
    };
  }
}
