const test = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");
const request = require("supertest");
const { createApp } = require("../src/app");
const Vendor = require("../src/modules/vendor/auth/vendorAuth.model");

test("vendor dashboard requires a bearer token", async () => {
  const response = await request(
    createApp({
      jwtSecret: "test-secret-that-is-long-enough-for-this-test",
      corsOrigin: "*",
    })
  ).get("/api/vendor/dashboard");

  assert.equal(response.status, 401);
});

test("vendor dashboard returns Figma sections with empty metrics until data sources exist", async () => {
  const originalFindById = Vendor.findById;
  const vendor = {
    _id: "507f1f77bcf86cd799439011",
    email: "vendor@example.com",
    isEmailVerified: true,
    onboardingType: "restaurant",
    onboardingStatus: "approved",
    onboardingData: {
      ownerFullName: "Aman",
      restaurantName: "Garden Bistro",
    },
    status: "active",
  };
  Vendor.findById = async (id) => {
    assert.equal(id, vendor._id);
    return vendor;
  };

  try {
    const secret = process.env.JWT_SECRET || "your_metkart_jwt_secret_key";
    const token = jwt.sign(
      { id: vendor._id, email: vendor.email, role: "vendor" },
      secret
    );
    const response = await request(
      createApp({ jwtSecret: secret, corsOrigin: "*" })
    )
      .get("/api/vendor/dashboard")
      .set("Authorization", `Bearer ${token}`);

    assert.equal(response.status, 200);
    assert.deepEqual(response.body.data.vendor, {
      vendorId: vendor._id,
      name: "Aman",
      businessName: "Garden Bistro",
      type: "restaurant",
      isVerified: true,
      availabilityStatus: null,
    });
    assert.deepEqual(response.body.data.metrics, {
      todaysOrders: { count: 0 },
      pendingOrders: { count: 0 },
      earnings: { amount: 0, currency: "INR", monthlyChangePercent: 0 },
      wallet: { balance: 0, currency: "INR", leaderboardRank: null },
    });
    assert.deepEqual(response.body.data.recentActivity, []);
    assert.deepEqual(response.body.data.notifications, []);
    assert.deepEqual(response.body.data.ecoImpact, {
      carbonOffsetKg: 0,
      ecoPointsEarned: 0,
    });
    assert.equal(response.body.data.achievement.completed, 0);
    assert.equal(response.body.data.achievement.target, 20);
    assert.equal(response.body.data.vendorHub.length, 3);
    assert.equal(response.body.data.campaign.title, "Summer Organic Drive");
  } finally {
    Vendor.findById = originalFindById;
  }
});

test("vendor online/offline status APIs require valid vendor token and enforce validation/authorization", async () => {
  const originalFindById = Vendor.findById;
  const secret = process.env.JWT_SECRET || "your_metkart_jwt_secret_key";
  const vendorId = "507f1f77bcf86cd799439011";
  const otherVendorId = "507f1f77bcf86cd799439099";

  let activeVendor = {
    _id: vendorId,
    email: "vendor@example.com",
    isEmailVerified: true,
    onboardingType: "mechanic",
    onboardingStatus: "approved",
    status: "active",
    isOnline: false,
    availabilityStatus: "offline",
    async save() {
      return this;
    },
  };

  Vendor.findById = async () => activeVendor;

  try {
    const app = createApp({ jwtSecret: secret, corsOrigin: "*" });
    const vendorToken = jwt.sign(
      { id: vendorId, email: "vendor@example.com", role: "vendor" },
      secret
    );
    const userToken = jwt.sign(
      { id: vendorId, email: "user@example.com", role: "user" },
      secret
    );

    // 1. Unauthenticated requests -> 401
    assert.equal(
      (await request(app).get("/api/vendor/dashboard/status")).status,
      401
    );
    assert.equal(
      (
        await request(app)
          .patch("/api/vendor/dashboard/status")
          .send({ isOnline: true })
      ).status,
      401
    );

    // 2. User token rejected -> 403
    const userRes = await request(app)
      .patch("/api/vendor/dashboard/status")
      .set("Authorization", `Bearer ${userToken}`)
      .send({ isOnline: true });
    assert.equal(userRes.status, 403);

    // 3. Cross-vendor vendorId tampered in body -> 403
    const tamperRes = await request(app)
      .patch("/api/vendor/dashboard/status")
      .set("Authorization", `Bearer ${vendorToken}`)
      .send({ vendorId: otherVendorId, isOnline: true });
    assert.equal(tamperRes.status, 403);

    // 4. Empty body -> 400
    const emptyRes = await request(app)
      .patch("/api/vendor/dashboard/status")
      .set("Authorization", `Bearer ${vendorToken}`)
      .send({});
    assert.equal(emptyRes.status, 400);

    // 5. Non-boolean isOnline -> 400
    const badBoolRes = await request(app)
      .patch("/api/vendor/dashboard/status")
      .set("Authorization", `Bearer ${vendorToken}`)
      .send({ isOnline: "yes" });
    assert.equal(badBoolRes.status, 400);

    // 6. Invalid status enum -> 400
    const badStatusRes = await request(app)
      .patch("/api/vendor/dashboard/status")
      .set("Authorization", `Bearer ${vendorToken}`)
      .send({ status: "busy" });
    assert.equal(badStatusRes.status, 400);

    // 7. Conflicting isOnline & status -> 400
    const conflictRes = await request(app)
      .patch("/api/vendor/dashboard/status")
      .set("Authorization", `Bearer ${vendorToken}`)
      .send({ isOnline: true, status: "offline" });
    assert.equal(conflictRes.status, 400);

    // 8. Unsupported field -> 400
    const unsupportedRes = await request(app)
      .patch("/api/vendor/dashboard/status")
      .set("Authorization", `Bearer ${vendorToken}`)
      .send({ online: true });
    assert.equal(unsupportedRes.status, 400);

    // 9. Onboarding blocked vendor -> 403
    activeVendor = { ...activeVendor, onboardingStatus: "blocked" };
    const blockedRes = await request(app)
      .patch("/api/vendor/dashboard/status")
      .set("Authorization", `Bearer ${vendorToken}`)
      .send({ isOnline: true });
    assert.equal(blockedRes.status, 403);
  } finally {
    Vendor.findById = originalFindById;
  }
});

test("authenticated vendor can toggle online/offline status and see it reflected on dashboard", async () => {
  const originalFindById = Vendor.findById;
  const secret = process.env.JWT_SECRET || "your_metkart_jwt_secret_key";
  const vendorId = "507f1f77bcf86cd799439011";

  let saveCalls = 0;
  const vendor = {
    _id: vendorId,
    email: "aman@example.com",
    isEmailVerified: true,
    onboardingType: "mechanic",
    onboardingStatus: "approved",
    onboardingData: {
      ownerFullName: "Aman",
      garageName: "Aman Motors",
    },
    status: "active",
    isOnline: false,
    availabilityStatus: "offline",
    availabilityUpdatedAt: null,
    async save() {
      saveCalls += 1;
      return this;
    },
  };

  Vendor.findById = async () => vendor;

  try {
    const app = createApp({ jwtSecret: secret, corsOrigin: "*" });
    const token = jwt.sign(
      { id: vendorId, email: vendor.email, role: "vendor" },
      secret
    );

    // 1. Initial GET status -> offline
    const initialStatus = await request(app)
      .get("/api/vendor/dashboard/status")
      .set("Authorization", `Bearer ${token}`);
    assert.equal(initialStatus.status, 200);
    assert.equal(initialStatus.body.data.isOnline, false);
    assert.equal(initialStatus.body.data.availabilityStatus, "offline");

    // 2. PATCH /api/vendor/dashboard/status -> go online using boolean
    const goOnlineRes = await request(app)
      .patch("/api/vendor/dashboard/status")
      .set("Authorization", `Bearer ${token}`)
      .send({ isOnline: true });
    assert.equal(goOnlineRes.status, 200);
    assert.equal(goOnlineRes.body.success, true);
    assert.equal(goOnlineRes.body.message, "Vendor is now online");
    assert.equal(goOnlineRes.body.data.isOnline, true);
    assert.equal(goOnlineRes.body.data.availabilityStatus, "online");
    assert.ok(goOnlineRes.body.data.availabilityUpdatedAt);
    assert.equal(saveCalls, 1);

    // 3. GET /api/vendor/dashboard reflects online state
    const dashOnline = await request(app)
      .get("/api/vendor/dashboard")
      .set("Authorization", `Bearer ${token}`);
    assert.equal(dashOnline.status, 200);
    assert.equal(dashOnline.body.data.vendor.availabilityStatus, "online");
    assert.equal(dashOnline.body.data.availability.isOnline, true);
    assert.equal(dashOnline.body.data.availability.status, "online");

    // 4. PUT /api/vendor/dashboard/availability -> go offline using string status
    const goOfflineRes = await request(app)
      .put("/api/vendor/dashboard/availability")
      .set("Authorization", `Bearer ${token}`)
      .send({ status: "OFFLINE" });
    assert.equal(goOfflineRes.status, 200);
    assert.equal(goOfflineRes.body.message, "Vendor is now offline");
    assert.equal(goOfflineRes.body.data.isOnline, false);
    assert.equal(goOfflineRes.body.data.availabilityStatus, "offline");
    assert.equal(saveCalls, 2);

    // 5. GET /api/vendor/dashboard reflects offline state
    const dashOffline = await request(app)
      .get("/api/vendor/dashboard")
      .set("Authorization", `Bearer ${token}`);
    assert.equal(dashOffline.status, 200);
    assert.equal(dashOffline.body.data.vendor.availabilityStatus, "offline");
    assert.equal(dashOffline.body.data.availability.isOnline, false);
  } finally {
    Vendor.findById = originalFindById;
  }
});
