const test = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");
const request = require("supertest");
const { createApp } = require("../src/app");
const User = require("../src/modules/user/auth/user.model");
const Vendor = require("../src/modules/vendor/auth/vendorAuth.model");
const { calculateHaversineKm } = require("../src/utils/distance");

const JWT_SECRET = "test-secret-that-is-long-enough-for-this-test";

function makeApp() {
  return createApp({ jwtSecret: JWT_SECRET, corsOrigin: "*" });
}

function makeUserToken(id = "507f1f77bcf86cd799439011", role = "user") {
  return jwt.sign({ id, email: "user@example.com", role }, JWT_SECRET, {
    expiresIn: "1h",
  });
}

test("calculateHaversineKm accurately computes great-circle distance in kilometers and handles invalid coordinates", () => {
  // Known coordinates: Connaught Place (28.6315, 77.2167) -> India Gate (28.6129, 77.2295) (~2.42 km)
  const dist = calculateHaversineKm(28.6315, 77.2167, 28.6129, 77.2295);
  assert.ok(dist > 2.2 && dist < 2.6, `Expected ~2.42 km, got ${dist}`);

  // Identical point = 0 km
  assert.equal(calculateHaversineKm(28.6139, 77.209, 28.6139, 77.209), 0);

  // Out-of-bounds or missing coordinates -> null
  assert.equal(calculateHaversineKm(95, 77.2, 28.6, 77.2), null);
  assert.equal(calculateHaversineKm(28.6, 77.2, null, 77.2), null);
});

test("GET /api/user/mechanics/nearby validates auth, user location, invalid coordinates, and nearby range", async () => {
  const originalUserFindById = User.findById;

  const noLocUserId = "507f1f77bcf86cd799439011";
  const badLocUserId = "507f1f77bcf86cd799439012";
  const validUserId = "507f1f77bcf86cd799439013";

  User.findById = async (id) => {
    if (String(id) === noLocUserId) {
      return { _id: noLocUserId, isVerified: true, status: "active", deletedAt: null, location: {} };
    }
    if (String(id) === badLocUserId) {
      return {
        _id: badLocUserId,
        isVerified: true,
        status: "active",
        deletedAt: null,
        location: { latitude: 120, longitude: 77.2 },
      };
    }
    if (String(id) === validUserId) {
      return {
        _id: validUserId,
        isVerified: true,
        status: "active",
        deletedAt: null,
        location: { latitude: 28.6139, longitude: 77.209 },
      };
    }
    return null;
  };

  try {
    const app = makeApp();

    // Missing token -> 401
    const noAuth = await request(app).get("/api/user/mechanics/nearby?rangeId=1-5");
    assert.equal(noAuth.status, 401);

    // Vendor token rejected -> 403
    const vendorAuth = await request(app)
      .get("/api/user/mechanics/nearby?rangeId=1-5")
      .set("Authorization", `Bearer ${makeUserToken(validUserId, "vendor")}`);
    assert.equal(vendorAuth.status, 403);

    // User without saved location -> 400
    const missingLocRes = await request(app)
      .get("/api/user/mechanics/nearby?rangeId=1-5")
      .set("Authorization", `Bearer ${makeUserToken(noLocUserId)}`);
    assert.equal(missingLocRes.status, 400);
    assert.match(missingLocRes.body.error.message, /location is not available/i);

    // Invalid user coordinates -> 400
    const badLocRes = await request(app)
      .get("/api/user/mechanics/nearby?rangeId=1-5")
      .set("Authorization", `Bearer ${makeUserToken(badLocUserId)}`);
    assert.equal(badLocRes.status, 400);
    assert.match(badLocRes.body.error.message, /invalid user coordinates/i);

    // Missing nearby range -> 400
    const missingRangeRes = await request(app)
      .get("/api/user/mechanics/nearby")
      .set("Authorization", `Bearer ${makeUserToken(validUserId)}`);
    assert.equal(missingRangeRes.status, 400);
    assert.match(missingRangeRes.body.error.message, /nearby range is required/i);

    // Invalid nearby range -> 400
    const badRangeRes = await request(app)
      .get("/api/user/mechanics/nearby?rangeId=1-50")
      .set("Authorization", `Bearer ${makeUserToken(validUserId)}`);
    assert.equal(badRangeRes.status, 400);
    assert.match(badRangeRes.body.error.message, /invalid nearby range/i);
  } finally {
    User.findById = originalUserFindById;
  }
});

test("GET /api/user/mechanics/nearby filters by active onboarded mechanics within selected range (5 km vs 10 km) and protects sensitive fields", async () => {
  const originalUserFindById = User.findById;
  const originalVendorFind = Vendor.find;

  const userId = "507f1f77bcf86cd799439013";
  // Origin: New Delhi (28.6139, 77.2090)
  User.findById = async () => ({
    _id: userId,
    isVerified: true,
    status: "active",
    deletedAt: null,
    location: { latitude: 28.6139, longitude: 77.209 },
  });

  const allVendors = [
    // ~2.2 km away (within 5 km and 10 km)
    {
      _id: "507f1f77bcf86cd799439101",
      ownerFullName: "Rahul Sharma",
      mobileNumber: "9876543210",
      passwordHash: "secret-hash",
      otp: "123456",
      roleType: "mechanic",
      onboardingType: "mechanic",
      onboardingStatus: "approved",
      status: "active",
      deletedAt: null,
      mechanicDetails: { garageName: "ABC Bike Repair", mechanicName: "ABC Bike Repair" },
      location: {
        latitude: 28.6315,
        longitude: 77.2167,
        address: "Connaught Place",
        city: "New Delhi",
        state: "Delhi",
      },
    },
    // ~7.1 km away (excluded at 5 km, included at 10 km)
    {
      _id: "507f1f77bcf86cd799439102",
      ownerFullName: "Amit Kumar",
      mobileNumber: "9876501234",
      roleType: "mechanic",
      onboardingType: "mechanic",
      onboardingStatus: "submitted",
      status: "active",
      deletedAt: null,
      mechanicDetails: { garageName: "XYZ Auto Service", mechanicName: "XYZ Auto Service" },
      location: {
        latitude: 28.6689,
        longitude: 77.248,
        formattedAddress: "Civil Lines",
        city: "New Delhi",
        state: "Delhi",
      },
    },
    // ~25 km away (outside 10 km range)
    {
      _id: "507f1f77bcf86cd799439103",
      ownerFullName: "Far Mechanic",
      mobileNumber: "9876500000",
      roleType: "mechanic",
      onboardingType: "mechanic",
      onboardingStatus: "approved",
      status: "active",
      deletedAt: null,
      mechanicDetails: { garageName: "Gurgaon Garage" },
      location: { latitude: 28.4595, longitude: 77.0266, city: "Gurgaon", state: "Haryana" },
    },
    // Missing coordinates -> excluded
    {
      _id: "507f1f77bcf86cd799439104",
      ownerFullName: "No Coords",
      roleType: "mechanic",
      onboardingStatus: "approved",
      status: "active",
      deletedAt: null,
      mechanicDetails: { garageName: "Missing GPS Garage" },
      location: { latitude: null, longitude: null, city: "New Delhi" },
    },
    // Blocked mechanic -> excluded
    {
      _id: "507f1f77bcf86cd799439105",
      ownerFullName: "Blocked Mechanic",
      roleType: "mechanic",
      onboardingStatus: "approved",
      status: "blocked",
      deletedAt: null,
      mechanicDetails: { garageName: "Blocked Garage" },
      location: { latitude: 28.62, longitude: 77.21, city: "New Delhi" },
    },
    // Deleted mechanic -> excluded
    {
      _id: "507f1f77bcf86cd799439106",
      ownerFullName: "Deleted Mechanic",
      roleType: "mechanic",
      onboardingStatus: "approved",
      status: "active",
      deletedAt: new Date(),
      mechanicDetails: { garageName: "Deleted Garage" },
      location: { latitude: 28.62, longitude: 77.21, city: "New Delhi" },
    },
    // Draft onboarding mechanic -> excluded
    {
      _id: "507f1f77bcf86cd799439107",
      ownerFullName: "Draft Mechanic",
      roleType: "mechanic",
      onboardingStatus: "draft",
      status: "active",
      deletedAt: null,
      mechanicDetails: { garageName: "Draft Garage" },
      location: { latitude: 28.62, longitude: 77.21, city: "New Delhi" },
    },
    // Shopkeeper vendor -> excluded
    {
      _id: "507f1f77bcf86cd799439108",
      ownerFullName: "Shop Owner",
      roleType: "shopkeeper",
      onboardingStatus: "approved",
      status: "active",
      deletedAt: null,
      location: { latitude: 28.62, longitude: 77.21, city: "New Delhi" },
    },
  ];

  Vendor.find = () => ({
    select() {
      return this;
    },
    async lean() {
      return allVendors;
    },
  });

  try {
    const app = makeApp();
    const token = makeUserToken(userId);

    // 1. User selects 5 km range (rangeId=1-5) -> returns only ABC Bike Repair (~2.1 km)
    const res5 = await request(app)
      .get("/api/user/mechanics/nearby?rangeId=1-5")
      .set("Authorization", `Bearer ${token}`);

    assert.equal(res5.status, 200);
    assert.equal(res5.body.success, true);
    assert.equal(res5.body.message, "Nearby mechanics fetched successfully");
    assert.equal(res5.body.data.selectedRange, 5);
    assert.equal(res5.body.data.unit, "km");
    assert.equal(res5.body.data.totalMechanics, 1);
    assert.equal(res5.body.data.mechanics.length, 1);
    assert.equal(res5.body.data.mechanics[0].businessName, "ABC Bike Repair");
    assert.equal(res5.body.data.mechanics[0].name, "Rahul Sharma");
    assert.equal(res5.body.data.mechanics[0].location.address, "Connaught Place");
    assert.equal(Object.hasOwn(res5.body.data.mechanics[0], "passwordHash"), false);
    assert.equal(Object.hasOwn(res5.body.data.mechanics[0], "otp"), false);

    // 2. User changes to 10 km range (rangeId=1-10) -> now returns both sorted by shortest distance
    const res10 = await request(app)
      .get("/api/user/mechanics/nearby?rangeId=1-10")
      .set("Authorization", `Bearer ${token}`);

    assert.equal(res10.status, 200);
    assert.equal(res10.body.data.selectedRange, 10);
    assert.equal(res10.body.data.totalMechanics, 2);
    assert.equal(res10.body.data.mechanics[0].businessName, "ABC Bike Repair");
    assert.equal(res10.body.data.mechanics[1].businessName, "XYZ Auto Service");
    assert.ok(res10.body.data.mechanics[0].distance < res10.body.data.mechanics[1].distance);
    assert.ok(res10.body.data.mechanics[1].distance <= 10);

    // 3. No nearby mechanics -> 200 with empty array and totalMechanics: 0
    Vendor.find = () => ({
      select() {
        return this;
      },
      async lean() {
        return [];
      },
    });

    const emptyRes = await request(app)
      .get("/api/user/mechanics/nearby?rangeId=1-5")
      .set("Authorization", `Bearer ${token}`);
    assert.equal(emptyRes.status, 200);
    assert.equal(emptyRes.body.data.totalMechanics, 0);
    assert.deepEqual(emptyRes.body.data.mechanics, []);
  } finally {
    User.findById = originalUserFindById;
    Vendor.find = originalVendorFind;
  }
});

test("GET /api/user/mechanics/nearby exposes card UI fields (serviceCharge, yearsExperience, specialties, emergency, photo, verified, rating) and supports filter tabs", async () => {
  const originalUserFindById = User.findById;
  const originalVendorFind = Vendor.find;

  const userId = "507f1f77bcf86cd799439013";
  User.findById = async () => ({
    _id: userId,
    isVerified: true,
    status: "active",
    deletedAt: null,
    location: { latitude: 28.6139, longitude: 77.209 },
  });

  const mechanicsList = [
    // Closer (~2.1 km), lower rating (4.5), not emergency
    {
      _id: "507f1f77bcf86cd799439201",
      ownerFullName: "Vikram Singh",
      mobileNumber: "9876500001",
      roleType: "mechanic",
      onboardingType: "mechanic",
      onboardingStatus: "submitted",
      status: "active",
      deletedAt: null,
      mechanicDetails: {
        garageName: "Metro Motors",
        servicesOffered: ["General Service"],
        serviceCategories: ["General Service"],
        yearsExperience: 5,
        serviceCharge: 350,
        emergencyAvailable: false,
        rating: { average: 4.5, count: 12 },
        photos: { workshopFront: "/api/vendor/onboarding/mechanic/files/metro.jpg" },
      },
      location: { latitude: 28.6315, longitude: 77.2167, city: "New Delhi", state: "Delhi" },
    },
    // Slightly farther (~7.2 km), highest rating (4.8), EV + Emergency, approved (verified)
    {
      _id: "507f1f77bcf86cd799439202",
      ownerFullName: "Anjali Verma",
      mobileNumber: "9876500002",
      roleType: "mechanic",
      onboardingType: "mechanic",
      onboardingStatus: "approved",
      status: "active",
      deletedAt: null,
      mechanicDetails: {
        garageName: "GreenCare Auto",
        servicesOffered: ["EV Specialist", "General Service"],
        serviceCategories: ["EV Specialist"],
        yearsExperience: 10,
        serviceCharge: 500,
        emergencyAvailable: true,
        rating: { average: 4.8, count: 34 },
        photos: { workshopFront: "/api/vendor/onboarding/mechanic/files/greencare.jpg" },
      },
      location: { latitude: 28.6689, longitude: 77.248, city: "New Delhi", state: "Delhi" },
    },
  ];

  Vendor.find = () => ({
    select() {
      return this;
    },
    async lean() {
      return mechanicsList;
    },
  });

  try {
    const app = makeApp();
    const token = makeUserToken(userId);

    // 1. Default / All Mechanics -> nearest first + full card metadata
    const resAll = await request(app)
      .get("/api/user/mechanics/nearby?rangeId=1-10")
      .set("Authorization", `Bearer ${token}`);
    assert.equal(resAll.status, 200);
    assert.equal(resAll.body.data.activeFilter, "all");
    assert.equal(resAll.body.data.mechanics[0].businessName, "Metro Motors");
    assert.equal(resAll.body.data.mechanics[0].serviceCharge, 350);
    assert.equal(resAll.body.data.mechanics[0].yearsExperience, 5);
    assert.equal(resAll.body.data.mechanics[0].experienceLabel, "5+ years");
    assert.equal(resAll.body.data.mechanics[0].emergencyAvailable, false);
    assert.equal(resAll.body.data.mechanics[0].isVerified, false);
    assert.equal(resAll.body.data.mechanics[0].rating, 4.5);

    // 2. Top Rated filter -> highest rating first (GreenCare Auto 4.8 -> Metro Motors 4.5)
    const resTopRated = await request(app)
      .get("/api/user/mechanics/nearby?rangeId=1-10&filter=top_rated")
      .set("Authorization", `Bearer ${token}`);
    assert.equal(resTopRated.status, 200);
    assert.equal(resTopRated.body.data.activeFilter, "top_rated");
    assert.equal(resTopRated.body.data.mechanics[0].businessName, "GreenCare Auto");
    assert.equal(resTopRated.body.data.mechanics[0].isVerified, true);
    assert.equal(resTopRated.body.data.mechanics[0].serviceCharge, 500);
    assert.equal(resTopRated.body.data.mechanics[0].yearsExperience, 10);
    assert.equal(resTopRated.body.data.mechanics[0].experienceLabel, "10+ years");
    assert.equal(resTopRated.body.data.mechanics[0].emergencyAvailable, true);
    assert.deepEqual(resTopRated.body.data.mechanics[0].specialties, [
      "EV Specialist",
      "General Service",
    ]);
    assert.equal(
      resTopRated.body.data.mechanics[0].photo,
      "/api/vendor/onboarding/mechanic/files/greencare.jpg"
    );

    // 3. Emergency filter -> only emergencyAvailable=true mechanics
    const resEmergency = await request(app)
      .get("/api/user/mechanics/nearby?rangeId=1-10&filter=emergency")
      .set("Authorization", `Bearer ${token}`);
    assert.equal(resEmergency.status, 200);
    assert.equal(resEmergency.body.data.activeFilter, "emergency");
    assert.equal(resEmergency.body.data.totalMechanics, 1);
    assert.equal(resEmergency.body.data.mechanics[0].businessName, "GreenCare Auto");

    // 4. Invalid filter rejected -> 400
    const badFilter = await request(app)
      .get("/api/user/mechanics/nearby?rangeId=1-10&filter=unknown")
      .set("Authorization", `Bearer ${token}`);
    assert.equal(badFilter.status, 400);
  } finally {
    User.findById = originalUserFindById;
    Vendor.find = originalVendorFind;
  }
});
