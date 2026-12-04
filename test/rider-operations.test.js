const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");
const http = require("http");
const { PassThrough } = require("stream");
const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");

const { createApp } = require("../src/app");
const { deliveryEnv } = require("../src/modules/delivery/config/env");
const { storageProvider } = require("../src/modules/delivery/adapters");
const { encryptAesGcm } = require("../src/modules/delivery/lib/crypto");
const adminService = require("../src/modules/delivery/admin/admin.service");
const tripsService = require("../src/modules/delivery/dispatch/trips.service");
const UserOrder = require("../src/modules/user/orders/order.model");
const CustomerUser = require("../src/modules/user/auth/user.model");
const Vendor = require("../src/modules/vendor/auth/vendorAuth.model");
const {
  RiderUser,
  RiderProfile,
  RefreshToken,
  Zone,
  Vehicle,
  FileRecord,
  KycRecord,
  SelfieCheck,
  KitAddress,
  InsuranceNominee,
  BankAccount,
  KitOrder,
  InsuranceEnrollment,
  IdempotencyKey,
  AuditLog,
  RiderRuntimeState,
  DeliveryAssignment,
  RiderTransaction,
  PayoutRequest,
  CustomerRating,
  RiderNotification,
  RiderSupportTicket,
} = require("../src/modules/delivery/models");

function createJwt(payload, secret = deliveryEnv.JWT_SECRET) {
  return jwt.sign(payload, secret, { expiresIn: "15m" });
}

function buildMultipartBody(fields = {}, fileSpec = null) {
  const boundary = `----MetkartBoundary${crypto.randomBytes(6).toString("hex")}`;
  const chunks = [];

  for (const [key, val] of Object.entries(fields)) {
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${key}"\r\n\r\n${val}\r\n`,
        "utf8"
      )
    );
  }

  if (fileSpec) {
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${fileSpec.field || "file"}"; filename="${fileSpec.filename}"\r\nContent-Type: ${fileSpec.mimeType}\r\n\r\n`,
        "utf8"
      )
    );
    chunks.push(fileSpec.buffer);
    chunks.push(Buffer.from("\r\n", "utf8"));
  }

  chunks.push(Buffer.from(`--${boundary}--\r\n`, "utf8"));
  return {
    contentType: `multipart/form-data; boundary=${boundary}`,
    buffer: Buffer.concat(chunks),
  };
}

async function invokeApp(app, { method = "GET", url, body = null, rawBuffer = null, headers = {}, remoteAddress = "127.0.0.1" }) {
  const socket = new PassThrough();
  socket.remoteAddress = remoteAddress;

  const req = new http.IncomingMessage(socket);
  req.method = method.toUpperCase();
  req.url = url;

  const rawBody =
    rawBuffer !== null
      ? rawBuffer
      : body === null
        ? Buffer.alloc(0)
        : Buffer.from(JSON.stringify(body), "utf8");

  const normalizedHeaders = {};
  for (const [k, v] of Object.entries(headers)) {
    normalizedHeaders[k.toLowerCase()] = v;
  }
  if (rawBuffer === null && body !== null && !normalizedHeaders["content-type"]) {
    normalizedHeaders["content-type"] = "application/json";
  }
  if (rawBody.length > 0 && !normalizedHeaders["content-length"]) {
    normalizedHeaders["content-length"] = String(rawBody.length);
  }
  req.headers = normalizedHeaders;

  const res = new http.ServerResponse(req);
  const chunks = [];
  res.write = (chunk) => {
    if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    return true;
  };

  return new Promise((resolve, reject) => {
    res.end = (chunk) => {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      const text = Buffer.concat(chunks).toString("utf8");
      let parsedBody = text;
      try {
        parsedBody = text ? JSON.parse(text) : null;
      } catch {
        // leave plain text as-is
      }
      resolve({ status: res.statusCode, body: parsedBody, rawText: text, headers: res.getHeaders() });
    };

    app.handle(req, res, (err) => {
      if (err) reject(err);
    });

    if (rawBody.length > 0) req.push(rawBody);
    req.complete = true;
    req.push(null);
  });
}

function matchesCondition(actual, expected) {
  if (expected && typeof expected === "object" && !Array.isArray(expected) && !(expected instanceof mongoose.Types.ObjectId) && !(expected instanceof Date)) {
    if ("$in" in expected) {
      return expected.$in.some((v) => String(v) === String(actual));
    }
    if ("$ne" in expected) {
      if (Array.isArray(actual)) {
        return !actual.some((v) => String(v) === String(expected.$ne));
      }
      return String(actual) !== String(expected.$ne);
    }
    if ("$gt" in expected) {
      return actual != null && new Date(actual) > new Date(expected.$gt);
    }
    if ("$gte" in expected) {
      return Number(actual) >= Number(expected.$gte);
    }
    if ("$lte" in expected) {
      return actual != null && new Date(actual) <= new Date(expected.$lte);
    }
    if ("$near" in expected) {
      return true;
    }
  }
  if (Array.isArray(actual) && expected !== null && typeof expected !== "object") {
    return actual.some((v) => String(v) === String(expected));
  }
  if (expected === null) return actual == null;
  if (actual instanceof Date || expected instanceof Date) {
    return new Date(actual).getTime() === new Date(expected).getTime();
  }
  return String(actual) === String(expected);
}

function getByPath(obj, dotPath) {
  return dotPath.split(".").reduce((acc, part) => (acc == null ? undefined : acc[part]), obj);
}

function setByPath(obj, dotPath, value) {
  const parts = dotPath.split(".");
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i += 1) {
    if (!cur[parts[i]] || typeof cur[parts[i]] !== "object") cur[parts[i]] = {};
    cur = cur[parts[i]];
  }
  cur[parts[parts.length - 1]] = value;
}

function matchesFilter(doc, filter = {}) {
  for (const [k, v] of Object.entries(filter)) {
    if (k === "$or") {
      if (!v.some((sub) => matchesFilter(doc, sub))) return false;
      continue;
    }
    const actual = getByPath(doc, k);
    if (!matchesCondition(actual, v)) return false;
  }
  return true;
}

function applyUpdate(doc, update = {}) {
  const isOperatorDoc = Object.keys(update).some((k) => k.startsWith("$"));
  if (!isOperatorDoc) {
    Object.assign(doc, update);
  } else {
    if (update.$set) {
      for (const [k, v] of Object.entries(update.$set)) {
        setByPath(doc, k, v);
      }
    }
    if (update.$setOnInsert && doc.__isNewInsert) {
      for (const [k, v] of Object.entries(update.$setOnInsert)) {
        if (getByPath(doc, k) === undefined) {
          setByPath(doc, k, v);
        }
      }
    }
    if (update.$inc) {
      for (const [k, v] of Object.entries(update.$inc)) {
        setByPath(doc, k, Number(getByPath(doc, k) || 0) + v);
      }
    }
    if (update.$push) {
      for (const [k, v] of Object.entries(update.$push)) {
        const arr = getByPath(doc, k) || [];
        arr.push(v);
        setByPath(doc, k, arr);
      }
    }
    if (update.$addToSet) {
      for (const [k, v] of Object.entries(update.$addToSet)) {
        const arr = getByPath(doc, k) || [];
        if (!arr.some((x) => String(x) === String(v))) arr.push(v);
        setByPath(doc, k, arr);
      }
    }
    if (update.$pull) {
      for (const [k, cond] of Object.entries(update.$pull)) {
        const arr = getByPath(doc, k) || [];
        const pullSet = cond?.$in ? new Set(cond.$in.map(String)) : new Set([String(cond)]);
        setByPath(doc, k, arr.filter((x) => !pullSet.has(String(x))));
      }
    }
  }
  delete doc.__isNewInsert;
  doc.updatedAt = new Date();
  return doc;
}

function cloneDoc(val) {
  if (val === null || val === undefined || typeof val !== "object") return val;
  if (val instanceof Date) return new Date(val.getTime());
  if (val instanceof mongoose.Types.ObjectId) return new mongoose.Types.ObjectId(val);
  if (Buffer.isBuffer(val)) return Buffer.from(val);
  if (Array.isArray(val)) return val.map(cloneDoc);
  const out = {};
  for (const [k, v] of Object.entries(val)) {
    out[k] = cloneDoc(v);
  }
  return out;
}

function createOpsTestStore() {
  let seq = 1;
  const nextId = () => new mongoose.Types.ObjectId((seq++).toString(16).padStart(24, "0"));

  const collections = {
    users: [],
    profiles: [],
    refreshTokens: [],
    zones: [],
    vehicles: [],
    files: [],
    kyc: [],
    selfies: [],
    kitAddresses: [],
    nominees: [],
    banks: [],
    kitOrders: [],
    insurances: [],
    idempotencyKeys: [],
    audits: [],
    runtimeStates: [],
    assignments: [],
    transactions: [],
    payouts: [],
    ratings: [],
    notifications: [],
    tickets: [],
    userOrders: [],
    customers: [],
    vendors: [],
    storageFiles: new Map(),
  };

  function makeStatefulDoc(arr, rawDoc) {
    const doc = { ...rawDoc };
    Object.defineProperty(doc, "save", {
      enumerable: false,
      writable: true,
      value: async () => {
        const idx = arr.findIndex((x) => String(x._id) === String(doc._id));
        const clean = { ...doc, updatedAt: new Date() };
        if (idx >= 0) arr[idx] = clean;
        else arr.push(clean);
        return doc;
      },
    });
    Object.defineProperty(doc, "toObject", {
      enumerable: false,
      value: () => ({ ...doc }),
    });
    return doc;
  }

  function queryChain(arr, filter = {}, { single = false } = {}) {
    let rows = arr.filter((item) => matchesFilter(item, filter));
    let sortSpec = null;
    let skipCount = 0;
    let limitCount = null;
    let isLean = false;

    const execute = async () => {
      let result = [...rows];
      if (sortSpec) {
        result.sort((a, b) => {
          for (const [k, dir] of Object.entries(sortSpec)) {
            const av = a[k] instanceof Date ? a[k].getTime() : a[k] ?? 0;
            const bv = b[k] instanceof Date ? b[k].getTime() : b[k] ?? 0;
            if (av !== bv) return dir < 0 ? bv - av : av - bv;
          }
          return 0;
        });
      }
      if (skipCount > 0) result = result.slice(skipCount);
      if (limitCount !== null) result = result.slice(0, limitCount);
      if (single) {
        if (!result[0]) return null;
        return isLean ? cloneDoc(result[0]) : makeStatefulDoc(arr, result[0]);
      }
      return result.map((r) => (isLean ? cloneDoc(r) : makeStatefulDoc(arr, r)));
    };

    const chain = {
      sort(spec) {
        sortSpec = spec;
        return chain;
      },
      skip(n) {
        skipCount = n;
        return chain;
      },
      limit(n) {
        limitCount = n;
        return chain;
      },
      select() {
        return chain;
      },
      lean() {
        isLean = true;
        return chain;
      },
      then(resolve, reject) {
        return execute().then(resolve, reject);
      },
    };
    return chain;
  }

  function stubModel(Model, arr, defaultsFn = () => ({})) {
    const orig = {
      findOne: Model.findOne,
      find: Model.find,
      findById: Model.findById,
      create: Model.create,
      countDocuments: Model.countDocuments,
      findOneAndUpdate: Model.findOneAndUpdate,
      findByIdAndUpdate: Model.findByIdAndUpdate,
      updateMany: Model.updateMany,
    };

    Model.findOne = (filter = {}) => queryChain(arr, filter, { single: true });
    Model.find = (filter = {}) => queryChain(arr, filter, { single: false });
    Model.findById = (id) => queryChain(arr, { _id: id }, { single: true });
    Model.countDocuments = async (filter = {}) => arr.filter((x) => matchesFilter(x, filter)).length;

    Model.create = async (docOrDocs) => {
      const list = Array.isArray(docOrDocs) ? docOrDocs : [docOrDocs];
      const created = list.map((d) => {
        const rec = {
          _id: d._id || nextId(),
          createdAt: d.createdAt || new Date(),
          updatedAt: new Date(),
          ...defaultsFn(),
          ...d,
        };
        arr.push(rec);
        return makeStatefulDoc(arr, rec);
      });
      return Array.isArray(docOrDocs) ? created : created[0];
    };

    Model.findOneAndUpdate = (filter = {}, update = {}, options = {}) => {
      const exec = async () => {
        // Yield once so concurrent tests properly exercise atomic matching
        await Promise.resolve();
        let idx = arr.findIndex((item) => matchesFilter(item, filter));
        if (idx < 0) {
          if (!options.upsert) return null;
          const inserted = {
            _id: nextId(),
            createdAt: new Date(),
            ...defaultsFn(),
            ...(filter.riderId ? { riderId: filter.riderId } : {}),
            __isNewInsert: true,
          };
          applyUpdate(inserted, update);
          arr.push(inserted);
          return makeStatefulDoc(arr, inserted);
        }
        const target = { ...arr[idx] };
        applyUpdate(target, update);
        arr[idx] = target;
        return makeStatefulDoc(arr, target);
      };
      return {
        lean() {
          return exec().then((d) => (d ? cloneDoc(d) : null));
        },
        then(resolve, reject) {
          return exec().then(resolve, reject);
        },
      };
    };

    Model.findByIdAndUpdate = (id, update = {}, options = {}) =>
      Model.findOneAndUpdate({ _id: id }, update, options);

    Model.updateMany = async (filter = {}, update = {}) => {
      let modifiedCount = 0;
      for (let i = 0; i < arr.length; i += 1) {
        if (matchesFilter(arr[i], filter)) {
          applyUpdate(arr[i], update);
          modifiedCount += 1;
        }
      }
      return { modifiedCount };
    };

    return () => {
      Object.assign(Model, orig);
    };
  }

  function install() {
    const restorers = [
      stubModel(RiderUser, collections.users, () => ({ role: "RIDER", status: "ACTIVE" })),
      stubModel(RiderProfile, collections.profiles, () => ({ completedSteps: [], status: "IN_PROGRESS" })),
      stubModel(RefreshToken, collections.refreshTokens, () => ({ revokedAt: null })),
      stubModel(Zone, collections.zones, () => ({ isActive: true, activeOrders: 0 })),
      stubModel(Vehicle, collections.vehicles),
      stubModel(FileRecord, collections.files, () => ({ deletedAt: null, metadata: {} })),
      stubModel(KycRecord, collections.kyc),
      stubModel(SelfieCheck, collections.selfies),
      stubModel(KitAddress, collections.kitAddresses),
      stubModel(InsuranceNominee, collections.nominees),
      stubModel(BankAccount, collections.banks),
      stubModel(KitOrder, collections.kitOrders, () => ({ status: "PENDING_SHIPMENT" })),
      stubModel(InsuranceEnrollment, collections.insurances, () => ({ status: "PENDING" })),
      stubModel(IdempotencyKey, collections.idempotencyKeys),
      stubModel(AuditLog, collections.audits),
      stubModel(RiderRuntimeState, collections.runtimeStates, () => ({
        isOnline: false,
        statusText: "OFFLINE",
        onlineSecondsToday: 0,
        tripsToday: 0,
        todayEarnings: 0,
        todayRidesForTarget: 0,
        todayPoints: 0,
        walletBalance: 0,
        totalTripsCompleted: 0,
        carbonTrips: 0,
        rewardPoints: 0,
        ecoPoints: 0,
        offeredCount: 0,
        acceptedCount: 0,
        ratingSum: 0,
        ratingCount: 0,
        prestigeTier: "STARTER",
        appPreferences: { pushNotificationsEnabled: true, language: "en", allowAudioAlerts: true },
      })),
      stubModel(DeliveryAssignment, collections.assignments, () => ({
        rejectedByRiderIds: [],
        issueReports: [],
        allowSubstitutions: false,
        photoProofRequired: true,
        paymentMode: "PREPAID",
        collectibleAmount: 0,
        podStatus: "NOT_REQUIRED",
        pickupPinAttempts: 0,
        deliveryPinAttempts: 0,
      })),
      stubModel(RiderTransaction, collections.transactions),
      stubModel(PayoutRequest, collections.payouts, () => ({ feeAmount: 0, status: "SUCCESS" })),
      stubModel(CustomerRating, collections.ratings),
      stubModel(RiderNotification, collections.notifications, () => ({ readAt: null })),
      stubModel(RiderSupportTicket, collections.tickets, () => ({ status: "OPEN" })),
      stubModel(UserOrder, collections.userOrders),
      stubModel(CustomerUser, collections.customers),
      stubModel(Vendor, collections.vendors),
    ];

    const origStartSession = mongoose.startSession;
    const origPut = storageProvider.put;
    const origGet = storageProvider.get;
    const origDelete = storageProvider.delete;

    // Transactional session simulator with array snapshot rollback
    mongoose.startSession = async () => ({
      async withTransaction(fn) {
        const snapshot = new Map();
        for (const [k, v] of Object.entries(collections)) {
          if (Array.isArray(v)) snapshot.set(k, v.map((item) => cloneDoc(item)));
        }
        try {
          return await fn();
        } catch (err) {
          for (const [k, copy] of snapshot.entries()) {
            collections[k].length = 0;
            collections[k].push(...copy);
          }
          throw err;
        }
      },
      async endSession() {},
    });

    storageProvider.put = async (key, buf) => {
      collections.storageFiles.set(key, Buffer.from(buf));
      return { storageKey: key, sizeBytes: buf.length };
    };
    storageProvider.get = async (key) => {
      if (!collections.storageFiles.has(key)) throw new Error("Missing file");
      return collections.storageFiles.get(key);
    };
    storageProvider.delete = async (key) => {
      collections.storageFiles.delete(key);
      return { deleted: true };
    };

    return {
      restore() {
        for (const r of restorers) r();
        mongoose.startSession = origStartSession;
        storageProvider.put = origPut;
        storageProvider.get = origGet;
        storageProvider.delete = origDelete;
      },
    };
  }

  return { collections, nextId, install };
}

async function seedApprovedRider(store, { email = "ops.rider@metkart.com", status = "APPROVED" } = {}) {
  const userId = store.nextId();
  const bankFileId = store.nextId();
  const selfieFileId = store.nextId();

  store.collections.users.push({
    _id: userId,
    email,
    phone: "9876543210",
    passwordHash: "hash",
    role: "RIDER",
    emailVerifiedAt: new Date("2026-01-01T00:00:00.000Z"),
    status: "ACTIVE",
  });
  store.collections.profiles.push({
    _id: store.nextId(),
    userId,
    referenceNumber: "RDR-2026-020458",
    rideType: "TWO_WHEELER",
    deliveryPreference: "BOTH_DELIVERIES",
    zoneId: "zone-sector-4",
    vehicleType: "MOTORCYCLE",
    vehicleOwnership: "SELF_OWNED",
    fullName: "Rohit Sharma",
    status,
    completedSteps: ["RIDE_TYPE", "PREFERENCE", "WORK_AREA", "VEHICLE", "IDENTITY", "SELFIE", "KIT_NOMINEE", "BANK"],
  });
  store.collections.zones.push({
    _id: "zone-sector-4",
    name: "Sector 4, NCR",
    city: "Gurugram",
    radiusKm: 5,
    centerLat: 28.4595,
    centerLng: 77.0266,
    location: { type: "Point", coordinates: [77.0266, 28.4595] },
    demandLevel: "VERY_HIGH",
    activeOrders: 18,
    isActive: true,
  });
  store.collections.files.push({
    _id: selfieFileId,
    ownerUserId: userId,
    purpose: "SELFIE",
    storageKey: "selfie_seed.jpg",
    mimeType: "image/jpeg",
    sizeBytes: 1200,
    deletedAt: null,
  });
  store.collections.selfies.push({
    _id: store.nextId(),
    riderId: userId,
    fileId: selfieFileId,
    status: "PASSED",
    livenessPassed: true,
    matchScore: 0.94,
  });
  store.collections.banks.push({
    _id: store.nextId(),
    riderId: userId,
    accountNumberEnc: "enc",
    accountLast4: "1234",
    ifsc: "SBIN0001234",
    bankName: "State Bank of India",
    branch: "Sector 4 Main",
    accountType: "SAVINGS",
    passbookFileId: bankFileId,
    holderName: "Rohit Sharma",
    nameMatch: "MATCHED",
    verificationStatus: "VERIFIED",
    upiId: "rohit@sbi",
    upiVerifiedAt: new Date(),
  });
  store.collections.kitAddresses.push({
    _id: store.nextId(),
    riderId: userId,
    houseNo: "B-42",
    areaStreet: "Sector 4",
    pincode: "122001",
    townCity: "Gurugram",
    state: "Haryana",
  });
  store.collections.nominees.push({
    _id: store.nextId(),
    riderId: userId,
    nomineeName: "Anita Sharma",
    relationship: "SPOUSE",
    dob: "1995-05-15",
    mobile: "9811111111",
    emergencyMobile: "9822222222",
  });

  if (status === "APPROVED") {
    store.collections.kitOrders.push({ _id: store.nextId(), riderId: userId, status: "PENDING_SHIPMENT" });
    store.collections.insurances.push({
      _id: store.nextId(),
      riderId: userId,
      medicalCoverInr: deliveryEnv.MEDICAL_COVER_INR,
      accidentalCoverInr: deliveryEnv.ACCIDENTAL_COVER_INR,
      status: "ACTIVE",
    });
  }

  return {
    userId,
    token: createJwt({ sub: String(userId), email, role: "RIDER" }),
  };
}

function makeSeedOffer(store, { vertical = "QUICK", orderCode = "GM-ORD-4821", paymentMode = "PAY_ON_DELIVERY", collectibleAmount = 649, pickupPin = "4821", deliveryPin = "5825", vendorId = null, customerUserId = null, sourceOrderId = null } = {}) {
  const id = store.nextId();
  const doc = {
    _id: id,
    orderCode,
    sourceType: sourceOrderId ? "USER_ORDER" : "MANUAL",
    sourceOrderId,
    vertical,
    riderId: null,
    rejectedByRiderIds: [],
    zoneId: "zone-sector-4",
    stopCount: vertical === "E_COM" ? 8 : 1,
    weightKg: vertical === "SCRAP" ? 40 : null,
    merchant: {
      vendorId,
      name: "Fresh Harvest Organics",
      address: "Sector 12 Farmers Market, St 4",
      lat: 28.461,
      lng: 77.028,
      maskedPhone: "+91-9900011223",
    },
    customer: {
      userId: customerUserId,
      name: "Rohit Verma",
      address: "Sovereign Heights, Block B, Floor 6",
      lat: 28.472,
      lng: 77.041,
      maskedPhone: "+91-9900044556",
      deliveryInstruction: "Leave with security if not home",
      allowSecurityDrop: true,
    },
    items: [
      { itemId: "item-1", name: "Tomatoes", qtyLabel: "1 kg", handlingTags: [], checked: false, outOfStock: false },
      { itemId: "item-2", name: "Whole Milk", qtyLabel: "1 L", handlingTags: ["COLD_ITEM"], checked: false, outOfStock: false },
      { itemId: "item-3", name: "Eggs", qtyLabel: "x12", handlingTags: ["FRAGILE"], checked: false, outOfStock: false },
    ],
    allowSubstitutions: false,
    basePay: 85,
    peakBonus: 15,
    estEarnings: 100,
    rewardPoints: 10,
    ecoPoints: 25,
    distanceKm: 2.4,
    pickupDistanceKm: 1.1,
    estMinutes: 12,
    photoProofRequired: true,
    paymentMode,
    collectibleAmount: paymentMode === "PAY_ON_DELIVERY" ? collectibleAmount : 0,
    podStatus: paymentMode === "PAY_ON_DELIVERY" ? "PENDING" : "NOT_REQUIRED",
    vendorPickupPinHash: tripsService.hashPin(pickupPin),
    vendorPickupPinEnc: encryptAesGcm(pickupPin, deliveryEnv.DATA_ENCRYPTION_KEY),
    customerDeliveryPinHash: tripsService.hashPin(deliveryPin),
    customerDeliveryPinEnc: encryptAesGcm(deliveryPin, deliveryEnv.DATA_ENCRYPTION_KEY),
    status: "OFFERED",
    offeredAt: new Date(),
    expiresAt: new Date(Date.now() + 60_000),
    issueReports: [],
  };
  store.collections.assignments.push(doc);
  return doc;
}

const VALID_JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
const VALID_PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
const VALID_PDF = Buffer.from("%PDF-1.4\n%test\n", "utf8");

test("Phase 0-1: Approved gate, Admin activation, Welcome QR screen, Profile, Notifications, Support & Logout", async () => {
  const store = createOpsTestStore();
  const harness = store.install();
  const app = createApp({ jwtSecret: deliveryEnv.JWT_SECRET, corsOrigin: "*" });

  try {
    const pendingRider = await seedApprovedRider(store, {
      email: "pending.rider@metkart.com",
      status: "PENDING_REVIEW",
    });

    // Unapproved rider blocked from operational routes and welcome screen
    const dashBlocked = await invokeApp(app, {
      url: "/api/delivery/dashboard",
      headers: { Authorization: `Bearer ${pendingRider.token}` },
    });
    assert.equal(dashBlocked.status, 403);
    assert.equal(dashBlocked.body.error.code, "ONBOARDING_NOT_APPROVED");

    const welcomeBlocked = await invokeApp(app, {
      url: "/api/delivery/dashboard/welcome",
      headers: { Authorization: `Bearer ${pendingRider.token}` },
    });
    assert.equal(welcomeBlocked.status, 403);
    assert.equal(welcomeBlocked.body.error.code, "ONBOARDING_NOT_APPROVED");

    // Admin approves rider -> Insurance becomes ACTIVE, RuntimeState initialized, Notification created
    const adminId = store.nextId();
    const approveRes = await adminService.reviewRider(adminId, String(pendingRider.userId), {
      decision: "APPROVE",
      reason: "All docs verified",
    });
    assert.equal(approveRes.status, "APPROVED");
    assert.equal(store.collections.insurances[0].status, "ACTIVE");
    assert.equal(store.collections.notifications.length, 1);

    // Approved Welcome screen & acknowledge
    const welcomeRes = await invokeApp(app, {
      url: "/api/delivery/dashboard/welcome",
      headers: { Authorization: `Bearer ${pendingRider.token}` },
    });
    assert.equal(welcomeRes.status, 200);
    assert.equal(welcomeRes.body.data.riderCode, "GM-RDR-2026-020458");
    assert.ok(welcomeRes.body.data.badgeQrPayload.startsWith("GM|RIDER|"));
    assert.equal(welcomeRes.body.data.benefits.insurance.status, "ACTIVE");
    assert.equal(welcomeRes.body.data.welcomeBonus.amountInr, 100);
    assert.equal(welcomeRes.body.data.welcomeAcknowledged, false);

    const ackRes = await invokeApp(app, {
      method: "POST",
      url: "/api/rider/dashboard/welcome-ack",
      headers: { Authorization: `Bearer ${pendingRider.token}` },
    });
    assert.equal(ackRes.status, 200);
    assert.equal(ackRes.body.data.welcomeAcknowledged, true);

    // Rider-specific Profile GET & PATCH (plus rejecting unknown/customer fields)
    const profGet = await invokeApp(app, {
      url: "/api/delivery/profile",
      headers: { Authorization: `Bearer ${pendingRider.token}` },
    });
    assert.equal(profGet.status, 200);
    assert.equal(profGet.body.data.settlement.accountNumberMasked, "****1234");
    assert.equal(profGet.body.data.wishlist, undefined);

    const profPatch = await invokeApp(app, {
      method: "PATCH",
      url: "/api/delivery/profile",
      headers: { Authorization: `Bearer ${pendingRider.token}` },
      body: {
        appPreferences: { language: "hi", pushNotificationsEnabled: false },
      },
    });
    assert.equal(profPatch.status, 200);
    assert.equal(profPatch.body.data.appPreferences.language, "hi");

    // Notifications read & Support ticket
    const notifRes = await invokeApp(app, {
      url: "/api/delivery/notifications",
      headers: { Authorization: `Bearer ${pendingRider.token}` },
    });
    assert.equal(notifRes.status, 200);
    assert.equal(notifRes.body.data.unreadCount, 1);

    const readAllRes = await invokeApp(app, {
      method: "PATCH",
      url: "/api/delivery/notifications/read-all",
      headers: { Authorization: `Bearer ${pendingRider.token}` },
    });
    assert.equal(readAllRes.status, 200);
    assert.equal(readAllRes.body.data.unreadCount, 0);

    const ticketRes = await invokeApp(app, {
      method: "POST",
      url: "/api/delivery/support/tickets",
      headers: { Authorization: `Bearer ${pendingRider.token}`, "Idempotency-Key": "sup-1" },
      body: {
        category: "INCENTIVE_BONUS",
        subject: "Peak hour bonus question",
        description: "Checking when peak hours start on weekends.",
      },
    });
    assert.equal(ticketRes.status, 201);
    assert.ok(ticketRes.body.data.ticketCode.startsWith("GM-SUP-"));

    // Go online, then Logout revokes tokens and switches rider offline
    await invokeApp(app, {
      method: "PATCH",
      url: "/api/delivery/duty-status",
      headers: { Authorization: `Bearer ${pendingRider.token}` },
      body: { isOnline: true, lat: 28.4595, lng: 77.0266 },
    });
    const logoutRes = await invokeApp(app, {
      method: "POST",
      url: "/api/delivery/auth/logout",
      headers: { Authorization: `Bearer ${pendingRider.token}` },
      body: {},
    });
    assert.equal(logoutRes.status, 200);
    assert.equal(store.collections.runtimeStates[0].isOnline, false);
  } finally {
    harness.restore();
  }
});

test("Phase 2: Home dashboard hydration, IST rollover, duty-status guard, location GPS & demand map", async () => {
  const store = createOpsTestStore();
  const harness = store.install();
  const app = createApp({ jwtSecret: deliveryEnv.JWT_SECRET, corsOrigin: "*" });

  try {
    const rider = await seedApprovedRider(store);
    // Seed stale day stats to confirm lazy midnight rollover
    store.collections.runtimeStates.push({
      _id: store.nextId(),
      riderId: rider.userId,
      riderCode: "GM-RDR-20458",
      isOnline: false,
      statusText: "OFFLINE",
      lastStatsDate: "2020-01-01",
      tripsToday: 7,
      todayEarnings: 900,
      todayRidesForTarget: 7,
      onlineSecondsToday: 5000,
      walletBalance: 890,
      totalTripsCompleted: 3,
      carbonTrips: 3,
    });

    const dashRes = await invokeApp(app, {
      url: "/api/delivery/dashboard",
      headers: { Authorization: `Bearer ${rider.token}` },
    });
    assert.equal(dashRes.status, 200);
    assert.equal(dashRes.body.data.today.tripsToday, 0);
    assert.equal(dashRes.body.data.today.todayEarnings, 0);
    assert.equal(dashRes.body.data.wallet.balanceInr, 890);

    const onlineRes = await invokeApp(app, {
      method: "PATCH",
      url: "/api/delivery/duty-status",
      headers: { Authorization: `Bearer ${rider.token}` },
      body: { isOnline: true, lat: 28.4595, lng: 77.0266 },
    });
    assert.equal(onlineRes.status, 200);
    assert.equal(onlineRes.body.data.statusText, "WAITING_FOR_OFFERS");

    const mapRes = await invokeApp(app, {
      url: "/api/delivery/demand-map?lat=28.4595&lng=77.0266",
      headers: { Authorization: `Bearer ${rider.token}` },
    });
    assert.equal(mapRes.status, 200);
    assert.equal(mapRes.body.data.hotspots.length, 1);
    assert.equal(mapRes.body.data.liveSurgeActive, true);

    const locRes = await invokeApp(app, {
      method: "POST",
      url: "/api/delivery/location",
      headers: { Authorization: `Bearer ${rider.token}` },
      body: { lat: 28.46, lng: 77.027 },
    });
    assert.equal(locRes.status, 200);
    assert.equal(locRes.body.data.lat, 28.46);
  } finally {
    harness.restore();
  }
});

test("Phase 3: Multi-vertical offer filtering, concurrent accept race, pickup PIN, grocery checklist & live camera upload", async () => {
  const store = createOpsTestStore();
  const harness = store.install();
  const app = createApp({ jwtSecret: deliveryEnv.JWT_SECRET, corsOrigin: "*" });

  try {
    const rider1 = await seedApprovedRider(store, { email: "r1@metkart.com" });
    const rider2 = await seedApprovedRider(store, { email: "r2@metkart.com" });

    for (const r of [rider1, rider2]) {
      await invokeApp(app, {
        method: "PATCH",
        url: "/api/delivery/duty-status",
        headers: { Authorization: `Bearer ${r.token}` },
        body: { isOnline: true },
      });
    }

    const offerQuick = makeSeedOffer(store, { vertical: "QUICK", orderCode: "GM-ORD-4821" });
    makeSeedOffer(store, { vertical: "FOOD", orderCode: "GM-FOOD-101" });
    makeSeedOffer(store, { vertical: "E_COM", orderCode: "GM-ECOM-202" });
    makeSeedOffer(store, { vertical: "COURIER", orderCode: "GM-COUR-303" });
    makeSeedOffer(store, { vertical: "RETURN", orderCode: "GM-RET-404" });
    const offerScrap = makeSeedOffer(store, { vertical: "SCRAP", orderCode: "GM-SCR-505" });

    // Filter by QUICK
    const filteredRes = await invokeApp(app, {
      url: "/api/delivery/offers?category=QUICK",
      headers: { Authorization: `Bearer ${rider1.token}` },
    });
    assert.equal(filteredRes.status, 200);
    assert.equal(filteredRes.body.data.offers.length, 1);
    assert.equal(filteredRes.body.data.offers[0].orderCode, "GM-ORD-4821");

    // Pass SCRAP offer -> disappears from rider1 feed
    await invokeApp(app, {
      method: "POST",
      url: `/api/delivery/offers/${offerScrap._id}/reject`,
      headers: { Authorization: `Bearer ${rider1.token}` },
    });
    const allRes = await invokeApp(app, {
      url: "/api/delivery/offers?category=ALL",
      headers: { Authorization: `Bearer ${rider1.token}` },
    });
    assert.equal(allRes.body.data.offers.some((o) => o.orderCode === "GM-SCR-505"), false);

    // Race rider1 and rider2 on offerQuick -> strictly 1 accepts, 1 rejected with 409 OFFER_EXPIRED
    const [acc1, acc2] = await Promise.all([
      invokeApp(app, {
        method: "POST",
        url: `/api/delivery/offers/${offerQuick._id}/accept`,
        headers: { Authorization: `Bearer ${rider1.token}` },
      }),
      invokeApp(app, {
        method: "POST",
        url: `/api/delivery/offers/${offerQuick._id}/accept`,
        headers: { Authorization: `Bearer ${rider2.token}` },
      }),
    ]);

    const statuses = [acc1.status, acc2.status].sort();
    assert.deepEqual(statuses, [200, 409]);
    const winnerToken = acc1.status === 200 ? rider1.token : rider2.token;

    // Cannot go offline while trip is active
    const offlineBlocked = await invokeApp(app, {
      method: "PATCH",
      url: "/api/delivery/duty-status",
      headers: { Authorization: `Bearer ${winnerToken}` },
      body: { isOnline: false },
    });
    assert.equal(offlineBlocked.status, 409);
    assert.equal(offlineBlocked.body.error.code, "ACTIVE_TRIP_IN_PROGRESS");

    // Arrive pickup
    const arriveRes = await invokeApp(app, {
      method: "POST",
      url: `/api/delivery/orders/${offerQuick._id}/arrive-pickup`,
      headers: { Authorization: `Bearer ${winnerToken}` },
      body: { lat: 28.461, lng: 77.028 },
    });
    assert.equal(arriveRes.status, 200);
    assert.equal(arriveRes.body.data.status, "AT_PICKUP");

    // Gallery upload disabled & PDF rejected on PICKUP_ITEM_PHOTO
    const galleryUpload = buildMultipartBody(
      { purpose: "PICKUP_ITEM_PHOTO", captureSource: "GALLERY" },
      { filename: "pickup.jpg", mimeType: "image/jpeg", buffer: VALID_JPEG }
    );
    const galleryRes = await invokeApp(app, {
      method: "POST",
      url: "/api/delivery/uploads",
      headers: { Authorization: `Bearer ${winnerToken}`, "content-type": galleryUpload.contentType },
      rawBuffer: galleryUpload.buffer,
    });
    assert.equal(galleryRes.status, 422);
    assert.equal(galleryRes.body.error.code, "GALLERY_UPLOAD_DISABLED");

    const pdfUpload = buildMultipartBody(
      { purpose: "PICKUP_ITEM_PHOTO", captureSource: "LIVE_CAMERA" },
      { filename: "doc.pdf", mimeType: "application/pdf", buffer: VALID_PDF }
    );
    const pdfRes = await invokeApp(app, {
      method: "POST",
      url: "/api/delivery/uploads",
      headers: { Authorization: `Bearer ${winnerToken}`, "content-type": pdfUpload.contentType },
      rawBuffer: pdfUpload.buffer,
    });
    assert.equal(pdfRes.status, 415);

    const livePickupUpload = buildMultipartBody(
      { purpose: "PICKUP_ITEM_PHOTO", captureSource: "LIVE_CAMERA", assignmentId: String(offerQuick._id) },
      { filename: "pickup.jpg", mimeType: "image/jpeg", buffer: VALID_JPEG }
    );
    const pickupPhotoRes = await invokeApp(app, {
      method: "POST",
      url: "/api/delivery/uploads",
      headers: { Authorization: `Bearer ${winnerToken}`, "content-type": livePickupUpload.contentType },
      rawBuffer: livePickupUpload.buffer,
    });
    assert.equal(pickupPhotoRes.status, 201);
    const pickupFileId = pickupPhotoRes.body.data.fileId;

    // Invalid vendor pickup code rejected
    const badPin = await invokeApp(app, {
      method: "POST",
      url: `/api/delivery/orders/${offerQuick._id}/verify-pickup-code`,
      headers: { Authorization: `Bearer ${winnerToken}` },
      body: { code: "0000" },
    });
    assert.equal(badPin.status, 422);

    const goodPin = await invokeApp(app, {
      method: "POST",
      url: `/api/delivery/orders/${offerQuick._id}/verify-pickup-code`,
      headers: { Authorization: `Bearer ${winnerToken}` },
      body: { code: "4821" },
    });
    assert.equal(goodPin.status, 200);
    assert.equal(goodPin.body.data.verified, true);

    // Partial checklist without substitutions fails -> checking or enabling substitutions succeeds
    await invokeApp(app, {
      method: "PATCH",
      url: `/api/delivery/orders/${offerQuick._id}/pickup-checklist`,
      headers: { Authorization: `Bearer ${winnerToken}` },
      body: { checkedItemIds: ["item-1"], allowSubstitutions: false },
    });
    const incompleteRes = await invokeApp(app, {
      method: "POST",
      url: `/api/delivery/orders/${offerQuick._id}/confirm-pickup`,
      headers: { Authorization: `Bearer ${winnerToken}` },
      body: { pickupPhotoFileId: pickupFileId },
    });
    assert.equal(incompleteRes.status, 422);
    assert.equal(incompleteRes.body.error.code, "ITEMS_VERIFICATION_INCOMPLETE");

    await invokeApp(app, {
      method: "PATCH",
      url: `/api/delivery/orders/${offerQuick._id}/pickup-checklist`,
      headers: { Authorization: `Bearer ${winnerToken}` },
      body: { checkedItemIds: ["item-1", "item-2", "item-3"], allowSubstitutions: true },
    });
    const confirmedPickup = await invokeApp(app, {
      method: "POST",
      url: `/api/delivery/orders/${offerQuick._id}/confirm-pickup`,
      headers: { Authorization: `Bearer ${winnerToken}`, "Idempotency-Key": "pickup-confirm-1" },
      body: { pickupPhotoFileId: pickupFileId },
    });
    assert.equal(confirmedPickup.status, 200);
    assert.equal(confirmedPickup.body.data.status, "ROUTING_TO_CUSTOMER");
    assert.ok(confirmedPickup.body.data.verification.pickupPhoto.url.includes("/api/v1/uploads/download/"));
  } finally {
    harness.restore();
  }
});

test("Phase 4-6: POD QR + webhook, Dual Photo Proof, Bonuses/Platinum, Rating, Concurrent Payout Overdraft Guard & Vendor/Customer Tracking", async () => {
  const store = createOpsTestStore();
  const harness = store.install();
  const app = createApp({ jwtSecret: deliveryEnv.JWT_SECRET, corsOrigin: "*" });

  try {
    const rider = await seedApprovedRider(store);
    const vendorId = store.nextId();
    const customerId = store.nextId();
    const userOrderId = store.nextId();

    store.collections.vendors.push({
      _id: vendorId,
      email: "vendor@freshharvest.com",
      isEmailVerified: true,
      status: "active",
      onboardingType: "shopkeeper",
      onboardingData: { shopkeeperName: "Fresh Harvest Organics" },
    });
    store.collections.customers.push({
      _id: customerId,
      email: "customer@metkart.com",
      isVerified: true,
      fullName: "Rohit Verma",
    });

    // Seed runtime at 24 trips (4th today, 700 earned today) so completing this trip unlocks BOTH Welcome/Daily bonuses + Platinum (25th trip)!
    store.collections.runtimeStates.push({
      _id: store.nextId(),
      riderId: rider.userId,
      riderCode: "GM-RDR-20458",
      isOnline: true,
      statusText: "ON_TRIP",
      lastStatsDate: new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10),
      tripsToday: 4,
      todayEarnings: 700,
      todayRidesForTarget: 4,
      onlineSecondsToday: 3600,
      walletBalance: 600,
      totalTripsCompleted: 24,
      carbonTrips: 24,
      prestigeTier: "GOLD_STAR_RIDER",
    });

    const assignment = makeSeedOffer(store, {
      paymentMode: "PAY_ON_DELIVERY",
      collectibleAmount: 649,
      pickupPin: "4821",
      deliveryPin: "5825",
      vendorId,
      customerUserId: customerId,
      sourceOrderId: userOrderId,
    });
    assignment.riderId = rider.userId;
    assignment.status = "ROUTING_TO_CUSTOMER";

    store.collections.userOrders.push({
      _id: userOrderId,
      userId: customerId,
      vendorId,
      productIds: [store.nextId()],
      status: "confirmed",
      deliveryStatus: "OUT_FOR_DELIVERY",
      assignedRiderId: rider.userId,
      assignmentId: assignment._id,
    });

    // Cross-module: Vendor checks 4-digit Vendor Pickup Code
    const vendorToken = createJwt({ id: String(vendorId), role: "vendor" });
    const vendorHandover = await invokeApp(app, {
      url: `/api/vendor/dashboard/orders/${assignment._id}/handover`,
      headers: { Authorization: `Bearer ${vendorToken}` },
    });
    assert.equal(vendorHandover.status, 200);
    assert.equal(vendorHandover.body.data.vendorPickupPin, "4821");

    // Arrive at customer -> generates dynamic UPI QR automatically
    const arriveCust = await invokeApp(app, {
      method: "POST",
      url: `/api/delivery/orders/${assignment._id}/arrive-customer`,
      headers: { Authorization: `Bearer ${rider.token}` },
      body: { lat: 28.472, lng: 77.041 },
    });
    assert.equal(arriveCust.status, 200);
    assert.equal(arriveCust.body.data.status, "AT_CUSTOMER");
    assert.equal(arriveCust.body.data.payment.podStatus, "PENDING");
    assert.ok(arriveCust.body.data.payment.podQrPayload.startsWith("upi://pay?"));
    const providerRef = arriveCust.body.data.payment.podProviderRef;

    // Cross-module: Customer views tracking + Delivery PIN
    const userToken = createJwt({ id: String(customerId), role: "user" });
    const custTrack = await invokeApp(app, {
      url: `/api/user/orders/tracking/${userOrderId}`,
      headers: { Authorization: `Bearer ${userToken}` },
    });
    assert.equal(custTrack.status, 200);
    assert.equal(custTrack.body.data.customerDeliveryPin, "5825");

    // Handover PIN blocked until POD paid
    const pinBlockedPod = await invokeApp(app, {
      method: "POST",
      url: `/api/delivery/orders/${assignment._id}/verify-delivery-pin`,
      headers: { Authorization: `Bearer ${rider.token}` },
      body: { pin: "5825" },
    });
    assert.equal(pinBlockedPod.status, 409);
    assert.equal(pinBlockedPod.body.error.code, "POD_PAYMENT_PENDING");

    // Bad webhook signature rejected; valid HMAC confirms payment
    const webhookPayload = { providerRef, status: "PAID" };
    const rawWebhook = JSON.stringify(webhookPayload);
    const badSigRes = await invokeApp(app, {
      method: "POST",
      url: "/api/delivery/webhooks/pod-payment",
      headers: { "x-pod-signature": "invalid" },
      body: webhookPayload,
    });
    assert.equal(badSigRes.status, 401);

    const validSig = crypto
      .createHmac("sha256", deliveryEnv.POD_WEBHOOK_SECRET || deliveryEnv.JWT_SECRET)
      .update(rawWebhook)
      .digest("hex");
    const goodWebhook = await invokeApp(app, {
      method: "POST",
      url: "/api/delivery/webhooks/pod-payment",
      headers: { "x-pod-signature": validSig },
      body: webhookPayload,
    });
    assert.equal(goodWebhook.status, 200);
    assert.equal(goodWebhook.body.data.podStatus, "PAID");

    // Verify customer PIN succeeds now
    const pinOk = await invokeApp(app, {
      method: "POST",
      url: `/api/delivery/orders/${assignment._id}/verify-delivery-pin`,
      headers: { Authorization: `Bearer ${rider.token}` },
      body: { pin: "5825" },
    });
    assert.equal(pinOk.status, 200);
    assert.equal(pinOk.body.data.deliveryPinVerified, true);

    // Upload 2 distinct live photos (Item + Selfie)
    const itemUp = buildMultipartBody(
      { purpose: "DELIVERY_ITEM_PHOTO", captureSource: "LIVE_CAMERA", assignmentId: String(assignment._id) },
      { filename: "item.jpg", mimeType: "image/jpeg", buffer: VALID_JPEG }
    );
    const selfieUp = buildMultipartBody(
      { purpose: "DELIVERY_SELFIE_PROOF", captureSource: "LIVE_CAMERA", assignmentId: String(assignment._id) },
      { filename: "selfie.png", mimeType: "image/png", buffer: VALID_PNG }
    );
    const [up1, up2] = await Promise.all([
      invokeApp(app, {
        method: "POST",
        url: "/api/delivery/uploads",
        headers: { Authorization: `Bearer ${rider.token}`, "content-type": itemUp.contentType },
        rawBuffer: itemUp.buffer,
      }),
      invokeApp(app, {
        method: "POST",
        url: "/api/delivery/uploads",
        headers: { Authorization: `Bearer ${rider.token}`, "content-type": selfieUp.contentType },
        rawBuffer: selfieUp.buffer,
      }),
    ]);
    assert.equal(up1.status, 201);
    assert.equal(up2.status, 201);

    // Reusing same fileId for both slots fails
    const sameFileRes = await invokeApp(app, {
      method: "POST",
      url: `/api/delivery/orders/${assignment._id}/delivery-proof`,
      headers: { Authorization: `Bearer ${rider.token}` },
      body: { itemPhotoFileId: up1.body.data.fileId, selfiePhotoFileId: up1.body.data.fileId },
    });
    assert.equal(sameFileRes.status, 422);

    // Submit final proof -> credits trip (100) + daily bonus (150) + welcome bonus (100) + Platinum!
    const proofRes = await invokeApp(app, {
      method: "POST",
      url: `/api/delivery/orders/${assignment._id}/delivery-proof`,
      headers: { Authorization: `Bearer ${rider.token}`, "Idempotency-Key": "proof-submit-1" },
      body: {
        itemPhotoFileId: up1.body.data.fileId,
        selfiePhotoFileId: up2.body.data.fileId,
        lat: 28.472,
        lng: 77.041,
      },
    });
    assert.equal(proofRes.status, 200);
    assert.equal(proofRes.body.data.completed, true);
    assert.equal(proofRes.body.data.earnings.tripTotal, 100);
    assert.equal(proofRes.body.data.earnings.dailyBonusAwarded, 150);
    assert.equal(proofRes.body.data.earnings.welcomeBonusAwarded, 100);
    assert.equal(proofRes.body.data.earnings.walletBalance, 950);
    assert.equal(proofRes.body.data.earnings.prestigeTier, "PLATINUM");

    // Rate customer
    const rateRes = await invokeApp(app, {
      method: "POST",
      url: `/api/delivery/orders/${assignment._id}/rate-customer`,
      headers: { Authorization: `Bearer ${rider.token}` },
      body: { stars: 5, tags: ["POLITE", "EASY_TO_FIND"], note: "Quick handover", goOnline: true },
    });
    assert.equal(rateRes.status, 200);
    assert.equal(rateRes.body.data.statusText, "WAITING_FOR_OFFERS");

    // Concurrent instant payout burst: 2 simultaneous ₹500 withdrawals from ₹950 balance -> strictly 1 succeeds, 1 fails 422!
    const [p1, p2] = await Promise.all([
      invokeApp(app, {
        method: "POST",
        url: "/api/delivery/payouts/instant",
        headers: { Authorization: `Bearer ${rider.token}` },
        body: { amount: 500, method: "BANK" },
      }),
      invokeApp(app, {
        method: "POST",
        url: "/api/delivery/payouts/instant",
        headers: { Authorization: `Bearer ${rider.token}` },
        body: { amount: 500, method: "BANK" },
      }),
    ]);

    assert.deepEqual([p1.status, p2.status].sort(), [200, 422]);
    const winPayout = p1.status === 200 ? p1.body.data : p2.body.data;
    assert.equal(winPayout.title, "Wages Dispatched");
    assert.equal(winPayout.newBalanceInr, 450);

    // Downloadable receipt
    const receiptRes = await invokeApp(app, {
      url: `/api/delivery/payouts/${winPayout.payoutId}/receipt?format=text`,
      headers: { Authorization: `Bearer ${rider.token}` },
    });
    assert.equal(receiptRes.status, 200);
    assert.ok(receiptRes.rawText.includes(winPayout.referenceId));

    // Customer tracking now exposes signed pickup, delivery item & delivery selfie URLs
    const custAfterRes = await invokeApp(app, {
      url: `/api/user/orders/tracking/${userOrderId}`,
      headers: { Authorization: `Bearer ${userToken}` },
    });
    assert.equal(custAfterRes.status, 200);
    assert.ok(custAfterRes.body.data.proofs.deliveryItemPhoto.url);
    assert.ok(custAfterRes.body.data.proofs.deliverySelfie.url);
  } finally {
    harness.restore();
  }
});
