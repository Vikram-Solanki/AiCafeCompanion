/**
 * Insights Agent for John's Autonomous Café Owner Dashboard
 * Powered by Gemini on the server-side.
 * Takes a compact JSON summary of pre-calculated KPIs (never raw orders)
 * and generates 3-5 concise plain-English business observations plus 1 high-impact action.
 * 
 * Features:
 * - 1-hour in-memory caching per period & filter
 * - Daily quota cap guard (DAILY_GEMINI_CAP, default 100)
 * - Deterministic template-based fallback if Gemini is unavailable or capped
 * - Handover logging to Central Activity Logger
 */

import { recordAgentHandover } from '../services/activityLogger.js';

// 1-Hour in-memory insights cache: cacheKey -> { insights, generatedAt }
const insightsCache = new Map();
const CACHE_DURATION_MS = 60 * 60 * 1000; // 1 hour

// Daily Gemini Call Cap tracker
let dailyCallsCount = 0;
let currentDayKey = new Date().toISOString().split('T')[0];

function checkDailyCap(capLimit = 100) {
  const today = new Date().toISOString().split('T')[0];
  if (today !== currentDayKey) {
    currentDayKey = today;
    dailyCallsCount = 0;
  }
  return dailyCallsCount < capLimit;
}

function incrementDailyCalls() {
  dailyCallsCount++;
}

/**
 * Generates AI Executive Insights for the Owner Dashboard
 */
export async function generateOwnerInsights(kpiSummary, {
  period = 'month',
  date = '',
  includeSample = true,
  apiKey = null,
  modelName = 'gemini-1.5-flash',
  dailyCap = 100
}) {
  const cacheKey = `${period}_${date || 'latest'}_sample_${includeSample}`;

  // Check 1-hour cache first
  const cached = insightsCache.get(cacheKey);
  if (cached && (Date.now() - cached.generatedAt) < CACHE_DURATION_MS) {
    recordAgentHandover(`Owner Dashboard -> Insights Agent: served cached insights for [${period}]`);
    return {
      cached: true,
      cachedAt: new Date(cached.generatedAt).toLocaleTimeString(),
      observations: cached.observations,
      suggestedAction: cached.suggestedAction,
      source: 'cache'
    };
  }

  // Build compact payload for Gemini (KPIs only, no raw order records)
  const compactKpiPayload = {
    period: kpiSummary.meta.period,
    range: kpiSummary.meta.currentRange.label,
    revenue: kpiSummary.money.revenue,
    revenueChangePercent: kpiSummary.money.revenueChange.rawPercent,
    orderCount: kpiSummary.money.orderCount,
    orderChangePercent: kpiSummary.money.orderCountChange.rawPercent,
    averageOrderValue: kpiSummary.money.aov,
    topSellers: kpiSummary.products.topSellers.slice(0, 3).map(p => `${p.name} (${p.unitsSold} sold)`),
    slowSellers: kpiSummary.products.slowestSellers.slice(0, 2).map(p => p.name),
    lowStockItems: kpiSummary.stock.lowStockAlerts.map(i => `${i.name}: ${i.currentUnits} left`),
    expectedTomorrow: kpiSummary.demand.expectedTomorrow.estimatedOrders,
    voiceVsTap: `Voice: ${kpiSummary.service.channels.voicePercent}%, Tap: ${kpiSummary.service.channels.tapPercent}%`,
    averageWaitMinutes: kpiSummary.service.avgWaitMinutes
  };

  // Check daily call cap
  const hasQuota = checkDailyCap(dailyCap);
  if (!hasQuota) {
    recordAgentHandover(`Owner Dashboard -> Insights Agent: DAILY_GEMINI_CAP (${dailyCap}) reached. Using template fallback.`);
    const fallback = generateTemplateInsights(compactKpiPayload);
    return { ...fallback, source: 'template_cap' };
  }

  // If no Gemini key is set, use deterministic template generator
  if (!apiKey || apiKey === 'your_gemini_api_key_here') {
    recordAgentHandover(`Owner Dashboard -> Insights Agent: no API key set. Generating rule-based insights.`);
    const fallback = generateTemplateInsights(compactKpiPayload);
    return { ...fallback, source: 'template_offline' };
  }

  // Query Gemini with compact KPI summary
  try {
    recordAgentHandover(`Owner Dashboard -> Insights Agent: requested AI analysis from Gemini (${modelName})`);
    incrementDailyCalls();

    const prompt = `You are the executive AI business analyst for "John's Autonomous Café".
Analyze this compact café KPI summary for the selected period:
${JSON.stringify(compactKpiPayload, null, 2)}

Provide your response in JSON format with:
1. "observations": an array of 3 to 5 concise, high-value plain-English bullet points highlighting revenue changes, product trends, channel adoption, and operational findings.
2. "suggestedAction": exactly one clear, high-priority operational recommendation (e.g. restock suggestion, marketing focus, or staffing/prep adjustment).

Format as valid JSON only:
{"observations": ["..."], "suggestedAction": "..."}`;

    const url = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${apiKey}`;
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 0.2,
          maxOutputTokens: 250,
          responseMimeType: "application/json"
        }
      })
    });

    if (!response.ok) {
      recordAgentHandover(`Owner Dashboard -> Insights Agent: Gemini HTTP ${response.status}. Using template fallback.`);
      return generateTemplateInsights(compactKpiPayload);
    }

    const data = await response.json();
    const raw = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || '{}';
    const parsed = JSON.parse(raw);

    const result = {
      observations: Array.isArray(parsed.observations) ? parsed.observations : [
        `Revenue reached ₹${compactKpiPayload.revenue.toLocaleString('en-IN')}, a change of ${compactKpiPayload.revenueChangePercent}%.`,
        `Top performer this period is ${compactKpiPayload.topSellers[0] || 'Cappuccino'}.`,
        `Customer ordering preference is currently ${compactKpiPayload.voiceVsTap}.`
      ],
      suggestedAction: parsed.suggestedAction || `Prepare for approximately ${compactKpiPayload.expectedTomorrow} orders tomorrow by verifying milk and bread stocks.`,
      source: 'gemini'
    };

    // Cache result for 1 hour
    insightsCache.set(cacheKey, {
      ...result,
      generatedAt: Date.now()
    });

    recordAgentHandover(`Insights Agent -> Owner Dashboard: successfully returned ${result.observations.length} observations + 1 action`);
    return result;
  } catch (err) {
    recordAgentHandover(`Insights Agent -> Error: ${err.message}. Using template fallback.`);
    return generateTemplateInsights(compactKpiPayload);
  }
}

/**
 * Deterministic template-based insights fallback
 */
function generateTemplateInsights(kpi) {
  const revDir = kpi.revenueChangePercent >= 0 ? 'up' : 'down';
  const obs = [
    `Total revenue for ${kpi.range} is ₹${kpi.revenue.toLocaleString('en-IN')}, moving ${revDir} ${Math.abs(kpi.revenueChangePercent)}% compared to the prior period.`,
    `Sales momentum was driven primarily by ${kpi.topSellers.slice(0, 2).join(' and ')}.`,
    `Digital channel adoption remained strong with ${kpi.voiceVsTap} ordering breakdown.`,
    `Average customer wait time clocked in at a steady ${kpi.averageWaitMinutes} minutes across ${kpi.orderCount.toLocaleString()} total orders.`
  ];

  if (kpi.lowStockItems.length > 0) {
    obs.push(`Attention needed on inventory: ${kpi.lowStockItems.slice(0, 2).join(', ')}.`);
  }

  let action = `Restock high-velocity items and prepare ingredients for roughly ${kpi.expectedTomorrow} expected orders tomorrow.`;
  if (kpi.lowStockItems.length > 0) {
    action = `Immediate restock recommended for ${kpi.lowStockItems[0].split(':')[0]} before tomorrow's expected ${kpi.expectedTomorrow} orders.`;
  }

  return {
    observations: obs,
    suggestedAction: action,
    source: 'template'
  };
}
