const test = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");
const request = require("supertest");
const { createApp } = require("../src/app");
const User = require("../src/modules/user/auth/user.model");
const Vendor = require("../src/modules/vendor/auth/vendorAuth.model");

const JWT_SECRET = "test-secret-that-is-long-enough-for-this-test";

function makeApp() {
  return createApp({ jwtSecret: JWT_SECRET, corsOrigin: "*" });
}

function makeToken(id, role) {
  return jwt.sign({ id, email: `${role}@example.com`, role }, JWT_SECRET, {
    expiresIn: "1h",
  });
}

test("PUT /api/location rejects unauthenticated, invalid role, deleted, blocked, and cross-account requests", async () => {
  const originalUserFindById = User.findById;
  const originalVendorFindById = Vendor.findById;

  const userId = "507f1f77bcf86cd799439011";
  const otherUserId = "507f1f77bcf86cd799439012";
  const deletedUserId = "507f1f77bcf86cd799439013";
  const blockedVendorId = "507f1f77bcf86cd799439021";

  User.findById = async (id) => {
    if (String(id) === userId) return { _id: userId, isVerified: true, status: "active", deletedAt: null };
    if (String(id) === deletedUserId) return { _id: deletedUserId, isVerified: true, deletedAt: new Date() };
    return null;
  };
  Vendor.findById = async (id) => {
    if (String(id) === blockedVendorId) {
      return { _id: blockedVendorId, isEmailVerified: true, status: "blocked", deletedAt: null };
    }
    return null;
  };

  try {
    const app = makeApp();

    // Missing token -> 401
    const noToken = await request(app)
      .put("/api/location")
      .send({ latitude: 28.6139, longitude: 77.209 });
    assert.equal(noToken.status, 401);

    // Invalid token -> 401
    const badToken = await request(app)
      .put("/api/location")
      .set("Authorization", "Bearer invalid.jwt.token")
      .send({ latitude: 28.6139, longitude: 77.209 });
    assert.equal(badToken.status, 401);

    // Unsupported role -> 403
    const adminToken = makeToken("507f1f77bcf86cd799439099", "admin");
    const wrongRole = await request(app)
      .put("/api/location")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ latitude: 28.6139, longitude: 77.209 });
    assert.equal(wrongRole.status, 403);

    // Deleted user -> 403
    const deletedUserRes = await request(app)
      .put("/api/location")
      .set("Authorization", `Bearer ${makeToken(deletedUserId, "user")}`)
      .send({ latitude: 28.6139, longitude: 77.209 });
    assert.equal(deletedUserRes.status, 403);

    // Blocked vendor -> 403
    const blockedVendorRes = await request(app)
      .put("/api/location")
      .set("Authorization", `Bearer ${makeToken(blockedVendorId, "vendor")}`)
      .send({ latitude: 28.6139, longitude: 77.209 });
    assert.equal(blockedVendorRes.status, 403);

    // Cross-account ID injection attempt -> 403
    const crossAccountRes = await request(app)
      .put("/api/location")
      .set("Authorization", `Bearer ${makeToken(userId, "user")}`)
      .send({ userId: otherUserId, latitude: 28.6139, longitude: 77.209 });
    assert.equal(crossAccountRes.status, 403);
  } finally {
    User.findById = originalUserFindById;
    Vendor.findById = originalVendorFindById;
  }
});

test("PUT /api/location validates required latitude/longitude bounds and optional address details", async () => {
  const originalUserFindById = User.findById;
  const userId = "507f1f77bcf86cd799439011";
  User.findById = async () => ({ _id: userId, isVerified: true, status: "active", deletedAt: null });

  try {
    const app = makeApp();
    const token = makeToken(userId, "user");

    for (const invalidPayload of [
      {},
      { latitude: 28.6139 },
      { longitude: 77.209 },
      { latitude: -91, longitude: 77.209 },
      { latitude: 90.1, longitude: 77.209 },
      { latitude: 28.6139, longitude: -181 },
      { latitude: 28.6139, longitude: 180.5 },
      { latitude: "abc", longitude: 77.209 },
      { latitude: 28.6139, longitude: 77.209, address: 12345 },
      { latitude: 28.6139, longitude: 77.209, pincode: "!" },
    ]) {
      const res = await request(app)
        .put("/api/location")
        .set("Authorization", `Bearer ${token}`)
        .send(invalidPayload);
      assert.equal(res.status, 400);
      assert.equal(res.body.success, false);
    }
  } finally {
    User.findById = originalUserFindById;
  }
});

test("authenticated User can add and update location via common PUT/PATCH /api/location endpoint", async () => {
  const originalUserFindById = User.findById;
  const userId = "507f1f77bcf86cd799439011";
  let saveCalls = 0;

  const userDoc = {
    _id: userId,
    email: "user@example.com",
    currentAddress: "Old Street",
    isVerified: true,
    status: "active",
    deletedAt: null,
    location: {},
    async save() {
      saveCalls += 1;
      return this;
    },
  };

  User.findById = async (id) => (String(id) === userId ? userDoc : null);

  try {
    const app = makeApp();
    const token = makeToken(userId, "user");

    // 1. Add location with only required coordinates
    const addRes = await request(app)
      .put("/api/location")
      .set("Authorization", `Bearer ${token}`)
      .send({ latitude: 28.6139, longitude: 77.209 });

    assert.equal(addRes.status, 200);
    assert.deepEqual(addRes.body, {
      success: true,
      message: "Location updated successfully",
      data: {
        latitude: 28.6139,
        longitude: 77.209,
        address: "",
        city: "",
        state: "",
        pincode: "",
      },
    });
    assert.equal(typeof userDoc.location.latitude, "number");
    assert.equal(typeof userDoc.location.longitude, "number");
    assert.equal(saveCalls, 1);

    // 2. Update existing location with full optional details via PATCH
    const updateRes = await request(app)
      .patch("/api/location")
      .set("Authorization", `Bearer ${token}`)
      .send({
        latitude: 28.5706,
        longitude: 77.326,
        address: "New Delhi",
        city: "New Delhi",
        state: "Delhi",
        pincode: "110001",
      });

    assert.equal(updateRes.status, 200);
    assert.deepEqual(updateRes.body, {
      success: true,
      message: "Location updated successfully",
      data: {
        latitude: 28.5706,
        longitude: 77.326,
        address: "New Delhi",
        city: "New Delhi",
        state: "Delhi",
        pincode: "110001",
      },
    });
    assert.equal(userDoc.currentAddress, "Old Street");
    assert.equal(saveCalls, 2);
  } finally {
    User.findById = originalUserFindById;
  }
});

test("authenticated Vendor can add and update location while preserving existing onboarding location fields", async () => {
  const originalVendorFindById = Vendor.findById;
  const vendorId = "507f1f77bcf86cd799439088";
  let saveCalls = 0;

  const vendorDoc = {
    _id: vendorId,
    email: "mechanic@example.com",
    isEmailVerified: true,
    status: "active",
    deletedAt: null,
    location: {
      shopNo: "Shop 12",
      area: "Sector 18",
      city: "Noida",
      nearbyLandmark: "Metro Gate 2",
      latitude: null,
      longitude: null,
    },
    async save() {
      saveCalls += 1;
      return this;
    },
  };

  Vendor.findById = async (id) => (String(id) === vendorId ? vendorDoc : null);

  try {
    const app = makeApp();
    const token = makeToken(vendorId, "vendor");

    const res = await request(app)
      .put("/api/location")
      .set("Authorization", `Bearer ${token}`)
      .send({
        latitude: 28.6139,
        longitude: 77.209,
        address: "New Delhi",
        city: "New Delhi",
        state: "Delhi",
        pincode: "110001",
      });

    assert.equal(res.status, 200);
    assert.deepEqual(res.body, {
      success: true,
      message: "Location updated successfully",
      data: {
        latitude: 28.6139,
        longitude: 77.209,
        address: "New Delhi",
        city: "New Delhi",
        state: "Delhi",
        pincode: "110001",
      },
    });
    assert.equal(vendorDoc.location.shopNo, "Shop 12");
    assert.equal(vendorDoc.location.area, "Sector 18");
    assert.equal(vendorDoc.location.formattedAddress, "New Delhi");
    assert.equal(saveCalls, 1);
  } finally {
    Vendor.findById = originalVendorFindById;
  }
});
