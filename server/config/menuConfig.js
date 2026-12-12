/**
 * The Brew Room - Menu Configuration & Pricing
 * Master definitions for the 12 items across 5 categories.
 * Prices in Indian Rupees (INR), prep times in minutes, plus nutrition & ingredients
 * so Luma can answer customer questions accurately.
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
    suggestion: "Signature Filter Coffee",
    ingredients: "Single-origin Arabica, steamed whole milk & dusted cocoa micro-foam",
    kcal: 110,
    protein: "6g",
    carbs: "9g",
    healthTag: "Antioxidant Rich"
  },
  {
    id: "signature_filter_coffee",
    name: "Signature Filter Coffee",
    category: "Hot Brew",
    type: "veg",
    price: 110,
    prepMinutes: 2,
    isFood: false,
    suggestion: "Cappuccino",
    ingredients: "Traditional slow-dripped chicory decoction frothed with hot creamy milk",
    kcal: 85,
    protein: "4g",
    carbs: "7g",
    healthTag: "Digestive Aid"
  },
  {
    id: "americano_espresso",
    name: "Americano / Espresso",
    category: "Hot Brew",
    type: "veg",
    price: 120,
    prepMinutes: 2,
    isFood: false,
    suggestion: "Cappuccino",
    ingredients: "Bold double-shot Arabica espresso poured over hot mountain spring water",
    kcal: 5,
    protein: "0.5g",
    carbs: "0g",
    healthTag: "Keto & Zero Sugar"
  },
  {
    id: "masala_chai_latte",
    name: "Masala Chai Latte",
    category: "Hot Brew",
    type: "veg",
    price: 90,
    prepMinutes: 2,
    isFood: false,
    suggestion: "Signature Filter Coffee",
    ingredients: "Crushed green cardamom, cinnamon, ginger & clove simmered in Assam tea",
    kcal: 125,
    protein: "4g",
    carbs: "14g",
    healthTag: "Immunity Booster"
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
    suggestion: "Classic Cold Brew",
    ingredients: "Velvety iced blended espresso with chilled milk and a hint of vanilla",
    kcal: 165,
    protein: "5g",
    carbs: "18g",
    healthTag: "Pre-Workout Energy"
  },
  {
    id: "classic_cold_brew",
    name: "Classic Cold Brew",
    category: "Cold Brew",
    type: "veg",
    price: 180,
    prepMinutes: 2,
    isFood: false,
    suggestion: "Classic Cold Coffee",
    ingredients: "18-hour cold steeped coarse-ground beans served over crystal clear ice",
    kcal: 10,
    protein: "1g",
    carbs: "1g",
    healthTag: "Low Acid & Sugar-Free"
  },
  {
    id: "classic_lemonade",
    name: "Classic Lemonade",
    category: "Cold Brew",
    type: "veg",
    price: 100,
    prepMinutes: 2,
    isFood: false,
    suggestion: "Classic Cold Coffee",
    ingredients: "Hand-pressed Meyer lemons, raw organic honey and fresh garden mint",
    kcal: 75,
    protein: "0g",
    carbs: "16g",
    healthTag: "Vitamin C Hydration"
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
    suggestion: "Chilli Cheese Garlic Toast",
    ingredients: "Spiced grilled cottage cheese, bell peppers & mint chutney on sourdough",
    kcal: 380,
    protein: "18g",
    carbs: "32g",
    healthTag: "High Protein Veg"
  },
  {
    id: "tandoori_chicken_sandwich",
    name: "Tandoori Chicken Sandwich",
    category: "Sandwich",
    type: "non-veg",
    price: 220,
    prepMinutes: 5,
    isFood: true,
    suggestion: "Chicken and Cheese Toasties",
    ingredients: "Char-grilled tandoori chicken breast, garlic aioli & pickled red onions",
    kcal: 420,
    protein: "28g",
    carbs: "30g",
    healthTag: "Lean Muscle Protein"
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
    suggestion: "Paneer Tikka Sandwich",
    ingredients: "Fluffy golden buttermilk pancake stack served with pure maple syrup & butter",
    kcal: 310,
    protein: "8g",
    carbs: "44g",
    healthTag: "Comfort Carbs"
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
    suggestion: "Paneer Tikka Sandwich",
    ingredients: "Toasted sourdough bread baked with melted mozzarella & bird's eye chilies",
    kcal: 290,
    protein: "12g",
    carbs: "26g",
    healthTag: "Good Calcium"
  },
  {
    id: "chicken_cheese_toasties",
    name: "Chicken and Cheese Toasties",
    category: "Shareable Bites",
    type: "non-veg",
    price: 180,
    prepMinutes: 5,
    isFood: true,
    suggestion: "Tandoori Chicken Sandwich",
    ingredients: "Shredded herb chicken with melted cheddar & mozzarella in golden brioche",
    kcal: 360,
    protein: "22g",
    carbs: "25g",
    healthTag: "High Protein"
  }
];
