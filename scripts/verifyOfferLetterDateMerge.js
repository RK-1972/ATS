/**
 * V1 offer letter — Offer Date (created_on) and Joining Date (expected_joining_date) merge verification.
 * Writes a local DOCX under scripts/.tmp-verify/ for manual inspection.
 */
const fs = require("fs");
const path = require("path");

const PizZip = require("pizzip");

const offerTemplateMergeService = require("../services/offerTemplateMergeService");
const salaryCalculationService = require("../services/salaryCalculationService");

const OUTPUT_DIR = path.join(__dirname, ".tmp-verify");
const OUTPUT_DOCX = path.join(OUTPUT_DIR, "offer-letter-date-merge-verify.docx");

const CREATED_ON = "2026-11-24T10:15:00.000Z";
const EXPECTED_JOINING = "2026-12-15";
const VALID_UNTIL = "2026-12-30";

const EXPECTED_OFFER_DATE_TEXT = "24 November 2026";
const EXPECTED_JOINING_DATE_TEXT = "15 December 2026";
const VALID_UNTIL_TEXT = "30 December 2026";

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function extractDocumentTextRuns(docxBuffer) {
  const zip = new PizZip(docxBuffer);
  const documentXml = zip.file("word/document.xml")?.asText() || "";
  return [...documentXml.matchAll(/<w:t[^>]*>([^<]*)<\/w:t>/g)].map((match) => match[1]);
}

function extractDocumentText(docxBuffer) {
  return extractDocumentTextRuns(docxBuffer).join(" ");
}

function buildMinimalBreakup() {
  return salaryCalculationService.calculateSalaryBreakup(500000);
}

function mergeWithDates(offerRow) {
  return offerTemplateMergeService.mergeOfferLetterTemplate({
    offerRow,
    organizationRow: { organization_name: "Optalynx India Pvt Ltd" },
    salaryBreakup: buildMinimalBreakup()
  });
}

function run() {
  const mergeData = offerTemplateMergeService.buildMergeData({
    offerRow: {
      candidate_name: "Date Verify Candidate",
      position_title: "Verification Engineer",
      offered_ctc: 1200000,
      created_on: CREATED_ON,
      expected_joining_date: EXPECTED_JOINING,
      valid_until: VALID_UNTIL
    },
    organizationRow: { organization_name: "Optalynx India Pvt Ltd" }
  });

  assert(
    mergeData.Offer.OfferDate === EXPECTED_OFFER_DATE_TEXT,
    `OfferDate expected "${EXPECTED_OFFER_DATE_TEXT}", got "${mergeData.Offer.OfferDate}"`
  );
  assert(
    mergeData.Offer.JoiningDate === EXPECTED_JOINING_DATE_TEXT,
    `JoiningDate expected "${EXPECTED_JOINING_DATE_TEXT}", got "${mergeData.Offer.JoiningDate}"`
  );
  assert(
    mergeData.Offer.Designation === "Verification Engineer",
    "Designation merge must remain unchanged"
  );
  assert(
    mergeData.Offer.AnnualCTC === "12,00,000",
    "Annual CTC merge must remain unchanged"
  );
  assert(
    mergeData.Candidate.Name === "Date Verify Candidate",
    "Candidate name merge must remain unchanged"
  );

  const docxBuffer = mergeWithDates({
    candidate_name: "Date Verify Candidate",
    position_title: "Verification Engineer",
    offered_ctc: 1200000,
    created_on: CREATED_ON,
    expected_joining_date: EXPECTED_JOINING,
    valid_until: VALID_UNTIL
  });

  const docRuns = extractDocumentTextRuns(docxBuffer);
  const docText = docRuns.join(" ");
  const offerDateLabelIndex = docRuns.findIndex((run) =>
    run.includes(`Offer Date: ${EXPECTED_OFFER_DATE_TEXT}`)
  );
  const acceptanceIndex = docRuns.findIndex((run) =>
    /ACCEPTANCE OF OFFER/i.test(run)
  );
  const dearIndex = docRuns.findIndex((run) => /^Dear$/i.test(run.trim()));

  assert(
    offerDateLabelIndex >= 0,
    `Merged DOCX must show "Offer Date: ${EXPECTED_OFFER_DATE_TEXT}" in offer details`
  );
  assert(
    dearIndex >= 0 && offerDateLabelIndex < dearIndex,
    "Offer Date must appear in the opening offer-details block (before salutation)"
  );
  assert(
    acceptanceIndex < 0 || offerDateLabelIndex < acceptanceIndex,
    "Offer Date must not appear only after ACCEPTANCE OF OFFER"
  );
  assert(
    docText.includes(EXPECTED_JOINING_DATE_TEXT),
    `Merged DOCX must include joining date "${EXPECTED_JOINING_DATE_TEXT}"`
  );
  assert(
    !docRuns.some((run) => {
      const trimmed = run.trim();
      return (
        trimmed === `Date: ${EXPECTED_OFFER_DATE_TEXT}` ||
        trimmed.startsWith(`Date: ${EXPECTED_OFFER_DATE_TEXT}`)
      );
    }),
    "Offer Date must not appear in acceptance 'Date:' line"
  );
  const acceptanceBlockStart = docRuns.findIndex((run) =>
    /Please sign your acceptance/i.test(run)
  );
  const acceptanceDateLine = docRuns
    .slice(acceptanceBlockStart >= 0 ? acceptanceBlockStart : 0)
    .some((run) => {
      const trimmed = run.trim();
      return /^Date:\s/.test(trimmed) && !trimmed.startsWith("Offer Date:");
    });
  assert(
    !acceptanceDateLine,
    "Acceptance/signature section must not contain a Date: line"
  );
  assert(
    !docRuns.some((run) => /\{\{Offer\.OfferDate\}\}/.test(run)),
    "Merged DOCX must not contain unreplaced Offer.OfferDate placeholder"
  );
  assert(
    !docText.includes(VALID_UNTIL_TEXT),
    `Merged DOCX must not substitute validity date "${VALID_UNTIL_TEXT}"`
  );

  const missingJoiningDocx = mergeWithDates({
    candidate_name: "Missing Joining Candidate",
    position_title: "Verification Engineer",
    offered_ctc: 1200000,
    created_on: CREATED_ON,
    expected_joining_date: null,
    valid_until: VALID_UNTIL
  });
  const missingJoiningText = extractDocumentText(missingJoiningDocx);
  assert(
    !missingJoiningText.includes(VALID_UNTIL_TEXT),
    "Missing joining date must not fall back to valid_until in DOCX"
  );
  assert(
    missingJoiningText.includes(EXPECTED_OFFER_DATE_TEXT),
    "Offer date must still merge when joining date is missing"
  );

  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  fs.writeFileSync(OUTPUT_DOCX, docxBuffer);

  console.log("Offer letter date merge verification passed.");
  console.log(`  OfferDate source: om_offers.created_on -> ${EXPECTED_OFFER_DATE_TEXT}`);
  console.log(`  JoiningDate source: om_offers.expected_joining_date -> ${EXPECTED_JOINING_DATE_TEXT}`);
  console.log(`  valid_until (${VALID_UNTIL}) not present in merged body text`);
  console.log(`  DOCX written: ${OUTPUT_DOCX} (${docxBuffer.length} bytes)`);
}

run();