import { describe, expect, it } from "vitest";
import { encodePolyline } from "./static-map";

describe("encodePolyline", () => {
  it("matches Google's reference example", () => {
    // [lng, lat] order in; reference points (38.5,-120.2), (40.7,-120.95), (43.252,-126.453)
    expect(encodePolyline([[-120.2, 38.5], [-120.95, 40.7], [-126.453, 43.252]])).toBe("_p~iF~ps|U_ulLnnqC_mqNvxq`@");
  });
});
