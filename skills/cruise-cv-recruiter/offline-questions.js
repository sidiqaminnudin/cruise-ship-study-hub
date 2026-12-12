/* =========================================================
   Offline Personalized CV-to-Interview Question Generator
   ========================================================= */

function buildOfflineCvQuestions(role, audit) {
  const r1 = (audit.pastRoles[0] || '').replace(/^[-•*]\s*/, '').slice(0, 76);
  const r2 = (audit.pastRoles[1] || '').replace(/^[-•*]\s*/, '').slice(0, 76);
  const firstKw = audit.matchedKeywords[0] || '';
  const missingKw = audit.missingKeywords[0] || 'USPH sanitation';
  const qs = [];

  qs.push(r1 ? {
    id: 'cvq-1', role, cat: 'CV · Work Experience', cvBased: true,
    q: `Looking at your CV, I see "${r1}". Walk me through your busiest daily shift there, the volume you handled, and how that prepares you for ${role} duties on a 4,000-guest cruise ship.`,
    whyAskedId: `Pewawancara menguji keaslian pengalaman kerja di CV Anda ("${r1}") dan apakah skala volumenya siap untuk ritme kapal pesiar.`,
    steps: [
      `Confirm your role and daily workload/volume at "${r1}" clearly in English.`,
      'Highlight your physical stamina, speed, and teamwork during peak rush hours.',
      `Connect your daily sanitation, safety, or stock habits directly to shipboard ${role} standards.`
    ],
    phrases: [
      `“In my role at ${r1.split(/[-–—,|]/)[0].trim()}, I handled high-volume daily shifts with strict discipline and teamwork.”`,
      `“That fast-paced routine prepared me well for seven-day cruise ship ${role} operations.”`
    ]
  } : {
    id: 'cvq-1', role, cat: 'CV · Work Experience', cvBased: true,
    q: `Looking at your CV for the ${role} position, tell me about your most physically demanding work experience so far and how you maintained quality under pressure.`,
    whyAskedId: 'CV Anda belum merinci skala tempat kerja, sehingga recruiter menguji ketahanan fisik dan pengalaman operasional nyata Anda.',
    steps: [
      'State your most relevant hands-on job experience and daily shift length.',
      'Give concrete volume numbers (plates, covers, boxes, or laundry loads per day).',
      `Connect your discipline and safety habits to cruise ship ${role} SOPs.`
    ],
    phrases: [
      '“In my previous job, I worked long, fast-paced shifts while keeping my station clean and safe.”',
      `“I am physically ready for the daily volume of a cruise ship ${role} department.”`
    ]
  });

  qs.push(firstKw ? {
    id: 'cvq-2', role, cat: 'CV · Skill Verification', cvBased: true,
    q: `On your CV, you highlighted experience with ${firstKw.replace(/\s*\([^)]*\)/g, '')}. Explain step by step how you execute and verify that standard on duty.`,
    whyAskedId: `Anda mencantumkan "${firstKw}" di CV — principal memverifikasi apakah Anda benar-benar menguasai praktik SOP-nya.`,
    steps: [
      'Wear required PPE first and prepare clean, calibrated tools or dispensers.',
      `State the exact cruise/USPH numbers and sequence for ${firstKw}.`,
      'Log results and report any out-of-range reading to your supervisor immediately.'
    ],
    phrases: [
      `“In my daily work I follow strict step-by-step SOP whenever handling ${firstKw.split('(')[0].trim().toLowerCase()}.”`,
      '“I always wear proper PPE, verify critical safety numbers, and never take shortcuts.”'
    ]
  } : {
    id: 'cvq-2', role, cat: 'CV · USPH & Technical Gap', cvBased: true,
    q: role === 'Storekeeper'
      ? 'Your CV does not mention cold-chain temperatures or FEFO rotation yet. How do you check incoming chilled meat and rotate stock under USPH rules?'
      : role === 'Laundry'
        ? 'Your CV does not mention dryer fire safety or biohazard linen bags yet. How do you prevent dryer fires and handle water-soluble GI bags in ship laundry?'
        : 'Your CV does not detail USPH Three-Bucket chlorine ppm or dishwasher temperatures yet. Explain both standards for a cruise Galley Steward.',
    whyAskedId: `Kata kunci USPH (${missingKw}) belum tertulis di CV Anda, sehingga pewawancara langsung menguji pengetahuan SOP inti ${role}.`,
    steps: [
      `State the exact USPH standard numbers for ${role} confidently.`,
      'Explain the step-by-step safety & hygiene procedure using proper PPE.',
      'Mention immediate reporting to your supervisor if any test fails.'
    ],
    phrases: [
      `“Even though my CV is concise, I have studied USPH ${role} standards thoroughly.”`,
      '“Safety and sanitation come first — I verify exact temperatures and chemical ppm before service.”'
    ]
  });

  const isSwitch = audit.hospitalityMatch === 'Entry / Career Switch' || !audit.hasClearDates;
  qs.push({
    id: 'cvq-3', role, cat: isSwitch ? 'CV · Career Switch & Timeline' : 'CV · Shore vs Ship Adaptation', cvBased: true,
    q: isSwitch
      ? `Reviewing your CV${r2 ? ` including "${r2}"` : ''}, why are you transitioning into a cruise ship ${role} career now, and how will you handle an eight-month contract with zero days off?`
      : `You worked shore-side${r2 ? ` at "${r2}"` : ''} where you went home daily. On board, you live and work at sea for eight months straight. How will you adapt?`,
    whyAskedId: 'Pewawancara membandingkan riwayat kerja darat di CV Anda dengan komitmen kontrak 8 bulan tanpa hari libur di kabin kru multikultural.',
    steps: [
      'Connect your past work ethic (stamina, discipline, teamwork) positively.',
      'Show realistic awareness of 7-day, 10–11 hour split shifts, shared cabin life, and family support.',
      `Confirm 100% commitment to completing full contracts as a ${role}.`
    ],
    phrases: [
      '“Every job on my CV built my physical stamina, discipline, and respect for strict safety procedures.”',
      `“My family fully supports me, and I manage rest well to stay 100 percent focused across an eight-month ${role} contract.”`
    ]
  });

  return qs;
}

module.exports = { buildOfflineCvQuestions };
