const offersService = require("./offers.service");
const tripsService = require("./trips.service");

async function getOffers(req, res, next) {
  try {
    const data = await offersService.listOffers(req.rider.id, req.riderProfile, req.query);
    return res.status(200).json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

async function postAcceptOffer(req, res, next) {
  try {
    const claimed = await offersService.acceptOffer(req.rider.id, req.riderProfile, req.params.orderId);
    const data = await tripsService.formatTripDetail(claimed);
    return res.status(200).json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

async function postRejectOffer(req, res, next) {
  try {
    const data = await offersService.rejectOffer(req.rider.id, req.params.orderId);
    return res.status(200).json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

async function getActiveOrder(req, res, next) {
  try {
    const data = await tripsService.getActiveTrip(req.rider.id);
    return res.status(200).json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

async function getOrderHistory(req, res, next) {
  try {
    const data = await tripsService.getOrderHistory(req.rider.id, req.query);
    return res.status(200).json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

async function getOrderById(req, res, next) {
  try {
    const data = await tripsService.getOrderDetail(req.rider.id, req.params.orderId);
    return res.status(200).json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

async function postArrivePickup(req, res, next) {
  try {
    const data = await tripsService.arriveAtPickup(req.rider.id, req.params.orderId, req.body);
    return res.status(200).json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

async function postCancelTrip(req, res, next) {
  try {
    const data = await tripsService.cancelTrip(req.rider.id, req.params.orderId, req.body);
    return res.status(200).json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

async function patchPickupChecklist(req, res, next) {
  try {
    const data = await tripsService.updatePickupChecklist(req.rider.id, req.params.orderId, req.body);
    return res.status(200).json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

async function postVerifyPickupCode(req, res, next) {
  try {
    const data = await tripsService.verifyPickupCode(req.rider.id, req.params.orderId, req.body);
    return res.status(200).json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

async function postConfirmPickup(req, res, next) {
  try {
    const data = await tripsService.confirmPickup(req.rider.id, req.params.orderId, req.body);
    return res.status(200).json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

async function postReportIssue(req, res, next) {
  try {
    const data = await tripsService.reportPickupIssue(req.rider.id, req.params.orderId, req.body);
    return res.status(200).json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

async function postContact(req, res, next) {
  try {
    const data = await tripsService.getMaskedContact(req.rider.id, req.params.orderId, req.body);
    return res.status(200).json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

async function postArriveCustomer(req, res, next) {
  try {
    const data = await tripsService.arriveAtCustomer(req.rider.id, req.params.orderId, req.body);
    return res.status(200).json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

async function postPodQr(req, res, next) {
  try {
    const data = await tripsService.generatePodQr(req.rider.id, req.params.orderId);
    return res.status(200).json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

async function getPodStatus(req, res, next) {
  try {
    const data = await tripsService.getPodPaymentStatus(req.rider.id, req.params.orderId);
    return res.status(200).json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

async function postPodWebhook(req, res, next) {
  try {
    const signature = req.get("x-pod-signature") || req.get("x-webhook-signature");
    const rawBody = req.rawBody || JSON.stringify(req.body || {});
    const data = await tripsService.handlePodPaymentWebhook({
      rawBody,
      signature,
      payload: req.body,
    });
    return res.status(200).json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

async function postVerifyDeliveryPin(req, res, next) {
  try {
    const data = await tripsService.verifyDeliveryPin(req.rider.id, req.params.orderId, req.body);
    return res.status(200).json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

async function postDeliveryProof(req, res, next) {
  try {
    const data = await tripsService.submitDeliveryProof(req.rider.id, req.params.orderId, req.body);
    return res.status(200).json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

async function postDeliveryIssue(req, res, next) {
  try {
    const data = await tripsService.reportDeliveryIssue(req.rider.id, req.params.orderId, req.body);
    return res.status(200).json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

async function postRateCustomer(req, res, next) {
  try {
    const data = await tripsService.rateCustomer(req.rider.id, req.params.orderId, req.body);
    return res.status(200).json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  getOffers,
  postAcceptOffer,
  postRejectOffer,
  getActiveOrder,
  getOrderHistory,
  getOrderById,
  postArrivePickup,
  postCancelTrip,
  patchPickupChecklist,
  postVerifyPickupCode,
  postConfirmPickup,
  postReportIssue,
  postContact,
  postArriveCustomer,
  postPodQr,
  getPodStatus,
  postPodWebhook,
  postVerifyDeliveryPin,
  postDeliveryProof,
  postDeliveryIssue,
  postRateCustomer,
};
