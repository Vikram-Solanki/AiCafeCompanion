/**
 * Inventory Agent for John's Autonomous Café
 * Plain JavaScript: checks and reserves server stock, refuses sold-out items,
 * and finds up to 2 available in-stock substitutes within the same category.
 */

/**
 * Checks stock availability WITHOUT committing deductions (for order confirmation preview).
 */
export function checkStockAvailability(items, stockState, menuItems, logCallback) {
  const available = [];
  const rejected = [];

  for (const requestedItem of items) {
    const qty = parseInt(requestedItem.qty, 10) || 1;

    const menuItem = menuItems.find(i => 
      i.name.toLowerCase() === requestedItem.name.toLowerCase() ||
      i.id === requestedItem.name.toLowerCase().replace(/[\s/-]+/g, '_')
    );

    if (!menuItem) {
      rejected.push({
        name: requestedItem.name,
        reason: 'Item not found on menu',
        substitutes: []
      });
      continue;
    }

    const currentQty = stockState[menuItem.id] !== undefined ? stockState[menuItem.id] : 0;

    if (currentQty >= qty) {
      available.push({
        id: menuItem.id,
        name: menuItem.name,
        category: menuItem.category,
        price: menuItem.price || 120,
        isFood: menuItem.isFood || false,
        qty: qty
      });
    } else {
      const substitutes = menuItems
        .filter(sub => sub.category === menuItem.category && sub.id !== menuItem.id && (stockState[sub.id] || 0) > 0)
        .slice(0, 2)
        .map(sub => sub.name);

      rejected.push({
        id: menuItem.id,
        name: menuItem.name,
        category: menuItem.category,
        isFood: menuItem.isFood || false,
        requestedQty: qty,
        availableQty: currentQty,
        substitutes
      });
    }
  }

  return {
    success: rejected.length === 0,
    available,
    rejected
  };
}

/**
 * Validates, checks, and reserves requested items from current server stock.
 * @param {Array<{name: string, qty?: number}>} items - List of items requested
 * @param {Object} stockState - Current in-memory stock object
 * @param {Array} menuItems - Complete menu metadata
 * @param {Function} logCallback - Activity logger callback for ?debug=1
 * @returns {Object} Result with reservation status, reserved items, and any out-of-stock substitutes
 */
export function checkAndReserveStock(items, stockState, menuItems, logCallback) {
  const reserved = [];
  const rejected = [];

  // Create a copy to test reservation before committing
  const tempStock = { ...stockState };

  for (const requestedItem of items) {
    const qty = parseInt(requestedItem.qty, 10) || 1;

    // Match exact menu name or normalized key
    const menuItem = menuItems.find(i => 
      i.name.toLowerCase() === requestedItem.name.toLowerCase() ||
      i.id === requestedItem.name.toLowerCase().replace(/[\s/-]+/g, '_')
    );

    if (!menuItem) {
      rejected.push({
        name: requestedItem.name,
        reason: 'Item not found on menu',
        substitutes: []
      });
      continue;
    }

    const currentQty = tempStock[menuItem.id] !== undefined ? tempStock[menuItem.id] : 0;

    if (currentQty >= qty) {
      // In stock: temporarily deduct
      tempStock[menuItem.id] -= qty;
      reserved.push({
        id: menuItem.id,
        name: menuItem.name,
        category: menuItem.category,
        price: menuItem.price,
        isFood: menuItem.isFood,
        qty: qty
      });
    } else {
      // Sold out or insufficient stock: find up to 2 in-stock substitutes in the same category
      const substitutes = menuItems
        .filter(sub => sub.category === menuItem.category && sub.id !== menuItem.id && (stockState[sub.id] || 0) > 0)
        .slice(0, 2)
        .map(sub => sub.name);

      rejected.push({
        id: menuItem.id,
        name: menuItem.name,
        category: menuItem.category,
        isFood: menuItem.isFood,
        requestedQty: qty,
        availableQty: currentQty,
        substitutes
      });
    }
  }

  // If any item was rejected, do not commit stock changes
  if (rejected.length > 0) {
    const rejectedNames = rejected.map(r => r.name).join(", ");
    if (logCallback) {
      logCallback(`John -> Inventory Agent: refused sold-out item(s): ${rejectedNames}`);
    }
    return {
      success: false,
      reserved: [],
      rejected,
      currentStock: stockState
    };
  }

  // Commit reserved stock changes
  for (const item of reserved) {
    stockState[item.id] = tempStock[item.id];
  }

  const reservedSummary = reserved.map(r => `${r.qty} ${r.name}`).join(", ");
  if (logCallback) {
    logCallback(`John -> Inventory Agent: successfully reserved ${reservedSummary}`);
  }

  return {
    success: true,
    reserved,
    rejected: [],
    currentStock: stockState
  };
}

/**
 * Recommends in-stock items matching a preference (e.g. "cold", "sweet", "hot", "food")
 */
export function recommendInStock(preference, stockState, menuItems, logCallback) {
  const pref = (preference || '').toLowerCase();
  let matches = [];

  if (pref.includes('cold')) {
    matches = menuItems.filter(i => i.category === 'Cold Brew' && (stockState[i.id] || 0) > 0);
  } else if (pref.includes('hot') || pref.includes('warm')) {
    matches = menuItems.filter(i => i.category === 'Hot Brew' && (stockState[i.id] || 0) > 0);
  } else if (pref.includes('food') || pref.includes('snack') || pref.includes('bite') || pref.includes('eat')) {
    matches = menuItems.filter(i => i.isFood && (stockState[i.id] || 0) > 0);
  } else {
    matches = menuItems.filter(i => (stockState[i.id] || 0) > 0);
  }

  const recommendations = matches.slice(0, 2).map(m => m.name);

  if (logCallback) {
    logCallback(`John -> Inventory Agent: recommended in-stock items: ${recommendations.join(', ')}`);
  }

  return recommendations;
}
