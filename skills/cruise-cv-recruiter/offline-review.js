/* =========================================================
   Offline Realistic Cruise CV Reviewer (0 AI Tokens)
   ========================================================= */
const { ROLE_CV_RUBRICS } = require('./rubrics');
const { analyzeCvSignals } = require('./audit');
const { buildOfflineCvQuestions } = require('./offline-questions');

function buildExtraOfflineQuestions(role, audit) {
  const qs = [];
  qs.push({
    id: 'cvq-4', role, cat: 'CV · Documents & Readiness', cvBased: true,
    q: audit.missingCoreDocs.length
      ? `I didn't see ${audit.missingCoreDocs.slice(0, 2).join(' or ')} clearly listed on your CV. What is the exact status of your Passport, STCW Basic Safety Training, and Seaman's Book right now?`
      : `I see you listed ${audit.detectedCerts.slice(0, 2).join(' and ')} on your CV. Tell me what you learned in your STCW Basic Safety Training and confirm your document validity for embarkation.`,
    whyAskedId: audit.missingCoreDocs.length
      ? `Dokumen pelaut (${audit.missingCoreDocs.join(', ')}) belum tertulis di CV — agensi selalu memastikan kesiapan dokumen sebelum principal interview.`
      : 'Pewawancara memverifikasi masa berlaku dokumen kepelautan di CV Anda sekaligus menguji pemahaman STCW Basic Safety Training.',
    steps: [
      'State clearly which seafarer documents you hold (or are actively completing) and confirm passport validity (>18 months).',
      'Name the 4 core STCW BST modules: Personal Survival, Fire Fighting, Elementary First Aid, and Personal Safety.',
      'Confirm medical fitness (PEME) readiness to join the vessel on schedule.'
    ],
    phrases: [
      '“My passport is valid, and my STCW Basic Safety Training covers survival at sea, fire fighting, first aid, and shipboard safety.”',
      '“I keep all my seafarer documents organized and ready for medical clearance and embarkation.”'
    ]
  });

  qs.push({
    id: 'cvq-5', role, cat: 'CV · Shipboard Scenario Probe', cvBased: true,
    q: role === 'Storekeeper'
      ? 'Based on your inventory background on your CV: imagine on turnaround morning at the pier, a pallet of chilled chicken arrives at 9 °C while the chef is rushing you to load it. What do you do?'
      : role === 'Laundry'
        ? 'Based on your laundry background on your CV: imagine during turnaround night, housekeeping delivers red water-soluble biohazard bags from a Norovirus cabin while a silk dress arrives for pressing. How do you handle both safely?'
        : 'Based on your kitchen background on your CV: imagine during peak dinner rush a glass shatters near the hot food pass right before a surprise USPH walkthrough. Walk me through your exact response.',
    whyAskedId: `Pertanyaan skenario puncak untuk menguji apakah pengalaman di CV Anda sanggup diterapkan di bawah tekanan standar USPH posisi ${role}.`,
    steps: role === 'Storekeeper'
      ? ['Refuse chilled meat at 9 °C because it exceeds the USPH 5 °C (41 °F) critical limit.', 'Isolate and tag in pier reject zone, photograph calibrated probe reading, and notify Provision Master.']
      : role === 'Laundry'
        ? ['Wear PPE and load sealed water-soluble biohazard bags directly into washer (never open) at 71 °C for 25 min, then sanitize cart.', 'Keep guest valet segregated on clean side and check silk care label before dry-cleaning/low-heat pressing.']
        : ['Alert chefs to STOP plating at that pass and discard uncovered food/ice in splinter zone under USPH rules.', 'Wear cut-safe gloves, sweep/damp-wipe splinters into Broken Glass Bin, then wash, rinse, and sanitize the station.'],
    phrases: [
      '“Under USPH standards, guest and crew health always override rush-hour shortcuts.”',
      '“I isolate the hazard immediately, follow full PPE and sanitation SOP, and inform my supervisor right away.”'
    ]
  });
  return qs;
}

function reviewCvLocally({ cvText, targetRole = 'Galley Steward', candidateName = 'Candidate', preAudit = null }) {
  const role = ROLE_CV_RUBRICS[targetRole] ? targetRole : 'Galley Steward';
  const rubric = ROLE_CV_RUBRICS[role];
  const audit = preAudit || analyzeCvSignals(cvText, role);

  const kwRatio = rubric.keywords.length ? (audit.matchedKeywords.length / rubric.keywords.length) : 0;
  const docRatio = Math.min(1, audit.detectedCerts.length / 3);
  const lenFactor = Math.min(1, audit.wordCount / 140);

  let relevance = audit.hospitalityMatch === 'Direct Hospitality Match' ? 78
    : (audit.hospitalityMatch === 'Transferable Operational Match' ? 62 : 46);
  if (audit.hasQuantifiedVolume) relevance += 12;
  if (audit.approxSpanYears >= 2) relevance += 6;
  relevance = Math.max(25, Math.min(95, Math.round(relevance * (0.55 + 0.45 * lenFactor))));

  const cruiseStandards = Math.max(20, Math.min(96, Math.round(30 + kwRatio * 58 + (audit.hasQuantifiedVolume ? 8 : 0))));
  const documentsAndFormat = Math.max(22, Math.min(95, Math.round(36 + docRatio * 34 + (audit.hasClearDates ? 18 : 0) + (audit.wordCount >= 90 ? 10 : 0))));
  let englishImpact = audit.englishCvStatus === 'English Ready' ? 74 : (audit.englishCvStatus.startsWith('Mixed') ? 52 : 34);
  if (audit.hasQuantifiedVolume) englishImpact += 12;
  if (kwRatio >= 0.4) englishImpact += 8;
  englishImpact = Math.max(20, Math.min(94, englishImpact));

  const overallScore = Math.round(relevance * 0.30 + cruiseStandards * 0.30 + documentsAndFormat * 0.20 + englishImpact * 0.20);
  const verdict = overallScore >= 75 ? 'SIAP_PRINCIPAL' : (overallScore >= 52 ? 'PERLU_REVISI' : 'BELUM_SIAP');
  const verdictLabels = {
    SIAP_PRINCIPAL: 'Siap Principal · Agency Ready',
    PERLU_REVISI: 'Perlu Revisi · Almost Ready',
    BELUM_SIAP: 'Belum Siap · Rewrite Needed'
  };

  const strengthsId = [];
  if (audit.englishCvStatus === 'English Ready') strengthsId.push('CV sudah ditulis dalam Bahasa Inggris sehingga siap dibaca langsung oleh screener agensi maupun interviewer principal.');
  if (audit.hospitalityMatch !== 'Entry / Career Switch') strengthsId.push(`Memiliki latar belakang operasional yang relevan (${audit.hospitalityMatch}) untuk departemen ${role}.`);
  if (audit.hasQuantifiedVolume) strengthsId.push(`Sudah mencantumkan indikator skala/volume kerja (${audit.scaleExamples.join(', ')}) yang membantu recruiter menilai stamina kerja.`);
  if (audit.matchedKeywords.length) strengthsId.push(`Sudah memuat istilah teknis relevan: ${audit.matchedKeywords.slice(0, 4).join(', ')}.`);
  if (audit.detectedCerts.length) strengthsId.push(`Sudah mencantumkan dokumen/sertifikasi pendukung: ${audit.detectedCerts.join(', ')}.`);
  if (!strengthsId.length) strengthsId.push(`Memiliki inisiatif awal menyusun draf CV untuk melamar posisi ${rubric.title} di kapal pesiar.`);

  const gapsAndFixesId = [...audit.redFlags];
  if (audit.missingKeywords.length) gapsAndFixesId.push(`Tambahkan kata kunci operasional USPH/kapal pesiar yang benar-benar Anda kuasai: ${audit.missingKeywords.slice(0, 4).join(', ')}.`);
  if (!audit.hasQuantifiedVolume) gapsAndFixesId.push('Ubah setiap poin pengalaman kerja menjadi rumus: Kata Kerja Aktif + Volume Harian (covers/kamar/SKU/kg linen) + Standar Sanitasi/Safety.');
  if (audit.missingCoreDocs.length) gapsAndFixesId.push(`Buat bagian "Seafarer Documents & Certifications" di CV yang memuat status: ${audit.missingCoreDocs.join(', ')}.`);

  const yrsLabel = audit.approxSpanYears >= 1 ? `${audit.approxSpanYears}+ years of` : 'hands-on';
  const firstLine = (String(cvText || '').split(/\r?\n/).map(s => s.trim()).find(s => s.length >= 2 && s.length <= 48 && !/curriculum\s+vitae|resume/i.test(s))) || candidateName;
  const bulletUpgrades = [rubric.defaultUpgrade];
  if (audit.pastRoles[0]) {
    bulletUpgrades.unshift({
      before: audit.pastRoles[0],
      after: `${audit.pastRoles[0]} — Executed high-volume daily ${role.toLowerCase()} SOPs with strict hygiene, PPE/MSDS safety discipline, and 100% on-time shift turnaround.`,
      whyId: 'Memperjelas konteks posisi Anda di CV agar langsung terhubung dengan disiplin operasional & keselamatan kerja di kapal pesiar.'
    });
  }

  const recruiterNotesId = verdict === 'SIAP_PRINCIPAL'
    ? `CV Anda untuk posisi ${role} sudah memiliki fondasi Bahasa Inggris, relevansi pengalaman, dan kata kunci operasional yang kuat untuk screening agensi kapal pesiar. Pastikan angka volume kerja dan masa berlaku dokumen akurat karena principal akan mengujinya langsung di interview.`
    : verdict === 'PERLU_REVISI'
      ? `CV Anda sudah memiliki modal pengalaman untuk posisi ${role}, tetapi masih kehilangan poin pada detail volume harian, istilah USPH/keselamatan, atau kelengkapan dokumen pelaut. Perbaiki bullet point sesuai contoh di bawah lalu latih 5 pertanyaan CV Anda di menu Interview.`
      : `Dalam format saat ini, CV Anda berisiko tertahan di screening awal agensi karena belum memenuhi standar CV Bahasa Inggris operasional posisi ${role}. Terjemahkan ke Bahasa Inggris penuh, lengkapi bulan-tahun kerja, cantumkan skala tempat kerja, dan latih pertanyaan CV di bawah.`;

  return {
    extractedCvText: '',
    candidateSummary: {
      detectedName: candidateName || firstLine,
      currentHeadline: `${audit.hospitalityMatch} · Target: ${rubric.title}`,
      yearsExperience: audit.approxSpanYears >= 1 ? `${audit.approxSpanYears}+ years` : 'Entry / Transferable',
      hospitalityMatch: audit.hospitalityMatch,
      englishCvStatus: audit.englishCvStatus,
      pastRoles: audit.pastRoles.length ? audit.pastRoles : ['(Tambahkan jabatan, nama perusahaan/hotel, dan bulan/tahun kerja)'],
      claimedSkills: audit.matchedKeywords.length ? audit.matchedKeywords : ['Teamwork & Stamina', 'Operational Hygiene'],
      detectedCerts: audit.detectedCerts,
      redFlags: audit.redFlags
    },
    overallScore,
    verdict,
    verdictLabel: verdictLabels[verdict],
    scores: { relevance, cruiseStandards, documentsAndFormat, englishImpact },
    recruiterNotesId,
    strengthsId: strengthsId.slice(0, 5),
    gapsAndFixesId: gapsAndFixesId.slice(0, 6),
    missingKeywords: audit.missingKeywords.slice(0, 7),
    bulletUpgrades: bulletUpgrades.slice(0, 3),
    rewrittenSummaryEn: rubric.sampleSummary(yrsLabel, audit.hospitalityMatch === 'Direct Hospitality Match' ? role.toLowerCase() : ''),
    interviewQuestions: [...buildOfflineCvQuestions(role, audit), ...buildExtraOfflineQuestions(role, audit)]
  };
}

module.exports = { reviewCvLocally };
