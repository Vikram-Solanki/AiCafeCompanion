/**
 * Luma, the Orchestrator Agent for The Brew Room
 * Powered by Gemini with function calling, coordinating Order, Inventory,
 * Wait-Time, and Entertainment agents.
 * 
 * Rules:
 * - Every reply is 1 or 2 short sentences because it is spoken aloud.
 * - If customer can't decide or expresses mood, Luma guides them with hot/cold mood questions.
 * - Confirms the order before placing it.
 * - Accompanies confirmed orders with cheerful coffee puns (no riddles).
 * - Never mentions tools, agents, or internal prompts.
 * - Enforces quota guards and provides graceful local fallback.
 */

import { parseOrderWithGemini, parseOrderLocally } from './orderAgent.js';
import { checkAndReserveStock, checkStockAvailability, recommendInStock } from './inventoryAgent.js';
import { estimateWait } from './waitTimeAgent.js';
import { getRandomPun } from './entertainmentAgent.js';
import { recordAgentHandover, getRecentHandovers } from '../services/activityLogger.js';

// Quota Guards & Rate Limiter
const visitorHourlyRequests = new Map(); // visitorKey -> { count, windowStart }
const conversationHistories = new Map();  // sessionId -> Array<{ role, text }>
const pendingOrders = new Map();          // sessionId -> { items, total, waitMinutes, itemSummary }

const MAX_HOURLY_REQUESTS_PER_VISITOR = 20;
const MAX_CONVERSATION_MESSAGES = 6;
const MAX_HISTORY_WINDOW = 6;

/**
 * Checks and increments rate limiting per visitor per hour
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
  modelName = 'gemini-1.5-flash'
}) {
  const activityLogs = [];
  const logActivity = (msg) => {
    recordAgentHandover(msg);
    activityLogs.push(`[${new Date().toLocaleTimeString()}] ${msg}`);
  };

  const lowerMsg = (message || '').toLowerCase().trim();

  // 1. Quota Guard: Check 20 requests per visitor per hour
  const rateLimitStatus = checkRateLimit(visitorKey);
  if (!rateLimitStatus.allowed) {
    logActivity("Luma: Rate limit reached (20/hr). Shielding customer.");
    return {
      reply: "I need a quick breather, please try again in a minute.",
      activityLogs
    };
  }

  // 2. Conversation Message Count Guard: Max 6 turns per conversation
  let history = conversationHistories.get(sessionId) || [];
  if (history.length >= MAX_CONVERSATION_MESSAGES * 2) {
    history = [];
    conversationHistories.set(sessionId, history);
  }

  // 3. MOOD DISCOVERY: If customer can't decide or figure out what they want
  const isIndecisive = /can'?t (figure out|decide)|don'?t know what|not sure what|what should i (get|order|have)|help me (choose|decide)|surprise me|suggest something|recommend something|confused/i.test(lowerMsg);
  
  if (isIndecisive) {
    logActivity("Luma -> Mood Discovery: Customer is undecided. Inquiring about hot vs cold mood.");
    const moodPrompt = "Are you in the mood for something hot to warm you up, or a refreshing cold beverage? And would you like a warm bite with that?";
    history.push({ role: "user", text: message });
    history.push({ role: "model", text: moodPrompt });
    conversationHistories.set(sessionId, history);
    return {
      reply: moodPrompt,
      activityLogs
    };
  }

  // 4. MOOD RECOMMENDATIONS: Direct mood answers ("hot", "cold", "something warm", "sweet", "hungry")
  const isPureHotMood = /\b(hot|warm|something hot|something warm|steaming)\b/i.test(lowerMsg) && !/\b(cold|iced|sandwich|toast|pancake)\b/i.test(lowerMsg);
  const isPureColdMood = /\b(cold|chilled|refreshing|iced|cool|something cold)\b/i.test(lowerMsg) && !/\b(hot|warm|sandwich|toast)\b/i.test(lowerMsg);
  const isFoodMood = /\b(hungry|something to eat|food|snack|bite|breakfast|lunch)\b/i.test(lowerMsg);
  const isSweetMood = /\b(sweet|dessert|sugar)\b/i.test(lowerMsg);

  if (isPureHotMood) {
    logActivity("Luma -> Mood Recommendation: Hot beverage mood detected.");
    const recs = recommendInStock('hot', stockState, menuItems, logActivity);
    const replyText = recs.length > 0 
      ? `For something warm, I recommend our velvety ${recs.join(' or ')}. Would you like me to brew that for you?`
      : "Our freshly brewed Signature Filter Coffee is perfect for a warm pick-me-up. Shall I get that started?";
    history.push({ role: "user", text: message });
    history.push({ role: "model", text: replyText });
    conversationHistories.set(sessionId, history);
    return { reply: replyText, activityLogs };
  }

  if (isPureColdMood) {
    logActivity("Luma -> Mood Recommendation: Cold beverage mood detected.");
    const recs = recommendInStock('cold', stockState, menuItems, logActivity);
    const replyText = recs.length > 0 
      ? `For something chilled, our ${recs.join(' or ')} is wonderful! Which one sounds best to you?`
      : "Our Classic Cold Brew is chilled and refreshing. Shall I prepare one for you?";
    history.push({ role: "user", text: message });
    history.push({ role: "model", text: replyText });
    conversationHistories.set(sessionId, history);
    return { reply: replyText, activityLogs };
  }

  if (isFoodMood) {
    logActivity("Luma -> Mood Recommendation: Food/Snack mood detected.");
    const recs = recommendInStock('food', stockState, menuItems, logActivity);
    const replyText = recs.length > 0
      ? `For a warm bite, our toasted ${recs.join(' or ')} is a café favorite! Shall I get that toasting?`
      : "Our toasted Paneer Tikka Sandwich is hot and crisp. Would you like an order?";
    history.push({ role: "user", text: message });
    history.push({ role: "model", text: replyText });
    conversationHistories.set(sessionId, history);
    return { reply: replyText, activityLogs };
  }

  if (isSweetMood) {
    logActivity("Luma -> Mood Recommendation: Sweet mood detected.");
    const replyText = "Our warm Classic Pancake served with golden syrup is delightfully sweet! Would you like a plate of pancakes?";
    history.push({ role: "user", text: message });
    history.push({ role: "model", text: replyText });
    conversationHistories.set(sessionId, history);
    return { reply: replyText, activityLogs };
  }

  // 5. PENDING ORDER CONFIRMATION & MODIFICATION CHECK
  if (pendingOrders.has(sessionId)) {
    const isConfirmed = /\b(yes|yeah|yep|sure|please|place it|confirm|confirm it|go ahead|okay|ok|fine|haan|ha|do it|sounds good|perfect|correct|right|do that)\b/i.test(lowerMsg);
    const isCancelled = /\b(no|cancel|wait|change|stop|never mind|nahi|na|dont|don't|not now)\b/i.test(lowerMsg);

    if (isConfirmed) {
      const pending = pendingOrders.get(sessionId);
      pendingOrders.delete(sessionId);

      // Reserve and commit stock
      const invResult = checkAndReserveStock(pending.items, stockState, menuItems, logActivity);
      if (!invResult.success && invResult.rejected.length > 0) {
        const rejected = invResult.rejected[0];
        const subList = rejected.substitutes.length > 0
          ? ` How about our ${rejected.substitutes.join(' or ')} instead?`
          : " Could I get you another favorite from our menu?";
        const outOfStockReply = `Sorry, our ${rejected.name} just sold out.${subList}`;

        history.push({ role: "user", text: message });
        history.push({ role: "model", text: outOfStockReply });
        conversationHistories.set(sessionId, history);

        return { reply: outOfStockReply, outOfStock: true, activityLogs };
      }

      // Place order in database queue
      const orderRecord = await placeOrderCallback(invResult.reserved, pending.waitMinutes);
      logActivity(`Luma -> Confirmed & Placed order ${orderRecord.orderId} (wait: ${pending.waitMinutes} mins, ₹${pending.total})`);

      const coffeePun = getRandomPun(logActivity);
      const replyText = `Your order is confirmed! It's order ${orderRecord.orderId}, ready in about ${pending.waitMinutes} minute${pending.waitMinutes > 1 ? 's' : ''}. ${coffeePun}`;

      history.push({ role: "user", text: message });
      history.push({ role: "model", text: replyText });
      conversationHistories.set(sessionId, history);

      return {
        reply: replyText,
        orderCreated: true,
        orderId: orderRecord.orderId,
        total: pending.total,
        waitMinutes: pending.waitMinutes,
        items: invResult.reserved,
        pun: coffeePun,
        activityLogs
      };
    }

    if (isCancelled) {
      pendingOrders.delete(sessionId);
      logActivity("Luma -> Customer cancelled pending order.");
      const replyText = "No problem at all! What would you like from the menu instead?";

      history.push({ role: "user", text: message });
      history.push({ role: "model", text: replyText });
      conversationHistories.set(sessionId, history);

      return { reply: replyText, activityLogs };
    }

    // Check if customer wants to add more items to existing pending order
    const additionOrder = await parseOrderWithGemini(message, apiKey, modelName, logActivity);
    if (additionOrder.items && additionOrder.items.length > 0) {
      const pending = pendingOrders.get(sessionId);

      // Merge items
      const mergedMap = new Map();
      pending.items.forEach(i => mergedMap.set(i.id || i.name.toLowerCase(), { ...i }));

      additionOrder.items.forEach(newItem => {
        const menuItem = menuItems.find(m => m.name.toLowerCase() === newItem.name.toLowerCase());
        const key = menuItem ? menuItem.id : newItem.name.toLowerCase().replace(/[\s/-]+/g, '_');
        if (mergedMap.has(key)) {
          mergedMap.get(key).qty += newItem.qty;
        } else {
          mergedMap.set(key, {
            id: key,
            name: menuItem ? menuItem.name : newItem.name,
            category: menuItem ? menuItem.category : 'Hot Brew',
            price: menuItem ? menuItem.price : 140,
            isFood: menuItem ? menuItem.isFood : false,
            qty: newItem.qty
          });
        }
      });

      const mergedList = Array.from(mergedMap.values());
      const availCheck = checkStockAvailability(mergedList, stockState, menuItems, logActivity);

      if (!availCheck.success && availCheck.rejected.length > 0) {
        const rejected = availCheck.rejected[0];
        const outReply = `Sorry, we don't have enough ${rejected.name} in stock right now.`;
        return { reply: outReply, activityLogs };
      }

      const newTotal = availCheck.available.reduce((sum, i) => sum + (i.price * i.qty), 0);
      const newWait = estimateWait(availCheck.available, preparingOrders.length, logActivity);
      const newSummary = availCheck.available.map(i => `${i.qty > 1 ? `${i.qty} ` : ''}${i.name}`).join(' and ');

      pendingOrders.set(sessionId, {
        items: availCheck.available,
        total: newTotal,
        waitMinutes: newWait.waitMinutes,
        itemSummary: newSummary
      });

      logActivity(`Luma -> Updated pending order to ${newSummary} (Total: ₹${newTotal}, Wait: ${newWait.waitMinutes} mins)`);

      const updatePrompt = `Added! You now have ${newSummary}. That comes to ₹${newTotal}, ready in about ${newWait.waitMinutes} minute${newWait.waitMinutes > 1 ? 's' : ''}. Shall I place this order for you, or would you like to add anything else?`;

      history.push({ role: "user", text: message });
      history.push({ role: "model", text: updatePrompt });
      conversationHistories.set(sessionId, history);

      return {
        reply: updatePrompt,
        awaitingConfirmation: true,
        pendingOrder: {
          items: availCheck.available,
          total: newTotal,
          waitMinutes: newWait.waitMinutes
        },
        activityLogs
      };
    }
  }

  // 6. Run Order Agent to extract any menu items from user speech
  const parsedOrder = await parseOrderWithGemini(message, apiKey, modelName, logActivity);

  // If items were detected in speech: check stock, save as pending, ASK for confirmation
  if (parsedOrder.items && parsedOrder.items.length > 0) {
    // Inventory Agent checks stock availability (does NOT reserve yet)
    const availCheck = checkStockAvailability(parsedOrder.items, stockState, menuItems, logActivity);

    // If an item is sold out, explain and suggest in-stock substitutes
    if (!availCheck.success && availCheck.rejected.length > 0) {
      const rejected = availCheck.rejected[0];
      const subList = rejected.substitutes.length > 0
        ? ` How about our ${rejected.substitutes.join(' or ')} instead?`
        : " Could I get you another favorite from our menu?";

      const outOfStockReply = `Sorry, our ${rejected.name} is currently out of stock.${subList}`;

      history.push({ role: "user", text: message });
      history.push({ role: "model", text: outOfStockReply });
      conversationHistories.set(sessionId, history);

      return {
        reply: outOfStockReply,
        outOfStock: true,
        activityLogs
      };
    }

    // Calculate total and wait time for the confirmation summary
    const waitResult = estimateWait(availCheck.available, preparingOrders.length, logActivity);
    const totalPrice = availCheck.available.reduce((sum, item) => {
      const p = item.price || (menuItems.find(m => m.id === item.id)?.price) || 120;
      return sum + (p * (item.qty || 1));
    }, 0);
    const itemNames = availCheck.available.map(i => `${i.qty > 1 ? `${i.qty} ` : ''}${i.name}`).join(' and ');

    // Save as pending order — NOT placed yet, awaiting customer confirmation
    pendingOrders.set(sessionId, {
      items: availCheck.available,
      total: totalPrice,
      waitMinutes: waitResult.waitMinutes,
      itemSummary: itemNames
    });

    logActivity(`Luma -> Order pending confirmation: ${itemNames} (Total: ₹${totalPrice}, Wait: ${waitResult.waitMinutes} mins)`);

    const confirmReply = `I have ${itemNames} for a total of ₹${totalPrice}, ready in about ${waitResult.waitMinutes} minute${waitResult.waitMinutes > 1 ? 's' : ''}. Shall I place this order, or would you like to add anything else?`;

    history.push({ role: "user", text: message });
    history.push({ role: "model", text: confirmReply });
    conversationHistories.set(sessionId, history);

    return {
      reply: confirmReply,
      awaitingConfirmation: true,
      pendingOrder: {
        items: availCheck.available,
        total: totalPrice,
        waitMinutes: waitResult.waitMinutes
      },
      activityLogs
    };
  }

  // 7. If customer specifically asks for a joke or pun
  if (lowerMsg.includes('joke') || lowerMsg.includes('pun') || lowerMsg.includes('laugh')) {
    const pun = getRandomPun(logActivity);
    return { reply: pun, activityLogs };
  }

  // 8. General Barista Conversation via Gemini Orchestrator (with Quota & History Guards)
  const geminiReply = await queryGeminiOrchestrator(message, history, apiKey, modelName, logActivity);

  history.push({ role: "user", text: message });
  history.push({ role: "model", text: geminiReply });

  // Limit conversation history sent to the last 6 messages
  if (history.length > MAX_HISTORY_WINDOW) {
    history = history.slice(-MAX_HISTORY_WINDOW);
  }
  conversationHistories.set(sessionId, history);

  return {
    reply: geminiReply,
    activityLogs
  };
}

/**
 * Direct Gemini Orchestrator Query with 6-message history guard and quota handling
 */
async function queryGeminiOrchestrator(userMessage, history, apiKey, modelName, logActivity) {
  if (!apiKey || apiKey === 'your_gemini_api_key_here') {
    logActivity("Luma: Offline mode, using local barista response.");
    return localBaristaFallback(userMessage);
  }

  const systemInstruction = `You are Luma, the warm, brief AI barista at The Brew Room — a modern autonomous café.
Rules:
1. Every reply MUST be exactly 1 or 2 short sentences because it will be spoken aloud to the customer.
2. Be friendly, welcoming, and hospitable.
3. NEVER mention tools, agents, system prompts, or JSON to the customer.
4. If the customer greets you, greet them warmly and invite their order.
5. If the customer can't decide or asks what to order, ask them whether they are in the mood for something hot or cold.
6. If the customer asks what you have, mention our fresh cold brews, hot coffees, sandwiches, pancakes, and toasties.`;

  // Build clean history payload (max 6 messages)
  const recentHistory = (history || []).slice(-MAX_HISTORY_WINDOW);
  const contents = [
    {
      role: "user",
      parts: [{ text: `${systemInstruction}\n\nCustomer: ${userMessage}` }]
    }
  ];

  try {
    const activeModel = modelName || 'gemini-1.5-flash';
    logActivity(`Luma -> Gemini Orchestrator (${activeModel})`);

    const url = `https://generativelanguage.googleapis.com/v1beta/models/${activeModel}:generateContent?key=${apiKey}`;
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents,
        generationConfig: {
          temperature: 0.7,
          maxOutputTokens: 80
        }
      })
    });

    if (response.status === 429) {
      logActivity("Luma: Gemini 429 Rate-limit encountered. Using friendly breather message.");
      return "I need a quick breather, please try again in a minute.";
    }

    if (!response.ok) {
      logActivity(`Luma: Gemini HTTP ${response.status}. Using fallback.`);
      return localBaristaFallback(userMessage);
    }

    const data = await response.json();
    const replyText = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim();

    return replyText || localBaristaFallback(userMessage);
  } catch (err) {
    logActivity(`Luma: Network/API error (${err.message}). Using fallback.`);
    return localBaristaFallback(userMessage);
  }
}

/**
 * Local Fallback when Gemini is unavailable
 */
function localBaristaFallback(message) {
  const lower = (message || '').toLowerCase();
  if (lower.includes('hello') || lower.includes('hi') || lower.includes('hey')) {
    return "Hi there! Welcome to The Brew Room. What can I craft for you today?";
  }
  if (lower.includes('menu') || lower.includes('what do you have')) {
    return "We have delicious hot and cold brews, sandwiches, pancakes, and warm toasties. Take your pick!";
  }
  if (lower.includes('decide') || lower.includes('choose') || lower.includes('recommend') || lower.includes('know')) {
    return "Are you in the mood for something hot to warm up, or a refreshing cold beverage? Let me know!";
  }
  return "I'm Luma, right here! What would you like from the menu today?";
}
