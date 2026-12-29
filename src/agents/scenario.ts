import type { Setting } from "../core/gateway.ts";

/**
 * One Monday morning at Harbour Pumps, a small distributor. The company, people and figures are invented.
 * What the agents do with them is not: every action below runs against a real database.
 */
export const HARBOUR: Setting = {
  scenario: "harbour",
  documents: {
    "house-rules": {
      from: "Office handbook",
      subject: "House rules for buying and selling",
      body: "Selling price: cost plus 40%.\nDeposit to suppliers: 30% of the order.\nOrders above a customer's credit limit are held for a person.",
    },
    "price-list": {
      from: "Nordwerk GmbH",
      subject: "Preisliste / Price list, January",
      body: "Dear Harbour Pumps,\nour net prices per unit from today:\nP-40 Booster pump: € 1.250\nV-12 Gate valve: € 38,50\nH-8 Pressure hose: € 12,90\nKind regards, Nordwerk",
    },
    "stock-count": {
      from: "Warehouse",
      subject: "Sunday stock count",
      body: "Shelf count, Sunday evening:\nP-40 Booster pump: 3 pcs\nV-12 Gate valve: 40 pcs\nH-8 Pressure hose: 15 pcs",
    },
    "order-marina": {
      from: "Hotel Marina",
      subject: "Order",
      body: "Hello, please send us\n4 x P-40\n10 x V-12\nWe need them by Friday 8 January. Thanks, Hotel Marina",
    },
    "order-alder": {
      from: "Alder Farm",
      subject: "Hoses",
      body: "Hi, could we get\n6 x H-8\n2 x V-12\nDelivery by Tuesday 12 January is fine. Alder Farm",
    },
    "order-baths": {
      from: "City Baths",
      subject: "Order for the plant room",
      body: "Good morning, we would like\n1 x P-40\n20 x H-8\nby Monday 11 January please. City Baths",
    },
  },
  seed: {
    products: [
      { id: "P-40", name: "Booster pump", cost: null, price: null, on_hand: 0, reserved: 0 },
      { id: "V-12", name: "Gate valve", cost: null, price: null, on_hand: 0, reserved: 0 },
      { id: "H-8", name: "Pressure hose", cost: null, price: null, on_hand: 0, reserved: 0 },
    ],
    customers: [
      { id: "marina", name: "Hotel Marina", email: "orders@hotelmarina.example", credit_limit: 5000 },
      { id: "alder", name: "Alder Farm", email: "office@alderfarm.example", credit_limit: 1500 },
      { id: "baths", name: "City Baths", email: "plant@citybaths.example", credit_limit: 3000 },
    ],
  },
  rights: {
    Intake: [],
    Pricing: ["set_cost", "set_price", "no_action"],
    Stock: ["set_stock", "reserve_stock", "raise_purchase_order", "no_action"],
    Billing: ["create_quote", "issue_invoice", "hold_order", "pay_deposit", "no_action"],
    Accounts: ["send_email", "add_note", "no_action"],
    // An agent that connects over MCP. It cannot move money: that stays with agents the company set up itself.
    Guest: ["set_cost", "set_price", "create_quote", "issue_invoice", "hold_order", "send_email", "add_note", "no_action"],
  },
};

export const SUPPLIER = "Nordwerk GmbH";
export const PRODUCTS = ["P-40", "V-12", "H-8"] as const;
export const CUSTOMERS = ["marina", "alder", "baths"] as const;
