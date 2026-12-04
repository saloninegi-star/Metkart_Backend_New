const EventEmitter = require("events");

/**
 * In-process event bus powering Server-Sent Events (SSE) real-time updates
 * for online riders and order tracking subscribers.
 */
class RiderEventBus extends EventEmitter {
  constructor() {
    super();
    this.setMaxListeners(200);
  }

  emitRiderEvent(riderId, event, payload = {}) {
    if (!riderId) return;
    this.emit(`rider:${String(riderId)}`, {
      event,
      timestamp: new Date().toISOString(),
      data: payload,
    });
  }

  subscribeRider(riderId, listener) {
    const channel = `rider:${String(riderId)}`;
    this.on(channel, listener);
    return () => this.off(channel, listener);
  }
}

module.exports = new RiderEventBus();
