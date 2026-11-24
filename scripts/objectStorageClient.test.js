"use strict";

const fs = require("fs");
const path = require("path");
const { describe, it, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const { S3Client } = require("@aws-sdk/client-s3");

const {
  buildObjectStorageClientOptions,
  createObjectStorageClient,
  getObjectStorageBucket,
  getObjectStorageMode
} = require("../services/objectStorageClient");
const otiResumeStorageService = require("../services/oti/otiResumeStorageService");
const offerDocumentStorageService = require("../services/offerDocumentStorageService");

const STORAGE_ENV_KEYS = [
  "OPTALYNX_STORAGE_MODE",
  "OPTALYNX_S3_ENDPOINT",
  "OPTALYNX_S3_ACCESS_KEY_ID",
  "OPTALYNX_S3_SECRET_ACCESS_KEY",
  "OPTALYNX_S3_BUCKET",
  "OPTALYNX_S3_REGION",
  "R2_ENDPOINT",
  "R2_ACCESS_KEY_ID",
  "R2_SECRET_ACCESS_KEY",
  "R2_BUCKET"
];

const originalEnv = {};
for (const key of STORAGE_ENV_KEYS) {
  originalEnv[key] = process.env[key];
}

function restoreEnv() {
  for (const key of STORAGE_ENV_KEYS) {
    if (originalEnv[key] == null) {
      delete process.env[key];
    } else {
      process.env[key] = originalEnv[key];
    }
  }
}

function useCloudEnv() {
  delete process.env.OPTALYNX_STORAGE_MODE;
  delete process.env.OPTALYNX_S3_ENDPOINT;
  delete process.env.OPTALYNX_S3_ACCESS_KEY_ID;
  delete process.env.OPTALYNX_S3_SECRET_ACCESS_KEY;
  delete process.env.OPTALYNX_S3_BUCKET;
  delete process.env.OPTALYNX_S3_REGION;
  process.env.R2_ENDPOINT = "https://cloud.example.r2.cloudflarestorage.com";
  process.env.R2_ACCESS_KEY_ID = "cloud-access";
  process.env.R2_SECRET_ACCESS_KEY = "cloud-secret";
  process.env.R2_BUCKET = "cloud-resumes";
}

function useOnPremisesEnv() {
  process.env.OPTALYNX_STORAGE_MODE = "ON_PREMISES";
  process.env.OPTALYNX_S3_ENDPOINT = "http://127.0.0.1:9000";
  process.env.OPTALYNX_S3_ACCESS_KEY_ID = "onprem-access";
  process.env.OPTALYNX_S3_SECRET_ACCESS_KEY = "onprem-secret";
  process.env.OPTALYNX_S3_BUCKET = "onprem-resumes";
  process.env.OPTALYNX_S3_REGION = "us-east-1";
  process.env.R2_ENDPOINT = "https://cloud.example.r2.cloudflarestorage.com";
  process.env.R2_ACCESS_KEY_ID = "cloud-access";
  process.env.R2_SECRET_ACCESS_KEY = "cloud-secret";
  process.env.R2_BUCKET = "cloud-resumes";
}

afterEach(() => {
  restoreEnv();
});

describe("object storage mode", () => {
  it("defaults to CLOUD and matches the existing R2 client options", () => {
    useCloudEnv();

    assert.equal(getObjectStorageMode(), "CLOUD");
    const options = buildObjectStorageClientOptions();
    assert.deepEqual(Object.keys(options), ["region", "endpoint", "credentials"]);
    assert.deepEqual(options, {
      region: "auto",
      endpoint: "https://cloud.example.r2.cloudflarestorage.com",
      credentials: {
        accessKeyId: "cloud-access",
        secretAccessKey: "cloud-secret"
      }
    });
    assert.equal(getObjectStorageBucket(), "cloud-resumes");
    assert.equal("forcePathStyle" in options, false);
    assert.equal("requestChecksumCalculation" in options, false);
    assert.equal("responseChecksumValidation" in options, false);

    const client = createObjectStorageClient();
    assert.equal(client instanceof S3Client, true);
  });

  it("keeps an explicit CLOUD mode on R2 settings when on-premises variables are also present", () => {
    useOnPremisesEnv();
    process.env.OPTALYNX_STORAGE_MODE = "CLOUD";

    const options = buildObjectStorageClientOptions();
    assert.equal(options.region, "auto");
    assert.equal(options.endpoint, process.env.R2_ENDPOINT);
    assert.equal(options.credentials.accessKeyId, process.env.R2_ACCESS_KEY_ID);
    assert.equal(getObjectStorageBucket(), process.env.R2_BUCKET);
    assert.equal("forcePathStyle" in options, false);
  });

  it("configures ON_PREMISES for path-style MinIO without using R2 settings", () => {
    useOnPremisesEnv();

    const options = buildObjectStorageClientOptions();
    assert.deepEqual(Object.keys(options), [
      "region",
      "endpoint",
      "credentials",
      "forcePathStyle",
      "requestChecksumCalculation",
      "responseChecksumValidation"
    ]);
    assert.deepEqual(options, {
      region: "us-east-1",
      endpoint: "http://127.0.0.1:9000",
      credentials: {
        accessKeyId: "onprem-access",
        secretAccessKey: "onprem-secret"
      },
      forcePathStyle: true,
      requestChecksumCalculation: "WHEN_REQUIRED",
      responseChecksumValidation: "WHEN_REQUIRED"
    });
    assert.equal(getObjectStorageBucket(), "onprem-resumes");
    assert.notEqual(options.endpoint, process.env.R2_ENDPOINT);
    assert.notEqual(getObjectStorageBucket(), process.env.R2_BUCKET);

    const client = createObjectStorageClient();
    assert.equal(client instanceof S3Client, true);
  });

  it("rejects an incomplete ON_PREMISES configuration and the R2 region value auto", () => {
    useOnPremisesEnv();
    delete process.env.OPTALYNX_S3_BUCKET;
    assert.throws(() => getObjectStorageBucket(), /OPTALYNX_S3_BUCKET/);

    useOnPremisesEnv();
    process.env.OPTALYNX_S3_REGION = "auto";
    assert.throws(
      () => buildObjectStorageClientOptions(),
      /concrete OPTALYNX_S3_REGION/
    );

    process.env.OPTALYNX_STORAGE_MODE = "minio";
    assert.throws(() => getObjectStorageMode(), /Unsupported OPTALYNX_STORAGE_MODE/);
  });
});

describe("object keys and legacy resume URLs", () => {
  it("preserves bare nested keys and resolves a legacy MinIO resume URL to its final segment", () => {
    const resolve = otiResumeStorageService.resolveStorageObjectKey;

    assert.equal(resolve(""), "");
    assert.equal(
      resolve("offer-letters/OFF-9/1710000000000.pdf"),
      "offer-letters/OFF-9/1710000000000.pdf"
    );
    assert.equal(
      resolve("oti/external-leads/15/abc123.pdf"),
      "oti/external-leads/15/abc123.pdf"
    );
    assert.equal(
      resolve("http://localhost:9000/resumes/1710000000000-cv.pdf"),
      "1710000000000-cv.pdf"
    );
    assert.equal(
      resolve("http://127.0.0.1:9000/resumes/1710000000000-my%20cv.pdf"),
      "1710000000000-my cv.pdf"
    );
  });

  it("keeps the OTI external and staging key formats", () => {
    assert.equal(
      otiResumeStorageService.buildExternalResumeObjectKey(15, "abc123", "PDF"),
      "oti/external-leads/15/abc123.pdf"
    );
    assert.equal(
      otiResumeStorageService.buildRetrievalGrantStagingObjectKey(
        15,
        "grant-1",
        "abc123",
        "docx"
      ),
      "oti/external-leads/15/retrieval-grants/grant-1/abc123.docx"
    );
  });

  it("stores offer letters with the existing key prefixes and the active bucket", async () => {
    useOnPremisesEnv();
    const captured = [];
    const originalSend = S3Client.prototype.send;
    S3Client.prototype.send = async function send(command) {
      captured.push(command);
      return {
        Body: (async function* emptyBody() {
          yield Buffer.from("");
        })()
      };
    };

    try {
      const docxKey = await offerDocumentStorageService.storeOfferLetterDocx(
        Buffer.from("docx"),
        "OFF-42"
      );
      const pdfKey = await offerDocumentStorageService.storeOfferLetterPdf(
        Buffer.from("pdf"),
        "OFF-42"
      );

      assert.match(docxKey, /^offer-letters\/OFF-42\/\d+\.docx$/);
      assert.match(pdfKey, /^offer-letters\/OFF-42\/\d+\.pdf$/);
      assert.equal(captured.length, 2);
      assert.equal(captured[0].input.Bucket, "onprem-resumes");
      assert.equal(captured[0].input.Key, docxKey);
      assert.equal(
        captured[0].input.ContentType,
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
      );
      assert.equal(captured[1].input.Bucket, "onprem-resumes");
      assert.equal(captured[1].input.Key, pdfKey);
      assert.equal(captured[1].input.ContentType, "application/pdf");
    } finally {
      S3Client.prototype.send = originalSend;
    }
  });

  it("uploads and deletes an OTI object without changing the supplied key", async () => {
    useCloudEnv();
    const captured = [];
    const originalSend = S3Client.prototype.send;
    S3Client.prototype.send = async function send(command) {
      captured.push(command);
      return {
        Body: (async function* resumeBody() {
          yield Buffer.from("resume-bytes");
        })(),
        ContentType: "application/pdf"
      };
    };

    try {
      const key = "oti/external-leads/4/deadbeef.pdf";
      await otiResumeStorageService.uploadResumeBuffer(key, Buffer.from("pdf"), "application/pdf");
      const downloaded = await otiResumeStorageService.downloadResumeBuffer(
        "http://localhost:9000/cloud-resumes/1710000000000-cv.pdf"
      );
      await otiResumeStorageService.deleteUploadedResumeObject(
        "oti/external-leads/4/retrieval-grants/grant-1/deadbeef.pdf"
      );

      assert.equal(downloaded.toString(), "resume-bytes");
      assert.equal(captured[0].input.Key, key);
      assert.equal(captured[0].input.Bucket, "cloud-resumes");
      assert.equal(captured[1].input.Key, "1710000000000-cv.pdf");
      assert.equal(
        captured[2].input.Key,
        "oti/external-leads/4/retrieval-grants/grant-1/deadbeef.pdf"
      );
      assert.equal(captured.some((command) => command.constructor.name === "DeleteObjectCommand"), true);
    } finally {
      S3Client.prototype.send = originalSend;
    }
  });
});

describe("storage source contracts", () => {
  const backendRoot = path.join(__dirname, "..");

  function read(relativePath) {
    return fs.readFileSync(path.join(backendRoot, relativePath), "utf8");
  }

  it("keeps the existing key formats and does not create buckets or delete replaced resumes", () => {
    const indexSource = read("index.js");
    const uploadSource = indexSource.slice(
      indexSource.indexOf("async function uploadResumeToStorage"),
      indexSource.indexOf("function resolveStorageObjectKey")
    );

    assert.match(uploadSource, /\$\{Date\.now\(\)\}-\$\{file\.originalname\}/);
    assert.equal(uploadSource.includes("DeleteObject"), false);
    assert.equal(indexSource.includes("CreateBucket"), false);
    assert.equal(indexSource.includes("makeBucket"), false);

    assert.match(
      read("services/offerDocumentStorageService.js"),
      /offer-letters\/\$\{offerId\}\/\$\{Date\.now\(\)\}\.docx/
    );
    assert.match(
      read("services/offerDocumentStorageService.js"),
      /offer-letters\/\$\{offerId\}\/\$\{Date\.now\(\)\}\.pdf/
    );
    assert.match(
      read("services/offerLetterService.js"),
      /offer-letters\/\$\{offerId\}\/\$\{Date\.now\(\)\}\.pdf/
    );
    assert.match(
      read("services/documentTemplateService.js"),
      /document-templates\/\$\{templateId\}\/\$\{Date\.now\(\)\}-\$\{fileName\}/
    );
    assert.match(
      read("services/documentMergeService.js"),
      /generated-documents\/\$\{businessObjectType\}\/\$\{businessObjectId\}\/\$\{Date\.now\(\)\}\.docx/
    );

    const runtimeFiles = [
      "index.js",
      "services/oti/otiResumeStorageService.js",
      "services/offerDocumentStorageService.js",
      "services/offerLetterService.js",
      "services/documentTemplateService.js",
      "services/documentMergeService.js",
      "services/aiCandidateReviewService.js"
    ];

    for (const relativePath of runtimeFiles) {
      const source = read(relativePath);
      assert.equal(source.includes("new S3Client"), false, relativePath);
      assert.equal(source.includes("createObjectStorageClient"), true, relativePath);
      assert.equal(source.includes("makeBucket"), false, relativePath);
      assert.equal(source.includes("CreateBucket"), false, relativePath);
    }
  });
});
