/**
 * Order Agent for The Brew Room
 * Dedicated Gemini call that extracts ordered items into strict JSON.
 * Understands natural phrases, Hinglish ("ek chai", "do cold coffee"),
 * quantity changes ("make it three"), cancellations, and menu variations.
 */

import { callGemini } from '../services/geminiClient.js';

const EXACT_MENU_NAMES = [
  "Cappuccino",
  "Signature Filter Coffee",
  "Americano / Espresso",
  "Masala Chai Latte",
  "Classic Cold Coffee",
  "Classic Cold Brew",
  "Classic Lemonade",
  "Paneer Tikka Sandwich",
  "Tandoori Chicken Sandwich",
  "Classic Pancake",
  "Chilli Cheese Garlic Toast",
  "Chicken and Cheese Toasties"
];

/**
 * Parses user speech using Gemini (with fast local fallback)
 * @param {string} userSentence - The transcript of what the customer said
 * @param {string} apiKey - Gemini API Key (kept strictly on server)
 * @param {string} modelName - Gemini model name
 * @param {Function} logCallback - Handover activity logger for ?debug=1
 * @returns {Promise<{items: Array<{name: string, qty: number}>, unclear: string}>}
 */
export async function parseOrderWithGemini(userSentence, apiKey, modelName, logCallback) {
  if (!userSentence || !userSentence.trim()) {
    return { items: [], unclear: "" };
  }

  // If customer is just expressing mood or asking for advice, do not parse as an order item
  const lower = userSentence.toLowerCase().trim();
  const isPureMoodOrInquiry = /^(hot|cold|warm|chilled|something hot|something cold|i don't know|i dont know|not sure|help me|surprise me|what should i|can't decide|cant decide|recommend|suggest|what do you have)\b/i.test(lower) &&
    !EXACT_MENU_NAMES.some(name => lower.includes(name.toLowerCase()));

  if (isPureMoodOrInquiry) {
    return { items: [], unclear: userSentence };
  }

  // If API key is missing, immediately use local natural parser
  if (!apiKey || apiKey === 'your_gemini_api_key_here') {
    return parseOrderLocally(userSentence, logCallback);
  }

  const prompt = `You are a specialist Order Parsing Agent for The Brew Room.
Extract ordered items from the customer sentence into structured JSON.

The 12 EXACT menu names are:
1. Cappuccino
2. Signature Filter Coffee
3. Americano / Espresso
4. Masala Chai Latte
5. Classic Cold Coffee
6. Classic Cold Brew
7. Classic Lemonade
8. Paneer Tikka Sandwich
9. Tandoori Chicken Sandwich
10. Classic Pancake
11. Chilli Cheese Garlic Toast
12. Chicken and Cheese Toasties

Rules:
- Map common aliases and Hinglish naturally:
  * "masala chai", "chai", "chai latte", "tea", "ek chai" -> "Masala Chai Latte"
  * "cold coffee", "do cold coffee", "iced coffee" -> "Classic Cold Coffee"
  * "cold brew", "iced brew" -> "Classic Cold Brew"
  * "filter coffee", "kaapi", "south indian coffee" -> "Signature Filter Coffee"
  * "cappuccino", "capuccino" -> "Cappuccino"
  * "espresso", "expresso", "americano", "black coffee" -> "Americano / Espresso"
  * "lemonade", "nimbu paani" -> "Classic Lemonade"
  * "paneer sandwich", "paneer tikka sandwich", "veg sandwich" -> "Paneer Tikka Sandwich"
  * "chicken sandwich", "non-veg sandwich", "tandoori sandwich" -> "Tandoori Chicken Sandwich"
  * "pancake", "pancakes" -> "Classic Pancake"
  * "garlic toast", "chilli cheese toast", "chilli cheese garlic toast" -> "Chilli Cheese Garlic Toast"
  * "toasties", "chicken toasties", "cheese toasties", "chicken cheese toasties" -> "Chicken and Cheese Toasties"
- Quantities: English ("one", "two", "three", "1", "2") and Hindi ("ek" = 1, "do" = 2, "teen" = 3, "chaar" = 4). Default quantity is 1.
- Multiple items: If user mentions multiple items (e.g., "one cappuccino and a sandwich"), extract ALL of them into the "items" array.
- DO NOT invent items outside the 12 menu items.
- If customer is stating a mood (e.g. "I want something hot", "what's good?", "I don't know"), return items as [] and put their text in "unclear".
- Return STRICT JSON ONLY (no markdown backticks, no comments, no extra words):
{"items":[{"name":"<exact menu name>","qty":1}],"unclear":""}

Customer sentence: "${userSentence}"`;

  try {
    const result = await callGemini({
      apiKey,
      preferredModel: modelName || 'gemini-2.5-flash',
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0.1,
        maxOutputTokens: 150,
        responseMimeType: "application/json"
      }
    });

    if (!result.ok) {
      console.warn(`[OrderAgent Gemini ${result.error || result.status}], using local fallback.`);
      return parseOrderLocally(userSentence, logCallback);
    }

    let rawText = result.text || '{}';
    
    // Clean any accidental markdown code fence
    rawText = rawText.replace(/```json/gi, '').replace(/```/g, '').trim();
    const parsed = JSON.parse(rawText);

    // Validate matched items belong to the 12 exact menu names
    const validItems = (parsed.items || []).filter(item => 
      EXACT_MENU_NAMES.includes(item.name) && (item.qty = parseInt(item.qty, 10) || 1)
    );

    const logSummary = validItems.map(i => `${i.qty} ${i.name}`).join(', ');
    if (logCallback) {
      logCallback(`Luma -> Order Agent: parsed ${logSummary || (parsed.unclear ? `unclear: "${parsed.unclear}"` : 'no items')}`);
    }

    return {
      items: validItems,
      unclear: parsed.unclear || ""
    };
  } catch (err) {
    console.error('[OrderAgent Gemini Error]', err.message);
    return parseOrderLocally(userSentence, logCallback);
  }
}

/**
 * Local Natural Keyword and Hinglish Fallback Parser
 */
export function parseOrderLocally(userSentence, logCallback) {
  const lower = (userSentence || '').toLowerCase();
  const foundItems = [];

  const numberMap = {
    'one': 1, '1': 1, 'a': 1, 'an': 1, 'ek': 1,
    'two': 2, '2': 2, 'do': 2,
    'three': 3, '3': 3, 'teen': 3,
    'four': 4, '4': 4, 'chaar': 4,
    'five': 5, '5': 5, 'paanch': 5
  };

  const patterns = [
    { name: "Masala Chai Latte", regex: /\b(one|two|three|four|five|1|2|3|4|5|ek|do|teen|chaar|paanch|a|an)?\s*(?:cups?\s+of\s+)?(?:masala\s+chai\s+lattes?|masala\s+chai|chai\s+lattes?|chais?|teas?)\b/i },
    { name: "Classic Cold Coffee", regex: /\b(one|two|three|four|five|1|2|3|4|5|ek|do|teen|chaar|paanch|a|an)?\s*(?:glasses?\s+of\s+)?(?:classic\s+cold\s+coffees?|cold\s+coffees?|iced\s+coffees?)\b/i },
    { name: "Classic Cold Brew", regex: /\b(one|two|three|four|five|1|2|3|4|5|ek|do|teen|chaar|paanch|a|an)?\s*(?:glasses?\s+of\s+)?(?:classic\s+cold\s+brews?|cold\s+brews?|iced\s+brews?)\b/i },
    { name: "Signature Filter Coffee", regex: /\b(one|two|three|four|five|1|2|3|4|5|ek|do|teen|chaar|paanch|a|an)?\s*(?:cups?\s+of\s+)?(?:signature\s+filter\s+coffees?|filter\s+coffees?|kaapis?)\b/i },
    { name: "Americano / Espresso", regex: /\b(one|two|three|four|five|1|2|3|4|5|ek|do|teen|chaar|paanch|a|an)?\s*(?:shots?\s+of\s+)?(?:americanos?|espressos?|expressos?|black\s+coffees?)\b/i },
    { name: "Classic Lemonade", regex: /\b(one|two|three|four|five|1|2|3|4|5|ek|do|teen|chaar|paanch|a|an)?\s*(?:glasses?\s+of\s+)?(?:classic\s+lemonades?|lemonades?|nimbu\s+paani)\b/i },
    { name: "Paneer Tikka Sandwich", regex: /\b(one|two|three|four|five|1|2|3|4|5|ek|do|teen|chaar|paanch|a|an)?\s*(?:paneer\s+tikka\s+sandwich(?:es)?|paneer\s+sandwich(?:es)?|paneer\s+tikka|paneer|veg\s+sandwich(?:es)?)\b/i },
    { name: "Tandoori Chicken Sandwich", regex: /\b(one|two|three|four|five|1|2|3|4|5|ek|do|teen|chaar|paanch|a|an)?\s*(?:tandoori\s+chicken\s+sandwich(?:es)?|tandoori\s+sandwich(?:es)?|tandoori\s+chicken|tandoori|chicken\s+sandwich(?:es)?|non[\s-]*veg\s+sandwich(?:es)?)\b/i },
    { name: "Classic Pancake", regex: /\b(one|two|three|four|five|1|2|3|4|5|ek|do|teen|chaar|paanch|a|an)?\s*(?:plates?\s+of\s+)?(?:classic\s+pancakes?|pancakes?)\b/i },
    { name: "Chilli Cheese Garlic Toast", regex: /\b(one|two|three|four|five|1|2|3|4|5|ek|do|teen|chaar|paanch|a|an)?\s*(?:chilli\s+cheese\s+garlic\s+toasts?|chilli\s+cheese\s+toasts?|garlic\s+toasts?|chilli\s+cheese|cheese\s+toasts?)\b/i },
    { name: "Chicken and Cheese Toasties", regex: /\b(one|two|three|four|five|1|2|3|4|5|ek|do|teen|chaar|paanch|a|an)?\s*(?:chicken\s+(?:and\s+)?cheese\s+toast(?:ie|y|ies)?|chicken\s+toast(?:ie|y|ies)?|cheese\s+toast(?:ie|y|ies)?|toasties)\b/i },
    { name: "Cappuccino", regex: /\b(one|two|three|four|five|1|2|3|4|5|ek|do|teen|chaar|paanch|a|an)?\s*(?:cups?\s+of\s+)?(?:cappuccinos?|capuccinos?)\b/i }
  ];

  for (const p of patterns) {
    const match = lower.match(p.regex);
    if (match) {
      let qty = 1;
      if (match[1]) {
        const qWord = match[1].toLowerCase().trim();
        if (numberMap[qWord]) qty = numberMap[qWord];
        else {
          const parsed = parseInt(qWord, 10);
          if (!isNaN(parsed) && parsed > 0) qty = parsed;
        }
      }
      foundItems.push({ name: p.name, qty });
    }
  }

  const logSummary = foundItems.map(i => `${i.qty} ${i.name}`).join(', ');
  if (logCallback) {
    logCallback(`Luma -> Order Agent (Local): parsed ${logSummary || 'no items'}`);
  }

  return {
    items: foundItems,
    unclear: foundItems.length === 0 && (lower.includes('want') || lower.includes('give me')) ? "Which item would you like?" : ""
  };
}
