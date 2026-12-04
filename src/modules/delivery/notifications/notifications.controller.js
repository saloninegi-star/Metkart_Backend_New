const notificationsService = require("./notifications.service");

async function getNotifications(req, res, next) {
  try {
    const data = await notificationsService.listNotifications(req.rider.id, req.query);
    return res.status(200).json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

async function patchReadNotification(req, res, next) {
  try {
    const data = await notificationsService.markNotificationRead(
      req.rider.id,
      req.params.notificationId
    );
    return res.status(200).json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

async function patchReadAll(req, res, next) {
  try {
    const data = await notificationsService.markAllNotificationsRead(req.rider.id);
    return res.status(200).json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  getNotifications,
  patchReadNotification,
  patchReadAll,
};
