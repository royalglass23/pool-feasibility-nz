import pino from "pino";
import { after } from "next/server";
import { getDb } from "@/db/client";
import {
  getHomeownerAssessmentByIdempotencyKey,
  getSavedPreliminaryReportById,
  listHomeownerAssessments,
  saveHomeownerAssessment,
} from "@/db/repositories/homeowner-assessment-repository";
import {
  assertConstructabilityMatchesSnapshot,
  assertPoolLayoutMatchesSnapshot,
  assertReportAudienceMatchesSnapshot,
  buildServerAssessmentSubmission,
  parseBrowserAssessmentSaveRequest,
  ServerAssessmentSubmissionError,
} from "@/modules/assessment/server-assessment-submission";
import {
  AssessmentSnapshotValidationError,
  verifyAssessmentSnapshot,
  type TrustedAssessmentSnapshot,
} from "@/modules/assessment/assessment-snapshot";
import { executeFastPropertyDetailsRequest } from "@/modules/data-access-spike/execute-fast-property-details";
import { OfficialGisGateway } from "@/modules/providers/official-gis-gateway";
import { lookupAucklandWindZone } from "@/modules/providers/auckland-wind-zone";
import { createAucklandPropertyTerrainGateway } from "@/modules/providers/linz/auckland-property-terrain-gateway";
import {
  BodyLimitError,
  readRequestBytesWithinLimit,
  providerTimeoutMs,
} from "@/shared/http/provider-runtime";
import { issueSavedReportAccessToken } from "@/modules/reporting/saved-report-access-token";
import { deliverAssessmentReportByReference } from "@/modules/reporting/deliver-assessment-report";
import { staffSessionDeniedResponse } from "@/modules/staff/staff-session";
import {
  apiErrorResponse,
  apiJsonResponse,
  requestCorrelationId,
} from "@/shared/http/api-response";
import { ZodError } from "zod";
import { ConstructabilityEvidenceError } from "./constructability-evidence";

const MAX_BODY_BYTES = 6_500_000;
const logger = pino({ base: undefined });

export async function GET(request: Request) {
  const correlationId = requestCorrelationId(request);
  const sessionDenied = await staffSessionDeniedResponse(
    request,
    correlationId,
  );
  if (sessionDenied) return sessionDenied;

  const assessments = await listHomeownerAssessments(getDb());
  return apiJsonResponse({ data: { assessments } }, 200, correlationId, {
    "Cache-Control": "no-store",
  });
}

export async function POST(request: Request) {
  const correlationId = requestCorrelationId(request);
  let body: Uint8Array;
  try {
    body = await readRequestBytesWithinLimit(request, MAX_BODY_BYTES);
  } catch (error) {
    const tooLarge =
      error instanceof BodyLimitError && error.code === "BODY_TOO_LARGE";
    return apiErrorResponse(
      {
        code: tooLarge ? "REQUEST_TOO_LARGE" : "INVALID_REQUEST",
        message: tooLarge
          ? "The submitted assessment is too large."
          : "Submit one valid assessment.",
      },
      tooLarge ? 413 : 400,
      correlationId,
      { "Cache-Control": "no-store" },
    );
  }

  let input: unknown;
  try {
    input = JSON.parse(new TextDecoder().decode(body));
  } catch {
    return apiErrorResponse(
      { code: "INVALID_REQUEST", message: "Submit one valid assessment." },
      400,
      correlationId,
      { "Cache-Control": "no-store" },
    );
  }

  let validated: {
    browserRequest: ReturnType<typeof parseBrowserAssessmentSaveRequest>;
    snapshot: TrustedAssessmentSnapshot;
  };
  try {
    const browserRequest = parseBrowserAssessmentSaveRequest(input);
    const snapshot = verifyAssessmentSnapshot(
      browserRequest.assessmentSnapshot,
    );
    assertReportAudienceMatchesSnapshot(browserRequest, snapshot);
    assertPoolLayoutMatchesSnapshot(browserRequest, snapshot);
    assertConstructabilityMatchesSnapshot(browserRequest, snapshot);
    validated = { browserRequest, snapshot };
  } catch (error) {
    if (!(
      error instanceof ZodError ||
      error instanceof AssessmentSnapshotValidationError ||
      error instanceof ServerAssessmentSubmissionError ||
      error instanceof ConstructabilityEvidenceError
    )) {
      throw error;
    }
    return apiErrorResponse(
      {
        code: "INVALID_REQUEST",
        message: "The assessment details are incomplete or invalid.",
      },
      400,
      correlationId,
      { "Cache-Control": "no-store" },
    );
  }

  try {
    const db = getDb();
    const existing = await getHomeownerAssessmentByIdempotencyKey(
      db,
      validated.snapshot.submissionId,
    );
    if (existing) {
      return await savedAssessmentResponse({
        db,
        result: { assessment: existing, created: false },
        correlationId,
      });
    }

    let parsed;
    try {
      const snapshot = await loadReportDetails(validated.snapshot);
      parsed = await buildServerAssessmentSubmission({
        request: validated.browserRequest,
        snapshot,
        terrainGateway: createAucklandPropertyTerrainGateway(),
        windZoneLookup: lookupAucklandWindZone,
      });
    } catch (error) {
      if (!(
        error instanceof ZodError ||
        error instanceof AssessmentSnapshotValidationError ||
        error instanceof ServerAssessmentSubmissionError ||
        error instanceof ConstructabilityEvidenceError
      )) {
        throw error;
      }
      return apiErrorResponse(
        {
          code: "INVALID_REQUEST",
          message: "The assessment details are incomplete or invalid.",
        },
        400,
        correlationId,
        { "Cache-Control": "no-store" },
      );
    }

    const result = await saveHomeownerAssessment(db, parsed);
    return await savedAssessmentResponse({ db, result, correlationId });
  } catch (error) {
    const reportAccessUnavailable =
      error instanceof Error &&
      (error.message === "INTERNAL_REPORT_SIGNING_SECRET_REQUIRED" ||
        error.message === "SAVED_REPORT_SIGNING_KEY_TOO_SHORT");
    logger.error({
      event: "assessment_submission",
      outcome: "failed",
      reason: reportAccessUnavailable
        ? "report_access_unavailable"
        : "persistence_or_report_failure",
      correlationId,
    });
    return apiErrorResponse(
      {
        code: reportAccessUnavailable
          ? "REPORT_ACCESS_UNAVAILABLE"
          : "ASSESSMENT_SAVE_FAILED",
        message: reportAccessUnavailable
          ? "The saved report is temporarily unavailable. Please try again shortly."
          : "The assessment could not be saved. Please try again shortly.",
      },
      reportAccessUnavailable ? 503 : 500,
      correlationId,
      { "Cache-Control": "no-store" },
    );
  }
}

async function savedAssessmentResponse({
  db,
  result,
  correlationId,
}: {
  db: ReturnType<typeof getDb>;
  result: Awaited<ReturnType<typeof saveHomeownerAssessment>>;
  correlationId: string;
}) {
  const report = await getSavedPreliminaryReportById(db, result.assessment.id);
  if (!report) {
    return apiErrorResponse(
      {
        code: "REPORT_GENERATION_FAILED",
        message: "The saved preliminary report is not available.",
      },
      500,
      correlationId,
      { "Cache-Control": "no-store" },
    );
  }
  const reportAccessToken = issueSavedReportAccessToken({
    assessmentId: result.assessment.id,
    reference: result.assessment.reference,
  });
  after(async () => {
    try {
      const outcome = await deliverAssessmentReportByReference(
        result.assessment.reference,
      );
      logger.info({
        event: "assessment_report_email",
        outcome: outcome.homeowner,
        correlationId,
      });
    } catch (error) {
      logger.error({
        event: "assessment_report_email",
        outcome: "failed",
        reason:
          error instanceof Error && "code" in error
            ? String(error.code)
            : "unexpected_error",
        correlationId,
      });
    }
  });

  return apiJsonResponse(
    {
      assessment: {
        id: result.assessment.id,
        reference: result.assessment.reference,
        status: result.assessment.status,
        created: result.created,
        builderCompanyName: result.assessment.builderCompanyName,
        report,
        reportAccessToken,
        delivery: {
          homeowner: result.assessment.emailDeliveryState,
          internal_test_report: result.assessment.forwardingState,
        },
      },
    },
    result.created ? 201 : 200,
    correlationId,
    { "Cache-Control": "no-store" },
  );
}

async function loadReportDetails(
  snapshot: TrustedAssessmentSnapshot,
): Promise<TrustedAssessmentSnapshot> {
  if (snapshot.fastResult.detailedChecks) return snapshot;

  const response = await executeFastPropertyDetailsRequest({
    body: {
      mode: "detailed",
      addressId: snapshot.fastResult.resolvedAddress.addressId,
      coordinates: snapshot.fastResult.resolvedAddress.coordinates,
    },
    gateway: new OfficialGisGateway({ timeoutMs: providerTimeoutMs() }),
    timeoutMs: providerTimeoutMs(),
  });
  if (!response.ok) throw new ServerAssessmentSubmissionError();

  return {
    ...snapshot,
    fastResult: {
      ...snapshot.fastResult,
      detailedChecks: response.data,
    },
  };
}
