import "server-only";
import type { Polygon } from "geojson";
import { z } from "zod";
import type { PersistedAssessmentSubmission } from "@/modules/assessment/persisted-assessment";
import { fetchProviderBody } from "@/shared/http/provider-runtime";

const WIND_AREA_QUERY =
  "https://mapspublic.aucklandcouncil.govt.nz/arcgis/rest/services/LiveMaps/DevelopmentRestrictions/MapServer/9/query";

type ReportWindZone = NonNullable<
  PersistedAssessmentSubmission["report"]["reportData"]["windZone"]
>;

const CATEGORIES = {
  L: "Low",
  M: "Medium",
  H: "High",
  VH: "Very high",
  EH: "Extra high",
  SED: "Specific engineering design",
} as const satisfies Record<string, ReportWindZone["category"]>;

const windAreaResponse = z.object({
  error: z.never().optional(),
  exceededTransferLimit: z.literal(false).optional(),
  features: z.array(
    z.object({
      attributes: z.object({
        WINDAREA: z.enum(
          Object.keys(CATEGORIES) as Array<keyof typeof CATEGORIES>,
        ),
      }),
    }),
  ),
});

export async function lookupAucklandWindZone(
  footprint: Polygon,
): Promise<ReportWindZone | undefined> {
  // The proposed pool shell has a single GeoJSON exterior ring. Esri expects it clockwise.
  const geometry = { rings: [footprint.coordinates[0].toReversed()] };
  const body = new URLSearchParams({
    f: "json",
    where: "RECORDSTATUS = 'Current' AND VALIDATIONSTATE = 3",
    geometry: JSON.stringify(geometry),
    geometryType: "esriGeometryPolygon",
    inSR: "4326",
    spatialRel: "esriSpatialRelIntersects",
    outFields: "WINDAREA",
    returnGeometry: "false",
  });

  try {
    const { bytes } = await fetchProviderBody({
      provider: "auckland_council",
      fetch,
      url: new URL(WIND_AREA_QUERY),
      init: { method: "POST", body, cache: "no-store", redirect: "error" },
      timeoutMs: 2_500,
      maxBytes: 8_192,
      retryCount: 0,
    });
    if (!bytes) return undefined;

    const result = windAreaResponse.safeParse(
      JSON.parse(new TextDecoder().decode(bytes)),
    );
    if (!result.success) return undefined;

    const [firstMatch, ...otherMatches] = result.data.features;
    if (!firstMatch) return undefined;
    const code = firstMatch.attributes.WINDAREA;
    if (otherMatches.some(({ attributes }) => attributes.WINDAREA !== code)) {
      return undefined;
    }

    return {
      category: CATEGORIES[code],
      retrievedAt: new Date().toISOString(),
    };
  } catch {
    return undefined;
  }
}
