const test = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");
const request = require("supertest");
const { createApp } = require("../src/app");
const Admin = require("../src/modules/admin/admin_auth/auth.model");
const OtherService = require("../src/modules/admin/otherServices/otherServices.model");
const uploadToCloudinary = require("../src/utils/uploadToCloudinary");

function makeAdminToken(adminId = "507f1f77bcf86cd799439001") {
  return jwt.sign(
    { id: adminId, role: "admin" },
    process.env.JWT_SECRET || "metkart_super_secret_key",
    { expiresIn: "1h" }
  );
}

test("other-services mutation routes require an admin token", async () => {
  const app = createApp({ jwtSecret: "test-secret", corsOrigin: "*" });

  for (const [method, url] of [
    ["post", "/api/admin/other-services"],
    ["put", "/api/admin/other-services/507f1f77bcf86cd799439011"],
    ["delete", "/api/admin/other-services/507f1f77bcf86cd799439011"],
  ]) {
    const res = await request(app)[method](url).send({ name: "Laundry" });
    assert.equal(res.status, 401, `${method.toUpperCase()} ${url}`);
  }
});

test("admin can create, list, fetch, update, and delete other services", async () => {
  const originalAdminFindById = Admin.findById;
  const originalFindOne = OtherService.findOne;
  const originalCreate = OtherService.create;
  const originalFind = OtherService.find;
  const originalFindById = OtherService.findById;
  const originalFindByIdAndDelete = OtherService.findByIdAndDelete;
  const originalUpload = uploadToCloudinary.upload;
  const originalDeleteCloudinary = uploadToCloudinary.deleteFromCloudinary;
  const originalEnv = {
    name: process.env.CLOUDINARY_CLOUD_NAME,
    key: process.env.CLOUDINARY_API_KEY,
    secret: process.env.CLOUDINARY_API_SECRET,
  };

  process.env.CLOUDINARY_CLOUD_NAME = "demo-cloud";
  process.env.CLOUDINARY_API_KEY = "demo-key";
  process.env.CLOUDINARY_API_SECRET = "demo-secret";

  const adminId = "507f1f77bcf86cd799439001";
  const serviceId = "507f1f77bcf86cd799439022";
  const token = makeAdminToken(adminId);
  const deletedPublicIds = [];

  Admin.findById = () => ({
    select: async () => ({ _id: adminId, role: "admin", isActive: true }),
  });

  uploadToCloudinary.upload = async (_buffer, folder) => {
    assert.equal(folder, "metkart/other-services");
    return {
      url: "https://res.cloudinary.com/demo-cloud/image/upload/v1/metkart/other-services/laundry.png",
      publicId: "metkart/other-services/laundry",
      public_id: "metkart/other-services/laundry",
    };
  };
  uploadToCloudinary.deleteFromCloudinary = async (publicId) => {
    deletedPublicIds.push(publicId);
    return { result: "ok" };
  };

  let createdPayload = null;
  const storedDoc = {
    _id: serviceId,
    name: "Laundry",
    description: "Pickup and wash",
    icon: "https://res.cloudinary.com/demo-cloud/image/upload/v1/metkart/other-services/laundry.png",
    iconPublicId: "metkart/other-services/laundry",
    isActive: true,
    createdBy: adminId,
    __v: 0,
    async save() {
      return this;
    },
  };

  OtherService.findOne = async () => null;
  OtherService.create = async (input) => {
    createdPayload = input;
    return { ...storedDoc, ...input };
  };
  OtherService.find = (filter) => {
    assert.deepEqual(filter, { isActive: true });
    return {
      sort: async () => [{ ...storedDoc }],
    };
  };
  OtherService.findById = async (id) => (id === serviceId ? storedDoc : null);
  OtherService.findByIdAndDelete = async (id) => (id === serviceId ? storedDoc : null);

  const app = createApp({ jwtSecret: "test-secret", corsOrigin: "*" });

  try {
    const createRes = await request(app)
      .post("/api/admin/other-services")
      .set("Authorization", `Bearer ${token}`)
      .field("name", "Laundry")
      .field("description", "Pickup and wash")
      .attach("icon", Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), {
        filename: "laundry.png",
        contentType: "image/png",
      });

    assert.equal(createRes.status, 201);
    assert.equal(createRes.body.success, true);
    assert.equal(String(createdPayload.createdBy), adminId);
    assert.equal(
      createRes.body.data.icon,
      "https://res.cloudinary.com/demo-cloud/image/upload/v1/metkart/other-services/laundry.png"
    );
    assert.equal(Object.hasOwn(createRes.body.data, "__v"), false);
    assert.equal(Object.hasOwn(createRes.body.data, "iconPublicId"), false);

    // Duplicate name check
    OtherService.findOne = async () => storedDoc;
    const dupRes = await request(app)
      .post("/api/admin/other-services")
      .set("Authorization", `Bearer ${token}`)
      .send({ name: "Laundry" });
    assert.equal(dupRes.status, 409);

    OtherService.findOne = async () => null;
    const listRes = await request(app).get("/api/admin/other-services?isActive=true");
    assert.equal(listRes.status, 200);
    assert.equal(listRes.body.count, 1);
    assert.equal(listRes.body.data[0].name, "Laundry");

    const getRes = await request(app).get(`/api/admin/other-services/${serviceId}`);
    assert.equal(getRes.status, 200);
    assert.equal(getRes.body.data._id, serviceId);

    const updateRes = await request(app)
      .put(`/api/admin/other-services/${serviceId}`)
      .set("Authorization", `Bearer ${token}`)
      .send({ name: "Dry Cleaning", isActive: false });
    assert.equal(updateRes.status, 200);
    assert.equal(updateRes.body.data.name, "Dry Cleaning");
    assert.equal(updateRes.body.data.isActive, false);

    const delRes = await request(app)
      .delete(`/api/admin/other-services/${serviceId}`)
      .set("Authorization", `Bearer ${token}`);
    assert.equal(delRes.status, 200);
    assert.deepEqual(deletedPublicIds, ["metkart/other-services/laundry"]);
  } finally {
    Admin.findById = originalAdminFindById;
    OtherService.findOne = originalFindOne;
    OtherService.create = originalCreate;
    OtherService.find = originalFind;
    OtherService.findById = originalFindById;
    OtherService.findByIdAndDelete = originalFindByIdAndDelete;
    uploadToCloudinary.upload = originalUpload;
    uploadToCloudinary.deleteFromCloudinary = originalDeleteCloudinary;
    process.env.CLOUDINARY_CLOUD_NAME = originalEnv.name;
    process.env.CLOUDINARY_API_KEY = originalEnv.key;
    process.env.CLOUDINARY_API_SECRET = originalEnv.secret;
  }
});
