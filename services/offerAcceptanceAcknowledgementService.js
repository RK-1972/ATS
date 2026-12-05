/**
 * Separate offer acceptance acknowledgement (REQ-02) — not merged into offer letter.
 */

const zlib = require("zlib");

const PDFDocument = require("pdfkit");
const PNG = require("png-js");
const offerDocumentStorageService = require("./offerDocumentStorageService");

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const MIN_SIGNATURE_BYTES = 60;

/** Max bounding box for visible signature ink in acknowledgement PDF (points). */
const SIGNATURE_PDF_FIT_MAX_WIDTH_PT = 150;
const SIGNATURE_PDF_FIT_MAX_HEIGHT_PT = 45;

const SIGNATURE_INK_ALPHA_THRESHOLD = 12;
const SIGNATURE_INK_MAX_LUMINANCE = 230;
const SIGNATURE_INK_TRIM_PADDING_PX = 3;

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);

  for (let index = 0; index < 256; index += 1) {
    let value = index;

    for (let bit = 0; bit < 8; bit += 1) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }

    table[index] = value;
  }

  return table;
})();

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

function crc32(buffer) {
  let crc = 0xffffffff;

  for (let index = 0; index < buffer.length; index += 1) {
    crc = CRC32_TABLE[(crc ^ buffer[index]) & 0xff] ^ (crc >>> 8);
  }

  return (crc ^ 0xffffffff) >>> 0;
}

function writePngChunk(type, data) {
  const typeBuffer = Buffer.from(type, "ascii");
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const crcValue = Buffer.alloc(4);
  crcValue.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])), 0);

  return Buffer.concat([length, typeBuffer, data, crcValue]);
}

function encodePngRgba(rgba, width, height) {
  const stride = width * 4;
  const filtered = Buffer.alloc((stride + 1) * height);

  for (let row = 0; row < height; row += 1) {
    const rowStart = row * (stride + 1);
    filtered[rowStart] = 0;
    rgba.copy(filtered, rowStart + 1, row * stride, (row + 1) * stride);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  return Buffer.concat([
    PNG_SIGNATURE,
    writePngChunk("IHDR", ihdr),
    writePngChunk("IDAT", zlib.deflateSync(filtered)),
    writePngChunk("IEND", Buffer.alloc(0))
  ]);
}

function decodePngToRgba(buffer) {
  return new Promise((resolve, reject) => {
    const png = new PNG(buffer);

    try {
      png.decode((pixels) => {
        resolve({
          width: png.width,
          height: png.height,
          data: pixels
        });
      });
    } catch (error) {
      reject(error);
    }
  });
}

function isSignatureInkPixel(red, green, blue, alpha) {
  if (alpha < SIGNATURE_INK_ALPHA_THRESHOLD) {
    return false;
  }

  const luminance = 0.299 * red + 0.587 * green + 0.114 * blue;

  return luminance <= SIGNATURE_INK_MAX_LUMINANCE;
}

function findSignatureInkBounds(rgba, width, height) {
  const minInkPixelsPerScanLine = 2;
  let top = -1;
  let bottom = -1;

  for (let y = 0; y < height; y += 1) {
    let rowInk = 0;

    for (let x = 0; x < width; x += 1) {
      const offset = (y * width + x) * 4;

      if (
        isSignatureInkPixel(
          rgba[offset],
          rgba[offset + 1],
          rgba[offset + 2],
          rgba[offset + 3]
        )
      ) {
        rowInk += 1;
      }
    }

    if (rowInk >= minInkPixelsPerScanLine) {
      if (top < 0) {
        top = y;
      }

      bottom = y;
    }
  }

  if (top < 0 || bottom < top) {
    return null;
  }

  let left = width;
  let right = -1;

  for (let x = 0; x < width; x += 1) {
    let columnInk = 0;

    for (let y = top; y <= bottom; y += 1) {
      const offset = (y * width + x) * 4;

      if (
        isSignatureInkPixel(
          rgba[offset],
          rgba[offset + 1],
          rgba[offset + 2],
          rgba[offset + 3]
        )
      ) {
        columnInk += 1;
      }
    }

    if (columnInk >= minInkPixelsPerScanLine) {
      if (x < left) {
        left = x;
      }

      right = x;
    }
  }

  if (right < left) {
    return null;
  }

  left = Math.max(0, left - SIGNATURE_INK_TRIM_PADDING_PX);
  top = Math.max(0, top - SIGNATURE_INK_TRIM_PADDING_PX);
  right = Math.min(width - 1, right + SIGNATURE_INK_TRIM_PADDING_PX);
  bottom = Math.min(height - 1, bottom + SIGNATURE_INK_TRIM_PADDING_PX);

  return { left, top, right, bottom };
}

function cropRgba(rgba, width, height, bounds) {
  const cropWidth = bounds.right - bounds.left + 1;
  const cropHeight = bounds.bottom - bounds.top + 1;
  const cropped = Buffer.alloc(cropWidth * cropHeight * 4);

  for (let y = 0; y < cropHeight; y += 1) {
    const sourceRow = (bounds.top + y) * width + bounds.left;
    rgba.copy(
      cropped,
      y * cropWidth * 4,
      sourceRow * 4,
      (sourceRow + cropWidth) * 4
    );
  }

  return {
    width: cropWidth,
    height: cropHeight,
    data: cropped
  };
}

function computeSignaturePdfRenderSize(trimmedWidthPx, trimmedHeightPx) {
  const scale = Math.min(
    SIGNATURE_PDF_FIT_MAX_WIDTH_PT / trimmedWidthPx,
    SIGNATURE_PDF_FIT_MAX_HEIGHT_PT / trimmedHeightPx
  );

  return {
    widthPt: Number((trimmedWidthPx * scale).toFixed(2)),
    heightPt: Number((trimmedHeightPx * scale).toFixed(2))
  };
}

async function trimSignaturePngForPdfRendering(signaturePngBuffer) {
  const { width, height, data } = await decodePngToRgba(signaturePngBuffer);
  const bounds = findSignatureInkBounds(data, width, height);

  if (!bounds) {
    const renderSize = computeSignaturePdfRenderSize(width, height);

    return {
      pngBuffer: signaturePngBuffer,
      sourceWidth: width,
      sourceHeight: height,
      trimmedWidth: width,
      trimmedHeight: height,
      bounds: null,
      trimmed: false,
      renderSize
    };
  }

  const cropped = cropRgba(data, width, height, bounds);
  const pngBuffer = encodePngRgba(cropped.data, cropped.width, cropped.height);
  const renderSize = computeSignaturePdfRenderSize(cropped.width, cropped.height);

  return {
    pngBuffer,
    sourceWidth: width,
    sourceHeight: height,
    trimmedWidth: cropped.width,
    trimmedHeight: cropped.height,
    bounds,
    trimmed: true,
    renderSize
  };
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
  const signaturePrep = await trimSignaturePngForPdfRendering(signaturePngBuffer);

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

    doc.image(signaturePrep.pngBuffer, doc.x, doc.y, {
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
  encodePngRgba,
  findSignatureInkBounds,
  computeSignaturePdfRenderSize,
  trimSignaturePngForPdfRendering,
  buildAcceptanceAcknowledgementPdf,
  persistAcceptanceArtifacts,
  downloadAcceptancePdfForOffer
};