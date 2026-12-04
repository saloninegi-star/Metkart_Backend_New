const dashboardService = require("./dashboard.service");
const eventBus = require("../lib/eventBus");

async function getWelcome(req, res, next) {
  try {
    const data = await dashboardService.getWelcomeSummary(req.rider.id);
    return res.status(200).json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

async function postWelcomeAck(req, res, next) {
  try {
    const data = await dashboardService.acknowledgeWelcome(req.rider.id);
    return res.status(200).json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

async function getHomeDashboard(req, res, next) {
  try {
    const data = await dashboardService.getDashboard(req.rider.id, req.riderProfile);
    return res.status(200).json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

async function patchDutyStatus(req, res, next) {
  try {
    const data = await dashboardService.updateDutyStatus(req.rider.id, req.riderProfile, req.body);
    return res.status(200).json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

async function postLocation(req, res, next) {
  try {
    const data = await dashboardService.updateLocation(req.rider.id, req.body);
    return res.status(200).json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

async function getDemandMap(req, res, next) {
  try {
    const data = await dashboardService.getDemandMap(req.rider.id, req.riderProfile, req.query);
    return res.status(200).json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

async function getIncentives(req, res, next) {
  try {
    const data = await dashboardService.getIncentives(req.rider.id, req.riderProfile);
    return res.status(200).json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

function streamEvents(req, res) {
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  if (typeof res.flushHeaders === "function") {
    res.flushHeaders();
  }

  const sendEvent = (event, data) => {
    res.write(`event: ${event}\n`);
    res.write(`data: ${JSON.stringify(data)}\n\n`);
  };

  sendEvent("connected", { riderId: req.rider.id, serverTime: new Date().toISOString() });

  const unsubscribe = eventBus.subscribeRider(req.rider.id, (payload) => {
    sendEvent(payload.event, payload.data);
  });

  req.on("close", () => {
    unsubscribe();
    res.end();
  });
}

module.exports = {
  getWelcome,
  postWelcomeAck,
  getHomeDashboard,
  patchDutyStatus,
  postLocation,
  getDemandMap,
  getIncentives,
  streamEvents,
};
