import { afterEach, describe, expect, it, vi } from "vitest";
import { buildFastPoolGeometry } from "@/modules/data-access-spike/fast-pool-placement";
import {
  lookupAucklandWindZone,
  lookupAucklandWindZoneAtAddress,
} from "@/modules/providers/auckland-wind-zone";

vi.mock("server-only", () => ({}));

const footprint = buildFastPoolGeometry([174.76, -36.85], 6.5, 3).geometry;

afterEach(() => vi.unstubAllGlobals());

describe("Auckland Council mapped wind zone lookup", () => {
  it("requests a category at the selected address point without returning geometry", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValue(
        Response.json({ features: [{ attributes: { WINDAREA: "L" } }] }),
      );
    vi.stubGlobal("fetch", fetch);

    await expect(
      lookupAucklandWindZoneAtAddress([174.76, -36.85]),
    ).resolves.toEqual({ category: "Low", retrievedAt: expect.any(String) });
    const query = fetch.mock.calls[0][1].body as URLSearchParams;
    expect(Object.fromEntries(query)).toMatchObject({
      geometry: "174.76,-36.85",
      geometryType: "esriGeometryPoint",
      inSR: "4326",
      outFields: "WINDAREA",
      returnGeometry: "false",
    });
  });

  it("interprets duplicate matches with the same code as one wind zone", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        Response.json({
          features: [
            { attributes: { WINDAREA: "EH" } },
            { attributes: { WINDAREA: "EH" } },
          ],
        }),
      ),
    );

    await expect(lookupAucklandWindZone(footprint)).resolves.toEqual({
      category: "Extra high",
      retrievedAt: expect.any(String),
    });
  });

  it.each([
    { features: [] },
    { features: [{ attributes: { WINDAREA: "U" } }] },
    {
      features: [{ attributes: { WINDAREA: "H" } }],
      exceededTransferLimit: true,
    },
    { error: { code: 400, message: "Invalid query" } },
  ])("leaves the wind zone unverified for response %j", async (response) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(response)));

    await expect(lookupAucklandWindZone(footprint)).resolves.toBeUndefined();
  });

  it("leaves the wind zone unverified on timeout without retrying", async () => {
    const fetch = vi
      .fn()
      .mockRejectedValue(new DOMException("Timed out", "TimeoutError"));
    vi.stubGlobal("fetch", fetch);

    await expect(lookupAucklandWindZone(footprint)).resolves.toBeUndefined();
    expect(fetch).toHaveBeenCalledOnce();
  });
});
