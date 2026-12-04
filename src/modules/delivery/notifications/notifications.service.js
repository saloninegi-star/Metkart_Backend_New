const { RiderNotification } = require("../models");
const AppError = require("../lib/AppError");

async function listNotifications(riderId, { page = 1, limit = 20, unreadOnly = false } = {}) {
  const filter = { riderId };
  if (unreadOnly) {
    filter.readAt = null;
  }

  const skip = (page - 1) * limit;

  const [items, total, unreadCount] = await Promise.all([
    RiderNotification.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    RiderNotification.countDocuments(filter),
    RiderNotification.countDocuments({ riderId, readAt: null }),
  ]);

  return {
    items: items.map((n) => ({
      id: String(n._id),
      title: n.title,
      body: n.body,
      category: n.category,
      actionRoute: n.actionRoute,
      read: Boolean(n.readAt),
      readAt: n.readAt,
      createdAt: n.createdAt,
      meta: n.meta || {},
    })),
    unreadCount,
    page,
    limit,
    total,
  };
}

async function markNotificationRead(riderId, notificationId) {
  const updated = await RiderNotification.findOneAndUpdate(
    { _id: notificationId, riderId },
    { $set: { readAt: new Date() } },
    { new: true }
  ).lean();

  if (!updated) {
    throw new AppError("NOT_FOUND", 404, "Notification not found");
  }

  const unreadCount = await RiderNotification.countDocuments({ riderId, readAt: null });

  return {
    id: String(updated._id),
    read: true,
    readAt: updated.readAt,
    unreadCount,
  };
}

async function markAllNotificationsRead(riderId) {
  const now = new Date();
  const result = await RiderNotification.updateMany(
    { riderId, readAt: null },
    { $set: { readAt: now } }
  );

  return {
    markedCount: result?.modifiedCount || 0,
    unreadCount: 0,
  };
}

module.exports = {
  listNotifications,
  markNotificationRead,
  markAllNotificationsRead,
};
