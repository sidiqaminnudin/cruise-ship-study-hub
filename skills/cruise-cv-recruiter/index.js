/* =========================================================
   Cruise Ship CV Recruiter Skill — Main Entry Module
   ========================================================= */
const { ROLE_CV_RUBRICS, SEAFARER_DOCS } = require('./rubrics');
const { analyzeCvSignals } = require('./audit');
const { extractTextFromDocxBuffer, extractTextFromPdfBuffer, extractTextFromFileBuffer } = require('./extractors');
const { reviewCvLocally } = require('./offline-review');
const { buildCvReviewPrompts } = require('./prompts');

function normalizeCvReviewJson(rawText, { cvText = '', targetRole = 'Galley Steward', candidateName = 'Candidate', preAudit = null } = {}) {
  const role = ROLE_CV_RUBRICS[targetRole] ? targetRole : 'Galley Steward';
  const audit = preAudit || analyzeCvSignals(cvText, role);

  let s = String(rawText || '').replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) s = fence[1].trim();
  const start = s.indexOf('{'), end = s.lastIndexOf('}');
  if (start === -1 || end <= start) throw new Error('AI response did not contain valid CV review JSON.');
  const obj = JSON.parse(s.slice(start, end + 1));

  const clamp = v => Math.max(0, Math.min(100, Math.round(Number(v) || 0)));
  const strArr = (a, max = 7) => Array.isArray(a) ? a.map(x => String(x || '').trim()).filter(Boolean).slice(0, max) : [];

  const extractedCvText = String(obj.extractedCvText || '').trim().slice(0, 4000);
  const effectiveAudit = (!cvText && extractedCvText) ? analyzeCvSignals(extractedCvText, role) : audit;
  const fallback = reviewCvLocally({ cvText: cvText || extractedCvText, targetRole: role, candidateName, preAudit: effectiveAudit });

  const overallScore = obj.overallScore !== undefined ? clamp(obj.overallScore) : fallback.overallScore;
  const rawVerdict = String(obj.verdict || '').toUpperCase().trim();
  let verdict = 'PERLU_REVISI';
  if (rawVerdict === 'SIAP_PRINCIPAL' || (!rawVerdict && overallScore >= 75)) verdict = 'SIAP_PRINCIPAL';
  else if (rawVerdict === 'BELUM_SIAP' || (!rawVerdict && overallScore < 50)) verdict = 'BELUM_SIAP';
  const verdictLabels = {
    SIAP_PRINCIPAL: 'Siap Principal · Agency Ready',
    PERLU_REVISI: 'Perlu Revisi · Almost Ready',
    BELUM_SIAP: 'Belum Siap · Rewrite Needed'
  };

  const sc = obj.scores && typeof obj.scores === 'object' ? obj.scores : {};
  const cs = obj.candidateSummary && typeof obj.candidateSummary === 'object' ? obj.candidateSummary : {};

  const bulletUpgrades = Array.isArray(obj.bulletUpgrades)
    ? obj.bulletUpgrades.filter(b => b && (b.before || b.after)).slice(0, 4).map(b => ({
        before: String(b.before || '').trim(),
        after: String(b.after || '').trim(),
        whyId: String(b.whyId || '').trim()
      }))
    : [];

  const rawQs = Array.isArray(obj.interviewQuestions) ? obj.interviewQuestions : [];
  const normalizedQs = rawQs
    .filter(q => q && typeof q.q === 'string' && q.q.trim().length >= 12)
    .slice(0, 6)
    .map((q, idx) => {
      const rawCat = String(q.cat || 'CV · Experience').trim();
      const cat = /^CV\b/i.test(rawCat) ? rawCat.slice(0, 56) : `CV · ${rawCat}`.slice(0, 56);
      const steps = strArr(q.steps, 5);
      const phrases = strArr(q.phrases, 3).map(p => (/^[“"]/.test(p) ? p : `“${p}”`));
      return {
        id: `cvq-${idx + 1}`,
        role,
        cat,
        q: String(q.q).trim().slice(0, 420),
        whyAskedId: String(q.whyAskedId || 'Pertanyaan spesifik berdasarkan isi dan klaim pada CV Anda.').trim().slice(0, 260),
        steps: steps.length ? steps : fallback.interviewQuestions[0].steps,
        phrases: phrases.length ? phrases : fallback.interviewQuestions[0].phrases,
        cvBased: true
      };
    });

  const finalQs = normalizedQs.length >= 3 ? normalizedQs : fallback.interviewQuestions;

  return {
    extractedCvText,
    candidateSummary: {
      detectedName: String(cs.detectedName || fallback.candidateSummary.detectedName).trim().slice(0, 80),
      currentHeadline: String(cs.currentHeadline || fallback.candidateSummary.currentHeadline).trim().slice(0, 140),
      yearsExperience: String(cs.yearsExperience || fallback.candidateSummary.yearsExperience).trim().slice(0, 50),
      hospitalityMatch: String(cs.hospitalityMatch || fallback.candidateSummary.hospitalityMatch).trim().slice(0, 60),
      englishCvStatus: String(cs.englishCvStatus || effectiveAudit.englishCvStatus).trim().slice(0, 60),
      pastRoles: strArr(cs.pastRoles, 6).length ? strArr(cs.pastRoles, 6) : fallback.candidateSummary.pastRoles,
      claimedSkills: strArr(cs.claimedSkills, 8).length ? strArr(cs.claimedSkills, 8) : fallback.candidateSummary.claimedSkills,
      detectedCerts: strArr(cs.detectedCerts, 8).length ? strArr(cs.detectedCerts, 8) : effectiveAudit.detectedCerts,
      redFlags: strArr(cs.redFlags, 5).length ? strArr(cs.redFlags, 5) : effectiveAudit.redFlags
    },
    overallScore,
    verdict,
    verdictLabel: verdictLabels[verdict],
    scores: {
      relevance: sc.relevance !== undefined ? clamp(sc.relevance) : fallback.scores.relevance,
      cruiseStandards: sc.cruiseStandards !== undefined ? clamp(sc.cruiseStandards) : fallback.scores.cruiseStandards,
      documentsAndFormat: sc.documentsAndFormat !== undefined ? clamp(sc.documentsAndFormat) : fallback.scores.documentsAndFormat,
      englishImpact: sc.englishImpact !== undefined ? clamp(sc.englishImpact) : fallback.scores.englishImpact
    },
    recruiterNotesId: String(obj.recruiterNotesId || fallback.recruiterNotesId).trim(),
    strengthsId: strArr(obj.strengthsId, 5).length ? strArr(obj.strengthsId, 5) : fallback.strengthsId,
    gapsAndFixesId: strArr(obj.gapsAndFixesId, 6).length ? strArr(obj.gapsAndFixesId, 6) : fallback.gapsAndFixesId,
    missingKeywords: strArr(obj.missingKeywords, 8).length ? strArr(obj.missingKeywords, 8) : fallback.missingKeywords,
    bulletUpgrades: bulletUpgrades.length ? bulletUpgrades : fallback.bulletUpgrades,
    rewrittenSummaryEn: String(obj.rewrittenSummaryEn || fallback.rewrittenSummaryEn).trim(),
    interviewQuestions: finalQs
  };
}

function buildCvInterviewContext(reviewObj, whyAskedId = '') {
  if (!reviewObj || typeof reviewObj !== 'object') return '';
  const cs = reviewObj.candidateSummary || {};
  const parts = [];
  if (cs.currentHeadline) parts.push(`Headline: ${cs.currentHeadline}`);
  if (cs.yearsExperience) parts.push(`Experience: ${cs.yearsExperience}`);
  if (Array.isArray(cs.pastRoles) && cs.pastRoles.length) parts.push(`Past Roles on CV: ${cs.pastRoles.slice(0, 3).join(' | ')}`);
  if (Array.isArray(cs.claimedSkills) && cs.claimedSkills.length) parts.push(`Claimed Skills on CV: ${cs.claimedSkills.slice(0, 5).join(', ')}`);
  if (Array.isArray(cs.detectedCerts) && cs.detectedCerts.length) parts.push(`Certs on CV: ${cs.detectedCerts.slice(0, 4).join(', ')}`);
  if (Array.isArray(cs.redFlags) && cs.redFlags.length) parts.push(`Recruiter Probe Points: ${cs.redFlags.slice(0, 2).join('; ')}`);
  if (whyAskedId) parts.push(`Specific CV Probe Goal: ${whyAskedId}`);
  return parts.join('\n');
}

module.exports = {
  ROLE_CV_RUBRICS, SEAFARER_DOCS, analyzeCvSignals,
  extractTextFromDocxBuffer, extractTextFromPdfBuffer, extractTextFromFileBuffer,
  buildCvReviewPrompts, reviewCvLocally, normalizeCvReviewJson, buildCvInterviewContext
};
