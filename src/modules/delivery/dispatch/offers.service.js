const {
  RiderRuntimeState,
  DeliveryAssignment,
} = require("../models");
const AppError = require("../lib/AppError");
const { recordAudit } = require("../lib/audit");
const eventBus = require("../lib/eventBus");
const { ensureRuntimeState } = require("../lib/runtime");

const ACTIVE_TRIP_STATUSES = [
  "ROUTING_TO_STORE",
  "AT_PICKUP",
  "ROUTING_TO_CUSTOMER",
  "AT_CUSTOMER",
];

function formatOfferSummary(doc, now = new Date()) {
  const expiresAtMs = doc.expiresAt ? new Date(doc.expiresAt).getTime() : 0;
  const expiresInSeconds = Math.max(0, Math.ceil((expiresAtMs - now.getTime()) / 1000));

  return {
    assignmentId: String(doc._id),
    orderCode: doc.orderCode,
    vertical: doc.vertical,
    stopCount: doc.stopCount || 1,
    weightKg: doc.weightKg ?? null,
    basePay: doc.basePay,
    peakBonus: doc.peakBonus || 0,
    estPayout: doc.estEarnings,
    distanceKm: doc.distanceKm,
    estMinutes: doc.estMinutes,
    ecoPoints: doc.ecoPoints || 0,
    rewardPoints: doc.rewardPoints || 0,
    photoProofRequired: doc.photoProofRequired !== false,
    paymentMode: doc.paymentMode || "PREPAID",
    collectibleAmount: doc.collectibleAmount || 0,
    expiresAt: doc.expiresAt,
    expiresInSeconds,
    merchant: {
      name: doc.merchant?.name,
      address: doc.merchant?.address,
      lat: doc.merchant?.lat ?? null,
      lng: doc.merchant?.lng ?? null,
    },
    customer: {
      name: doc.customer?.name,
      address: doc.customer?.address,
      lat: doc.customer?.lat ?? null,
      lng: doc.customer?.lng ?? null,
    },
  };
}

async function listOffers(riderId, profile, { category = "ALL", limit = 20 } = {}) {
  const now = new Date();
  const runtime = await ensureRuntimeState(riderId, { referenceNumber: profile.referenceNumber });

  // Lazily expire stale offers so the queue remains fresh even without background workers
  await DeliveryAssignment.updateMany(
    { status: "OFFERED", expiresAt: { $lte: now } },
    { $set: { status: "EXPIRED" } }
  );

  if (!runtime.isOnline) {
    return {
      isOnline: false,
      category,
      offers: [],
    };
  }

  const filter = {
    status: "OFFERED",
    expiresAt: { $gt: now },
    rejectedByRiderIds: { $ne: riderId },
    $or: [{ riderId: null }, { riderId }],
  };
  if (category && category !== "ALL") {
    filter.vertical = category;
  }

  const docs = await DeliveryAssignment.find(filter)
    .sort({ offeredAt: -1 })
    .limit(limit)
    .lean();

  return {
    isOnline: true,
    category,
    offers: docs.map((doc) => formatOfferSummary(doc, now)),
  };
}

async function acceptOffer(riderId, profile, orderId) {
  const now = new Date();
  const runtime = await ensureRuntimeState(riderId, { referenceNumber: profile.referenceNumber });

  if (!runtime.isOnline) {
    throw new AppError("RIDER_OFFLINE", 409, "You must go online before accepting a trip offer");
  }

  const activeTrip = await DeliveryAssignment.findOne({
    riderId,
    status: { $in: ACTIVE_TRIP_STATUSES },
  }).lean();
  if (activeTrip) {
    throw new AppError(
      "ACTIVE_TRIP_EXISTS",
      409,
      "Cannot accept another offer while an active delivery is in progress",
      { activeAssignmentId: String(activeTrip._id), orderCode: activeTrip.orderCode }
    );
  }

  const claimed = await DeliveryAssignment.findOneAndUpdate(
    {
      _id: orderId,
      status: "OFFERED",
      expiresAt: { $gt: now },
      rejectedByRiderIds: { $ne: riderId },
      $or: [{ riderId: null }, { riderId }],
    },
    {
      $set: {
        riderId,
        status: "ROUTING_TO_STORE",
        acceptedAt: now,
      },
    },
    { new: true }
  ).lean();

  if (!claimed) {
    const existing = await DeliveryAssignment.findById(orderId).lean();
    if (!existing) {
      throw new AppError("NOT_FOUND", 404, "Trip offer not found");
    }
    throw new AppError(
      "OFFER_EXPIRED",
      409,
      "This offer has expired or has already been claimed by another rider"
    );
  }

  await RiderRuntimeState.findOneAndUpdate(
    { riderId },
    {
      $inc: { offeredCount: 1, acceptedCount: 1 },
      $set: { statusText: "ON_TRIP" },
    }
  );

  await recordAudit({
    actorUserId: riderId,
    action: "OFFER_ACCEPTED",
    entity: "delivery_assignments",
    entityId: claimed._id,
    meta: { orderCode: claimed.orderCode },
  });

  eventBus.emitRiderEvent(riderId, "offer:accepted", {
    assignmentId: String(claimed._id),
    orderCode: claimed.orderCode,
    status: claimed.status,
  });

  return claimed;
}

async function rejectOffer(riderId, orderId) {
  const existing = await DeliveryAssignment.findById(orderId);
  if (!existing) {
    throw new AppError("NOT_FOUND", 404, "Trip offer not found");
  }
  if (existing.status !== "OFFERED") {
    throw new AppError("INVALID_STATE", 409, `Offer is already in state '${existing.status}'`);
  }

  const updateOps = {
    $addToSet: { rejectedByRiderIds: riderId },
  };
  if (existing.riderId && String(existing.riderId) === String(riderId)) {
    updateOps.$set = { status: "PASSED" };
  }

  await DeliveryAssignment.findByIdAndUpdate(orderId, updateOps);
  await RiderRuntimeState.findOneAndUpdate({ riderId }, { $inc: { offeredCount: 1 } });

  await recordAudit({
    actorUserId: riderId,
    action: "OFFER_PASSED",
    entity: "delivery_assignments",
    entityId: orderId,
    meta: { orderCode: existing.orderCode },
  });

  return {
    passed: true,
    assignmentId: String(orderId),
    orderCode: existing.orderCode,
  };
}

module.exports = {
  formatOfferSummary,
  listOffers,
  acceptOffer,
  rejectOffer,
};
