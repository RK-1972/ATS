"use strict";

const MAX_LOGO_BYTES = 2 * 1024 * 1024;
const MAX_SIGNATURE_BYTES = 1 * 1024 * 1024;
const MAX_DIMENSION_PX = 2000;
const MIN_DIMENSION_PX = 16;

const ALLOWED_IMAGE_TYPES = new Set(["image/png", "image/jpeg"]);

function httpError(message, status = 400) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function detectImageMime(buffer) {
  if (!buffer || buffer.length < 12) {
    return null;
  }

  if (
    buffer[0] === 0x89
    && buffer[1] === 0x50
    && buffer[2] === 0x4e
    && buffer[3] === 0x47
  ) {
    return "image/png";
  }

  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return "image/jpeg";
  }

  return null;
}

function readPngDimensions(buffer) {
  if (detectImageMime(buffer) !== "image/png" || buffer.length < 24) {
    return null;
  }

  return {
    width: buffer.readUInt32BE(16),
    height: buffer.readUInt32BE(20)
  };
}

function readJpegDimensions(buffer) {
  if (detectImageMime(buffer) !== "image/jpeg") {
    return null;
  }

  let offset = 2;

  while (offset < buffer.length) {
    if (buffer[offset] !== 0xff) {
      offset += 1;
      continue;
    }

    const marker = buffer[offset + 1];

    if (marker === 0xc0 || marker === 0xc2) {
      const height = buffer.readUInt16BE(offset + 5);
      const width = buffer.readUInt16BE(offset + 7);
      return { width, height };
    }

    const segmentLength = buffer.readUInt16BE(offset + 2);

    if (segmentLength < 2) {
      break;
    }

    offset += 2 + segmentLength;
  }

  return null;
}

function readImageDimensions(buffer, mimeType) {
  if (mimeType === "image/png") {
    return readPngDimensions(buffer);
  }

  if (mimeType === "image/jpeg") {
    return readJpegDimensions(buffer);
  }

  return null;
}

function validateLegalEntityImageUpload(file, { maxBytes, label = "Image" }) {
  if (!file || !file.buffer || !file.buffer.length) {
    throw httpError(`${label} file is required.`, 400);
  }

  if (file.size > maxBytes || file.buffer.length > maxBytes) {
    throw httpError(
      `${label} must be ${Math.floor(maxBytes / (1024 * 1024))} MB or smaller.`,
      400
    );
  }

  const detectedMime = detectImageMime(file.buffer);

  if (!detectedMime || !ALLOWED_IMAGE_TYPES.has(detectedMime)) {
    throw httpError(
      `${label} must be PNG or JPEG. SVG is not supported for security reasons.`,
      400
    );
  }

  const declaredMime = String(file.mimetype || "").toLowerCase();

  if (
    declaredMime
    && declaredMime !== detectedMime
    && !(declaredMime === "image/jpg" && detectedMime === "image/jpeg")
  ) {
    throw httpError(
      `${label} MIME type does not match file contents.`,
      400
    );
  }

  const dimensions = readImageDimensions(file.buffer, detectedMime);

  if (!dimensions?.width || !dimensions?.height) {
    throw httpError(`Unable to read ${label.toLowerCase()} dimensions.`, 400);
  }

  if (
    dimensions.width > MAX_DIMENSION_PX
    || dimensions.height > MAX_DIMENSION_PX
  ) {
    throw httpError(
      `${label} dimensions must not exceed ${MAX_DIMENSION_PX}px.`,
      400
    );
  }

  if (
    dimensions.width < MIN_DIMENSION_PX
    || dimensions.height < MIN_DIMENSION_PX
  ) {
    throw httpError(
      `${label} dimensions must be at least ${MIN_DIMENSION_PX}px.`,
      400
    );
  }

  return {
    mimeType: detectedMime,
    width: dimensions.width,
    height: dimensions.height,
    fileName: file.originalname || "upload",
    fileSizeBytes: file.buffer.length
  };
}

function validateLogoUpload(file) {
  return validateLegalEntityImageUpload(file, {
    maxBytes: MAX_LOGO_BYTES,
    label: "Logo"
  });
}

function validateSignatureUpload(file) {
  return validateLegalEntityImageUpload(file, {
    maxBytes: MAX_SIGNATURE_BYTES,
    label: "Signature image"
  });
}

module.exports = {
  ALLOWED_IMAGE_TYPES,
  MAX_LOGO_BYTES,
  MAX_SIGNATURE_BYTES,
  detectImageMime,
  validateLogoUpload,
  validateSignatureUpload
};