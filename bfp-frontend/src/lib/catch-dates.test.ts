import { afterAll, describe, expect, it } from "vitest";
import { localDateKey } from "./catch-dates";
import { formatDateForApi, formatTimeForApi } from "./exif-utils";

// Node applies a runtime change of process.env.TZ to later Date operations.
const ORIGINAL_TZ = process.env.TZ;
afterAll(() => {
  process.env.TZ = ORIGINAL_TZ;
});

const ZONES = ["America/New_York", "America/Chicago", "America/Denver", "America/Los_Angeles"];

describe.each(ZONES)("catch dates in %s", (zone) => {
  it("saves an evening catch on its own day (not the UTC day)", () => {
    process.env.TZ = zone;
    // 9:30 PM local on Dec 20 is already Dec 21 in UTC for every US zone.
    const d = new Date(2026, 11, 20, 21, 30);
    expect(formatDateForApi(d)).toBe("2026-12-20");
    expect(formatTimeForApi(d)).toBe("21:30");
  });

  it("keeps the date when a catch is edited and saved repeatedly", () => {
    process.env.TZ = zone;
    let date = "2026-07-04";
    let time = "22:15";
    for (let i = 0; i < 3; i++) {
      // The edit form starts from the server record's local wall clock.
      const caughtAt = new Date(`${date}T${time}:00`);
      date = formatDateForApi(caughtAt);
      time = formatTimeForApi(caughtAt);
    }
    expect([date, time]).toEqual(["2026-07-04", "22:15"]);
  });

  it("puts both caughtAt forms on the local day", () => {
    process.env.TZ = zone;
    // Server record: local wall clock, no zone.
    expect(localDateKey("2026-12-20T21:30:00")).toBe("2026-12-20");
    // New entry: the same moment as a UTC ISO string.
    const instant = new Date(2026, 11, 20, 21, 30).toISOString();
    expect(instant.slice(0, 10)).toBe("2026-12-21"); // the old, wrong key
    expect(localDateKey(instant)).toBe("2026-12-20");
  });

  it("leaves morning catches alone", () => {
    process.env.TZ = zone;
    const d = new Date(2026, 2, 8, 6, 45); // morning of the DST change
    expect(formatDateForApi(d)).toBe("2026-03-08");
    expect(localDateKey("2026-03-08T06:45:00")).toBe("2026-03-08");
  });
});

it("falls back to the leading date for unparseable input", () => {
  expect(localDateKey("2026-01-02Tgarbage")).toBe("2026-01-02");
});
