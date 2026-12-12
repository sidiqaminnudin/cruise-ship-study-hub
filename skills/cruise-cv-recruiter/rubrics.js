/* =========================================================
   Cruise Ship CV Rubrics & Deterministic Agency Pre-Audit
   ========================================================= */

const ROLE_CV_RUBRICS = {
  'Galley Steward': {
    title: 'Galley Steward / Utility Cleaner',
    dept: 'Galley & Culinary Sanitation',
    keywords: [
      { label: 'Three-Bucket System (100–110 ppm)', re: /\b(three[- ]bucket|3[- ]bucket|wash[,/ ]+rinse[,/ ]+sanitize|100\s*[-–to]+\s*110\s*ppm|\bppm\b)/i },
      { label: 'Dishwash Machine (180 °F / 82 °C Final Rinse)', re: /\b(dish\s*wash|conveyor|flight[- ]type|180\s*°?\s*f|82\s*°?\s*c|temp[- ]?tape|thermal strip)/i },
      { label: '3-Sink Potwash & Air-Drying', re: /\b(pot\s*wash|three[- ]sink|3[- ]sink|air[- ]dry)/i },
      { label: 'USPH / VSP / HACCP Food Safety', re: /\b(usph|vsp|haccp|food\s+safety|food\s+hygiene|cross[- ]contamination)/i },
      { label: 'Chemical Handling, MSDS & PPE', re: /\b(msds|sds|ppe|chemical|chlorine|sanitizer|degreaser|goggles)/i },
      { label: 'MARPOL Garbage Segregation & Pulper', re: /\b(marpol|garbage\s+segregat|waste\s+segregat|pulper|broken\s+glass)/i },
      { label: 'Night Deep-Cleaning (Hoods, Scuppers, Ice Machine)', re: /\b(deep\s+clean|night\s+clean|scupper|drain|exhaust\s+hood|ice\s+machine)/i }
    ],
    sampleSummary: (yrs, bg) =>
      `Dedicated and physically resilient ${bg || 'hospitality kitchen sanitation'} professional with ${yrs || 'hands-on'} experience in high-volume food service operations. Skilled in dishwashing and potwashing operations, chemical sanitation, PPE/MSDS safety compliance, and strict HACCP/USPH hygiene standards. Ready to deliver spotless galley standards and disciplined teamwork across full 8-month international cruise contracts.`,
    defaultUpgrade: {
      before: 'Responsible for washing dishes and cleaning the kitchen area every day.',
      after: 'Operated high-volume commercial dishwashing and 3-sink potwash stations for 400+ daily covers, maintaining strict wash-rinse-sanitize hygiene, chemical MSDS compliance, and top-to-bottom deep cleaning.',
      whyId: 'Mengubah tugas pasif menjadi pencapaian terukur dengan angka volume harian (covers) dan standar sanitasi USPH/HACCP.'
    }
  },
  'Storekeeper': {
    title: 'Storekeeper / Provision & Hotel Stores',
    dept: 'Provisioning, Storeroom & Inventory Control',
    keywords: [
      { label: 'FIFO & FEFO Stock Rotation', re: /\b(fifo|fefo|first\s+in|first\s+expired|stock\s+rotation|expiry)/i },
      { label: 'Provision Receiving & PO/Quality Check', re: /\b(receiving|purchase\s+order|\bpo\b|invoice|discrepancy|quality\s+check|probe)/i },
      { label: 'Cold-Chain Temps (Freezer −18 °C / Chiller ≤5 °C)', re: /\b(cold[- ]chain|freezer|chiller|walk[- ]in|cold\s+room|-18|5\s*°?\s*c|41\s*°?\s*f|temperature\s+log)/i },
      { label: 'USPH 6-Inch Storage & Sanitation', re: /\b(usph|vsp|haccp|6[- ]inch|15\s*cm|off\s+the\s+(?:floor|deck)|allergen)/i },
      { label: 'Inventory ERP / Excel & Stocktaking', re: /\b(stock\s*taking|cycle\s+count|inventory\s+system|sap|oracle|fidelio|materials\s+control|crunchtime|excel|erp|variance)/i },
      { label: 'Pallet Jack, Manual Handling & Safety PPE', re: /\b(pallet\s+jack|hand\s+pallet|forklift|manual\s+handling|lifting|swl|ppe)/i },
      { label: 'Chemical Locker MSDS / Bonded Store', re: /\b(msds|sds|chemical\s+store|chemical\s+locker|bonded|customs)/i }
    ],
    sampleSummary: (yrs, bg) =>
      `Detail-oriented ${bg || 'warehouse and F&B inventory'} professional with ${yrs || 'practical'} experience in receiving, stocktaking, and cold/dry storeroom operations. Proficient in strict FIFO/FEFO stock rotation, temperature monitoring, digital inventory tracking, and safe manual handling. Committed to maintaining 100% inventory accuracy and USPH-compliant provision storerooms on international cruise vessels.`,
    defaultUpgrade: {
      before: 'Checked incoming goods in the warehouse and arranged items on shelves.',
      after: 'Inspected daily incoming F&B and dry store deliveries against Purchase Orders for quantity, quality, and cold-chain temperature compliance, enforcing strict FEFO/FIFO rotation across 500+ SKUs with zero expired stock.',
      whyId: 'Menonjolkan akurasi penerimaan barang (PO, suhu cold-chain), jumlah SKU, dan disiplin rotasi FEFO yang dicari Provision Master.'
    }
  },
  'Laundry': {
    title: 'Laundry Steward / Linen & Valet Specialist',
    dept: 'Housekeeping & Main Shipboard Laundry',
    keywords: [
      { label: 'Sorting (Fabric, Color, Soil & Care Labels)', re: /\b(sort(?:ing)?|care\s+label|fabric\s+type|color\s+separation|soil\s+level)/i },
      { label: 'Industrial Washer-Extractor & Tumble Dryer', re: /\b(washer[- ]extractor|industrial\s+wash|tumble\s+dryer|lint\s+(?:trap|filter)|cool[- ]down)/i },
      { label: 'Flatwork Ironer / Mangler Operation', re: /\b(mangler|flatwork|ironer|bed\s*sheet|table\s*cloth)/i },
      { label: 'Guest Valet Pressing & Dry Cleaning', re: /\b(valet|pressing|steam\s+press|dry\s+clean|teflon|pleat|garment)/i },
      { label: 'Stain Spotting & Wash Chemistry (Bleach / Sour)', re: /\b(spot(?:ting)?|stain\s+remov|bleach|oxygen\s+bleach|alkali|sour|neutraliz|\bph\b)/i },
      { label: 'USPH Dirty/Clean Flow & Biohazard Linen (71 °C)', re: /\b(usph|biohazard|water[- ]soluble|alginate|71\s*°?\s*c|160\s*°?\s*f|infection|one[- ]way|cross[- ]contamination)/i },
      { label: 'Linen Par Stock & Rag-Out Quality Control', re: /\b(rag[- ]out|linen\s+inventory|par\s+stock|quality\s+control|damaged\s+linen)/i }
    ],
    sampleSummary: (yrs, bg) =>
      `Hardworking and quality-focused ${bg || 'commercial and hospitality laundry'} specialist with ${yrs || 'hands-on'} experience operating industrial washers, dryers, flatwork manglers, and garment pressing equipment. Skilled in fabric/care-label sorting, stain spotting, safe chemical dosing, and strict clean-versus-soiled hygiene separation. Ready to deliver crisp 5-star guest valet and high-volume cabin linen turnaround at sea.`,
    defaultUpgrade: {
      before: 'Washed, dried, and ironed hotel towels, bed sheets, and guest clothes.',
      after: 'Processed 600+ kg of daily hotel linen and guest valet garments using industrial washer-extractors, dryers, and flatwork manglers, enforcing care-label sorting, lint-trap fire safety, and zero garment-mixup quality checks.',
      whyId: 'Menunjukkan kapasitas volume harian (kg/pieces), penguasaan mesin industri, keselamatan kebakaran dryer, dan ketelitian valet tamu.'
    }
  }
};

const SEAFARER_DOCS = [
  { label: 'Passport', re: /\b(passport|paspor)\b/i },
  { label: 'BST / STCW Basic Safety Training', re: /\b(bst|stcw|basic\s+safety\s+training)\b/i },
  { label: 'Seaman Book (Buku Pelaut)', re: /\b(seaman'?s?\s+book|buku\s+pelaut)\b/i },
  { label: 'Crowd Management (STCW A-V/2)', re: /\b(crowd\s+management)\b/i },
  { label: 'Security Awareness (SDSD / SAT)', re: /\b(sdsd|security\s+awareness|designated\s+security)\b/i },
  { label: 'Marlins / English Test', re: /\b(marlins|ces\s+test|ielts|toefl|ef\s+set)\b/i },
  { label: 'Medical / Yellow Fever', re: /\b(peme|yellow\s+fever|medical\s+check|fit\s+for\s+sea)\b/i }
];

module.exports = { ROLE_CV_RUBRICS, SEAFARER_DOCS };

