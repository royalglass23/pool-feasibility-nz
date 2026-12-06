import { afterEach, describe, expect, it, vi } from "vitest";

const loadFastPropertyStages = vi.hoisted(() => vi.fn());
const executeFastPropertyDetailsRequest = vi.hoisted(() => vi.fn());
const lookupAucklandWindZoneAtAddress = vi.hoisted(() => vi.fn());
const verifyAssessmentSnapshot = vi.hoisted(() => vi.fn());
const assertSnapshotAddressMatches = vi.hoisted(() => vi.fn());
const refreshAssessmentSnapshot = vi.hoisted(() => vi.fn());
const enforcePublicPropertyStageRateLimit = vi.hoisted(() => vi.fn());
const terrainGateway = vi.hoisted(() => ({
  assessParcel: vi.fn(),
}));
const createAucklandPropertyTerrainGateway = vi.hoisted(() =>
  vi.fn(() => terrainGateway),
);
const AssessmentSnapshotValidationError = vi.hoisted(
  () => class AssessmentSnapshotValidationError extends Error {},
);
const selectedAddressPoint = {
  addressId: "987057",
  coordinates: [174.63963545, -36.81171243],
} as const;
const constructionEnvelopeGeometry = {
  type: "Polygon" as const,
  coordinates: [
    [
      [174.63959, -36.81175],
      [174.63968, -36.81175],
      [174.63968, -36.81168],
      [174.63959, -36.81168],
      [174.63959, -36.81175],
    ],
  ],
};

vi.mock("server-only", () => ({}));
vi.mock("@/modules/data-access-spike/fast-property-view", () => ({
  loadFastPropertyStages,
}));
vi.mock("@/modules/data-access-spike/execute-fast-property-details", () => ({
  executeFastPropertyDetailsRequest,
}));
vi.mock("@/modules/providers/official-gis-gateway", () => ({
  OfficialGisGateway: vi.fn(),
}));
vi.mock("@/modules/providers/auckland-wind-zone", () => ({
  lookupAucklandWindZoneAtAddress,
}));
vi.mock("@/modules/assessment/assessment-snapshot", () => ({
  assertSnapshotAddressMatches,
  AssessmentSnapshotValidationError,
  refreshAssessmentSnapshot,
  verifyAssessmentSnapshot,
}));
vi.mock("@/modules/rate-limit/public-rate-limit", () => ({
  enforcePublicPropertyStageRateLimit,
}));
vi.mock("@/modules/providers/linz/auckland-property-terrain-gateway", () => ({
  createAucklandPropertyTerrainGateway,
}));

import { POST } from "@/app/api/internal/fast-property-view/stages/route";
import { POST as POST_PUBLIC } from "@/app/api/public/property-check/stages/route";

afterEach(() => {
  loadFastPropertyStages.mockReset();
  executeFastPropertyDetailsRequest.mockReset();
  lookupAucklandWindZoneAtAddress.mockReset();
  verifyAssessmentSnapshot.mockReset();
  assertSnapshotAddressMatches.mockReset();
  refreshAssessmentSnapshot.mockReset();
  enforcePublicPropertyStageRateLimit.mockReset();
  createAucklandPropertyTerrainGateway.mockClear();
  vi.unstubAllEnvs();
});

describe("POST /api/internal/fast-property-view/stages", () => {
  it.each(["Auckland", "Wellington"])(
    "only queries Auckland wind zone at the signed address point for %s",
    async (territorialAuthority) => {
      const windZone = {
        category: "Low",
        retrievedAt: "2026-12-07T00:00:00.000Z",
      };
      const resolvedAddress = { ...selectedAddressPoint, territorialAuthority };
      const snapshot = {
        submissionId: "snapshot-id",
        fastResult: { resolvedAddress },
        expiresAt: Date.now() + 60_000,
      };
      const isAuckland = territorialAuthority === "Auckland";
      verifyAssessmentSnapshot.mockReturnValue(snapshot);
      enforcePublicPropertyStageRateLimit.mockResolvedValue(null);
      lookupAucklandWindZoneAtAddress.mockResolvedValue(windZone);
      executeFastPropertyDetailsRequest.mockImplementation(
        async ({ lookupWindZone }) => ({
          ok: true,
          status: 200,
          data: { status: "complete", windZone: await lookupWindZone?.() },
        }),
      );
      refreshAssessmentSnapshot.mockReturnValue("refreshed-snapshot");

      const response = await POST_PUBLIC(
        new Request("https://pool.example/api/public/property-check/stages", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...selectedAddressPoint,
            mode: "detailed",
            assessmentSnapshot: "s".repeat(2_000),
          }),
        }),
      );

      expect(response.status).toBe(200);
      const { data } = await response.json();
      expect(data.windZone).toEqual(isAuckland ? windZone : undefined);
      expect(lookupAucklandWindZoneAtAddress.mock.calls).toEqual(
        isAuckland ? [[resolvedAddress.coordinates]] : [],
      );
    },
  );

  it("locks an accepted depth into the refreshed detailed snapshot", async () => {
    const snapshot = {
      submissionId: "snapshot-id",
      fastResult: {},
      expiresAt: Date.now() + 60_000,
    };
    verifyAssessmentSnapshot.mockReturnValue(snapshot);
    enforcePublicPropertyStageRateLimit.mockResolvedValue(null);
    executeFastPropertyDetailsRequest.mockResolvedValue({
      ok: true,
      status: 200,
      data: { status: "complete" },
    });
    refreshAssessmentSnapshot.mockReturnValue("locked-snapshot");
    const response = await POST_PUBLIC(
      new Request("https://pool.example/api/public/property-check/stages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...selectedAddressPoint,
          mode: "detailed",
          estimatedDepthMetres: 1.9,
          assessmentSnapshot: "s".repeat(2_000),
        }),
      }),
    );
    expect(response.status).toBe(200);
    expect(refreshAssessmentSnapshot).toHaveBeenCalledWith(
      { ...snapshot, lockedEstimatedDepthMetres: 1.9 },
      { detailedChecks: { status: "complete" } },
    );
  });

  it.each([0, 2.1, "Infinity", null])(
    "rejects invalid depth %s before provider work",
    async (depth) => {
      verifyAssessmentSnapshot.mockReturnValue({
        submissionId: "snapshot-id",
        fastResult: {},
        expiresAt: Date.now() + 60_000,
      });
      const response = await POST_PUBLIC(
        new Request("https://pool.example/api/public/property-check/stages", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...selectedAddressPoint,
            mode: "detailed",
            estimatedDepthMetres: depth,
            assessmentSnapshot: "s".repeat(2_000),
          }),
        }),
      );
      expect(response.status).toBe(400);
      expect(executeFastPropertyDetailsRequest).not.toHaveBeenCalled();
    },
  );

  it("rejects a new depth that conflicts with already signed Site answers", async () => {
    verifyAssessmentSnapshot.mockReturnValue({
      submissionId: "snapshot-id",
      fastResult: {},
      expiresAt: Date.now() + 60_000,
      constructability: { answers: { estimatedDepthMetres: 1.5 } },
    });
    const response = await POST_PUBLIC(
      new Request("https://pool.example/api/public/property-check/stages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...selectedAddressPoint,
          mode: "detailed",
          estimatedDepthMetres: 1.9,
          assessmentSnapshot: "s".repeat(2_000),
        }),
      }),
    );
    expect(response.status).toBe(400);
    expect(executeFastPropertyDetailsRequest).not.toHaveBeenCalled();
  });

  it("rate-limits a public snapshot replay before starting provider work", async () => {
    verifyAssessmentSnapshot.mockReturnValue({
      submissionId: "snapshot-id",
      fastResult: {},
      expiresAt: Date.now() + 60_000,
    });
    enforcePublicPropertyStageRateLimit.mockResolvedValue(
      Response.json(
        {
          error: { code: "RATE_LIMITED", message: "Please try again shortly." },
        },
        { status: 429 },
      ),
    );

    const response = await POST_PUBLIC(
      new Request("https://pool.example/api/public/property-check/stages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...selectedAddressPoint,
          assessmentSnapshot: "s".repeat(2_000),
        }),
      }),
    );

    expect(response.status).toBe(429);
    expect(enforcePublicPropertyStageRateLimit).toHaveBeenCalledWith(
      expect.objectContaining({
        submissionId: "snapshot-id",
        stage: "automatic",
      }),
    );
    expect(loadFastPropertyStages).not.toHaveBeenCalled();
    expect(executeFastPropertyDetailsRequest).not.toHaveBeenCalled();
  });

  it("rejects a pool envelope in detailed checks before provider work", async () => {
    verifyAssessmentSnapshot.mockReturnValue({
      submissionId: "snapshot-id",
      fastResult: {},
      expiresAt: Date.now() + 60_000,
    });
    enforcePublicPropertyStageRateLimit.mockResolvedValue(null);
    executeFastPropertyDetailsRequest.mockResolvedValue({
      ok: true,
      status: 200,
      data: { datasets: {}, durationMs: 10 },
    });
    refreshAssessmentSnapshot.mockReturnValue("refreshed-detailed-snapshot");

    const response = await POST_PUBLIC(
      new Request("https://pool.example/api/public/property-check/stages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...selectedAddressPoint,
          mode: "detailed",
          constructionEnvelopeGeometry,
          assessmentSnapshot: "s".repeat(2_000),
        }),
      }),
    );

    expect(response.status).toBe(400);
    expect(enforcePublicPropertyStageRateLimit).not.toHaveBeenCalled();
    expect(executeFastPropertyDetailsRequest).not.toHaveBeenCalled();
    await expect(response.json()).resolves.toMatchObject({
      error: { code: "INVALID_REQUEST" },
    });
  });

  it("includes indicative terrain in detailed checks through the production public route", async () => {
    vi.stubEnv("NODE_ENV", "production");
    verifyAssessmentSnapshot.mockReturnValue({
      submissionId: "snapshot-id",
      fastResult: {},
      expiresAt: Date.now() + 60_000,
    });
    enforcePublicPropertyStageRateLimit.mockResolvedValue(null);
    executeFastPropertyDetailsRequest.mockResolvedValue({
      ok: true,
      status: 200,
      data: { status: "complete" },
    });
    refreshAssessmentSnapshot.mockReturnValue("production-snapshot");

    const response = await POST_PUBLIC(
      new Request("https://pool.example/api/public/property-check/stages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...selectedAddressPoint,
          mode: "detailed",
          assessmentSnapshot: "s".repeat(2_000),
        }),
      }),
    );

    expect(response.status).toBe(200);
    expect(createAucklandPropertyTerrainGateway).toHaveBeenCalled();
    expect(executeFastPropertyDetailsRequest).toHaveBeenCalledWith(
      expect.objectContaining({ terrain: terrainGateway }),
    );
  });

  it("allows a constraint retry only from a signed transient-failure snapshot", async () => {
    verifyAssessmentSnapshot.mockReturnValue({
      submissionId: "snapshot-id",
      fastResult: {
        detailedChecks: { constraints: { status: "retryable" } },
      },
      expiresAt: Date.now() + 60_000,
    });
    enforcePublicPropertyStageRateLimit.mockResolvedValue(null);
    executeFastPropertyDetailsRequest.mockResolvedValue({
      ok: true,
      status: 200,
      data: { status: "complete", constraints: { status: "complete" } },
    });
    refreshAssessmentSnapshot.mockReturnValue("refreshed-retry-snapshot");

    const response = await POST_PUBLIC(
      new Request("https://pool.example/api/public/property-check/stages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...selectedAddressPoint,
          mode: "detailed",
          assessmentSnapshot: "s".repeat(2_000),
        }),
      }),
    );

    expect(response.status).toBe(200);
    expect(enforcePublicPropertyStageRateLimit).toHaveBeenCalledWith(
      expect.objectContaining({
        submissionId: "snapshot-id",
        stage: "constraints_retry",
      }),
    );
    expect(executeFastPropertyDetailsRequest).toHaveBeenCalledOnce();
  });

  it("rejects detailed replay from a completed signed snapshot before limiting or provider work", async () => {
    verifyAssessmentSnapshot.mockReturnValue({
      submissionId: "snapshot-id",
      fastResult: {
        detailedChecks: { constraints: { status: "complete" } },
      },
      expiresAt: Date.now() + 60_000,
    });

    const response = await POST_PUBLIC(
      new Request("https://pool.example/api/public/property-check/stages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...selectedAddressPoint,
          mode: "detailed",
          assessmentSnapshot: "s".repeat(2_000),
        }),
      }),
    );

    expect(response.status).toBe(409);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    await expect(response.json()).resolves.toMatchObject({
      error: { code: "DETAILED_CHECKS_NOT_RETRYABLE" },
    });
    expect(enforcePublicPropertyStageRateLimit).not.toHaveBeenCalled();
    expect(executeFastPropertyDetailsRequest).not.toHaveBeenCalled();
  });

  it("identifies malformed stage requests without starting imagery", async () => {
    vi.stubEnv("NODE_ENV", "development");

    const response = await POST(
      new Request(
        "http://127.0.0.1:3000/api/internal/fast-property-view/stages",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: "{not valid JSON}",
        },
      ),
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      error: {
        code: "INVALID_REQUEST",
        message:
          "The property imagery request is invalid. Search for the address again.",
      },
    });
    expect(loadFastPropertyStages).not.toHaveBeenCalled();
  });

  it("identifies non-object stage requests without starting imagery", async () => {
    vi.stubEnv("NODE_ENV", "development");

    const response = await POST(
      new Request(
        "http://127.0.0.1:3000/api/internal/fast-property-view/stages",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(null),
        },
      ),
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      error: {
        code: "INVALID_REQUEST",
        message:
          "The property imagery request is invalid. Search for the address again.",
      },
    });
    expect(loadFastPropertyStages).not.toHaveBeenCalled();
  });

  it("identifies a missing assessment snapshot without starting imagery", async () => {
    vi.stubEnv("NODE_ENV", "development");

    const response = await POST(
      new Request(
        "http://127.0.0.1:3000/api/internal/fast-property-view/stages",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...selectedAddressPoint,
          }),
        },
      ),
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      error: {
        code: "MISSING_ASSESSMENT_SNAPSHOT",
        message:
          "The property view session is missing. Search for the address again.",
      },
    });
    expect(loadFastPropertyStages).not.toHaveBeenCalled();
  });

  it("identifies an invalid selected address point without starting imagery", async () => {
    vi.stubEnv("NODE_ENV", "development");

    const response = await POST(
      new Request(
        "http://127.0.0.1:3000/api/internal/fast-property-view/stages",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...selectedAddressPoint,
            addressId: "",
            assessmentSnapshot: "s".repeat(32),
          }),
        },
      ),
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      error: {
        code: "INVALID_ADDRESS_POINT",
        message:
          "The selected address point is incomplete. Search for the address again.",
      },
    });
    expect(loadFastPropertyStages).not.toHaveBeenCalled();
  });

  it("identifies an invalid assessment snapshot without starting imagery", async () => {
    vi.stubEnv("NODE_ENV", "development");
    verifyAssessmentSnapshot.mockImplementation(() => {
      throw new AssessmentSnapshotValidationError();
    });

    const response = await POST(
      new Request(
        "http://127.0.0.1:3000/api/internal/fast-property-view/stages",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...selectedAddressPoint,
            assessmentSnapshot: "s".repeat(32),
          }),
        },
      ),
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      error: {
        code: "INVALID_ASSESSMENT_SNAPSHOT",
        message:
          "The property assessment has expired or is invalid. Search for the address again.",
      },
    });
    expect(loadFastPropertyStages).not.toHaveBeenCalled();
  });

  it("accepts a signed snapshot larger than the request metadata", async () => {
    vi.stubEnv("NODE_ENV", "development");
    const stageData = {
      boundary: {
        state: "confirmed",
        geometry: null,
        areaSquareMetres: 705,
        parcelId: "4995742",
      },
      aerial: { state: "unavailable", durationMs: null, attribution: null },
      datasets: { legal_parcel: null, aerial_imagery: null },
      progress: {
        address: "found",
        boundary: "found",
        aerial: "unavailable",
        detailedChecks: "not_loaded",
      },
      fastPathDurationMs: 10,
    };
    loadFastPropertyStages.mockResolvedValue(stageData);
    verifyAssessmentSnapshot.mockReturnValue({
      submissionId: "snapshot-id",
      fastResult: {},
      expiresAt: Date.now() + 60_000,
    });
    refreshAssessmentSnapshot.mockReturnValue("refreshed-stage-snapshot");

    const response = await POST(
      new Request(
        "http://127.0.0.1:3000/api/internal/fast-property-view/stages",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...selectedAddressPoint,
            assessmentSnapshot: "s".repeat(2_000),
          }),
        },
      ),
    );

    expect(response.status).toBe(200);
    expect(loadFastPropertyStages).toHaveBeenCalledOnce();
    await expect(response.json()).resolves.toMatchObject({
      data: stageData,
      assessmentSnapshot: "refreshed-stage-snapshot",
    });
  });

  it("keeps detailed mode on the detailed-stage request", async () => {
    vi.stubEnv("NODE_ENV", "development");
    const detailedData = { datasets: {}, durationMs: 10 };
    executeFastPropertyDetailsRequest.mockResolvedValue({
      ok: true,
      status: 200,
      data: detailedData,
    });
    verifyAssessmentSnapshot.mockReturnValue({
      submissionId: "snapshot-id",
      fastResult: {},
      expiresAt: Date.now() + 60_000,
    });
    refreshAssessmentSnapshot.mockReturnValue("refreshed-detailed-snapshot");

    const response = await POST(
      new Request(
        "http://127.0.0.1:3000/api/internal/fast-property-view/stages",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...selectedAddressPoint,
            mode: "detailed",
            assessmentSnapshot: "s".repeat(2_000),
          }),
        },
      ),
    );

    expect(response.status).toBe(200);
    expect(executeFastPropertyDetailsRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        body: { ...selectedAddressPoint, mode: "detailed" },
      }),
    );
    await expect(response.json()).resolves.toMatchObject({
      data: detailedData,
      assessmentSnapshot: "refreshed-detailed-snapshot",
    });
  });
});
