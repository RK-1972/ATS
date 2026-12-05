/**
 * Separate offer acceptance acknowledgement (REQ-02) — not merged into offer letter.
 */

const PDFDocument = require("pdfkit");
const offerDocumentStorageService = require("./offerDocumentStorageService");

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const MIN_SIGNATURE_BYTES = 60;

/** Max bounding box for signature image in generated acknowledgement PDF (points). */
const SIGNATURE_PDF_FIT_MAX_WIDTH_PT = 220;
const SIGNATURE_PDF_FIT_MAX_HEIGHT_PT = 65;

function httpError(message, status = 400) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function buildAcceptanceStatement(candidateName, positionTitle) {
  const name = String(candidateName || "").trim() || "Candidate";
  const title = String(positionTitle || "").trim() || "the offered position";

  return `I, ${name}, hereby acknowledge that I have received and reviewed the offer for the position of ${title}. I accept the offer and agree to join the organisation on the joining date specified in my offer letter, subject to the terms and conditions stated therein.`;
}

function formatDisplayDate(value) {
  if (!value) {
    return "As specified in offer letter";
  }

  const parsed = value instanceof Date ? value : new Date(value);

  if (Number.isNaN(parsed.getTime())) {
    return String(value);
  }

  return parsed.toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Kolkata"
  });
}

function formatAcceptanceTimestamp(date = new Date()) {
  const parsed = date instanceof Date ? date : new Date(date);

  return parsed.toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
    timeZone: "Asia/Kolkata"
  });
}

function parseSignatureImageInput(signatureImage) {
  const raw = String(signatureImage || "").trim();

  if (!raw) {
    throw httpError("Signature is required.", 400);
  }

  let base64 = raw;

  const dataUrlMatch = /^data:image\/png;base64,(.+)$/i.exec(raw);

  if (dataUrlMatch) {
    base64 = dataUrlMatch[1];
  }

  let buffer;

  try {
    buffer = Buffer.from(base64, "base64");
  } catch (_error) {
    throw httpError("Signature must be a valid PNG image.", 400);
  }

  if (!buffer || buffer.length < MIN_SIGNATURE_BYTES) {
    throw httpError("Signature is too small or empty. Please sign in the signature area.", 400);
  }

  if (!buffer.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw httpError("Signature must be a PNG image.", 400);
  }

  return buffer;
}

function isSignatureBufferBlank(buffer) {
  if (!buffer || buffer.length < MIN_SIGNATURE_BYTES) {
    return true;
  }

  let distinct = 0;
  const sampleStep = Math.max(1, Math.floor(buffer.length / 500));

  for (let index = 8; index < buffer.length; index += sampleStep) {
    if (buffer[index] !== buffer[8]) {
      distinct += 1;
    }

    if (distinct > 5) {
      return false;
    }
  }

  return distinct <= 5;
}

async function buildAcceptanceAcknowledgementPdf({
  acceptanceStatement,
  candidateName,
  positionTitle,
  offerId,
  joiningDate,
  acceptedOn,
  signaturePngBuffer
}) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 50, size: "A4" });
    const chunks = [];

    doc.on("data", (chunk) => chunks.push(chunk));
    doc.on("error", reject);
    doc.on("end", () => resolve(Buffer.concat(chunks)));

    doc.fontSize(16).text("Offer Acceptance Acknowledgement", { align: "center" });
    doc.moveDown(1.5);
    doc.fontSize(10);
    doc.text(`Offer reference: ${offerId}`);
    doc.text(`Candidate: ${candidateName}`);
    doc.text(`Position: ${positionTitle}`);
    doc.text(`Joining date: ${formatDisplayDate(joiningDate)}`);
    doc.text(`Acceptance recorded: ${formatAcceptanceTimestamp(acceptedOn)}`);
    doc.moveDown(1);
    doc.fontSize(11).text(acceptanceStatement, { align: "justify" });
    doc.moveDown(1.5);
    doc.fontSize(10).text("Candidate signature:", { underline: true });
    doc.moveDown(0.5);

    doc.image(signaturePngBuffer, doc.x, doc.y, {
      fit: [SIGNATURE_PDF_FIT_MAX_WIDTH_PT, SIGNATURE_PDF_FIT_MAX_HEIGHT_PT],
      align: "left"
    });

    doc.end();
  });
}

async function persistAcceptanceArtifacts({
  offerId,
  signaturePngBuffer,
  acceptancePdfBuffer
}) {
  const signatureObjectKey =
    await offerDocumentStorageService.storeOfferAcceptanceSignature(
      signaturePngBuffer,
      offerId
    );
  const acceptancePdfObjectKey =
    await offerDocumentStorageService.storeOfferAcceptancePdf(
      acceptancePdfBuffer,
      offerId
    );

  return {
    signatureObjectKey,
    acceptancePdfObjectKey
  };
}

async function downloadAcceptancePdfForOffer(acceptancePdfObjectKey) {
  if (!String(acceptancePdfObjectKey || "").trim()) {
    throw httpError("Acceptance acknowledgement is not available for this offer.", 404);
  }

  const file = await offerDocumentStorageService.downloadOfferAcceptancePdf(
    acceptancePdfObjectKey
  );

  return {
    buffer: file.buffer,
    contentType: file.contentType
  };
}

module.exports = {
  SIGNATURE_PDF_FIT_MAX_WIDTH_PT,
  SIGNATURE_PDF_FIT_MAX_HEIGHT_PT,
  buildAcceptanceStatement,
  formatDisplayDate,
  formatAcceptanceTimestamp,
  parseSignatureImageInput,
  isSignatureBufferBlank,
  buildAcceptanceAcknowledgementPdf,
  persistAcceptanceArtifacts,
  downloadAcceptancePdfForOffer
};