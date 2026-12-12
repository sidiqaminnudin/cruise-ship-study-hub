/* =========================================================
   Deterministic Cruise Manning Agency CV Pre-Audit Engine
   ========================================================= */
const { ROLE_CV_RUBRICS, SEAFARER_DOCS } = require('./rubrics');

function analyzeCvSignals(rawText, targetRole = 'Galley Steward') {
  const role = ROLE_CV_RUBRICS[targetRole] ? targetRole : 'Galley Steward';
  const rubric = ROLE_CV_RUBRICS[role];
  const text = String(rawText || '').trim();
  const wordCount = text.split(/\s+/).filter(Boolean).length;

  const idHits = (text.match(/\b(pengalaman\s+kerja|pendidikan|keahlian|tentang\s+saya|bertanggung\s+jawab|melayani|membersihkan|mengelola|gudang|dapur|lulusan|alamat|tempat\s+tanggal\s+lahir|jenis\s+kelamin|belum\s+menikah|riwayat)\b/gi) || []).length;
  const enHits = (text.match(/\b(experience|education|skills|summary|profile|responsible|maintained|operated|cleaned|managed|assisted|hospitality|hotel|restaurant|warehouse|steward|laundry|inventory)\b/gi) || []).length;
  let englishCvStatus = 'English Ready';
  if (wordCount >= 15 && idHits >= 3 && idHits > enHits) englishCvStatus = 'Indonesian (Must Translate to English)';
  else if (wordCount >= 15 && idHits >= 3) englishCvStatus = 'Mixed EN/ID (Clean Up to 100% English)';

  const detectedCerts = SEAFARER_DOCS.filter(d => d.re.test(text)).map(d => d.label);
  const missingCoreDocs = ['Passport', 'BST / STCW Basic Safety Training', 'Seaman Book (Buku Pelaut)'].filter(l => !detectedCerts.includes(l));
  const matchedKeywords = rubric.keywords.filter(k => k.re.test(text)).map(k => k.label);
  const missingKeywords = rubric.keywords.filter(k => !k.re.test(text)).map(k => k.label);

  const scaleMatches = text.match(/\b(\d{2,4}\+?\s*(?:rooms?|covers?|guests?|pax|plates?|pallets?|skus?|kg|tons?|pieces?|beds?|tables?)|[345][- ]star|bintang\s*[345])\b/gi) || [];
  const hasQuantifiedVolume = scaleMatches.length > 0;

  const years = (text.match(/\b(20\d{2}|199\d)\b/g) || []).map(Number).filter(y => y >= 2005 && y <= 2027);
  const dateRanges = text.match(/\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|januari|februari|maret|april|mei|juni|juli|agustus|september|oktober|november|desember)?\.?\s*20\d{2}\s*(?:[-–—]|to|s\/d|sampai)\s*(?:(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|[a-z]+)?\.?\s*20\d{2}|present|now|current|sekarang)\b/gi) || [];
  const hasClearDates = dateRanges.length > 0;
  const approxSpanYears = years.length >= 2 ? Math.min(15, Math.max(0, Math.max(...years) - Math.min(...years))) : 0;

  const roleLineRe = /\b(steward|kitchen|cook|dishwasher|cleaner|housekeeping|laundry|presser|linen|storekeeper|warehouse|inventory|receiving|stock|admin|waiter|server|barista|helper|staff|operator|hotel|resort|restaurant|catering|cafe|pt\.?|cv\.?)\b/i;
  const pastRoles = text.split(/\r?\n/).map(l => l.trim())
    .filter(l => l.length >= 6 && l.length <= 140 && roleLineRe.test(l) && !/^(summary|profile|objective|skills|education|certifications?)\b/i.test(l))
    .slice(0, 5);

  const directMatchRe = role === 'Galley Steward'
    ? /\b(steward|dishwash|potwash|kitchen\s+helper|commis|culinary|catering|galley)\b/i
    : role === 'Storekeeper'
      ? /\b(storekeeper|storeroom|warehouse|inventory|receiving|purchasing|logistic|supply\s+chain|stock\s+control)\b/i
      : /\b(laundry|linen|valet|presser|dry\s+clean|garment|houseman|housekeeping)\b/i;
  const hospRe = /\b(hotel|resort|hospitality|restaurant|catering|banquet|f&b|food\s+and\s+beverage|cruise)\b/i;
  let hospitalityMatch = 'Entry / Career Switch';
  if (directMatchRe.test(text) && hospRe.test(text)) hospitalityMatch = 'Direct Hospitality Match';
  else if (directMatchRe.test(text) || hospRe.test(text)) hospitalityMatch = 'Transferable Operational Match';

  const redFlags = [];
  if (englishCvStatus !== 'English Ready') redFlags.push('CV masih menggunakan Bahasa Indonesia / campuran — wajib 100% Bahasa Inggris untuk dikirim ke Principal kapal pesiar.');
  if (!hasClearDates && wordCount >= 20) redFlags.push('Periode bulan & tahun kerja (mis. Jan 2023 – Dec 2024) belum tertulis jelas di riwayat pengalaman.');
  if (!hasQuantifiedVolume && wordCount >= 20) redFlags.push('Belum mencantumkan skala/volume operasional (bintang hotel, jumlah kamar, porsi/covers harian, jumlah SKU/pallet, atau kg linen).');
  if (matchedKeywords.length < 2) redFlags.push(`Kata kunci teknis & sanitasi ${role} (USPH/HACCP, suhu, alat/kimia) masih sangat minim di deskripsi tugas.`);
  if (missingCoreDocs.length >= 2) redFlags.push(`Dokumen kepelautan utama belum dicantumkan di CV (${missingCoreDocs.join(', ')}).`);
  if (hospitalityMatch === 'Entry / Career Switch') redFlags.push('Latar belakang belum spesifik di departemen target — pewawancara pasti menguji kesiapan fisik 7 hari/minggu dan alasan pindah jalur ke kapal pesiar.');

  return {
    targetRole: role, roleTitle: rubric.title, wordCount, englishCvStatus, hospitalityMatch,
    hasQuantifiedVolume, scaleExamples: scaleMatches.slice(0, 4), hasClearDates, dateRanges: dateRanges.slice(0, 5),
    approxSpanYears, pastRoles, detectedCerts, missingCoreDocs, matchedKeywords, missingKeywords, redFlags
  };
}

module.exports = { analyzeCvSignals };
