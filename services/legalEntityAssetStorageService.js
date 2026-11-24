"use strict";

const {
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand
} = require("@aws-sdk/client-s3");
const {
  createObjectStorageClient,
  getObjectStorageBucket
} = require("./objectStorageClient");

function createStorageClient() {
  return createObjectStorageClient();
}

async function streamToBuffer(stream) {
  const chunks = [];

  for await (const chunk of stream) {
    chunks.push(chunk);
  }

  return Buffer.concat(chunks);
}

function buildAssetKey(recordId, assetKind, fileName) {
  const extension = String(fileName || "")
    .split(".")
    .pop()
    ?.replace(/[^a-z0-9]/gi, "")
    .toLowerCase();

  const suffix = extension === "png" ? "png" : "jpg";

  return `master-data/legal-entities/${recordId}/${assetKind}-${Date.now()}.${suffix}`;
}

async function uploadLegalEntityAsset({
  recordId,
  assetKind,
  buffer,
  mimeType,
  fileName
}) {
  const objectKey = buildAssetKey(recordId, assetKind, fileName);

  await createStorageClient().send(
    new PutObjectCommand({
      Bucket: getObjectStorageBucket(),
      Key: objectKey,
      Body: buffer,
      ContentType: mimeType
    })
  );

  return objectKey;
}

async function downloadLegalEntityAsset(objectKey) {
  const response = await createStorageClient().send(
    new GetObjectCommand({
      Bucket: getObjectStorageBucket(),
      Key: objectKey
    })
  );

  return {
    buffer: await streamToBuffer(response.Body),
    contentType: response.ContentType || "application/octet-stream"
  };
}

async function deleteLegalEntityAsset(objectKey) {
  if (!objectKey) {
    return;
  }

  await createStorageClient().send(
    new DeleteObjectCommand({
      Bucket: getObjectStorageBucket(),
      Key: objectKey
    })
  );
}

module.exports = {
  uploadLegalEntityAsset,
  downloadLegalEntityAsset,
  deleteLegalEntityAsset
};