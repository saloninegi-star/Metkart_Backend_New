const test = require("node:test");
const assert = require("node:assert/strict");
const request = require("supertest");
const { createApp } = require("../src/app");
const BusinessType = require("../src/modules/admin/vendor/businessType/businessType.model");
const ShopType = require("../src/modules/admin/vendor/shopType/shopType.model");
const uploadToCloudinary = require("../src/utils/uploadToCloudinary");
const {
  createShopType,
  updateShopType,
  deleteShopType,
  getShopTypesByBusinessType,
} = require("../src/modules/admin/vendor/shopType/shopType.controller");

test("shop types by business is available without an admin token", async () => {
  const originalFindById = BusinessType.findById;
  const originalFind = ShopType.find;
  const businessTypeId = "507f1f77bcf86cd799439011";
  BusinessType.findById = async () => ({
    _id: businessTypeId,
    name: "Food",
    desc: "Food business",
    icon: { url: "/food.png", public_id: "food" },
    isActive: true,
  });
  ShopType.find = () => ({
    sort: async () => [],
  });

  try {
    const response = await request(
      createApp({ jwtSecret: "test-secret", corsOrigin: "*" })
    ).get(`/api/admin/vendor/shoptype/by-business/${businessTypeId}`);

    assert.equal(response.status, 200);
    assert.equal(response.body.businessType.name, "Food");
    assert.deepEqual(response.body.data, []);
  } finally {
    BusinessType.findById = originalFindById;
    ShopType.find = originalFind;
  }
});

test("shop type create route still requires an admin token", async () => {
  const response = await request(
    createApp({ jwtSecret: "test-secret", corsOrigin: "*" })
  )
    .post("/api/admin/vendor/shoptype/507f1f77bcf86cd799439011")
    .send({ name: "Cafe" });

  assert.equal(response.status, 401);
});

test("shop types by business returns business type once and a normalized shop type list", async () => {
  const originalFindById = BusinessType.findById;
  const originalFind = ShopType.find;
  const businessTypeId = "507f1f77bcf86cd799439011";
  const businessType = {
    _id: businessTypeId,
    name: "Food",
    desc: "Food business",
    icon: { url: "/food.png", public_id: "food" },
    isActive: true,
  };
  const shopTypes = [
    {
      _id: "507f1f77bcf86cd799439012",
      businessType_id: businessTypeId,
      name: "Restaurant",
      subtitle: "Dine in",
      icon: "/restaurant.png",
      isActive: true,
    },
    {
      _id: "507f1f77bcf86cd799439013",
      businessType_id: businessTypeId,
      name: "Cafe",
      subtitle: "Coffee",
      icon: "/cafe.png",
      isActive: true,
    },
  ];

  BusinessType.findById = async () => businessType;
  ShopType.find = (filter) => {
    assert.deepEqual(filter, { businessType_id: businessTypeId, isActive: true });
    return {
      sort: (sortOrder) => {
        assert.deepEqual(sortOrder, { createdAt: -1 });
        return Promise.resolve(shopTypes);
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
    await getShopTypesByBusinessType(
      { params: { businessTypeId }, query: { isActive: "true" } },
      res
    );

    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body.businessType, businessType);
    assert.equal(res.body.count, 2);
    assert.deepEqual(res.body.data, [
      {
        _id: "507f1f77bcf86cd799439012",
        name: "Restaurant",
        subtitle: "Dine in",
        icon: "/restaurant.png",
        isActive: true,
      },
      {
        _id: "507f1f77bcf86cd799439013",
        name: "Cafe",
        subtitle: "Coffee",
        icon: "/cafe.png",
        isActive: true,
      },
    ]);
  } finally {
    BusinessType.findById = originalFindById;
    ShopType.find = originalFind;
  }
});

test("shopTypeVendorRoutes return full image URLs and omit __v across GET endpoints", async () => {
  const originalBusinessFindById = BusinessType.findById;
  const originalShopTypeFind = ShopType.find;
  const originalShopTypeFindById = ShopType.findById;

  const businessTypeId = "507f1f77bcf86cd799439011";
  const shopTypeId = "507f1f77bcf86cd799439012";

  const businessTypeDoc = {
    _id: businessTypeId,
    name: "Food",
    desc: "Food business",
    icon: {
      url: "uploads/shoptypes/shoptype-1795676032867-247867913.jpg",
      public_id: "shoptype-1795676032867-247867913",
    },
    isActive: true,
    __v: 0,
  };

  const shopTypeDoc = {
    _id: shopTypeId,
    businessType_id: { ...businessTypeDoc },
    name: "vv",
    subtitle: "vv",
    icon: "/uploads/shoptypes/shoptype-1796818153108-113683823.jpg",
    isActive: true,
    __v: 0,
  };

  BusinessType.findById = async () => ({ ...businessTypeDoc });
  ShopType.find = () => ({
    populate() {
      return this;
    },
    sort: async () => [{ ...shopTypeDoc }],
  });
  ShopType.findById = () => ({
    populate: async () => ({ ...shopTypeDoc }),
  });

  const app = createApp({ jwtSecret: "test-secret", corsOrigin: "*" });

  try {
    const listRes = await request(app)
      .get("/api/admin/vendor/shoptype")
      .set("x-forwarded-proto", "https")
      .set("x-forwarded-host", "api.example.com");

    assert.equal(listRes.status, 200);
    assert.equal(listRes.body.count, 1);
    assert.equal(
      listRes.body.data[0].icon,
      "https://api.example.com/uploads/shoptypes/shoptype-1796818153108-113683823.jpg"
    );
    assert.equal(
      listRes.body.data[0].businessType_id.icon.url,
      "https://api.example.com/uploads/shoptypes/shoptype-1795676032867-247867913.jpg"
    );
    assert.equal(Object.hasOwn(listRes.body.data[0], "__v"), false);
    assert.equal(Object.hasOwn(listRes.body.data[0].businessType_id, "__v"), false);

    const byBusinessRes = await request(app)
      .get(`/api/vendor/shoptype/by-business/${businessTypeId}`)
      .set("x-forwarded-proto", "https")
      .set("x-forwarded-host", "api.example.com");

    assert.equal(byBusinessRes.status, 200);
    assert.equal(
      byBusinessRes.body.businessType.icon.url,
      "https://api.example.com/uploads/shoptypes/shoptype-1795676032867-247867913.jpg"
    );
    assert.equal(
      byBusinessRes.body.data[0].icon,
      "https://api.example.com/uploads/shoptypes/shoptype-1796818153108-113683823.jpg"
    );
    assert.equal(Object.hasOwn(byBusinessRes.body.data[0], "__v"), false);

    const byIdRes = await request(app)
      .get(`/api/admin/vendor/shoptype/${shopTypeId}`)
      .set("x-forwarded-proto", "https")
      .set("x-forwarded-host", "api.example.com");

    assert.equal(byIdRes.status, 200);
    assert.equal(
      byIdRes.body.data.icon,
      "https://api.example.com/uploads/shoptypes/shoptype-1796818153108-113683823.jpg"
    );
    assert.equal(
      byIdRes.body.data.businessType_id.icon.url,
      "https://api.example.com/uploads/shoptypes/shoptype-1795676032867-247867913.jpg"
    );
    assert.equal(Object.hasOwn(byIdRes.body.data, "__v"), false);
  } finally {
    BusinessType.findById = originalBusinessFindById;
    ShopType.find = originalShopTypeFind;
    ShopType.findById = originalShopTypeFindById;
  }
});

test("shopType create, update, and delete use Cloudinary when configured", async () => {
  const originalBusinessFindById = BusinessType.findById;
  const originalShopTypeFindOne = ShopType.findOne;
  const originalShopTypeCreate = ShopType.create;
  const originalShopTypeFindById = ShopType.findById;
  const originalShopTypeFindByIdAndDelete = ShopType.findByIdAndDelete;
  const originalUpload = uploadToCloudinary.upload;
  const originalDelete = uploadToCloudinary.deleteFromCloudinary;
  const originalEnv = {
    CLOUDINARY_CLOUD_NAME: process.env.CLOUDINARY_CLOUD_NAME,
    CLOUDINARY_API_KEY: process.env.CLOUDINARY_API_KEY,
    CLOUDINARY_API_SECRET: process.env.CLOUDINARY_API_SECRET,
  };

  process.env.CLOUDINARY_CLOUD_NAME = "demo-cloud";
  process.env.CLOUDINARY_API_KEY = "demo-key";
  process.env.CLOUDINARY_API_SECRET = "demo-secret";

  const businessTypeId = "507f1f77bcf86cd799439011";
  const shopTypeId = "507f1f77bcf86cd799439012";
  const deletedPublicIds = [];
  let createdPayload;

  uploadToCloudinary.upload = async (buffer, folder) => {
    assert.ok(Buffer.isBuffer(buffer));
    assert.equal(folder, "metkart/shoptypes");
    const callNum = deletedPublicIds.length + (createdPayload ? 2 : 1);
    return {
      url: `https://res.cloudinary.com/demo/image/upload/v1/metkart/shoptypes/icon-${callNum}.png`,
      publicId: `metkart/shoptypes/icon-${callNum}`,
      public_id: `metkart/shoptypes/icon-${callNum}`,
    };
  };
  uploadToCloudinary.deleteFromCloudinary = async (publicId) => {
    deletedPublicIds.push(publicId);
    return { result: "ok" };
  };

  BusinessType.findById = async () => ({ _id: businessTypeId });
  ShopType.findOne = async () => null;
  ShopType.create = async (input) => {
    createdPayload = input;
    return { _id: shopTypeId, ...input, __v: 0 };
  };

  const makeRes = () => ({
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
  });

  try {
    const createRes = makeRes();
    await createShopType(
      {
        params: { businessTypeId },
        body: { name: "Bakery" },
        file: { buffer: Buffer.from("png-bytes"), originalname: "bakery.png" },
      },
      createRes
    );

    assert.equal(createRes.statusCode, 201);
    assert.equal(
      createdPayload.icon,
      "https://res.cloudinary.com/demo/image/upload/v1/metkart/shoptypes/icon-1.png"
    );
    assert.equal(createdPayload.iconPublicId, "metkart/shoptypes/icon-1");
    assert.equal(createRes.body.data.icon, createdPayload.icon);
    assert.equal(Object.hasOwn(createRes.body.data, "iconPublicId"), false);
    assert.equal(Object.hasOwn(createRes.body.data, "__v"), false);

    const existingDoc = {
      _id: shopTypeId,
      businessType_id: businessTypeId,
      name: "Bakery",
      icon: createdPayload.icon,
      iconPublicId: createdPayload.iconPublicId,
      __v: 0,
      async save() {
        return this;
      },
    };
    ShopType.findById = async () => existingDoc;

    const updateRes = makeRes();
    await updateShopType(
      {
        params: { id: shopTypeId },
        body: { name: "Bakery" },
        file: { buffer: Buffer.from("new-png-bytes"), originalname: "new.png" },
      },
      updateRes
    );

    assert.equal(updateRes.statusCode, 200);
    assert.equal(
      updateRes.body.data.icon,
      "https://res.cloudinary.com/demo/image/upload/v1/metkart/shoptypes/icon-2.png"
    );
    assert.deepEqual(deletedPublicIds, ["metkart/shoptypes/icon-1"]);

    ShopType.findByIdAndDelete = async () => existingDoc;
    const deleteRes = makeRes();
    await deleteShopType({ params: { id: shopTypeId } }, deleteRes);

    assert.equal(deleteRes.statusCode, 200);
    assert.deepEqual(deletedPublicIds, [
      "metkart/shoptypes/icon-1",
      "metkart/shoptypes/icon-2",
    ]);
  } finally {
    BusinessType.findById = originalBusinessFindById;
    ShopType.findOne = originalShopTypeFindOne;
    ShopType.create = originalShopTypeCreate;
    ShopType.findById = originalShopTypeFindById;
    ShopType.findByIdAndDelete = originalShopTypeFindByIdAndDelete;
    uploadToCloudinary.upload = originalUpload;
    uploadToCloudinary.deleteFromCloudinary = originalDelete;
    for (const [key, val] of Object.entries(originalEnv)) {
      if (val === undefined) delete process.env[key];
      else process.env[key] = val;
    }
  }
});
