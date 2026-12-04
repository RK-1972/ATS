const { PutObjectCommand, GetObjectCommand } = require("@aws-sdk/client-s3");
const {
  createObjectStorageClient,
  getObjectStorageBucket
} = require("./objectStorageClient");

const PDF_MIME = "application/pdf";
const PNG_MIME = "image/png";
const DOCX_MIME =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

function createR2Client() {
  return createObjectStorageClient();
}

async function streamToBuffer(stream) {
  const chunks = [];

  for await (const chunk of stream) {
    chunks.push(chunk);
  }

  return Buffer.concat(chunks);
}

async function storeOfferLetterDocx(buffer, offerId) {
  const objectKey = `offer-letters/${offerId}/${Date.now()}.docx`;

  await createR2Client().send(
    new PutObjectCommand({
      Bucket: getObjectStorageBucket(),
      Key: objectKey,
      Body: buffer,
      ContentType: DOCX_MIME
    })
  );

  return objectKey;
}

async function storeOfferLetterPdf(buffer, offerId) {
  const objectKey = `offer-letters/${offerId}/${Date.now()}.pdf`;

  await createR2Client().send(
    new PutObjectCommand({
      Bucket: getObjectStorageBucket(),
      Key: objectKey,
      Body: buffer,
      ContentType: PDF_MIME
    })
  );

  return objectKey;
}

async function downloadOfferLetterDocx(objectKey) {
  const response = await createR2Client().send(
    new GetObjectCommand({
      Bucket: getObjectStorageBucket(),
      Key: objectKey
    })
  );

  return {
    buffer: await streamToBuffer(response.Body),
    contentType: response.ContentType || DOCX_MIME
  };
}

async function downloadOfferLetterPdf(objectKey) {
  const response = await createR2Client().send(
    new GetObjectCommand({
      Bucket: getObjectStorageBucket(),
      Key: objectKey
    })
  );

  return {
    buffer: await streamToBuffer(response.Body),
    contentType: response.ContentType || PDF_MIME
  };
}

async function storeOfferAcceptanceSignature(buffer, offerId) {
  const objectKey = `offer-acceptances/${offerId}/${Date.now()}-signature.png`;

  await createR2Client().send(
    new PutObjectCommand({
      Bucket: getObjectStorageBucket(),
      Key: objectKey,
      Body: buffer,
      ContentType: PNG_MIME
    })
  );

  return objectKey;
}

async function storeOfferAcceptancePdf(buffer, offerId) {
  const objectKey = `offer-acceptances/${offerId}/${Date.now()}-acknowledgement.pdf`;

  await createR2Client().send(
    new PutObjectCommand({
      Bucket: getObjectStorageBucket(),
      Key: objectKey,
      Body: buffer,
      ContentType: PDF_MIME
    })
  );

  return objectKey;
}

async function downloadOfferAcceptancePdf(objectKey) {
  const response = await createR2Client().send(
    new GetObjectCommand({
      Bucket: getObjectStorageBucket(),
      Key: objectKey
    })
  );

  return {
    buffer: await streamToBuffer(response.Body),
    contentType: response.ContentType || PDF_MIME
  };
}

module.exports = {
  storeOfferLetterDocx,
  storeOfferLetterPdf,
  downloadOfferLetterDocx,
  downloadOfferLetterPdf,
  storeOfferAcceptanceSignature,
  storeOfferAcceptancePdf,
  downloadOfferAcceptancePdf,
  PDF_MIME,
  PNG_MIME,
  DOCX_MIME
};
