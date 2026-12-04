const supportService = require("./support.service");

function getSupportTopics(req, res, next) {
  try {
    return res.status(200).json({
      success: true,
      data: supportService.getTopics(),
    });
  } catch (err) {
    next(err);
  }
}

async function postSupportTicket(req, res, next) {
  try {
    const data = await supportService.createTicket(req.rider.id, req.body);
    return res.status(201).json({
      success: true,
      data,
    });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  getSupportTopics,
  postSupportTicket,
};
