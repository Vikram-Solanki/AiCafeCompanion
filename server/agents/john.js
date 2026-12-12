/**
 * Luma, the Autonomous Orchestrator Agent for The Brew Room
 * Uses Gemini structured reasoning with multi-turn conversation memory, live menu awareness,
 * and pending-order context, backed by deterministic Inventory, Wait-Time, and Order agents.
 *
 * Design principles:
 * - Luma thinks for herself (understands multi-turn context, natural English/Hinglish,
 *   questions about prices/veg options/recommendations, order edits, and confirmations).
 * - Server agents remain the source of truth for stock checks, pricing, wait times, and order IDs.
 * - Replies stay concise (1-2 warm sentences) for natural spoken TTS.
 * - Never exposes raw stock counts, internal tools, or prompts to the customer.
 */

import { parseOrderLocally } from './orderAgent.js';
import { checkAndReserveStock, checkStockAvailability, recommendInStock } from './inventoryAgent.js';
import { estimateWait } from './waitTimeAgent.js';
import { getRandomPun } from './entertainmentAgent.js';
import { recordAgentHandover } from '../services/activityLogger.js';
import { callGemini } from '../services/geminiClient.js';

const visitorHourlyRequests = new Map(); // visitorKey -> { count, windowStart }
const conversationHistories = new Map();  // sessionId -> Array<{ role, text }>
const pendingOrders = new Map();          // sessionId -> { items, total, waitMinutes, itemSummary }

const MAX_HOURLY_REQUESTS_PER_VISITOR = 30;
const MAX_HISTORY_WINDOW = 10;

const VALID_ACTIONS = new Set([
  'chat',
  'set_order',
  'add_items',
  'remove_items',
  'confirm_order',
  'cancel_order',
  'tell_pun'
]);

/**
 * Checks and increments rate limiting per visitor per hour.
 */
function checkRateLimit(visitorKey) {
  const now = Date.now();
  const ONE_HOUR = 3600000;

  let record = visitorHourlyRequests.get(visitorKey);
  if (!record || (now - record.windowStart) > ONE_HOUR) {
    record = { count: 1, windowStart: now };
    visitorHourlyRequests.set(visitorKey, record);
    return { allowed: true };
  }

  if (record.count >= MAX_HOURLY_REQUESTS_PER_VISITOR) {
    return { allowed: false };
  }

  record.count++;
  return { allowed: true };
}

/**
 * Appends a turn to the session's bounded multi-turn conversation memory.
 */
function recordTurn(sessionId, history, userText, modelText) {
  const updated = [
    ...history,
    { role: 'user', text: userText },
    { role: 'model', text: modelText }
  ].slice(-MAX_HISTORY_WINDOW);
  conversationHistories.set(sessionId, updated);
  return updated;
}

/**
 * Builds public-safe menu context for Luma (boolean availability only — never stock quantities).
 */
function buildMenuContext(menuItems, stockState) {
  return (menuItems || []).map(item => ({
    name: item.name,
    category: item.category,
    type: item.type,
    priceInr: item.price,
    prepMinutes: item.prepMinutes,
    kcal: item.kcal,
    protein: item.protein,
    healthTag: item.healthTag,
    ingredients: item.ingredients,
    available: (stockState?.[item.id] || 0) > 0
  }));
}

/**
 * Safely parses JSON returned by Gemini even if wrapped in markdown fences.
 */
function parseStrictJson(rawText) {
  const cleaned = (rawText || '')
    .replace(/```json/gi, '')
    .replace(/```/g, '')
    .trim();
  return JSON.parse(cleaned);
}

/**
 * Merges new item list into an existing item list by menu id/name.
 */
function mergeOrderItems(existingItems, addedItems, menuItems) {
  const mergedMap = new Map();
  (existingItems || []).forEach(i => {
    const key = i.id || i.name.toLowerCase().replace(/[\s/-]+/g, '_');
    mergedMap.set(key, { ...i });
  });

  (addedItems || []).forEach(newItem => {
    const menuItem = menuItems.find(m => m.name.toLowerCase() === (newItem.name || '').toLowerCase());
    const key = menuItem ? menuItem.id : newItem.name.toLowerCase().replace(/[\s/-]+/g, '_');
    const qty = Math.max(1, parseInt(newItem.qty, 10) || 1);

    if (mergedMap.has(key)) {
      mergedMap.get(key).qty += qty;
    } else {
      mergedMap.set(key, {
        id: key,
        name: menuItem ? menuItem.name : newItem.name,
        category: menuItem ? menuItem.category : 'Hot Brew',
        price: menuItem ? menuItem.price : 140,
        isFood: menuItem ? menuItem.isFood : false,
        qty
      });
    }
  });

  return Array.from(mergedMap.values());
}

/**
 * Subtracts or removes specified items from an existing item list.
 */
function removeOrderItems(existingItems, toRemoveItems, menuItems) {
  const updatedMap = new Map();
  (existingItems || []).forEach(i => {
    const key = i.id || i.name.toLowerCase().replace(/[\s/-]+/g, '_');
    updatedMap.set(key, { ...i });
  });

  (toRemoveItems || []).forEach(rem => {
    const menuItem = menuItems.find(m => m.name.toLowerCase() === (rem.name || '').toLowerCase());
    const key = menuItem ? menuItem.id : (rem.name || '').toLowerCase().replace(/[\s/-]+/g, '_');
    if (!updatedMap.has(key)) return;

    const current = updatedMap.get(key);
    const removeQty = parseInt(rem.qty, 10);
    if (!removeQty || removeQty >= current.qty) {
      updatedMap.delete(key);
    } else {
      current.qty -= removeQty;
    }
  });

  return Array.from(updatedMap.values());
}

/**
 * Normalizes Gemini/local item list against MENU_ITEMS exact names.
 */
function normalizeItemsAgainstMenu(items, menuItems) {
  const validNames = new Set((menuItems || []).map(m => m.name.toLowerCase()));
  return (items || [])
    .filter(item => item && item.name && validNames.has(item.name.toLowerCase()))
    .map(item => {
      const exact = menuItems.find(m => m.name.toLowerCase() === item.name.toLowerCase());
      return {
        name: exact.name,
        qty: Math.max(1, parseInt(item.qty, 10) || 1)
      };
    });
}

/**
 * Autonomous LLM Orchestrator Brain:
 * Reasons over multi-turn history, menu items, availability, and pending order state.
 * Returns null if Gemini is unavailable or rate-limited so local fallback handles it cleanly.
 */
async function thinkWithGeminiAgent({
  message,
  history,
  pendingOrder,
  menuContext,
  apiKey,
  modelName,
  logActivity
}) {
  if (!apiKey || apiKey === 'your_gemini_api_key_here') {
    return null;
  }

  const systemInstruction = `You are Luma, the warm, intelligent AI barista at The Brew Room — a modern autonomous café.
Think independently about what the customer means using the conversation history, live menu, and current pending order.

LIVE MENU (availability is boolean; NEVER reveal stock numbers):
${JSON.stringify(menuContext)}

CURRENT PENDING ORDER (null if customer hasn't started one yet):
${pendingOrder ? JSON.stringify({ items: pendingOrder.items.map(i => ({ name: i.name, qty: i.qty, price: i.price })), total: pendingOrder.total }) : 'null'}

CORE RULES:
1. Distinguish an ACTUAL ORDER from a MOOD INQUIRY:
   - "ek cold coffee", "cold brew", "classic cold brew", "two cappuccinos", "i'll take the second one" = specific order -> use action "set_order" (or "add_items" if adding to pending order). NEVER treat "cold coffee" or "cold brew" as a generic "cold mood"!
   - "something chilled", "I want something hot", "what do you recommend?", "I'm not sure" = undecided mood -> use action "chat" and recommend 2-3 matching available items.
2. Multi-turn context & ambiguous requests:
   - If customer says an ambiguous category word like "sandwich", "toast", "coffee", or "drink", use action "chat" and ask which specific item they prefer (listing available options concisely, e.g. Paneer Tikka Sandwich vs Tandoori Chicken Sandwich).
   - If you just suggested 2 options and the customer says "classic cold brew", "paneer", "veg", "chicken", "the second one", or "make it two", understand what they picked and use "set_order" / "add_items".
   - If a pending order exists and the customer says "yes", "confirm", "place it", "ok", "haan", "go ahead" -> use action "confirm_order".
   - If a pending order exists and the customer says "add ...", "also ..." -> use action "add_items" with ONLY the newly added items.
   - If a pending order exists and the customer says "remove ...", "no pancake" -> use action "remove_items" with the items to remove.
   - If a pending order exists and the customer says "cancel", "never mind", "start over" -> use action "cancel_order".
   - If the customer asks about prices, calories/veg/non-veg options, wait times, or just chats -> use action "chat" and answer concisely using only factual menu info.
   - If the customer asks for a joke or coffee pun -> use action "tell_pun".
3. Never invent menu items outside the 12 exact names in LIVE MENU.
4. Keep "reply" to 1 or 2 natural, warm, concise sentences (it is read aloud via TTS). Do not mention internal JSON, tools, or agents.

Return STRICT JSON ONLY:
{
  "thought": "<short internal reasoning>",
  "action": "chat|set_order|add_items|remove_items|confirm_order|cancel_order|tell_pun",
  "items": [{"name": "<exact menu item name>", "qty": 1}],
  "reply": "<1-2 friendly spoken sentences>"
}`;

  const contents = [
    ...(history || []).slice(-MAX_HISTORY_WINDOW).map(turn => ({
      role: turn.role === 'model' ? 'model' : 'user',
      parts: [{ text: turn.text }]
    })),
    {
      role: 'user',
      parts: [{ text: message }]
    }
  ];

  const geminiRes = await callGemini({
    apiKey,
    preferredModel: modelName || 'gemini-2.5-flash',
    systemInstruction,
    contents,
    generationConfig: {
      temperature: 0.25,
      maxOutputTokens: 260,
      responseMimeType: 'application/json'
    }
  });

  if (geminiRes.rateLimited) {
    logActivity('Luma: Gemini 429 rate-limit reached. Falling back to local reasoning.');
    return { rateLimited: true };
  }

  if (!geminiRes.ok || !geminiRes.text) {
    logActivity(`Luma: Gemini brain unavailable (${geminiRes.error || geminiRes.status}). Using local agent fallback.`);
    return null;
  }

  try {
    const decision = parseStrictJson(geminiRes.text);
    const action = VALID_ACTIONS.has(decision.action) ? decision.action : 'chat';
    if (decision.thought) {
      logActivity(`Luma Thought (${geminiRes.model}): ${decision.thought}`);
    }
    return {
      action,
      items: Array.isArray(decision.items) ? decision.items : [],
      reply: typeof decision.reply === 'string' ? decision.reply.trim() : ''
    };
  } catch (err) {
    logActivity(`Luma: Could not parse Gemini JSON (${err.message}). Using local agent fallback.`);
    return null;
  }
}

/**
 * Executes a validated pending-order proposal (checks stock + calculates price & wait).
 */
function preparePendingOrderResponse({
  candidateItems,
  sessionId,
  message,
  history,
  stockState,
  menuItems,
  preparingOrders,
  logActivity,
  prefixVerb = 'I have',
  customLeadReply = ''
}) {
  const availCheck = checkStockAvailability(candidateItems, stockState, menuItems, logActivity);

  if (!availCheck.success && availCheck.rejected.length > 0) {
    const rejected = availCheck.rejected[0];
    const subList = rejected.substitutes.length > 0
      ? ` How about our ${rejected.substitutes.join(' or ')} instead?`
      : ' Could I get you another favorite from our menu?';
    const outOfStockReply = `Sorry, our ${rejected.name} is currently out of stock.${subList}`;
    recordTurn(sessionId, history, message, outOfStockReply);
    return {
      reply: outOfStockReply,
      outOfStock: true,
      pendingOrder: pendingOrders.get(sessionId) || null,
      awaitingConfirmation: pendingOrders.has(sessionId),
      activityLogs: []
    };
  }

  const waitResult = estimateWait(availCheck.available, preparingOrders.length, logActivity);
  const totalPrice = availCheck.available.reduce((sum, item) => {
    const p = item.price || menuItems.find(m => m.id === item.id)?.price || 120;
    return sum + (p * (item.qty || 1));
  }, 0);
  const itemNames = availCheck.available.map(i => `${i.qty > 1 ? `${i.qty} ` : ''}${i.name}`).join(' and ');

  const pendingPayload = {
    items: availCheck.available,
    total: totalPrice,
    waitMinutes: waitResult.waitMinutes,
    itemSummary: itemNames
  };
  pendingOrders.set(sessionId, pendingPayload);

  logActivity(`Luma -> Order pending confirmation: ${itemNames} (Total: ₹${totalPrice}, Wait: ${waitResult.waitMinutes} mins)`);

  // Ground Gemini's natural conversational reply with authoritative server price & wait time
  const verifiedSummary = `That comes to ₹${totalPrice}, ready in about ${waitResult.waitMinutes} minute${waitResult.waitMinutes > 1 ? 's' : ''}. Shall I place it, or add anything else?`;
  const confirmReply = customLeadReply
    ? `${customLeadReply.replace(/\s*shall i .*$/i, '').trim()} ${verifiedSummary}`
    : `${prefixVerb} ${itemNames} for a total of ₹${totalPrice}, ready in about ${waitResult.waitMinutes} minute${waitResult.waitMinutes > 1 ? 's' : ''}. Shall I place this order, or would you like to add anything else?`;
  recordTurn(sessionId, history, message, confirmReply);

  return {
    reply: confirmReply,
    awaitingConfirmation: true,
    pendingOrder: {
      items: availCheck.available,
      total: totalPrice,
      waitMinutes: waitResult.waitMinutes
    }
  };
}

/**
 * Confirms and commits the active pending order via Inventory Agent & Order Queue.
 */
async function commitPendingOrder({
  sessionId,
  message,
  history,
  stockState,
  menuItems,
  placeOrderCallback,
  logActivity
}) {
  const pending = pendingOrders.get(sessionId);
  if (!pending) return null;

  pendingOrders.delete(sessionId);
  const invResult = checkAndReserveStock(pending.items, stockState, menuItems, logActivity);

  if (!invResult.success && invResult.rejected.length > 0) {
    const rejected = invResult.rejected[0];
    const subList = rejected.substitutes.length > 0
      ? ` How about our ${rejected.substitutes.join(' or ')} instead?`
      : ' Could I get you another favorite from our menu?';
    const outOfStockReply = `Sorry, our ${rejected.name} just sold out.${subList}`;
    recordTurn(sessionId, history, message, outOfStockReply);
    return { reply: outOfStockReply, outOfStock: true };
  }

  const orderRecord = await placeOrderCallback(invResult.reserved, pending.waitMinutes);
  logActivity(`Luma -> Confirmed & Placed order ${orderRecord.orderId} (wait: ${pending.waitMinutes} mins, ₹${pending.total})`);

  const coffeePun = getRandomPun(logActivity);
  const replyText = `Your order is confirmed! It's order ${orderRecord.orderId}, ready in about ${pending.waitMinutes} minute${pending.waitMinutes > 1 ? 's' : ''}. ${coffeePun}`;
  recordTurn(sessionId, history, message, replyText);

  return {
    reply: replyText,
    orderCreated: true,
    orderId: orderRecord.orderId,
    total: pending.total,
    waitMinutes: pending.waitMinutes,
    items: invResult.reserved,
    pun: coffeePun
  };
}

/**
 * Checks if the customer selected one of the items Luma just recommended in the prior turn.
 */
function resolveFollowUpSelection(lowerMsg, history, menuItems) {
  const lastModelTurn = [...(history || [])].reverse().find(h => h.role === 'model');
  if (!lastModelTurn) return [];

  const mentioned = (menuItems || []).filter(item =>
    lastModelTurn.text.toLowerCase().includes(item.name.toLowerCase())
  );
  if (mentioned.length === 0) return [];

  if (/\b(first|1st|former)\b/.test(lowerMsg) && mentioned[0]) {
    return [{ name: mentioned[0].name, qty: 1 }];
  }
  if (/\b(second|2nd|latter|other)\b/.test(lowerMsg) && mentioned[1]) {
    return [{ name: mentioned[1].name, qty: 1 }];
  }
  if (/\b(non[\s-]*veg|chicken)\b/.test(lowerMsg)) {
    const pick = mentioned.find(m => m.type === 'non-veg' || m.name.toLowerCase().includes('chicken'));
    if (pick) return [{ name: pick.name, qty: 1 }];
  }
  if (/\b(veg|vegetarian)\b/.test(lowerMsg)) {
    const pick = mentioned.find(m => m.type === 'veg');
    if (pick) return [{ name: pick.name, qty: 1 }];
  }
  if (/\b(garlic|chilli|chili)\b/.test(lowerMsg)) {
    const pick = mentioned.find(m => m.name.toLowerCase().includes('garlic'));
    if (pick) return [{ name: pick.name, qty: 1 }];
  }
  if (/\bboth\b/.test(lowerMsg) && mentioned.length >= 2) {
    return mentioned.slice(0, 2).map(m => ({ name: m.name, qty: 1 }));
  }
  return [];
}

/**
 * Deterministic Smart Local Agent (runs when Gemini is unavailable/offline).
 * Evaluates actual menu items FIRST before falling back to mood or general questions,
 * preventing "ek cold coffee" or "classic cold brew" from being trapped by mood regexes.
 */
async function runLocalFallbackAgent({
  message,
  lowerMsg,
  sessionId,
  history,
  stockState,
  menuItems,
  preparingOrders,
  placeOrderCallback,
  logActivity
}) {
  const hasPending = pendingOrders.has(sessionId);
  const parsedLocal = parseOrderLocally(message, logActivity);
  const isRemovalRequest = /\b(remove|delete|drop|take off|without)\b/i.test(lowerMsg);
  const isReplacementRequest = /\b(instead|replace|change to|switch to)\b/i.test(lowerMsg);
  const isCancelRequest = /\b(cancel|never mind|stop|clear order|start over|nahi|na|dont|don't)\b/i.test(lowerMsg);
  const isConfirmRequest = /\b(yes|yeah|yep|sure|please|place it|confirm|confirm it|go ahead|okay|ok|fine|haan|ha|do it|sounds good|perfect|correct|right)\b/i.test(lowerMsg);

  // 1. Removal from active pending order
  if (hasPending && isRemovalRequest && parsedLocal.items.length > 0) {
    const current = pendingOrders.get(sessionId);
    const remaining = removeOrderItems(current.items, parsedLocal.items, menuItems);
    if (remaining.length === 0) {
      pendingOrders.delete(sessionId);
      const reply = 'Removed! Your order is clear. What would you like from the menu instead?';
      recordTurn(sessionId, history, message, reply);
      return { reply, orderCancelled: true };
    }
    return preparePendingOrderResponse({
      candidateItems: remaining,
      sessionId,
      message,
      history,
      stockState,
      menuItems,
      preparingOrders,
      logActivity,
      prefixVerb: 'Updated! You now have'
    });
  }

  // 2. Explicit order cancellation (only if not naming new items to order)
  if (hasPending && isCancelRequest && parsedLocal.items.length === 0) {
    pendingOrders.delete(sessionId);
    logActivity('Luma -> Customer cancelled pending order.');
    const reply = 'No problem at all! What would you like from the menu instead?';
    recordTurn(sessionId, history, message, reply);
    return { reply, orderCancelled: true };
  }

  // 3. Explicit order confirmation (when no new items were added in the same sentence)
  if (hasPending && isConfirmRequest && parsedLocal.items.length === 0) {
    const committed = await commitPendingOrder({
      sessionId,
      message,
      history,
      stockState,
      menuItems,
      placeOrderCallback,
      logActivity
    });
    if (committed) return committed;
  }

  // 4. Direct item extraction FIRST (solves "ek cold coffee" & "classic cold brew" vs mood overlap)
  let detectedItems = parsedLocal.items;
  if (detectedItems.length === 0) {
    detectedItems = resolveFollowUpSelection(lowerMsg, history, menuItems);
  }

  if (detectedItems.length > 0) {
    const candidateItems = (hasPending && !isReplacementRequest)
      ? mergeOrderItems(pendingOrders.get(sessionId).items, detectedItems, menuItems)
      : detectedItems;

    return preparePendingOrderResponse({
      candidateItems,
      sessionId,
      message,
      history,
      stockState,
      menuItems,
      preparingOrders,
      logActivity,
      prefixVerb: (hasPending && !isReplacementRequest) ? 'Added! You now have' : 'I have'
    });
  }

  // 5. Puns
  if (/\b(joke|pun|laugh|funny)\b/i.test(lowerMsg)) {
    const pun = getRandomPun(logActivity);
    recordTurn(sessionId, history, message, pun);
    return { reply: pun };
  }

  // 6. Ambiguous category & mood discovery (only reached when NO specific item matched!)
  if (/\bsandwich(?:es)?\b/i.test(lowerMsg)) {
    const sandwiches = menuItems.filter(i => i.category === 'Sandwich' && (stockState?.[i.id] || 0) > 0);
    const reply = sandwiches.length > 0
      ? `We have ${sandwiches.map(s => `${s.name} (${s.type}, ₹${s.price})`).join(' and ')}. Which one would you like?`
      : 'Both of our sandwiches are currently sold out, sorry!';
    recordTurn(sessionId, history, message, reply);
    return { reply };
  }

  if (/\btoasts?\b/i.test(lowerMsg)) {
    const toasts = menuItems.filter(i => i.category === 'Shareable Bites' && (stockState?.[i.id] || 0) > 0);
    const reply = toasts.length > 0
      ? `We have ${toasts.map(t => `${t.name} (${t.type}, ₹${t.price})`).join(' and ')}. Which sounds tastier?`
      : 'Our toasts are currently sold out, sorry!';
    recordTurn(sessionId, history, message, reply);
    return { reply };
  }

  if (/\bcoffees?\b/i.test(lowerMsg)) {
    const reply = 'Would you like a hot coffee like Cappuccino or Signature Filter Coffee, or something chilled like Classic Cold Coffee or Classic Cold Brew?';
    recordTurn(sessionId, history, message, reply);
    return { reply };
  }

  if (/\b(drink|drinks|beverage|beverages|something to drink)\b/i.test(lowerMsg)) {
    const reply = 'Are you in the mood for a hot drink like Cappuccino or Masala Chai, or something chilled like Cold Brew or Lemonade?';
    recordTurn(sessionId, history, message, reply);
    return { reply };
  }

  if (/can'?t (figure out|decide)|don'?t know what|not sure what|what should i (get|order|have)|help me (choose|decide)|surprise me|suggest something|recommend something|confused/i.test(lowerMsg)) {
    logActivity('Luma -> Mood Discovery: Customer is undecided.');
    const reply = 'Are you in the mood for something hot to warm you up, or a refreshing cold beverage? And would you like a warm bite with that?';
    recordTurn(sessionId, history, message, reply);
    return { reply };
  }

  if (/\b(hot|warm|steaming)\b/i.test(lowerMsg)) {
    logActivity('Luma -> Mood Recommendation: Hot beverage mood detected.');
    const recs = recommendInStock('hot', stockState, menuItems, logActivity);
    const reply = recs.length > 0
      ? `For something warm, I recommend our velvety ${recs.join(' or ')}. Which one would you like?`
      : 'Our freshly brewed Signature Filter Coffee is perfect for a warm pick-me-up. Shall I get that started?';
    recordTurn(sessionId, history, message, reply);
    return { reply };
  }

  if (/\b(cold|chilled|refreshing|iced|cool)\b/i.test(lowerMsg)) {
    logActivity('Luma -> Mood Recommendation: Cold beverage mood detected.');
    const recs = recommendInStock('cold', stockState, menuItems, logActivity);
    const reply = recs.length > 0
      ? `For something chilled, our ${recs.join(' or ')} is wonderful! Which one sounds best to you?`
      : 'Our Classic Cold Brew is chilled and refreshing. Shall I prepare one for you?';
    recordTurn(sessionId, history, message, reply);
    return { reply };
  }

  if (/\b(hungry|something to eat|food|snack|bite|breakfast|lunch)\b/i.test(lowerMsg)) {
    logActivity('Luma -> Mood Recommendation: Food mood detected.');
    const recs = recommendInStock('food', stockState, menuItems, logActivity);
    const reply = recs.length > 0
      ? `For a warm bite, our ${recs.join(' or ')} is a café favorite! Would you like to order one?`
      : 'Our toasted Paneer Tikka Sandwich is hot and crisp. Would you like an order?';
    recordTurn(sessionId, history, message, reply);
    return { reply };
  }

  if (/\b(sweet|dessert|sugar)\b/i.test(lowerMsg)) {
    logActivity('Luma -> Mood Recommendation: Sweet mood detected.');
    const reply = 'Our warm Classic Pancake with golden syrup is delightfully sweet! Would you like a plate of pancakes?';
    recordTurn(sessionId, history, message, reply);
    return { reply };
  }

  // 7. Menu / Nutrition / Flavor / Price / General Barista Inquiries
  if (/\b(protein|gym|workout|muscle)\b/i.test(lowerMsg)) {
    const highProtein = menuItems
      .filter(i => (stockState?.[i.id] || 0) > 0 && parseFloat(i.protein) >= 12)
      .sort((a, b) => parseFloat(b.protein) - parseFloat(a.protein));
    const reply = highProtein.length > 0
      ? `For high protein, try our ${highProtein[0].name} (${highProtein[0].protein} protein, ₹${highProtein[0].price}) or ${highProtein[1]?.name || 'Paneer Tikka Sandwich'}. Want me to add one?`
      : 'Our Paneer Tikka Sandwich (18g protein) and Tandoori Chicken Sandwich (28g protein) are great high-protein picks!';
    recordTurn(sessionId, history, message, reply);
    return { reply };
  }

  if (/\b(keto|low cal|calorie|calories|diet|sugar free|sugar-free|no sugar|light|healthy)\b/i.test(lowerMsg)) {
    const reply = 'For zero or minimal sugar, our Americano / Espresso is just 5 kcal and Classic Cold Brew is 10 kcal. Would you like one of those?';
    recordTurn(sessionId, history, message, reply);
    return { reply };
  }

  if (/\b(spicy|spice|chilli|chili|tangy|strong|caffeine|sleepy|tired|awake|energy)\b/i.test(lowerMsg)) {
    if (/\b(strong|caffeine|sleepy|tired|awake|energy)\b/i.test(lowerMsg)) {
      const reply = 'If you need a strong kick, go for our double-shot Americano / Espresso (₹120) or our 18-hour Classic Cold Brew (₹180). Which sounds better?';
      recordTurn(sessionId, history, message, reply);
      return { reply };
    }
    const reply = 'If you like a bit of spice, our Chilli Cheese Garlic Toast or Paneer Tikka Sandwich hits the spot! Want me to start one?';
    recordTurn(sessionId, history, message, reply);
    return { reply };
  }

  if (/\b(price|cost|how much|cheap|cheapest|budget|under)\b/i.test(lowerMsg)) {
    const reply = 'Drinks start at ₹90 for Masala Chai Latte and ₹110 for Signature Filter Coffee, while bites start at ₹150. Which item would you like the exact price for?';
    recordTurn(sessionId, history, message, reply);
    return { reply };
  }

  if (/\b(veg|vegetarian)\b/i.test(lowerMsg)) {
    const vegFood = menuItems.filter(i => i.isFood && i.type === 'veg' && (stockState?.[i.id] || 0) > 0).map(i => i.name);
    const reply = vegFood.length > 0
      ? `Our veg food options are ${vegFood.join(', ')}, and all our coffees and chai are vegetarian too! What catches your eye?`
      : 'All our beverages and veg specials are available! What would you like?';
    recordTurn(sessionId, history, message, reply);
    return { reply };
  }

  if (/\b(menu|what do you have|options|list|serve|available)\b/i.test(lowerMsg)) {
    const reply = 'We have hot brews like Cappuccino and Masala Chai, chilled Cold Coffee and Cold Brew, plus sandwiches, pancakes, and toasties. What sounds good?';
    recordTurn(sessionId, history, message, reply);
    return { reply };
  }

  if (/\b(hi|hello|hey|namaste|good morning|good afternoon|good evening)\b/i.test(lowerMsg)) {
    const reply = 'Hi there! Welcome to The Brew Room. Tell me whatever you feel like having or ask me anything about the menu!';
    recordTurn(sessionId, history, message, reply);
    return { reply };
  }

  if (/\b(thank|thanks|awesome|great|bye|goodbye)\b/i.test(lowerMsg)) {
    const reply = "You're very welcome! Enjoy your time at The Brew Room — just talk to me whenever you need anything else.";
    recordTurn(sessionId, history, message, reply);
    return { reply };
  }

  const fallbackReply = hasPending
    ? `You currently have ${pendingOrders.get(sessionId).itemSummary} ready to confirm. Say "yes" to place it, name anything else to add, or "cancel".`
    : "Tell me what you're in the mood for — a strong espresso, chilled cold brew, spicy toast, or high-protein sandwich — and I'll sort you out!";
  recordTurn(sessionId, history, message, fallbackReply);
  return { reply: fallbackReply };
}

/**
 * Orchestrator Main Entrypoint
 */
export async function handleCustomerMessage({
  message,
  sessionId = 'default_session',
  visitorKey = 'visitor_1',
  stockState,
  menuItems,
  preparingOrders,
  placeOrderCallback,
  apiKey,
  modelName = 'gemini-2.5-flash'
}) {
  const activityLogs = [];
  const logActivity = (msg) => {
    recordAgentHandover(msg);
    activityLogs.push(`[${new Date().toLocaleTimeString()}] ${msg}`);
  };

  const rateLimitStatus = checkRateLimit(visitorKey);
  if (!rateLimitStatus.allowed) {
    logActivity('Luma: Rate limit reached (30/hr). Shielding customer.');
    return {
      reply: 'I need a quick breather, please try again in a minute.',
      activityLogs
    };
  }

  const lowerMsg = (message || '').toLowerCase().trim();
  if (!lowerMsg) {
    return {
      reply: "I didn't catch that — what can I craft for you today?",
      activityLogs
    };
  }

  const history = conversationHistories.get(sessionId) || [];
  const pendingOrder = pendingOrders.get(sessionId) || null;
  const menuContext = buildMenuContext(menuItems, stockState);

  // 1. Primary Autonomous Brain: Gemini reasons with full menu + history + pending state
  const aiDecision = await thinkWithGeminiAgent({
    message,
    history,
    pendingOrder,
    menuContext,
    apiKey,
    modelName,
    logActivity
  });

  if (aiDecision && !aiDecision.rateLimited) {
    const normalizedItems = normalizeItemsAgainstMenu(aiDecision.items, menuItems);

    if (aiDecision.action === 'confirm_order') {
      if (pendingOrders.has(sessionId)) {
        const committed = await commitPendingOrder({
          sessionId,
          message,
          history,
          stockState,
          menuItems,
          placeOrderCallback,
          logActivity
        });
        return { ...committed, activityLogs };
      }
      // If Gemini inferred confirm on first turn along with items, ask for confirmation cleanly
      if (normalizedItems.length > 0) {
        const proposal = preparePendingOrderResponse({
          candidateItems: normalizedItems,
          sessionId,
          message,
          history,
          stockState,
          menuItems,
          preparingOrders,
          logActivity
        });
        return { ...proposal, activityLogs };
      }
    }

    if (aiDecision.action === 'cancel_order') {
      pendingOrders.delete(sessionId);
      const reply = aiDecision.reply || 'No problem at all! What would you like from the menu instead?';
      recordTurn(sessionId, history, message, reply);
      return { reply, orderCancelled: true, activityLogs };
    }

    if (aiDecision.action === 'set_order' && normalizedItems.length > 0) {
      const proposal = preparePendingOrderResponse({
        candidateItems: normalizedItems,
        sessionId,
        message,
        history,
        stockState,
        menuItems,
        preparingOrders,
        logActivity,
        customLeadReply: aiDecision.reply
      });
      return { ...proposal, activityLogs };
    }

    if (aiDecision.action === 'add_items' && normalizedItems.length > 0) {
      const candidateItems = pendingOrder
        ? mergeOrderItems(pendingOrder.items, normalizedItems, menuItems)
        : normalizedItems;
      const proposal = preparePendingOrderResponse({
        candidateItems,
        sessionId,
        message,
        history,
        stockState,
        menuItems,
        preparingOrders,
        logActivity,
        prefixVerb: pendingOrder ? 'Added! You now have' : 'I have',
        customLeadReply: aiDecision.reply
      });
      return { ...proposal, activityLogs };
    }

    if (aiDecision.action === 'remove_items' && pendingOrder && normalizedItems.length > 0) {
      const remaining = removeOrderItems(pendingOrder.items, normalizedItems, menuItems);
      if (remaining.length === 0) {
        pendingOrders.delete(sessionId);
        const reply = aiDecision.reply || 'Removed! Your order is clear. What would you like instead?';
        recordTurn(sessionId, history, message, reply);
        return { reply, orderCancelled: true, activityLogs };
      }
      const proposal = preparePendingOrderResponse({
        candidateItems: remaining,
        sessionId,
        message,
        history,
        stockState,
        menuItems,
        preparingOrders,
        logActivity,
        prefixVerb: 'Updated! You now have',
        customLeadReply: aiDecision.reply
      });
      return { ...proposal, activityLogs };
    }

    if (aiDecision.action === 'tell_pun') {
      const pun = getRandomPun(logActivity);
      recordTurn(sessionId, history, message, pun);
      return { reply: pun, activityLogs };
    }

    // Conversational reply (chat, mood guidance, nutrition/menu answers)
    const chatReply = aiDecision.reply || "I'm right here! What would you like from The Brew Room today?";
    recordTurn(sessionId, history, message, chatReply);
    return {
      reply: chatReply,
      awaitingConfirmation: Boolean(pendingOrder),
      pendingOrder: pendingOrder
        ? { items: pendingOrder.items, total: pendingOrder.total, waitMinutes: pendingOrder.waitMinutes }
        : null,
      activityLogs
    };
  }

  // 2. Resilient Deterministic Agent Fallback (offline / quota-capped / API error)
  const localResult = await runLocalFallbackAgent({
    message,
    lowerMsg,
    sessionId,
    history,
    stockState,
    menuItems,
    preparingOrders,
    placeOrderCallback,
    logActivity
  });
  return { ...localResult, activityLogs };
}
