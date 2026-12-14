const test = require("node:test");
const assert = require("node:assert/strict");
const request = require("supertest");
const { createApp } = require("../src/app");
const Vendor = require("../src/modules/vendor/auth/vendorAuth.model");
const BusinessType = require("../src/modules/admin/vendor/businessType/businessType.model");
const ProductCategory = require("../src/modules/admin/vendor/productCategory/productCategory.model");
const ShopType = require("../src/modules/admin/vendor/shopType/shopType.model");
const {
  getAllOnboarding,
  setOnboardingStatus,
  updateVendor,
} = require("../src/modules/admin/vendor/onboarding/onboardingApproval.controller");

test("admin onboarding endpoints require an admin token", async () => {
  const response = await request(
    createApp({ jwtSecret: "test-secret", corsOrigin: "*" })
  )
    .patch("/api/admin/vendor/onboarding/507f1f77bcf86cd799439011/status")
    .send({ status: 1 });
  const listResponse = await request(
    createApp({ jwtSecret: "test-secret", corsOrigin: "*" })
  ).get("/api/admin/vendor/onboarding?type=restaurant");
  const editResponse = await request(
    createApp({ jwtSecret: "test-secret", corsOrigin: "*" })
  )
    .put("/api/admin/vendor/onboarding/507f1f77bcf86cd799439011")
    .send({ form: { mobileNumber: "9876543210" } });

  assert.equal(response.status, 401);
  assert.equal(listResponse.status, 401);
  assert.equal(editResponse.status, 401);
});

test("admin can approve, reject, or block an onboarding", async () => {
  const originalFindById = Vendor.findById;
  const originalBusinessTypeFindById = BusinessType.findById;
  const vendorId = "507f1f77bcf86cd799439011";
  const businessTypeId = "507f1f77bcf86cd799439014";
  const vendor = {
    _id: vendorId,
    onboardingType: "restaurant",
    onboardingData: {
      restaurantName: "Garden Bistro",
      businessTypeId,
    },
    onboardingStatus: "submitted",
    status: "active",
    async save() {},
  };
  Vendor.findById = async (id) => {
    assert.equal(id, vendorId);
    return vendor;
  };
  BusinessType.findById = (id) => {
    assert.equal(String(id), businessTypeId);
    return {
      select: async (fields) => {
        assert.equal(fields, "name");
        return { name: "Food & Beverage" };
      },
    };
  };

  const responseFor = (action, reason) => {
    const res = {
      statusCode: null,
      body: null,
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(body) {
        this.body = body;
        return this;
      },
    };
    return {
      res,
      promise: setOnboardingStatus(
        { params: { vendorId }, body: { action, ...(reason ? { reason } : {}) } },
        res
      ),
    };
  };

  try {
    const accepted = responseFor("approve");
    await accepted.promise;
    assert.equal(accepted.res.statusCode, 200);
    assert.equal(accepted.res.body.data.status, 1);
    assert.equal(vendor.onboardingStatus, "approved");
    assert.equal(vendor.status, "active");
    assert.equal(Object.hasOwn(accepted.res.body.data, "vendorName"), false);
    assert.equal(accepted.res.body.data.businessTypeId, businessTypeId);
    assert.equal(accepted.res.body.data.businessTypeName, "Food & Beverage");

    const rejected = responseFor("reject", "Invalid business documents");
    await rejected.promise;
    assert.equal(rejected.res.statusCode, 200);
    assert.equal(rejected.res.body.data.status, 0);
    assert.equal(vendor.onboardingStatus, "rejected");
    assert.equal(vendor.onboardingReason, "Invalid business documents");
    assert.equal(rejected.res.body.data.reason, "Invalid business documents");

    const blocked = responseFor("block", "Account verification failed");
    await blocked.promise;
    assert.equal(blocked.res.statusCode, 200);
    assert.equal(blocked.res.body.data.status, 0);
    assert.equal(vendor.onboardingStatus, "blocked");
    assert.equal(vendor.status, "blocked");
    assert.equal(vendor.onboardingReason, "Account verification failed");
    assert.equal(blocked.res.body.data.reason, "Account verification failed");

    const missingReason = responseFor("reject");
    await missingReason.promise;
    assert.equal(missingReason.res.statusCode, 400);
    assert.equal(vendor.onboardingStatus, "blocked");
  } finally {
    Vendor.findById = originalFindById;
    BusinessType.findById = originalBusinessTypeFindById;
  }
});

test("admin can get onboarding records filtered by type with counts", async () => {
  const originalFind = Vendor.find;
  const originalBusinessTypeFind = BusinessType.find;
  const originalProductCategoryFind = ProductCategory.find;
  const originalShopTypeFind = ShopType.find;
  const businessTypeId = "507f1f77bcf86cd799439014";
  const categoryId = "507f1f77bcf86cd799439012";
  const shopTypeId = "507f1f77bcf86cd799439013";
  const restaurant = {
    _id: "507f1f77bcf86cd799439011",
    email: "restaurant@example.com",
    onboardingType: "restaurant",
    onboardingStatus: "submitted",
    status: "active",
    isProfileComplete: true,
    onboardingReason: "Waiting for review",
    onboardingData: {
      restaurantName: "Garden",
      businessTypeId,
      categoryId,
      shopTypeId,
    },
    onboardingFiles: [],
    toObject() {
      return this;
    },
  };
  Vendor.find = (filter) => {
    assert.deepEqual(filter, { onboardingType: "restaurant" });
    return {
      select: (fields) => {
        assert.match(fields, /onboardingData/);
        assert.match(fields, /onboardingReason/);
        return {
          sort: async (sort) => {
            assert.deepEqual(sort, { createdAt: -1 });
            return [restaurant];
          },
        };
      },
    };
  };
  BusinessType.find = (filter) => {
    assert.deepEqual(filter, { _id: { $in: [businessTypeId] } });
    return {
      select: async (fields) => {
        assert.equal(fields, "_id name");
        return [{ _id: businessTypeId, name: "Food" }];
      },
    };
  };
  ProductCategory.find = (filter) => {
    assert.deepEqual(filter, { _id: { $in: [categoryId] } });
    return {
      select: async (fields) => {
        assert.equal(fields, "_id productCategoryName");
        return [{ _id: categoryId, productCategoryName: "Bistro" }];
      },
    };
  };
  ShopType.find = (filter) => {
    assert.deepEqual(filter, { _id: { $in: [shopTypeId] } });
    return {
      select: async (fields) => {
        assert.equal(fields, "_id name");
        return [{ _id: shopTypeId, name: "Restaurant" }];
      },
    };
  };

  const res = {
    statusCode: null,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };

  try {
    await getAllOnboarding(
      {
        query: { type: "restaurant" },
        protocol: "http",
        get: () => "localhost:3001",
      },
      res
    );

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.count, 1);
    assert.equal(res.body.selectedType, "restaurant");
    assert.equal(res.body.countsByType.restaurant, 1);
    assert.equal(res.body.data[0].vendorId, restaurant._id);
    assert.equal(res.body.data[0].status, 0);
    assert.equal(res.body.data[0].reason, "Waiting for review");
    assert.equal(res.body.data[0].form.businessTypeId, businessTypeId);
    assert.equal(res.body.data[0].form.businessTypeName, "Food");
    assert.equal(res.body.data[0].form.shopTypeId, shopTypeId);
    assert.equal(res.body.data[0].form.shopTypeName, "Restaurant");
    assert.equal(res.body.data[0].form.categoryId, categoryId);
    assert.equal(res.body.data[0].form.productCategoryName, "Bistro");
  } finally {
    Vendor.find = originalFind;
    BusinessType.find = originalBusinessTypeFind;
    ProductCategory.find = originalProductCategoryFind;
    ShopType.find = originalShopTypeFind;
  }
});

test("admin can update editable vendor profile fields", async () => {
  const originalFindById = Vendor.findById;
  const originalFindOne = Vendor.findOne;
  const vendorId = "507f1f77bcf86cd799439011";
  const vendor = {
    _id: vendorId,
    roleType: "mechanic",
    onboardingType: "mechanic",
    email: "ramesh@example.com",
    onboardingData: {
      mechanicName: "Ramesh Auto Care",
      location: { city: "Pune", area: "Old area" },
    },
    location: { city: "Pune", area: "Old area" },
    onboardingStatus: "submitted",
    status: "active",
    async save() {},
  };
  Vendor.findById = async (id) => {
    assert.equal(id, vendorId);
    return vendor;
  };
  Vendor.findOne = async () => null;

  const res = {
    statusCode: null,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };

  try {
    await updateVendor(
      {
        params: { vendorId },
        body: {
          form: {
            ownerFullName: "Asha Shah",
            email: "asha@example.com",
            location: { city: "Mumbai" },
            mechanicName: "Asha Auto Care",
            supportedVehicles: ["Cars", "Two-Wheelers"],
            panNumber: "ABCDE1234F",
            aadhaarAddress: "Sector 18, Noida",
          },
        },
      },
      res
    );

    assert.equal(res.statusCode, 200);
    assert.equal(vendor.onboardingData.ownerFullName, "Asha Shah");
    assert.equal(vendor.onboardingData.email, "asha@example.com");
    assert.equal(vendor.onboardingData.location.city, "Mumbai");
    assert.equal(vendor.onboardingData.location.area, "Old area");
    assert.equal(vendor.ownerFullName, "Asha Shah");
    assert.equal(vendor.fullName, "Asha Shah");
    assert.equal(vendor.location.city, "Mumbai");
    assert.equal(vendor.email, "asha@example.com");
    assert.equal(vendor.mechanicDetails.mechanicName, "Asha Auto Care");
    assert.deepEqual(vendor.mechanicDetails.supportedVehicles, ["Cars", "Two-Wheelers"]);
    assert.equal(vendor.panDetails.panNumber, "ABCDE1234F");
    assert.equal(vendor.aadhaarDetails.businessAddress, "Sector 18, Noida");
    assert.equal(vendor.onboardingStatus, "submitted");
    assert.equal(vendor.status, "active");
  } finally {
    Vendor.findById = originalFindById;
    Vendor.findOne = originalFindOne;
  }
});

test("admin can update onboarding type IDs and receives their names", async () => {
  const originalFindById = Vendor.findById;
  const originalBusinessTypeFindById = BusinessType.findById;
  const originalShopTypeFindById = ShopType.findById;
  const originalProductCategoryFindById = ProductCategory.findById;
  const vendorId = "507f1f77bcf86cd799439011";
  const businessTypeId = "507f1f77bcf86cd799439014";
  const shopTypeId = "507f1f77bcf86cd799439013";
  const categoryId = "507f1f77bcf86cd799439012";
  const vendor = {
    _id: vendorId,
    roleType: "restaurant",
    onboardingType: "restaurant",
    onboardingData: { restaurantName: "Old restaurant", ownerFullName: "Existing owner" },
    async save() {},
  };
  const selected = (value) => ({ select: async () => value });
  Vendor.findById = async () => vendor;
  BusinessType.findById = (id) => {
    assert.equal(id, businessTypeId);
    return selected({ _id: businessTypeId, name: "Food" });
  };
  ShopType.findById = (id) => {
    assert.equal(id, shopTypeId);
    return selected({
      _id: shopTypeId,
      name: "Restaurant",
      businessType_id: businessTypeId,
    });
  };
  ProductCategory.findById = (id) => {
    assert.equal(id, categoryId);
    return selected({
      _id: categoryId,
      productCategoryName: "Bistro",
      shopTypeId,
    });
  };

  const res = {
    statusCode: null,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };

  try {
    await updateVendor(
      {
        params: { vendorId },
        body: { form: { businessTypeId, shopTypeId, categoryId } },
      },
      res
    );

    assert.equal(res.statusCode, 200);
    assert.equal(vendor.onboardingData.businessTypeId, businessTypeId);
    assert.equal(vendor.onboardingData.shopTypeId, shopTypeId);
    assert.equal(vendor.onboardingData.categoryId, categoryId);
    assert.equal(vendor.onboardingData.restaurantName, "Old restaurant");
    assert.equal(vendor.onboardingData.ownerFullName, "Existing owner");
    assert.equal(vendor.businessTypeId, businessTypeId);
    assert.equal(vendor.shopTypeId, shopTypeId);
    assert.equal(vendor.categoryId, categoryId);
    assert.equal(vendor.productCategoryId, categoryId);
    assert.equal(res.body.data.form.businessTypeName, "Food");
    assert.equal(res.body.data.form.shopTypeName, "Restaurant");
    assert.equal(res.body.data.form.productCategoryName, "Bistro");
  } finally {
    Vendor.findById = originalFindById;
    BusinessType.findById = originalBusinessTypeFindById;
    ShopType.findById = originalShopTypeFindById;
    ProductCategory.findById = originalProductCategoryFindById;
  }
});

test("admin vendor edit rejects approval actions", async () => {
  const originalFindById = Vendor.findById;
  const vendorId = "507f1f77bcf86cd799439011";
  let saved = false;
  Vendor.findById = async () => ({
    _id: vendorId,
    roleType: "restaurant",
    onboardingType: "restaurant",
    onboardingData: {},
    async save() {
      saved = true;
    },
  });

  const res = {
    statusCode: null,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };

  try {
    await updateVendor(
      {
        params: { vendorId },
        body: { form: { restaurantName: "Garden Bistro" }, action: "approve" },
      },
      res
    );

    assert.equal(res.statusCode, 400);
    assert.equal(res.body.message, "Unsupported fields: action");
    assert.equal(saved, false);
  } finally {
    Vendor.findById = originalFindById;
  }
});

test("admin vendor edit rejects an email already used by another vendor", async () => {
  const originalFindById = Vendor.findById;
  const originalFindOne = Vendor.findOne;
  const vendorId = "507f1f77bcf86cd799439011";
  Vendor.findById = async () => ({
    _id: vendorId,
    roleType: "mechanic",
    onboardingType: "mechanic",
    onboardingData: {},
  });
  Vendor.findOne = async () => ({ _id: "507f1f77bcf86cd799439012" });

  const res = {
    statusCode: null,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };

  try {
    await updateVendor(
      {
        params: { vendorId },
        body: { form: { email: "used@example.com" } },
      },
      res
    );

    assert.equal(res.statusCode, 409);
    assert.equal(res.body.message, "Email is already in use");
  } finally {
    Vendor.findById = originalFindById;
    Vendor.findOne = originalFindOne;
  }
});

test("admin vendor edit rejects unsupported fields without saving", async () => {
  const originalFindById = Vendor.findById;
  const vendorId = "507f1f77bcf86cd799439011";
  let saved = false;
  Vendor.findById = async () => ({
    _id: vendorId,
    roleType: "restaurant",
    onboardingType: "restaurant",
    onboardingData: {},
    async save() {
      saved = true;
    },
  });

  const res = {
    statusCode: null,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };

  try {
    await updateVendor(
      { params: { vendorId }, body: { form: { passwordHash: "unsafe" } } },
      res
    );

    assert.equal(res.statusCode, 400);
    assert.equal(saved, false);
  } finally {
    Vendor.findById = originalFindById;
  }
});
