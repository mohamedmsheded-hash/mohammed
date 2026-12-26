/** Illustrative domain calculations only; this script does not call Supabase or run E2E tests. */

import { CostingEngine } from "../src/server/services/costing-engine";

async function runEndToEndSimulation() {
  console.log("================================================================================");
  console.log("ILLUSTRATIVE CONSTRUCTION ERP DOMAIN CALCULATIONS (NO DATABASE CALLS)");
  console.log("================================================================================\n");

  const sampleSales = [
    { date: "2026-02-12", invoice: "INV-2026-0184", customer: "شركة النخبة للمقاولات", product: "أسمنت السويدي مقاوم 42.5", quantity: "200 شيكارة", total: 29600, paid: 14800 },
    { date: "2026-05-08", invoice: "INV-2026-0461", customer: "مؤسسة الرواد لأعمال البناء", product: "حديد تسليح عز 12 مم", quantity: "4.5 طن", total: 179100, paid: 100000 },
    { date: "2026-08-21", invoice: "INV-2026-0837", customer: "شركة الصفوة للتعمير", product: "رمل محاجر مغسول", quantity: "22 متر مكعب", total: 4070, paid: 4070 },
    { date: "2026-11-29", invoice: "INV-2026-1196", customer: "شركة العمران الحديث للمقاولات", product: "حديد تسليح عز 10 مم", quantity: "12 طن", total: 510000, paid: 300000 },
  ];
  console.log("📋 [0/7] REALISTIC TRAINING EXAMPLES (FICTIONAL, NOT PRODUCTION DATA):");
  for (const sale of sampleSales) {
    console.log(`   - ${sale.date} | ${sale.invoice} | ${sale.customer} | ${sale.product} | ${sale.quantity} | ${sale.total.toLocaleString()} EGP total / ${sale.paid.toLocaleString()} EGP paid`);
  }
  console.log("");

  // Step 1: Procurement & Bascule Weighing
  console.log("📦 [1/7] PROCUREMENT & WEIGHBRIDGE BASCULE:");
  const grossWeightTons = 65.5;
  const tareWeightTons = 15.5;
  const netWeightTons = grossWeightTons - tareWeightTons; // 50 Tons
  const millPurchaseUnitPrice = 40000; // 40,000 EGP/Ton from Ezz Steel mill
  const totalFreightNoloon = 5000;     // 5,000 EGP truck freight
  const totalUnloadingMashal = 2500;   // 2,500 EGP unloading

  const landedCostUnit = (totalFreightNoloon + totalUnloadingMashal) / netWeightTons;
  const totalUnitCost = millPurchaseUnitPrice + landedCostUnit;

  console.log(`   - Net Weight Verified: ${netWeightTons} Tons`);
  console.log(`   - Allocated Landed Cost per Ton: +${landedCostUnit} EGP (Noloon & Mashal)`);
  console.log(`   - Total Final Unit Cost per Ton: ${totalUnitCost} EGP/Ton`);
  console.log("   ✅ Open FIFO Cost Layer Created Successfully.\n");

  // Step 2: Quotation & Stock Reservation
  console.log("📋 [2/7] QUOTATION & RESERVATION (48-HOUR EXPIRATION):");
  const quoteNumber = "QUO-2026-SIM-01";
  const requestedTons = 10;
  const saleUnitPrice = 42500;
  console.log(`   - Quote Number: ${quoteNumber}`);
  console.log(`   - Requested: ${requestedTons} Tons of Steel 10mm at ${saleUnitPrice} EGP/Ton`);
  console.log(`   - Status: RESERVED (Reserved stock = +${requestedTons} Tons; Available to sell reduced by 10 Tons)`);
  console.log("   ✅ Quotation Issued with 48h price guarantee.\n");

  // Step 3: Sales Invoice Approval & FIFO Depletion (ACID)
  console.log("💳 [3/7] ATOMIC SALES INVOICE APPROVAL & COGS LOCK:");
  const layers = [
    {
      id: "layer-ezz-01",
      received_at: "2026-11-21T08:00:00Z",
      initial_qty: netWeightTons,
      remaining_qty: netWeightTons,
      total_unit_cost: totalUnitCost, // 40,150 EGP
      is_exhausted: false,
    },
  ];

  const fifoResult = CostingEngine.allocateFIFO(requestedTons, layers as any);
  const invoiceSubtotal = requestedTons * saleUnitPrice; // 425,000 EGP
  const historicalCogs = fifoResult.totalCogs;           // 401,500 EGP
  const historicalProfit = invoiceSubtotal - historicalCogs; // 23,500 EGP

  console.log(`   - Invoiced Subtotal: ${invoiceSubtotal.toLocaleString()} EGP`);
  console.log(`   - Locked Historical COGS (FIFO): ${historicalCogs.toLocaleString()} EGP`);
  console.log(`   - Locked Gross Profit: ${historicalProfit.toLocaleString()} EGP (Margin: ${(historicalProfit/invoiceSubtotal*100).toFixed(2)}%)`);
  console.log("   ✅ Transaction Approved; Stock Movements Incurred.\n");

  // Step 4: Fleet Logistics & POD
  console.log("🚚 [4/7] FLEET LOGISTICS & PROOF OF DELIVERY (POD):");
  const deliveryNumber = "DEL-2026-SIM-01";
  console.log(`   - Dispatching Truck Mercedes Actros (Plate: T S R 7841)`);
  console.log(`   - Driver: Mohamed Ragab | Cargo: ${requestedTons} Tons`);
  console.log(`   - Destination: Compound Zahret El-Assema (Site 42B)`);
  console.log(`   - Status: DELIVERED | POD Verified by Site Engineer Mostafa.`);
  console.log("   ✅ Proof of Delivery digitally confirmed.\n");

  // Step 5: Cash Collection & Cashbox Ledger
  console.log("💰 [5/7] CASH COLLECTION & CASHBOX RECONCILIATION:");
  const cashCollected = 150000; // Partial payment
  const remainingDebt = invoiceSubtotal - cashCollected; // 275,000 EGP
  console.log(`   - Receipt Voucher: REC-2026-SIM-01`);
  console.log(`   - Cash Collected: ${cashCollected.toLocaleString()} EGP`);
  console.log(`   - Customer Remaining Debt: ${remainingDebt.toLocaleString()} EGP`);
  console.log("   - Cash Ledger (cash_movements): +150,000 EGP logged (Append-Only)");
  console.log("   ✅ Shift Closing Variance: 0.00 EGP (Exact match).\n");

  // Step 6: Damaged Goods Return & Scrap Segregation
  console.log("🔄 [6/7] SALES RETURN & STRICT SCRAP SEGREGATION:");
  const returnedDamagedTons = 1.0;
  const returnedCogs = returnedDamagedTons * totalUnitCost; // 40,150 EGP
  const refundAmount = returnedDamagedTons * saleUnitPrice; // 42,500 EGP

  console.log(`   - Returned: ${returnedDamagedTons} Ton damaged steel (Is Damaged = TRUE)`);
  console.log(`   - Target Warehouse: WH-SCRAP (عنبر التوالف والهالك)`);
  console.log(`   - Restored at Historical Cost: ${returnedCogs.toLocaleString()} EGP (Not today's market price!)`);
  console.log(`   - Customer Debt Credited: -${refundAmount.toLocaleString()} EGP`);
  console.log("   ✅ Sellable inventory protected from contaminated stock.\n");

  console.log("================================================================================");
  console.log("SIMULATION COMPLETE: no Supabase transaction or backup was executed");
  console.log("================================================================================");
}

runEndToEndSimulation().catch(console.error);
