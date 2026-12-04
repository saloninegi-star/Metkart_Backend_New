const walletService = require("./wallet.service");

async function getTransactions(req, res, next) {
  try {
    const data = await walletService.listTransactions(req.rider.id, req.riderProfile, req.query);
    return res.status(200).json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

async function postInstantPayout(req, res, next) {
  try {
    const data = await walletService.requestInstantPayout(req.rider.id, req.riderProfile, req.body);
    return res.status(200).json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

async function getPayouts(req, res, next) {
  try {
    const data = await walletService.listPayouts(req.rider.id, req.query);
    return res.status(200).json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

async function getReceipt(req, res, next) {
  try {
    const data = await walletService.getPayoutReceipt(req.rider.id, req.params.payoutId);
    if (req.query.format === "text") {
      res.setHeader("Content-Type", "text/plain; charset=utf-8");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="receipt-${data.referenceId}.txt"`
      );
      return res.status(200).send(data.receiptText);
    }
    return res.status(200).json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  getTransactions,
  postInstantPayout,
  getPayouts,
  getReceipt,
};
