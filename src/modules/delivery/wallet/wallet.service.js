const crypto = require("crypto");
const mongoose = require("mongoose");
const {
  BankAccount,
  RiderRuntimeState,
  RiderTransaction,
  PayoutRequest,
} = require("../models");
const AppError = require("../lib/AppError");
const { recordAudit } = require("../lib/audit");
const { payoutProvider } = require("../adapters");
const { deliveryEnv } = require("../config/env");
const eventBus = require("../lib/eventBus");
const { ensureRuntimeState, createRiderNotification } = require("../lib/runtime");

async function listTransactions(riderId, profile, { page = 1, limit = 20, type = "ALL" } = {}) {
  const runtime = await ensureRuntimeState(riderId, { referenceNumber: profile.referenceNumber });
  const filter = { riderId };
  if (type && type !== "ALL") {
    filter.type = type;
  }

  const skip = (page - 1) * limit;
  const [items, total] = await Promise.all([
    RiderTransaction.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    RiderTransaction.countDocuments(filter),
  ]);

  return {
    summary: {
      walletBalanceInr: Number(runtime.walletBalance || 0),
      todayEarningsInr: Number(runtime.todayEarnings || 0),
      totalTripsCompleted: runtime.totalTripsCompleted || 0,
    },
    items: items.map((t) => ({
      id: String(t._id),
      type: t.type,
      title: t.title,
      description: t.description,
      amount: t.amount,
      balanceAfter: t.balanceAfter,
      pointsDelta: t.pointsDelta || 0,
      assignmentId: t.assignmentId ? String(t.assignmentId) : null,
      payoutRequestId: t.payoutRequestId ? String(t.payoutRequestId) : null,
      createdAt: t.createdAt,
    })),
    page,
    limit,
    total,
  };
}

async function requestInstantPayout(riderId, profile, { amount, method = "BANK" } = {}) {
  const bank = await BankAccount.findOne({ riderId }).lean();
  if (!bank) {
    throw new AppError("BANK_ACCOUNT_REQUIRED", 409, "No verified bank account linked for instant payout");
  }

  if (method === "UPI" && (!bank.upiId || !bank.upiVerifiedAt)) {
    throw new AppError("UPI_NOT_VERIFIED", 422, "A verified UPI ID is required for UPI payouts");
  }

  const runtimeBefore = await ensureRuntimeState(riderId, { referenceNumber: profile.referenceNumber });
  const requestedAmount = amount !== undefined ? Number(Number(amount).toFixed(2)) : Number(runtimeBefore.walletBalance || 0);

  if (!Number.isFinite(requestedAmount) || requestedAmount < deliveryEnv.MIN_PAYOUT_INR) {
    throw new AppError(
      "VALIDATION_ERROR",
      422,
      `Minimum instant payout amount is ₹${deliveryEnv.MIN_PAYOUT_INR}`
    );
  }

  const shortBankLabel = bank.bankName.includes("State Bank") ? "SBI" : bank.bankName.split(" ")[0];
  const destinationMasked =
    method === "UPI"
      ? bank.upiId
      : `${shortBankLabel} ${bank.accountType === "CURRENT" ? "Current" : "Savings"} Acc ****${bank.accountLast4}`;
  const referenceId = `GM-TXN-${Date.now().toString().slice(-6)}${crypto.randomBytes(2).toString("hex").toUpperCase()}`;

  let createdPayout = null;
  let newBalance = 0;

  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const debited = await RiderRuntimeState.findOneAndUpdate(
        {
          riderId,
          walletBalance: { $gte: requestedAmount },
        },
        {
          $inc: { walletBalance: -requestedAmount },
        },
        { new: true, session }
      );

      if (!debited) {
        throw new AppError(
          "INSUFFICIENT_BALANCE",
          422,
          "Insufficient settlement wallet balance for requested payout"
        );
      }

      newBalance = Number(debited.walletBalance || 0);

      const providerResult = await payoutProvider.disburseInstant({
        referenceId,
        amountInr: requestedAmount,
        method,
        ifsc: bank.ifsc,
        accountLast4: bank.accountLast4,
        upiId: bank.upiId,
      });

      const [payoutDoc] = await PayoutRequest.create(
        [
          {
            riderId,
            referenceId,
            amount: requestedAmount,
            feeAmount: 0,
            method,
            destinationMasked,
            bankAccountId: bank._id,
            status: providerResult.status || "SUCCESS",
            providerRef: providerResult.providerRef,
            utrNumber: providerResult.utrNumber,
            settledAt: providerResult.settledAt || new Date(),
          },
        ],
        { session }
      );

      createdPayout = payoutDoc;

      await RiderTransaction.create(
        [
          {
            riderId,
            payoutRequestId: payoutDoc._id,
            type: "PAYOUT",
            title: "Instant Cashout — Wages Dispatched",
            description: `${destinationMasked} (${referenceId})`,
            amount: -requestedAmount,
            balanceAfter: newBalance,
          },
        ],
        { session }
      );

      await createRiderNotification(
        {
          riderId,
          title: `₹${requestedAmount.toFixed(2)} Wages Dispatched`,
          body: `Instant payout cleared to ${destinationMasked}. Ref: ${referenceId}`,
          category: "WALLET",
          meta: { referenceId, payoutId: String(payoutDoc._id) },
        },
        session
      );
    });
  } finally {
    await session.endSession();
  }

  await recordAudit({
    actorUserId: riderId,
    action: "INSTANT_PAYOUT_DISPATCHED",
    entity: "payout_requests",
    entityId: createdPayout._id,
    meta: { referenceId, amount: requestedAmount, method },
  });

  const responsePayload = {
    payoutId: String(createdPayout._id),
    referenceId: createdPayout.referenceId,
    status: createdPayout.status,
    title: "Wages Dispatched",
    transferDestination: destinationMasked,
    transferredAmountInr: createdPayout.amount,
    feeAmountInr: 0,
    method: createdPayout.method,
    utrNumber: createdPayout.utrNumber,
    newBalanceInr: newBalance,
    settledAt: createdPayout.settledAt,
  };

  eventBus.emitRiderEvent(riderId, "wallet:payout_dispatched", responsePayload);
  return responsePayload;
}

async function listPayouts(riderId, { page = 1, limit = 20 } = {}) {
  const skip = (page - 1) * limit;
  const [items, total] = await Promise.all([
    PayoutRequest.find({ riderId }).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    PayoutRequest.countDocuments({ riderId }),
  ]);

  return {
    items: items.map((p) => ({
      payoutId: String(p._id),
      referenceId: p.referenceId,
      amountInr: p.amount,
      feeAmountInr: p.feeAmount || 0,
      method: p.method,
      transferDestination: p.destinationMasked,
      status: p.status,
      utrNumber: p.utrNumber,
      settledAt: p.settledAt,
      createdAt: p.createdAt,
    })),
    page,
    limit,
    total,
  };
}

async function getPayoutReceipt(riderId, payoutId) {
  const payout = await PayoutRequest.findOne({ _id: payoutId, riderId }).lean();
  if (!payout) {
    throw new AppError("NOT_FOUND", 404, "Payout record not found");
  }

  return {
    payoutId: String(payout._id),
    referenceId: payout.referenceId,
    status: payout.status,
    transferDestination: payout.destinationMasked,
    transferredAmountInr: payout.amount,
    feeAmountInr: payout.feeAmount || 0,
    method: payout.method,
    utrNumber: payout.utrNumber,
    settledAt: payout.settledAt,
    createdAt: payout.createdAt,
    receiptText: [
      "GOMETKART RIDER — WAGES DISPATCHED RECEIPT",
      `Reference ID: ${payout.referenceId}`,
      `Status: ${payout.status}`,
      `Transfer Destination: ${payout.destinationMasked}`,
      `Transferred Amount: INR ${Number(payout.amount).toFixed(2)}`,
      `Processing Charges: INR ${Number(payout.feeAmount || 0).toFixed(2)}`,
      `UTR: ${payout.utrNumber || "N/A"}`,
      `Settled At: ${new Date(payout.settledAt || payout.createdAt).toISOString()}`,
    ].join("\n"),
  };
}

module.exports = {
  listTransactions,
  requestInstantPayout,
  listPayouts,
  getPayoutReceipt,
};
