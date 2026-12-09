/**
 * Centralized Agent Handover Activity Logger
 * Records handovers between John, Order Agent, Inventory Agent,
 * Wait-Time Agent, Entertainment Agent, and Insights Agent.
 * Shared by Kiosk (?debug=1) and Owner Dashboard (/owner).
 */

const MAX_LOGS = 60;
const activityLogs = [];

/**
 * Record an agent handover with a formatted timestamp
 * @param {string} handoverMessage - e.g. "John -> Order Agent: parsed 2 Masala Chai Latte"
 */
export function recordAgentHandover(handoverMessage) {
  const entry = {
    id: `log_${Date.now()}_${Math.random().toString(36).substr(2, 4)}`,
    timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
    isoTime: new Date().toISOString(),
    message: handoverMessage
  };

  activityLogs.unshift(entry);

  if (activityLogs.length > MAX_LOGS) {
    activityLogs.pop();
  }

  return entry;
}

/**
 * Get recent activity logs
 * @param {number} limit - maximum entries to retrieve
 */
export function getRecentHandovers(limit = 30) {
  return activityLogs.slice(0, limit);
}

// Log server boot handover
recordAgentHandover("System -> Data Layer: Local database & 12 menu items loaded");
