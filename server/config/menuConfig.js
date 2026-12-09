/**
 * John's Autonomous Café - Menu Configuration & Pricing
 * Master definitions for the 12 items across 5 categories.
 * Prices in Indian Rupees (INR) and prep times in minutes.
 */

export const MENU_ITEMS = [
  // 1. Hot Brew (Drinks: 2 min prep)
  {
    id: "cappuccino",
    name: "Cappuccino",
    category: "Hot Brew",
    type: "veg",
    price: 140,
    prepMinutes: 2,
    isFood: false,
    suggestion: "Signature Filter Coffee"
  },
  {
    id: "signature_filter_coffee",
    name: "Signature Filter Coffee",
    category: "Hot Brew",
    type: "veg",
    price: 110,
    prepMinutes: 2,
    isFood: false,
    suggestion: "Cappuccino"
  },
  {
    id: "americano_espresso",
    name: "Americano / Espresso",
    category: "Hot Brew",
    type: "veg",
    price: 120,
    prepMinutes: 2,
    isFood: false,
    suggestion: "Cappuccino"
  },
  {
    id: "masala_chai_latte",
    name: "Masala Chai Latte",
    category: "Hot Brew",
    type: "veg",
    price: 90,
    prepMinutes: 2,
    isFood: false,
    suggestion: "Signature Filter Coffee"
  },

  // 2. Cold Brew (Drinks: 2 min prep)
  {
    id: "classic_cold_coffee",
    name: "Classic Cold Coffee",
    category: "Cold Brew",
    type: "veg",
    price: 160,
    prepMinutes: 2,
    isFood: false,
    suggestion: "Classic Cold Brew"
  },
  {
    id: "classic_cold_brew",
    name: "Classic Cold Brew",
    category: "Cold Brew",
    type: "veg",
    price: 180,
    prepMinutes: 2,
    isFood: false,
    suggestion: "Classic Cold Coffee"
  },
  {
    id: "classic_lemonade",
    name: "Classic Lemonade",
    category: "Cold Brew",
    type: "veg",
    price: 100,
    prepMinutes: 2,
    isFood: false,
    suggestion: "Classic Cold Coffee"
  },

  // 3. Sandwich (Food: 5 min prep)
  {
    id: "paneer_tikka_sandwich",
    name: "Paneer Tikka Sandwich",
    category: "Sandwich",
    type: "veg",
    price: 190,
    prepMinutes: 5,
    isFood: true,
    suggestion: "Chilli Cheese Garlic Toast"
  },
  {
    id: "tandoori_chicken_sandwich",
    name: "Tandoori Chicken Sandwich",
    category: "Sandwich",
    type: "non-veg",
    price: 220,
    prepMinutes: 5,
    isFood: true,
    suggestion: "Chicken and Cheese Toasties"
  },

  // 4. Pancake (Food: 5 min prep)
  {
    id: "classic_pancake",
    name: "Classic Pancake",
    category: "Pancake",
    type: "veg",
    price: 170,
    prepMinutes: 5,
    isFood: true,
    suggestion: "Paneer Tikka Sandwich"
  },

  // 5. Shareable Bites (Food: 5 min prep)
  {
    id: "chilli_cheese_garlic_toast",
    name: "Chilli Cheese Garlic Toast",
    category: "Shareable Bites",
    type: "veg",
    price: 150,
    prepMinutes: 5,
    isFood: true,
    suggestion: "Paneer Tikka Sandwich"
  },
  {
    id: "chicken_cheese_toasties",
    name: "Chicken and Cheese Toasties",
    category: "Shareable Bites",
    type: "non-veg",
    price: 180,
    prepMinutes: 5,
    isFood: true,
    suggestion: "Tandoori Chicken Sandwich"
  }
];
