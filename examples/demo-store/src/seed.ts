/**
 * Demo catalog and stock. Prices are integer minor units (e.g. cents/poisha).
 * The same ids/SKUs are used by the commerce catalog and the inventory seed.
 */

export interface SeedStockItem {
  sku: string;
  productId: string;
  name: string;
  quantity: number;
}

export interface SeedProduct {
  id: string;
  sku: string;
  name: string;
  description: string;
  price: { amount: number; currency: string };
}

export const seedProducts: SeedProduct[] = [
  {
    id: "prod_tshirt",
    sku: "NX-TSHIRT",
    name: "Naba Classic Tee",
    description: "Everyday heavyweight cotton t-shirt · Essentials",
    price: { amount: 129900, currency: "BDT" },
  },
  {
    id: "prod_hoodie",
    sku: "NX-HOODIE",
    name: "Naba Studio Hoodie",
    description: "Brushed-fleece hoodie with embroidered logo · Outerwear",
    price: { amount: 249900, currency: "BDT" },
  },
  {
    id: "prod_cap",
    sku: "NX-CAP",
    name: "Naba Field Cap",
    description: "Adjustable cotton cap with brass buckle · Accessories",
    price: { amount: 89900, currency: "BDT" },
  },
];

export const seedStock: SeedStockItem[] = [
  {
    sku: "NX-TSHIRT",
    productId: "prod_tshirt",
    name: "Naba Classic Tee",
    quantity: 25,
  },
  {
    sku: "NX-HOODIE",
    productId: "prod_hoodie",
    name: "Naba Studio Hoodie",
    quantity: 15,
  },
  {
    sku: "NX-CAP",
    productId: "prod_cap",
    name: "Naba Field Cap",
    quantity: 40,
  },
];
