import { z } from "zod";
import {
  homeownerContactFields,
  refineHomeownerContactContext,
} from "./homeowner-contact";
import { isValidPngMapImageDataUrl } from "@/modules/reporting/map-image";
import { reportAssessmentSnapshotSchema } from "@/modules/reporting/report-assessment-snapshot";
import { constructabilitySnapshotSchema } from "./constructability-evidence";
import { reportAudienceSchema } from "./report-audience";
import {
  namedPoolLayoutSchema,
  poolLayoutIdSchema,
} from "./pool-layout-schema";
import { CUSTOM_POOL_DIMENSION_LIMITS } from "./pool-layout-contract";

const isoDateTime = z.string().datetime({ offset: true });

const coordinatePosition = z.array(z.number().finite()).min(2).max(3);
const coordinates = z.union([
  coordinatePosition,
  z.array(coordinatePosition).max(10_000),
  z.array(z.array(coordinatePosition).max(10_000)).max(10_000),
  z
    .array(z.array(z.array(coordinatePosition).max(10_000)).max(10_000))
    .max(10_000),
]);
const geoJsonGeometry = z
  .object({
    type: z.enum([
      "Point",
      "MultiPoint",
      "LineString",
      "MultiLineString",
      "Polygon",
      "MultiPolygon",
      "GeometryCollection",
    ]),
    coordinates: coordinates.optional(),
    geometries: z
      .array(
        z.object({
          type: z.string().min(1).max(40),
          coordinates: coordinates.optional(),
        }),
      )
      .max(100)
      .optional(),
  })
  .superRefine((geometry, context) => {
    if (geometry.type === "GeometryCollection") {
      if (!geometry.geometries) {
        context.addIssue({
          code: "custom",
          message: "GeometryCollection requires geometries.",
        });
      }
    } else if (!geometry.coordinates) {
      context.addIssue({
        code: "custom",
        message: "Geometry requires coordinates.",
      });
    }
  });

const geometryReference = z.object({
  provider: z.string().min(1).max(120),
  dataset: z.string().min(1).max(160),
  datasetId: z.string().min(1).max(160).optional(),
  status: z.enum([
    "returned",
    "empty",
    "unavailable",
    "provider_error",
    "internal_reference_only",
  ]),
  confidence: z.enum(["high", "medium", "low", "unknown"]).optional(),
  attribution: z.string().max(500).optional(),
  sourceUrl: z.url().max(500).optional(),
  retrievedAt: isoDateTime.optional(),
  featureCount: z.number().int().nonnegative().max(100_000).optional(),
  geometry: geoJsonGeometry.optional(),
});

const poolLayout = z
  .object({
    layoutId: poolLayoutIdSchema.optional(),
    layoutName: z.string().min(1).max(80).optional(),
    lengthMetres: z
      .number()
      .finite()
      .min(CUSTOM_POOL_DIMENSION_LIMITS.length.min)
      .max(CUSTOM_POOL_DIMENSION_LIMITS.length.max),
    widthMetres: z
      .number()
      .finite()
      .min(CUSTOM_POOL_DIMENSION_LIMITS.width.min)
      .max(CUSTOM_POOL_DIMENSION_LIMITS.width.max),
    rotationDegrees: z.number().finite().min(-360).max(360),
    position: z.tuple([z.number().finite(), z.number().finite()]),
    shellGeometry: geoJsonGeometry,
    constructionEnvelopeGeometry: geoJsonGeometry,
    clearancesVisible: z.boolean().default(true),
  })
  .superRefine((layout, context) => {
    if (layout.layoutId === undefined && layout.layoutName === undefined)
      return;
    const result = namedPoolLayoutSchema.safeParse({
      layoutId: layout.layoutId,
      layoutName: layout.layoutName,
      lengthMetres: layout.lengthMetres,
      widthMetres: layout.widthMetres,
    });
    if (!result.success) {
      context.addIssue({
        code: "custom",
        message: "Persisted pool layout metadata is incompatible.",
      });
    }
  })
  .transform((layout) => ({
    ...layout,
    layoutId: layout.layoutId ?? null,
    layoutName: layout.layoutName ?? "Saved pool layout",
  }));

const warning = z.object({
  state: z.enum(["no_warning", "needs_checking", "blocked"]),
  code: z.string().min(1).max(120),
  title: z.string().min(1).max(200),
  message: z.string().min(1).max(2_000),
});

const recommendation = z.object({
  phase: z.enum([
    "before_concept_design",
    "before_quotations",
    "before_consent_or_construction",
  ]),
  priority: z.number().int().min(0).max(100),
  title: z.string().min(1).max(200),
  reason: z.string().min(1).max(2_000),
});

const reportRisk = z.object({
  id: z.string().min(1).max(160),
  category: z.string().max(200),
  title: z.string().max(200),
  severity: z.enum(["low", "medium", "high"]),
  evidence: z.string().max(4_000),
  source: z.string().max(500),
  confidence: z.enum(["high", "limited", "unavailable"]),
  impact: z.string().max(4_000),
  action: z.string().max(4_000),
  specialistReviewRequired: z.boolean(),
});

const reportAction = z.object({
  phase: recommendation.shape.phase,
  items: z.array(z.string().max(2_000)).max(20),
});

const reportDataset = z.object({
  id: z.string().min(1).max(160),
  provider: z.string().max(120),
  dataset: z.string().max(160),
  datasetIdentifier: z.string().max(160),
  status: z.enum(["success", "available", "unavailable", "error"]),
  evidenceUse: z.enum([
    "report_allowed",
    "spike_only",
    "internal_reference",
    "unavailable",
  ]),
  retrievedAt: isoDateTime,
  datasetDate: z.string().max(100).nullable(),
  licence: z.string().max(500),
  attribution: z
    .object({ text: z.string().max(500), url: z.url().max(500) })
    .nullable(),
  confidence: z.enum(["high", "limited", "unavailable"]),
  availabilityNote: z.string().max(2_000).nullable(),
});

const placementLayerFinding = z.object({
  key: z.string().min(1).max(160),
  dataset: z.string().min(1).max(160),
  category: z.enum([
    "pool_fit",
    "electricity",
    "gas",
    "water_wastewater",
    "stormwater",
    "flooding_drainage",
    "planning",
  ]),
  status: z.enum(["potential_constraint", "further_investigation"]),
  evidence: z.enum(["reliable", "needs_checking"]),
});

const reportTerrain = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("measured"),
    analysisArea: z.literal("buffered_proposed_pool").optional(),
    reportEligibility: z.enum(["approved", "not_approved"]),
    averageSlopeDegrees: z.number().finite().min(0).max(90),
    upperSlopeDegrees: z.number().finite().min(0).max(90),
    estimatedFallMetres: z.number().finite().nonnegative().max(10_000),
    downhillBearingDegrees: z.number().finite().min(0).max(360).nullable(),
    downhillDirection: z.string().max(40).nullable(),
    confidence: z.literal("indicative"),
    constructionEnvelopeTerrain: z
      .object({
        averageSlopeDegrees: z.number().finite().min(0).max(90),
        estimatedFallMetres: z.number().finite().nonnegative().max(10_000),
        sampleCount: z.number().int().positive().max(100_000),
      })
      .nullable(),
    source: z.object({
      provider: z.string().min(1).max(120),
      dataset: z.string().min(1).max(160),
      datasetIdentifier: z.string().min(1).max(500),
      status: z
        .enum(["success", "available", "unavailable", "error"])
        .optional(),
      licenceStatus: z
        .enum(["permitted", "conditional", "unavailable"])
        .optional(),
      evidenceUse: z
        .enum([
          "report_allowed",
          "spike_only",
          "internal_reference",
          "unavailable",
        ])
        .optional(),
      datasetDate: z.string().max(100).nullable(),
      licence: z.string().min(1).max(500),
      licenceUrl: z.url().max(500).nullable(),
      attribution: z
        .object({ text: z.string().max(500), url: z.url().max(500) })
        .nullable(),
      retrievedAt: isoDateTime,
      geometryUsed: z.string().max(500).nullable().optional(),
      attributesUsed: z.array(z.string().max(160)).max(50).optional(),
      evidenceType: z.string().min(1).max(160).optional(),
      confidence: z.enum(["high", "limited", "unavailable"]).optional(),
      derivedProductNotice: z.enum([
        "Elevation data was clipped to the assessed property and used to derive indicative slope measurements.",
        "Elevation data was clipped to the buffered proposed-pool area and used to derive indicative slope measurements.",
      ]),
      contributingAssets: z
        .array(
          z.object({
            dataset: z.string().min(1).max(160).optional(),
            datasetIdentifier: z.string().min(1).max(500).optional(),
            datasetDate: z.string().max(100).nullable().optional(),
            stacCollectionUrl: z.url().max(500),
            assetUrl: z.url().max(500),
            stacItemUrl: z.url().max(500),
            assetChecksum: z.string().min(1).max(200),
            assetUpdatedAt: isoDateTime,
            retrievedAt: isoDateTime,
          }),
        )
        .max(12),
    }),
  }),
  z.object({
    status: z.literal("needs_checking"),
    reasons: z.array(z.string().min(1).max(1_000)).min(1).max(10),
  }),
]);

const reportData = z.object({
  reportAudience: reportAudienceSchema.optional(),
  poolLayout: namedPoolLayoutSchema.optional(),
  mapImageSource: z
    .enum(["trusted_report_render", "fast_property_view_capture"])
    .optional(),
  mapVisibleLayerKeys: z.array(z.string().max(80)).max(50).optional(),
  recommendation: z.string().max(4_000),
  preliminaryFeasibilityWording: z.string().max(4_000),
  risks: z.array(reportRisk).max(50),
  actions: z.array(reportAction).max(20),
  missingInformation: z
    .array(
      z.object({
        id: z.string().max(160),
        label: z.string().max(500),
        status: z.literal("unverified"),
      }),
    )
    .max(50),
  limitations: z.array(z.string().max(2_000)).max(50),
  provenance: z.object({ datasets: z.array(reportDataset).max(50) }),
  placementLayerFindings: z.array(placementLayerFinding).max(50).optional(),
  windZone: z
    .object({
      category: z.enum([
        "Low",
        "Medium",
        "High",
        "Very high",
        "Extra high",
        "Specific engineering design",
      ]),
      retrievedAt: isoDateTime,
    })
    .optional(),
  terrain: reportTerrain.optional(),
  assessmentSnapshot: reportAssessmentSnapshotSchema.nullable().optional(),
  constructability: constructabilitySnapshotSchema.optional(),
});

export const persistedAssessmentSubmissionSchema = z
  .object({
    idempotencyKey: z.string().trim().min(16).max(128),
    homeowner: z
      .object({
        ...homeownerContactFields,
        address: z.string().trim().min(1).max(500),
        consentVersion: z.string().trim().min(1).max(80),
        consentedAt: isoDateTime,
      })
      .superRefine(refineHomeownerContactContext),
    addressEvidence: z.object({
      selectedAddressId: z.string().trim().min(1).max(200),
      formattedAddress: z.string().trim().min(1).max(500),
      latitude: z.number().finite().min(-90).max(90),
      longitude: z.number().finite().min(-180).max(180),
      boundaryStatus: z.enum([
        "confirmed",
        "provisional",
        "multiple",
        "unavailable",
      ]),
      boundaryAreaSquareMetres: z
        .number()
        .finite()
        .nonnegative()
        .max(1_000_000_000)
        .nullable()
        .optional(),
      boundaryGeometry: geoJsonGeometry.optional(),
      parcelIdentifier: z.string().trim().max(200).optional(),
    }),
    poolLayout,
    layerStates: z.array(geometryReference).max(50),
    warnings: z.array(warning).max(50),
    recommendations: z.array(recommendation).max(50),
    report: z.object({
      analysisVersion: z.string().min(1).max(80),
      title: z.string().min(1).max(200),
      summary: z.string().min(1).max(8_000),
      feasibilityState: z.enum(["no_warning", "needs_checking", "blocked"]),
      mapImageDataUrl: z
        .string()
        .startsWith("data:image/png;base64,")
        .max(6_000_000)
        .refine(isValidPngMapImageDataUrl, "Report map must be a valid PNG."),
      reportData,
    }),
  })
  .superRefine((submission, context) => {
    submission.warnings.forEach((warning, index) => {
      if (warning.state !== submission.report.feasibilityState) {
        context.addIssue({
          code: "custom",
          path: ["warnings", index, "state"],
          message: "Warning state must match the overall feasibility state.",
        });
      }
    });
    const reportPoolLayout = submission.report.reportData.poolLayout;
    const savedPoolLayout = submission.poolLayout;
    const layoutMatches =
      reportPoolLayout !== undefined &&
      savedPoolLayout.layoutId === reportPoolLayout.layoutId &&
      savedPoolLayout.layoutName === reportPoolLayout.layoutName &&
      savedPoolLayout.lengthMetres === reportPoolLayout.lengthMetres &&
      savedPoolLayout.widthMetres === reportPoolLayout.widthMetres;
    if (
      (savedPoolLayout.layoutId === null && reportPoolLayout !== undefined) ||
      (savedPoolLayout.layoutId !== null && !layoutMatches)
    ) {
      context.addIssue({
        code: "custom",
        path: ["report", "reportData", "poolLayout"],
        message: "Report pool layout must match the saved pool layout.",
      });
    }
    const excavation =
      submission.report.reportData.constructability?.excavationGeometry;
    if (
      excavation &&
      (excavation.inputs.lengthMetres !== submission.poolLayout.lengthMetres ||
        excavation.inputs.widthMetres !== submission.poolLayout.widthMetres)
    ) {
      context.addIssue({
        code: "custom",
        path: [
          "report",
          "reportData",
          "constructability",
          "excavationGeometry",
          "inputs",
        ],
        message: "Excavation geometry must use the saved pool layout.",
      });
    }
  });

export type PersistedAssessmentSubmission = z.infer<
  typeof persistedAssessmentSubmissionSchema
>;

export function parsePersistedAssessmentSubmission(
  input: unknown,
): PersistedAssessmentSubmission {
  return persistedAssessmentSubmissionSchema.parse(input);
}
