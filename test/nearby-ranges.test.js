const test = require("node:test");
const assert = require("node:assert/strict");
const request = require("supertest");
const { createApp } = require("../src/app");
const nearbyRangesConfig = require("../src/config/nearbyRanges");
const { getNearbyRanges } = require("../src/modules/nearby/nearby.controller");

const app = createApp({
  jwtSecret: "test-secret-that-is-long-enough-for-this-test",
  corsOrigin: "*",
});

test("GET /api/nearby/ranges returns configured search ranges in km and meters", async () => {
  const response = await request(app).get("/api/nearby/ranges");

  assert.equal(response.status, 200);
  assert.deepEqual(response.body, {
    success: true,
    count: 3,
    data: [
      { id: "1-5", label: "1 - 5 km", minKm: 1, maxKm: 5, minMeters: 1000, maxMeters: 5000 },
      { id: "1-10", label: "1 - 10 km", minKm: 1, maxKm: 10, minMeters: 1000, maxMeters: 10000 },
      { id: "1-20", label: "1 - 20 km", minKm: 1, maxKm: 20, minMeters: 1000, maxMeters: 20000 },
    ],
  });
});

test("getRangeById returns matching range object or null", () => {
  const { getRangeById } = nearbyRangesConfig;

  assert.deepEqual(getRangeById("1-5"), {
    id: "1-5",
    label: "1 - 5 km",
    minKm: 1,
    maxKm: 5,
    minMeters: 1000,
    maxMeters: 5000,
  });
  assert.deepEqual(getRangeById(" 1-10 "), {
    id: "1-10",
    label: "1 - 10 km",
    minKm: 1,
    maxKm: 10,
    minMeters: 1000,
    maxMeters: 10000,
  });
  assert.equal(getRangeById("1-50"), null);
  assert.equal(getRangeById(""), null);
  assert.equal(getRangeById(null), null);
});

test("getNearbyRanges returns 500 with { success: false, message } on unexpected error", () => {
  const originalRanges = nearbyRangesConfig.NEARBY_RANGES;
  nearbyRangesConfig.NEARBY_RANGES = null;

  const res = {
    statusCode: null,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };

  try {
    getNearbyRanges({}, res);
    assert.equal(res.statusCode, 500);
    assert.equal(res.body.success, false);
    assert.equal(typeof res.body.message, "string");
    assert.ok(res.body.message.length > 0);
  } finally {
    nearbyRangesConfig.NEARBY_RANGES = originalRanges;
  }
});
