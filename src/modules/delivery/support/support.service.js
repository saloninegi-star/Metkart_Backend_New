const crypto = require("crypto");
const { DeliveryAssignment, RiderSupportTicket } = require("../models");
const AppError = require("../lib/AppError");
const { recordAudit } = require("../lib/audit");

const SUPPORT_TOPICS = [
  {
    category: "ORDER_ISSUE",
    title: "Pickup, Handover PIN & Delivery Issues",
    helplinePhone: "+91-1800-102-6385",
  },
  {
    category: "PAYOUT_WALLET",
    title: "Instant Payout, UPI & Bank Settlements",
    helplinePhone: "+91-1800-102-6385",
  },
  {
    category: "INCENTIVE_BONUS",
    title: "Daily Targets, Peak Hours & Platinum Tiers",
    helplinePhone: "+91-1800-102-6385",
  },
  {
    category: "SAFETY_EMERGENCY",
    title: "24x7 Rider Safety & Accident SOS Helpline",
    helplinePhone: "+91-1800-102-9911",
  },
];

function getTopics() {
  return {
    topics: SUPPORT_TOPICS,
    supportHours: "24x7 Live Rider Support",
  };
}

async function createTicket(riderId, { assignmentId, category, subject, description }) {
  if (assignmentId) {
    const owned = await DeliveryAssignment.findOne({ _id: assignmentId, riderId }).lean();
    if (!owned) {
      throw new AppError("NOT_FOUND", 404, "Referenced delivery assignment not found");
    }
  }

  const ticketCode = `GM-SUP-${Date.now().toString().slice(-6)}${crypto.randomBytes(2).toString("hex").toUpperCase()}`;
  const ticket = await RiderSupportTicket.create({
    riderId,
    ticketCode,
    assignmentId: assignmentId || null,
    category,
    subject,
    description,
    status: "OPEN",
  });

  await recordAudit({
    actorUserId: riderId,
    action: "SUPPORT_TICKET_CREATED",
    entity: "rider_support_tickets",
    entityId: ticket._id,
    meta: { category, ticketCode },
  });

  return {
    ticketId: String(ticket._id),
    ticketCode: ticket.ticketCode,
    category: ticket.category,
    subject: ticket.subject,
    status: ticket.status,
    createdAt: ticket.createdAt,
  };
}

module.exports = {
  getTopics,
  createTicket,
};
