const mongoose = require("mongoose");
const {
  RiderRuntimeState,
  DeliveryAssignment,
  RiderTransaction,
  CustomerRating,
  FileRecord,
} = require("../models");
const UserOrder = require("../../user/orders/order.model");
const AppError = require("../lib/AppError");
const { hmacSha256, constantTimeCompare } = require("../lib/crypto");
const { recordAudit } = require("../lib/audit");
const { podPaymentProvider } = require("../adapters");
const { deliveryEnv } = require("../config/env");
const eventBus = require("../lib/eventBus");
const {
  getIstDateString,
  calculateHaversineKm,
  resolvePrestigeTier,
  ensureRuntimeState,
  syncDailyStats,
  signFileIdsMap,
  createRiderNotification,
} = require("../lib/runtime");

const ACTIVE_TRIP_STATUSES = [
  "ROUTING_TO_STORE",
  "AT_PICKUP",
  "ROUTING_TO_CUSTOMER",
  "AT_CUSTOMER",
];

function computeGeofence(lat, lng, target) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || !Number.isFinite(target?.lat) || !Number.isFinite(target?.lng)) {
    return { verified: true, distanceMeters: null };
  }
  const distKm = calculateHaversineKm(lat, lng, target.lat, target.lng);
  const distanceMeters = Math.round(distKm * 1000);
  const verified = distanceMeters <= deliveryEnv.GEOFENCE_RADIUS_METERS;
  return { verified, distanceMeters };
}

function hashPin(rawPin) {
  return hmacSha256(String(rawPin).trim(), deliveryEnv.JWT_SECRET);
}

function verifyPinMatch(rawPin, storedHash) {
  if (!storedHash) return false;
  const candidate = hashPin(rawPin);
  return constantTimeCompare(candidate, storedHash);
}

async function assertValidOwnedImageFile(fileId, riderId, expectedPurpose, missingMessage) {
  const fileDoc = await FileRecord.findOne({
    _id: fileId,
    ownerUserId: riderId,
    deletedAt: null,
  }).lean();

  if (!fileDoc || fileDoc.purpose !== expectedPurpose || fileDoc.mimeType === "application/pdf") {
    throw new AppError("VALIDATION_ERROR", 422, missingMessage);
  }
  return fileDoc;
}

async function formatTripDetail(doc) {
  const fileMap = await signFileIdsMap([
    doc.pickupPhotoFileId,
    doc.deliveryItemPhotoFileId,
    doc.deliverySelfieFileId,
  ]);

  const pickupPhoto = doc.pickupPhotoFileId
    ? fileMap.get(String(doc.pickupPhotoFileId)) || null
    : null;
  const deliveryItemPhoto = doc.deliveryItemPhotoFileId
    ? fileMap.get(String(doc.deliveryItemPhotoFileId)) || null
    : null;
  const deliverySelfie = doc.deliverySelfieFileId
    ? fileMap.get(String(doc.deliverySelfieFileId)) || null
    : null;

  return {
    assignmentId: String(doc._id),
    orderCode: doc.orderCode,
    vertical: doc.vertical,
    status: doc.status,
    stopCount: doc.stopCount || 1,
    weightKg: doc.weightKg ?? null,
    merchant: {
      vendorId: doc.merchant?.vendorId ? String(doc.merchant.vendorId) : null,
      name: doc.merchant?.name,
      address: doc.merchant?.address,
      lat: doc.merchant?.lat ?? null,
      lng: doc.merchant?.lng ?? null,
    },
    customer: {
      userId: doc.customer?.userId ? String(doc.customer.userId) : null,
      name: doc.customer?.name,
      address: doc.customer?.address,
      lat: doc.customer?.lat ?? null,
      lng: doc.customer?.lng ?? null,
      deliveryInstruction: doc.customer?.deliveryInstruction || null,
      deliveryPinRequired: Boolean(doc.customerDeliveryPinHash),
      allowSecurityDrop: Boolean(doc.customer?.allowSecurityDrop),
    },
    items: (doc.items || []).map((item) => ({
      itemId: item.itemId,
      name: item.name,
      qtyLabel: item.qtyLabel,
      handlingTags: item.handlingTags || [],
      checked: Boolean(item.checked),
      outOfStock: Boolean(item.outOfStock),
    })),
    allowSubstitutions: Boolean(doc.allowSubstitutions),
    earnings: {
      basePay: doc.basePay,
      peakBonus: doc.peakBonus || 0,
      estEarnings: doc.estEarnings,
      rewardPoints: doc.rewardPoints || 0,
      ecoPoints: doc.ecoPoints || 0,
    },
    distanceKm: doc.distanceKm,
    pickupDistanceKm: doc.pickupDistanceKm || 0,
    estMinutes: doc.estMinutes,
    payment: {
      paymentMode: doc.paymentMode || "PREPAID",
      collectibleAmount: doc.collectibleAmount || 0,
      podStatus: doc.podStatus || "NOT_REQUIRED",
      podQrPayload: doc.podQrPayload || null,
      podProviderRef: doc.podProviderRef || null,
      podPaidAt: doc.podPaidAt || null,
    },
    verification: {
      geofencePickupVerified: Boolean(doc.geofencePickupVerified),
      pickupPinVerified: Boolean(doc.pickupPinVerifiedAt),
      pickupPinVerifiedAt: doc.pickupPinVerifiedAt || null,
      pickupPhoto,
      geofenceDeliveryVerified: Boolean(doc.geofenceDeliveryVerified),
      deliveryPinVerified: Boolean(doc.deliveryPinVerifiedAt),
      deliveryPinVerifiedAt: doc.deliveryPinVerifiedAt || null,
      securityDropApproved: Boolean(doc.securityDropApproved),
      deliveryItemPhoto,
      deliverySelfie,
      deliveryProofSubmittedAt: doc.deliveryProofSubmittedAt || null,
    },
    timestamps: {
      offeredAt: doc.offeredAt,
      acceptedAt: doc.acceptedAt,
      arrivedPickupAt: doc.arrivedPickupAt,
      pickedUpAt: doc.pickedUpAt,
      arrivedCustomerAt: doc.arrivedCustomerAt,
      completedAt: doc.completedAt,
      cancelledAt: doc.cancelledAt,
    },
    issueReports: doc.issueReports || [],
  };
}

async function requireOwnedTrip(riderId, orderId, allowedStatuses = null) {
  const doc = await DeliveryAssignment.findOne({ _id: orderId, riderId });
  if (!doc) {
    throw new AppError("NOT_FOUND", 404, "Delivery assignment not found");
  }
  if (Array.isArray(allowedStatuses) && !allowedStatuses.includes(doc.status)) {
    throw new AppError(
      "INVALID_TRIP_STATE",
      409,
      `Action is not allowed while trip status is '${doc.status}'`,
      { status: doc.status, allowedStatuses }
    );
  }
  return doc;
}

async function getActiveTrip(riderId) {
  const active = await DeliveryAssignment.findOne({
    riderId,
    status: { $in: ACTIVE_TRIP_STATUSES },
  })
    .sort({ acceptedAt: -1 })
    .lean();

  return active ? formatTripDetail(active) : null;
}

async function getOrderDetail(riderId, orderId) {
  const doc = await requireOwnedTrip(riderId, orderId);
  return formatTripDetail(doc.toObject ? doc.toObject() : doc);
}

async function getOrderHistory(riderId, { page = 1, limit = 20, status = "ALL" } = {}) {
  const filter = { riderId };
  if (status === "ACTIVE") {
    filter.status = { $in: ACTIVE_TRIP_STATUSES };
  } else if (status !== "ALL") {
    filter.status = status;
  }

  const skip = (page - 1) * limit;
  const [docs, total] = await Promise.all([
    DeliveryAssignment.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    DeliveryAssignment.countDocuments(filter),
  ]);

  return {
    items: docs.map((d) => ({
      assignmentId: String(d._id),
      orderCode: d.orderCode,
      vertical: d.vertical,
      status: d.status,
      merchantName: d.merchant?.name,
      customerName: d.customer?.name,
      estEarnings: d.estEarnings,
      basePay: d.basePay,
      peakBonus: d.peakBonus || 0,
      distanceKm: d.distanceKm,
      paymentMode: d.paymentMode,
      collectibleAmount: d.collectibleAmount || 0,
      completedAt: d.completedAt,
      createdAt: d.createdAt,
    })),
    page,
    limit,
    total,
  };
}

async function arriveAtPickup(riderId, orderId, { lat, lng } = {}) {
  const doc = await requireOwnedTrip(riderId, orderId, ["ROUTING_TO_STORE"]);
  const geofence = computeGeofence(lat, lng, doc.merchant);

  if (deliveryEnv.STRICT_GEOFENCE_CHECK && !geofence.verified) {
    throw new AppError(
      "OUTSIDE_GEOFENCE",
      409,
      "Move closer to the pickup location before marking arrival",
      { distanceMeters: geofence.distanceMeters, maxMeters: deliveryEnv.GEOFENCE_RADIUS_METERS }
    );
  }

  const now = new Date();
  const updated = await DeliveryAssignment.findOneAndUpdate(
    { _id: orderId, riderId, status: "ROUTING_TO_STORE" },
    {
      $set: {
        status: "AT_PICKUP",
        arrivedPickupAt: now,
        geofencePickupVerified: geofence.verified,
      },
    },
    { new: true }
  ).lean();

  if (!updated) {
    throw new AppError("INVALID_TRIP_STATE", 409, "Trip state changed concurrently");
  }

  eventBus.emitRiderEvent(riderId, "order:status_changed", {
    assignmentId: String(orderId),
    status: "AT_PICKUP",
  });

  return formatTripDetail(updated);
}

async function cancelTrip(riderId, orderId, { reasonCode, note }) {
  await requireOwnedTrip(riderId, orderId, ["ROUTING_TO_STORE", "AT_PICKUP"]);
  const now = new Date();

  const updated = await DeliveryAssignment.findOneAndUpdate(
    { _id: orderId, riderId, status: { $in: ["ROUTING_TO_STORE", "AT_PICKUP"] } },
    {
      $set: {
        status: "CANCELLED",
        cancelReason: reasonCode,
        cancelNote: note || null,
        cancelledAt: now,
      },
    },
    { new: true }
  ).lean();

  if (!updated) {
    throw new AppError("INVALID_TRIP_STATE", 409, "Cannot cancel trip in current state");
  }

  const runtime = await RiderRuntimeState.findOne({ riderId }).lean();
  await RiderRuntimeState.findOneAndUpdate(
    { riderId },
    { $set: { statusText: runtime?.isOnline ? "WAITING_FOR_OFFERS" : "OFFLINE" } }
  );

  await recordAudit({
    actorUserId: riderId,
    action: "TRIP_CANCELLED",
    entity: "delivery_assignments",
    entityId: orderId,
    meta: { reasonCode },
  });

  return {
    cancelled: true,
    assignmentId: String(orderId),
    orderCode: updated.orderCode,
    status: updated.status,
  };
}

async function updatePickupChecklist(riderId, orderId, { checkedItemIds, allowSubstitutions }) {
  const doc = await requireOwnedTrip(riderId, orderId, ["AT_PICKUP"]);
  const checkedSet = new Set(checkedItemIds || []);

  const updatedItems = (doc.items || []).map((item) => ({
    ...(item.toObject ? item.toObject() : item),
    checked: checkedSet.has(item.itemId),
  }));

  const setFields = { items: updatedItems };
  if (typeof allowSubstitutions === "boolean") {
    setFields.allowSubstitutions = allowSubstitutions;
  }

  const updated = await DeliveryAssignment.findByIdAndUpdate(
    orderId,
    { $set: setFields },
    { new: true }
  ).lean();

  return formatTripDetail(updated);
}

async function verifyPickupCode(riderId, orderId, { code }) {
  const doc = await requireOwnedTrip(riderId, orderId, ["AT_PICKUP"]);
  if (doc.pickupPinVerifiedAt) {
    return { verified: true, pickupPinVerifiedAt: doc.pickupPinVerifiedAt };
  }

  if ((doc.pickupPinAttempts || 0) >= 5) {
    throw new AppError("PIN_ATTEMPTS_EXCEEDED", 429, "Too many invalid pickup code attempts. Report an issue to support.");
  }

  if (!verifyPinMatch(code, doc.vendorPickupPinHash)) {
    await DeliveryAssignment.findByIdAndUpdate(orderId, { $inc: { pickupPinAttempts: 1 } });
    throw new AppError("INVALID_PICKUP_PIN", 422, "Invalid 4-digit vendor pickup code");
  }

  const now = new Date();
  await DeliveryAssignment.findByIdAndUpdate(orderId, { $set: { pickupPinVerifiedAt: now } });
  return { verified: true, pickupPinVerifiedAt: now };
}

async function confirmPickup(riderId, orderId, { pickupPhotoFileId, allowSubstitutions }) {
  const doc = await requireOwnedTrip(riderId, orderId, ["AT_PICKUP"]);

  if (!doc.pickupPinVerifiedAt) {
    throw new AppError("PICKUP_PIN_REQUIRED", 409, "Verify the 4-digit vendor pickup code before confirming pickup");
  }

  const allowSubs = typeof allowSubstitutions === "boolean" ? allowSubstitutions : Boolean(doc.allowSubstitutions);
  const uncheckedCount = (doc.items || []).filter((item) => !item.checked).length;
  if (uncheckedCount > 0 && !allowSubs) {
    throw new AppError(
      "ITEMS_VERIFICATION_INCOMPLETE",
      422,
      "Check off all pickup items before starting delivery"
    );
  }

  const photoDoc = await assertValidOwnedImageFile(
    pickupPhotoFileId,
    riderId,
    "PICKUP_ITEM_PHOTO",
    "Valid live-camera PICKUP_ITEM_PHOTO upload is required"
  );

  const now = new Date();
  const updated = await DeliveryAssignment.findOneAndUpdate(
    { _id: orderId, riderId, status: "AT_PICKUP" },
    {
      $set: {
        status: "ROUTING_TO_CUSTOMER",
        pickedUpAt: now,
        allowSubstitutions: allowSubs,
        pickupPhotoFileId: photoDoc._id,
        pickupPhotoMeta: {
          ...(photoDoc.metadata || {}),
          confirmedAt: now.toISOString(),
        },
      },
    },
    { new: true }
  ).lean();

  if (!updated) {
    throw new AppError("INVALID_TRIP_STATE", 409, "Trip state changed concurrently");
  }

  if (updated.sourceType === "USER_ORDER" && updated.sourceOrderId) {
    await UserOrder.findByIdAndUpdate(updated.sourceOrderId, {
      $set: {
        deliveryStatus: "OUT_FOR_DELIVERY",
        assignedRiderId: riderId,
        assignmentId: updated._id,
      },
    });
  }

  await recordAudit({
    actorUserId: riderId,
    action: "TRIP_PICKUP_CONFIRMED",
    entity: "delivery_assignments",
    entityId: orderId,
    meta: { orderCode: updated.orderCode },
  });

  eventBus.emitRiderEvent(riderId, "order:status_changed", {
    assignmentId: String(orderId),
    status: "ROUTING_TO_CUSTOMER",
  });

  return formatTripDetail(updated);
}

async function reportPickupIssue(riderId, orderId, { issueType, description }) {
  const doc = await requireOwnedTrip(riderId, orderId, ["ROUTING_TO_STORE", "AT_PICKUP"]);
  const entry = {
    phase: "PICKUP",
    issueType,
    description,
    reportedAt: new Date(),
  };

  await DeliveryAssignment.findByIdAndUpdate(orderId, {
    $push: { issueReports: entry },
  });

  await recordAudit({
    actorUserId: riderId,
    action: "PICKUP_ISSUE_REPORTED",
    entity: "delivery_assignments",
    entityId: orderId,
    meta: { issueType, orderCode: doc.orderCode },
  });

  return { reported: true, issue: entry };
}

async function getMaskedContact(riderId, orderId, { party }) {
  const doc = await requireOwnedTrip(riderId, orderId, ACTIVE_TRIP_STATUSES);
  const target = party === "MERCHANT" ? doc.merchant : doc.customer;

  return {
    party,
    name: target?.name || party,
    maskedPhone: target?.maskedPhone || "+91-XXXXXXXXXX",
    chatChannelId: `chat_${doc.orderCode}_${party.toLowerCase()}`,
  };
}

async function arriveAtCustomer(riderId, orderId, { lat, lng } = {}) {
  const doc = await requireOwnedTrip(riderId, orderId, ["ROUTING_TO_CUSTOMER"]);
  const geofence = computeGeofence(lat, lng, doc.customer);

  if (deliveryEnv.STRICT_GEOFENCE_CHECK && !geofence.verified) {
    throw new AppError(
      "OUTSIDE_GEOFENCE",
      409,
      "Move closer to the customer drop location before marking arrival",
      { distanceMeters: geofence.distanceMeters, maxMeters: deliveryEnv.GEOFENCE_RADIUS_METERS }
    );
  }

  const setFields = {
    status: "AT_CUSTOMER",
    arrivedCustomerAt: new Date(),
    geofenceDeliveryVerified: geofence.verified,
  };

  if (doc.paymentMode === "PAY_ON_DELIVERY" && doc.podStatus !== "PAID" && !doc.podQrPayload) {
    const qrResult = await podPaymentProvider.createDynamicQr({
      orderCode: doc.orderCode,
      amountInr: doc.collectibleAmount,
    });
    setFields.podStatus = "PENDING";
    setFields.podQrPayload = qrResult.qrPayload;
    setFields.podProviderRef = qrResult.providerRef;
  }

  const updated = await DeliveryAssignment.findOneAndUpdate(
    { _id: orderId, riderId, status: "ROUTING_TO_CUSTOMER" },
    { $set: setFields },
    { new: true }
  ).lean();

  if (!updated) {
    throw new AppError("INVALID_TRIP_STATE", 409, "Trip state changed concurrently");
  }

  eventBus.emitRiderEvent(riderId, "order:status_changed", {
    assignmentId: String(orderId),
    status: "AT_CUSTOMER",
  });

  return formatTripDetail(updated);
}

async function generatePodQr(riderId, orderId) {
  const doc = await requireOwnedTrip(riderId, orderId, ["ROUTING_TO_CUSTOMER", "AT_CUSTOMER"]);
  if (doc.paymentMode !== "PAY_ON_DELIVERY") {
    throw new AppError("INVALID_STATE", 400, "Order is prepaid and does not require Pay-on-Delivery collection");
  }

  if (doc.podQrPayload && doc.podProviderRef) {
    return {
      orderCode: doc.orderCode,
      collectibleAmount: doc.collectibleAmount,
      podStatus: doc.podStatus,
      podQrPayload: doc.podQrPayload,
      podProviderRef: doc.podProviderRef,
    };
  }

  const qrResult = await podPaymentProvider.createDynamicQr({
    orderCode: doc.orderCode,
    amountInr: doc.collectibleAmount,
  });

  await DeliveryAssignment.findByIdAndUpdate(orderId, {
    $set: {
      podStatus: doc.podStatus === "PAID" ? "PAID" : "PENDING",
      podQrPayload: qrResult.qrPayload,
      podProviderRef: qrResult.providerRef,
    },
  });

  return {
    orderCode: doc.orderCode,
    collectibleAmount: doc.collectibleAmount,
    podStatus: doc.podStatus === "PAID" ? "PAID" : "PENDING",
    podQrPayload: qrResult.qrPayload,
    podProviderRef: qrResult.providerRef,
  };
}

async function getPodPaymentStatus(riderId, orderId) {
  const doc = await requireOwnedTrip(riderId, orderId, ["AT_CUSTOMER", "COMPLETED"]);
  return {
    orderCode: doc.orderCode,
    paymentMode: doc.paymentMode,
    collectibleAmount: doc.collectibleAmount || 0,
    podStatus: doc.podStatus || "NOT_REQUIRED",
    podQrPayload: doc.podQrPayload || null,
    podProviderRef: doc.podProviderRef || null,
    podPaidAt: doc.podPaidAt || null,
  };
}

async function handlePodPaymentWebhook({ rawBody, signature, payload }) {
  if (!podPaymentProvider.verifyWebhookSignature(rawBody, signature)) {
    throw new AppError("INVALID_WEBHOOK_SIGNATURE", 401, "Webhook HMAC signature verification failed");
  }

  const { providerRef, status = "PAID" } = payload || {};
  if (!providerRef) {
    throw new AppError("VALIDATION_ERROR", 422, "providerRef is required");
  }

  const assignment = await DeliveryAssignment.findOne({ podProviderRef: providerRef });
  if (!assignment) {
    throw new AppError("NOT_FOUND", 404, "Pay-on-Delivery reference not found");
  }

  if (status === "PAID" && assignment.podStatus !== "PAID") {
    assignment.podStatus = "PAID";
    assignment.podPaidAt = new Date();
    await assignment.save();

    if (assignment.riderId) {
      eventBus.emitRiderEvent(assignment.riderId, "pod:payment_updated", {
        assignmentId: String(assignment._id),
        orderCode: assignment.orderCode,
        podStatus: "PAID",
        collectibleAmount: assignment.collectibleAmount,
        podPaidAt: assignment.podPaidAt,
      });
    }
  }

  return {
    acknowledged: true,
    orderCode: assignment.orderCode,
    podStatus: assignment.podStatus,
  };
}

async function verifyDeliveryPin(riderId, orderId, { pin, useSecurityDrop = false }) {
  const doc = await requireOwnedTrip(riderId, orderId, ["AT_CUSTOMER"]);
  const now = new Date();

  if (doc.paymentMode === "PAY_ON_DELIVERY" && doc.podStatus !== "PAID") {
    throw new AppError(
      "POD_PAYMENT_PENDING",
      409,
      `Collect ₹${doc.collectibleAmount} via Pay-on-Delivery UPI QR before handover confirmation`
    );
  }

  if (!doc.deliveryPinVerifiedAt) {
    if (useSecurityDrop) {
      if (!doc.customer?.allowSecurityDrop) {
        throw new AppError(
          "SECURITY_DROP_NOT_ALLOWED",
          409,
          "Customer has not authorized leaving this order with security"
        );
      }
      await DeliveryAssignment.findByIdAndUpdate(orderId, {
        $set: { securityDropApproved: true, deliveryPinVerifiedAt: now },
      });
    } else {
      if ((doc.deliveryPinAttempts || 0) >= 5) {
        throw new AppError("PIN_ATTEMPTS_EXCEEDED", 429, "Too many invalid customer PIN attempts");
      }
      if (!verifyPinMatch(pin, doc.customerDeliveryPinHash)) {
        await DeliveryAssignment.findByIdAndUpdate(orderId, { $inc: { deliveryPinAttempts: 1 } });
        throw new AppError("INVALID_DELIVERY_PIN", 422, "Invalid 4-digit customer delivery PIN");
      }
      await DeliveryAssignment.findByIdAndUpdate(orderId, {
        $set: { deliveryPinVerifiedAt: now },
      });
    }
  }

  return {
    deliveryPinVerified: true,
    securityDropApproved: Boolean(doc.securityDropApproved || useSecurityDrop),
    podPaymentCleared: true,
  };
}

async function applyCompletionSettlement({ session, completedDoc, runtime, now }) {
  await syncDailyStats(runtime, now, session);
  const todayStr = getIstDateString(now);

  const basePay = Number(completedDoc.basePay || 0);
  const peakBonus = Number(completedDoc.peakBonus || 0);
  const tripTotal = basePay + peakBonus;
  const rewardPointsEarned = Number(completedDoc.rewardPoints || 10);
  const ecoPointsEarned = Number(completedDoc.ecoPoints || 25);

  runtime.tripsToday = (runtime.tripsToday || 0) + 1;
  runtime.todayEarnings = (runtime.todayEarnings || 0) + tripTotal;
  runtime.todayRidesForTarget = (runtime.todayRidesForTarget || 0) + 1;
  runtime.todayPoints = (runtime.todayPoints || 0) + rewardPointsEarned;

  runtime.totalTripsCompleted = (runtime.totalTripsCompleted || 0) + 1;
  runtime.carbonTrips = (runtime.carbonTrips || 0) + 1;
  runtime.rewardPoints = (runtime.rewardPoints || 0) + rewardPointsEarned;
  runtime.ecoPoints = (runtime.ecoPoints || 0) + ecoPointsEarned;

  runtime.walletBalance = Number(runtime.walletBalance || 0) + tripTotal;

  const transactionsToCreate = [
    {
      riderId: runtime.riderId,
      assignmentId: completedDoc._id,
      type: "DELIVERY_EARNING",
      title: `Delivery Completed (${completedDoc.orderCode})`,
      description: `${completedDoc.merchant?.name || "Merchant"} -> ${completedDoc.customer?.name || "Customer"}`,
      amount: basePay,
      balanceAfter: runtime.walletBalance - peakBonus,
      pointsDelta: rewardPointsEarned,
    },
  ];

  if (peakBonus > 0) {
    transactionsToCreate.push({
      riderId: runtime.riderId,
      assignmentId: completedDoc._id,
      type: "PEAK_BONUS",
      title: `Peak Hour Bonus (${completedDoc.orderCode})`,
      description: "Peak window delivery incentive",
      amount: peakBonus,
      balanceAfter: runtime.walletBalance,
      pointsDelta: 0,
    });
  }

  let dailyBonusAwarded = 0;
  const reachedDailyTarget =
    runtime.todayEarnings >= deliveryEnv.DAILY_TARGET_INR ||
    runtime.todayRidesForTarget >= deliveryEnv.DAILY_TARGET_RIDES;

  if (runtime.dailyBonusClaimedDate !== todayStr && reachedDailyTarget) {
    dailyBonusAwarded = deliveryEnv.DAILY_TARGET_BONUS_INR;
    runtime.walletBalance += dailyBonusAwarded;
    runtime.dailyBonusClaimedDate = todayStr;
    transactionsToCreate.push({
      riderId: runtime.riderId,
      assignmentId: completedDoc._id,
      type: "DAILY_TARGET_BONUS",
      title: "Daily Target Bonus Unlocked",
      description: `Completed daily goal on ${todayStr}`,
      amount: dailyBonusAwarded,
      balanceAfter: runtime.walletBalance,
    });
  }

  let welcomeBonusAwarded = 0;
  if (!runtime.welcomeBonusCreditedAt && runtime.totalTripsCompleted >= deliveryEnv.WELCOME_BONUS_TRIPS) {
    welcomeBonusAwarded = deliveryEnv.WELCOME_BONUS_INR;
    runtime.walletBalance += welcomeBonusAwarded;
    runtime.welcomeBonusCreditedAt = now;
    transactionsToCreate.push({
      riderId: runtime.riderId,
      assignmentId: completedDoc._id,
      type: "WELCOME_BONUS",
      title: "GoMetkart Welcome Bonus",
      description: `Completed first ${deliveryEnv.WELCOME_BONUS_TRIPS} deliveries`,
      amount: welcomeBonusAwarded,
      balanceAfter: runtime.walletBalance,
    });
  }

  const prevTier = runtime.prestigeTier || "STARTER";
  const nextTier = resolvePrestigeTier(runtime.totalTripsCompleted);
  runtime.prestigeTier = nextTier;
  runtime.statusText = runtime.isOnline ? "WAITING_FOR_OFFERS" : "OFFLINE";

  await runtime.save({ session });
  await RiderTransaction.create(transactionsToCreate, { session });

  await createRiderNotification(
    {
      riderId: runtime.riderId,
      title: `Earned ₹${tripTotal} on ${completedDoc.orderCode}`,
      body: `Delivery ₹${basePay}${peakBonus > 0 ? ` + Peak bonus ₹${peakBonus}` : ""} credited to settlement wallet.`,
      category: "ORDER",
      meta: { orderCode: completedDoc.orderCode, amount: tripTotal },
    },
    session
  );

  if (dailyBonusAwarded > 0) {
    await createRiderNotification(
      {
        riderId: runtime.riderId,
        title: `Daily Target Bonus +₹${dailyBonusAwarded} Unlocked!`,
        body: "Credited directly to your GoMetkart settlement wallet.",
        category: "INCENTIVE",
      },
      session
    );
  }

  if (welcomeBonusAwarded > 0) {
    await createRiderNotification(
      {
        riderId: runtime.riderId,
        title: `Welcome Bonus +₹${welcomeBonusAwarded} Credited!`,
        body: `First ${deliveryEnv.WELCOME_BONUS_TRIPS} deliveries milestone completed.`,
        category: "INCENTIVE",
      },
      session
    );
  }

  if (prevTier !== "PLATINUM" && nextTier === "PLATINUM") {
    await createRiderNotification(
      {
        riderId: runtime.riderId,
        title: "Platinum Tier Unlocked!",
        body: `You completed ${deliveryEnv.PLATINUM_TARGET_TRIPS} deliveries and unlocked Platinum Elite benefits.`,
        category: "INCENTIVE",
      },
      session
    );
  }

  return {
    tripTotal,
    basePay,
    peakBonus,
    dailyBonusAwarded,
    welcomeBonusAwarded,
    rewardPointsEarned,
    walletBalance: runtime.walletBalance,
    todayEarnings: runtime.todayEarnings,
    dailyTargetInr: deliveryEnv.DAILY_TARGET_INR,
    remainingForDailyTargetInr: Math.max(0, deliveryEnv.DAILY_TARGET_INR - runtime.todayEarnings),
    prestigeTier: nextTier,
    totalTripsCompleted: runtime.totalTripsCompleted,
  };
}

async function submitDeliveryProof(riderId, orderId, { itemPhotoFileId, selfiePhotoFileId, lat, lng }) {
  const existing = await requireOwnedTrip(riderId, orderId, ["AT_CUSTOMER"]);

  if (!existing.deliveryPinVerifiedAt) {
    throw new AppError(
      "DELIVERY_PIN_REQUIRED",
      409,
      "Customer delivery PIN verification is required before submitting proof"
    );
  }

  if (existing.paymentMode === "PAY_ON_DELIVERY" && existing.podStatus !== "PAID") {
    throw new AppError(
      "POD_PAYMENT_PENDING",
      409,
      `Pay-on-Delivery ₹${existing.collectibleAmount} must be received before submitting delivery proof`
    );
  }

  if (String(itemPhotoFileId) === String(selfiePhotoFileId)) {
    throw new AppError(
      "DELIVERY_PROOF_INVALID",
      422,
      "Item photo and rider selfie with item must be two distinct live photos"
    );
  }

  const [itemPhoto, selfiePhoto] = await Promise.all([
    assertValidOwnedImageFile(
      itemPhotoFileId,
      riderId,
      "DELIVERY_ITEM_PHOTO",
      "Valid live-camera DELIVERY_ITEM_PHOTO upload is required"
    ),
    assertValidOwnedImageFile(
      selfiePhotoFileId,
      riderId,
      "DELIVERY_SELFIE_PROOF",
      "Valid live-camera DELIVERY_SELFIE_PROOF selfie upload is required"
    ),
  ]);

  const now = new Date();
  let settlementSummary = null;
  let completedDoc = null;

  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      completedDoc = await DeliveryAssignment.findOneAndUpdate(
        { _id: orderId, riderId, status: "AT_CUSTOMER" },
        {
          $set: {
            status: "COMPLETED",
            completedAt: now,
            deliveryProofSubmittedAt: now,
            deliveryItemPhotoFileId: itemPhoto._id,
            deliverySelfieFileId: selfiePhoto._id,
            deliveryProofMeta: {
              lat: Number.isFinite(lat) ? lat : null,
              lng: Number.isFinite(lng) ? lng : null,
              submittedAt: now.toISOString(),
            },
          },
        },
        { new: true, session }
      ).lean();

      if (!completedDoc) {
        throw new AppError("INVALID_TRIP_STATE", 409, "Order has already been completed or state changed");
      }

      const runtime = await ensureRuntimeState(riderId, { session });
      settlementSummary = await applyCompletionSettlement({
        session,
        completedDoc,
        runtime,
        now,
      });

      if (completedDoc.sourceType === "USER_ORDER" && completedDoc.sourceOrderId) {
        await UserOrder.findByIdAndUpdate(
          completedDoc.sourceOrderId,
          { $set: { deliveryStatus: "COMPLETED", status: "confirmed" } },
          { session }
        );
      }
    });
  } finally {
    await session.endSession();
  }

  await recordAudit({
    actorUserId: riderId,
    action: "TRIP_COMPLETED",
    entity: "delivery_assignments",
    entityId: orderId,
    meta: { orderCode: completedDoc.orderCode, earned: settlementSummary.tripTotal },
  });

  eventBus.emitRiderEvent(riderId, "order:completed", {
    assignmentId: String(orderId),
    orderCode: completedDoc.orderCode,
    ...settlementSummary,
  });

  return {
    completed: true,
    assignmentId: String(orderId),
    orderCode: completedDoc.orderCode,
    earnings: settlementSummary,
  };
}

async function reportDeliveryIssue(riderId, orderId, { issueType, description, markFailed = false }) {
  const doc = await requireOwnedTrip(riderId, orderId, ["ROUTING_TO_CUSTOMER", "AT_CUSTOMER"]);
  const now = new Date();
  const entry = {
    phase: "DELIVERY",
    issueType,
    description,
    reportedAt: now,
  };

  const updateOps = { $push: { issueReports: entry } };
  if (markFailed) {
    updateOps.$set = { status: "FAILED_DELIVERY" };
  }

  await DeliveryAssignment.findByIdAndUpdate(orderId, updateOps);

  if (markFailed) {
    const runtime = await RiderRuntimeState.findOne({ riderId }).lean();
    await RiderRuntimeState.findOneAndUpdate(
      { riderId },
      { $set: { statusText: runtime?.isOnline ? "WAITING_FOR_OFFERS" : "OFFLINE" } }
    );
  }

  await recordAudit({
    actorUserId: riderId,
    action: markFailed ? "DELIVERY_FAILED" : "DELIVERY_ISSUE_REPORTED",
    entity: "delivery_assignments",
    entityId: orderId,
    meta: { issueType, orderCode: doc.orderCode },
  });

  return { reported: true, markFailed, issue: entry };
}

async function rateCustomer(riderId, orderId, { stars, tags = [], note, goOnline = true }) {
  const doc = await requireOwnedTrip(riderId, orderId, ["COMPLETED"]);

  const existingRating = await CustomerRating.findOne({ assignmentId: orderId }).lean();
  if (existingRating) {
    throw new AppError("ALREADY_RATED", 409, "Customer rating has already been submitted for this order");
  }

  const rating = await CustomerRating.create({
    assignmentId: orderId,
    riderId,
    customerUserId: doc.customer?.userId || null,
    stars,
    tags,
    note: note || null,
  });

  let runtime = await RiderRuntimeState.findOne({ riderId });
  if (goOnline && runtime) {
    const now = new Date();
    if (!runtime.isOnline) {
      runtime.isOnline = true;
      runtime.onlineSessionStartedAt = now;
    }
    runtime.statusText = "WAITING_FOR_OFFERS";
    await runtime.save();
  }

  return {
    rated: true,
    ratingId: String(rating._id),
    stars: rating.stars,
    tags: rating.tags,
    isOnline: Boolean(runtime?.isOnline),
    statusText: runtime?.statusText || "OFFLINE",
  };
}

module.exports = {
  hashPin,
  formatTripDetail,
  getActiveTrip,
  getOrderDetail,
  getOrderHistory,
  arriveAtPickup,
  cancelTrip,
  updatePickupChecklist,
  verifyPickupCode,
  confirmPickup,
  reportPickupIssue,
  getMaskedContact,
  arriveAtCustomer,
  generatePodQr,
  getPodPaymentStatus,
  handlePodPaymentWebhook,
  verifyDeliveryPin,
  submitDeliveryProof,
  reportDeliveryIssue,
  rateCustomer,
};
