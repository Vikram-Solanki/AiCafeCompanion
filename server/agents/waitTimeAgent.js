/**
 * Wait-Time Agent for John's Autonomous Café
 * Plain JavaScript calculation: 2 minutes per drink, 5 per food item, plus 2 per order currently preparing.
 */

/**
 * Calculates estimated wait time for an array of ordered items
 * @param {Array<{name: string, isFood?: boolean, qty?: number}>} items - List of items in the order
 * @param {number} ordersAheadCount - Count of orders currently ahead in the preparing queue
 * @param {Function} logCallback - Activity logger callback for ?debug=1
 * @returns {{ waitMinutes: number, breakdown: string }}
 */
export function estimateWait(items, ordersAheadCount = 0, logCallback) {
  let itemWait = 0;

  (items || []).forEach(item => {
    const qty = parseInt(item.qty, 10) || 1;
    // 5 minutes for food, 2 minutes for drinks
    const itemUnitTime = item.isFood ? 5 : 2;
    itemWait += itemUnitTime * qty;
  });

  // Default to at least 2 minutes if items list was empty
  if (itemWait === 0) itemWait = 2;

  // Plus 2 minutes per order already in the preparing queue
  const queueWait = ordersAheadCount * 2;
  const totalWaitMinutes = itemWait + queueWait;

  const breakdown = `${items.length} item(s) (${itemWait}m) + ${ordersAheadCount} order(s) ahead (${queueWait}m)`;

  if (logCallback) {
    logCallback(`John -> Wait-Time Agent: estimated ${totalWaitMinutes} mins (${breakdown})`);
  }

  return {
    waitMinutes: totalWaitMinutes,
    breakdown
  };
}
