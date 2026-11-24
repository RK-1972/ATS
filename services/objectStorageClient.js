"use strict";

const { S3Client } = require("@aws-sdk/client-s3");

const CLOUD_MODE = "CLOUD";
const ON_PREMISES_MODE = "ON_PREMISES";

function getObjectStorageMode() {
  const raw = process.env.OPTALYNX_STORAGE_MODE;

  if (raw == null || String(raw).trim() === "") {
    return CLOUD_MODE;
  }

  const mode = String(raw).trim();

  if (mode === CLOUD_MODE || mode === ON_PREMISES_MODE) {
    return mode;
  }

  throw new Error(
    `Unsupported OPTALYNX_STORAGE_MODE '${mode}'. Use CLOUD or ON_PREMISES.`
  );
}

function readRequiredOnPremisesValue(name) {
  const value = process.env[name];

  if (value == null || String(value).trim() === "") {
    throw new Error(`ON_PREMISES object storage requires ${name}.`);
  }

  return String(value);
}

function buildObjectStorageClientOptions() {
  if (getObjectStorageMode() === ON_PREMISES_MODE) {
    const region = readRequiredOnPremisesValue("OPTALYNX_S3_REGION");

    if (region.trim() === "auto") {
      throw new Error(
        "ON_PREMISES object storage requires a concrete OPTALYNX_S3_REGION."
      );
    }

    return {
      region,
      endpoint: readRequiredOnPremisesValue("OPTALYNX_S3_ENDPOINT"),
      credentials: {
        accessKeyId: readRequiredOnPremisesValue("OPTALYNX_S3_ACCESS_KEY_ID"),
        secretAccessKey: readRequiredOnPremisesValue("OPTALYNX_S3_SECRET_ACCESS_KEY")
      },
      forcePathStyle: true,
      requestChecksumCalculation: "WHEN_REQUIRED",
      responseChecksumValidation: "WHEN_REQUIRED"
    };
  }

  return {
    region: "auto",
    endpoint: process.env.R2_ENDPOINT,
    credentials: {
      accessKeyId: process.env.R2_ACCESS_KEY_ID,
      secretAccessKey: process.env.R2_SECRET_ACCESS_KEY
    }
  };
}

function createObjectStorageClient() {
  return new S3Client(buildObjectStorageClientOptions());
}

function getObjectStorageBucket() {
  if (getObjectStorageMode() === ON_PREMISES_MODE) {
    return readRequiredOnPremisesValue("OPTALYNX_S3_BUCKET");
  }

  return process.env.R2_BUCKET;
}

module.exports = {
  CLOUD_MODE,
  ON_PREMISES_MODE,
  getObjectStorageMode,
  buildObjectStorageClientOptions,
  createObjectStorageClient,
  getObjectStorageBucket
};
