const PizZip = require("pizzip");
const {
  finalizeOfferLetterPresentation
} = require("./offerLetterVisualFinalizeService");

const HEADER_LOGO_PART = "word/media/optalynx-logo-header.png";

function injectHeaderLogo(docxBuffer, logoBuffer) {
  if (!logoBuffer?.length) {
    return docxBuffer;
  }

  const zip = new PizZip(docxBuffer);

  if (!zip.files[HEADER_LOGO_PART]) {
    throw new Error(`Offer letter template missing ${HEADER_LOGO_PART}`);
  }

  zip.file(HEADER_LOGO_PART, logoBuffer);

  return zip.generate({ type: "nodebuffer", compression: "DEFLATE" });
}

function applyOfferLetterBranding(docxBuffer, { logoBuffer } = {}) {
  let output = docxBuffer;

  if (logoBuffer?.length) {
    output = injectHeaderLogo(output, logoBuffer);
  }

  return finalizeOfferLetterPresentation(output);
}

module.exports = {
  HEADER_LOGO_PART,
  injectHeaderLogo,
  applyOfferLetterBranding
};