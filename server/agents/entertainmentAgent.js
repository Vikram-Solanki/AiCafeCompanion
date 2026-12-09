/**
 * Entertainment Agent for John's Autonomous Café
 * Serves 25 curated coffee puns without repeating twice in a row.
 * (Riddles have been completely removed per design requirement).
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load the puns list
const dataFilePath = path.join(__dirname, 'punsAndRiddles.json');
let punsList = [];

try {
  const entertainmentData = JSON.parse(fs.readFileSync(dataFilePath, 'utf8'));
  punsList = entertainmentData.puns || [];
} catch (err) {
  // Safe in-memory fallback list of 25 coffee puns
  punsList = [
    "Better latte than never!",
    "Words cannot espresso how much you bean to this café.",
    "Everything I brew, I brew for you.",
    "We are the perfect blend.",
    "Don't worry, be frappe!",
    "Stay grounded and take life one sip at a time.",
    "You're brew-tiful just the way you are.",
    "It's mocha easier to smile after a good cup of coffee.",
    "Sip happens, but coffee helps.",
    "Thanks a latte for stopping by!",
    "You mocha me so happy!",
    "Espresso yourself, don't hold back.",
    "I've bean thinking about brewing this for you all day.",
    "Have an un-frogettable café experience!",
    "Deja brew: the feeling you've tasted this good roast before.",
    "Bottomless coffee, bottomless joy.",
    "Where have you bean all my life?",
    "Keep calm and pour on.",
    "A yawn is a silent scream for coffee.",
    "Life happens, coffee helps.",
    "You're steaming hot and freshly brewed!",
    "Take life one cup at a time.",
    "Sending you a whole latte love.",
    "Good vibes and freshly ground beans.",
    "May your coffee be strong and your day be smooth!"
  ];
}

// Track previous pun to prevent immediate repetition
let lastPunIndex = -1;

/**
 * Get a coffee pun that is never the same twice in a row
 * @param {Function} logCallback - Optional activity logger callback
 * @returns {string} The chosen coffee pun
 */
export function getRandomPun(logCallback) {
  if (!punsList || punsList.length === 0) {
    return "Better latte than never!";
  }

  let newIndex;
  do {
    newIndex = Math.floor(Math.random() * punsList.length);
  } while (newIndex === lastPunIndex && punsList.length > 1);

  lastPunIndex = newIndex;
  const chosenPun = punsList[newIndex];

  if (logCallback) {
    logCallback(`John -> Entertainment Agent: served pun #${newIndex + 1}: "${chosenPun}"`);
  }

  return chosenPun;
}
