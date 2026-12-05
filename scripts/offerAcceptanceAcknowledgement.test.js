const assert = require("node:assert/strict");
const { describe, it } = require("node:test");

const {
  SIGNATURE_PDF_FIT_MAX_HEIGHT_PT,
  SIGNATURE_PDF_FIT_MAX_WIDTH_PT,
  buildAcceptanceStatement,
  parseSignatureImageInput,
  isSignatureBufferBlank,
  buildAcceptanceAcknowledgementPdf
} = require("../services/offerAcceptanceAcknowledgementService");

const PNG_FILE_SIGNATURE = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a
]);

function createSignaturePngBuffer() {
  return Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==",
    "base64"
  );
}

function createUniformBlankPngBuffer() {
  const buffer = Buffer.alloc(80, 0xff);
  PNG_FILE_SIGNATURE.copy(buffer, 0);
  return buffer;
}

describe("offerAcceptanceAcknowledgementService", () => {
  it("builds the approved acceptance statement", () => {
    const statement = buildAcceptanceStatement("Asha Kumar", "Senior Engineer");

    assert.match(statement, /I, Asha Kumar,/);
    assert.match(statement, /position of Senior Engineer/);
    assert.match(statement, /join the organisation on the joining date specified in my offer letter/);
  });

  it("rejects missing signature input", () => {
    assert.throws(() => parseSignatureImageInput(""), (error) => error.status === 400);
  });

  it("parses a PNG data URL", () => {
    const pngBuffer = createSignaturePngBuffer();
    const encoded = `data:image/png;base64,${pngBuffer.toString("base64")}`;
    const parsed = parseSignatureImageInput(encoded);

    assert.ok(parsed.length >= 60);
  });

  it("treats a uniform PNG buffer as blank", () => {
    const blankBuffer = createUniformBlankPngBuffer();
    const encoded = `data:image/png;base64,${blankBuffer.toString("base64")}`;
    const parsed = parseSignatureImageInput(encoded);

    assert.equal(isSignatureBufferBlank(parsed), true);
  });

  it("accepts a non-blank signature buffer from validation helper", () => {
    const signatureBuffer = createSignaturePngBuffer();

    assert.equal(isSignatureBufferBlank(signatureBuffer), false);
  });

  it("uses the approved signature bounding box for PDF rendering", () => {
    assert.equal(SIGNATURE_PDF_FIT_MAX_WIDTH_PT, 220);
    assert.equal(SIGNATURE_PDF_FIT_MAX_HEIGHT_PT, 65);
  });

  it("builds a PDF acknowledgement containing metadata", async () => {
    const signature = createSignaturePngBuffer();
    const pdfBuffer = await buildAcceptanceAcknowledgementPdf({
      acceptanceStatement: buildAcceptanceStatement("Asha Kumar", "Senior Engineer"),
      candidateName: "Asha Kumar",
      positionTitle: "Senior Engineer",
      offerId: "OFF-TEST-1",
      joiningDate: "2026-04-01",
      acceptedOn: new Date("2026-03-15T10:30:00Z"),
      signaturePngBuffer: signature
    });

    assert.ok(pdfBuffer.length > 500);
    assert.equal(pdfBuffer.subarray(0, 4).toString(), "%PDF");
  });
});