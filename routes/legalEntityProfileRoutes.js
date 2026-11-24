"use strict";

const multer = require("multer");

const legalEntityProfileService = require("../services/legalEntityProfileService");

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024 }
});

function handleError(res, error) {
  console.error("Legal Entity Profile API Error:", error.message);
  res.status(error.status || 500).json({
    success: false,
    message: error.message || "Internal server error"
  });
}

function verifyTokenOrQuery(verifyToken) {
  return (req, res, next) => {
    if (!req.headers.authorization && req.query.token) {
      req.headers.authorization = `Bearer ${req.query.token}`;
    }

    return verifyToken(req, res, next);
  };
}

function registerLegalEntityProfileRoutes(app, pool, verifyToken, verifyAdmin) {
  const guard = [verifyToken, verifyAdmin];
  const authorizeAsset = [verifyTokenOrQuery(verifyToken), verifyAdmin];

  app.get("/api/v1/master/legal-entities/:recordId/profile", guard, async (req, res) => {
    try {
      const data = await legalEntityProfileService.getProfile(
        pool,
        req.params.recordId
      );
      res.json({ success: true, data });
    } catch (error) {
      handleError(res, error);
    }
  });

  app.put("/api/v1/master/legal-entities/:recordId/profile", guard, async (req, res) => {
    try {
      const data = await legalEntityProfileService.upsertProfile(
        pool,
        req.params.recordId,
        req.body || {},
        req
      );
      res.json({
        success: true,
        message: "Legal entity profile saved.",
        data
      });
    } catch (error) {
      handleError(res, error);
    }
  });

  app.get(
    "/api/v1/master/legal-entities/:recordId/logo",
    authorizeAsset,
    async (req, res) => {
      try {
        const file = await legalEntityProfileService.downloadLogo(
          pool,
          req.params.recordId
        );
        const disposition =
          req.query.download === "1" ? "attachment" : "inline";
        const safeFileName = String(file.fileName || "logo").replace(/"/g, "");

        res.setHeader("Content-Type", file.contentType);
        res.setHeader(
          "Content-Disposition",
          `${disposition}; filename="${safeFileName}"`
        );
        res.setHeader("Content-Length", file.buffer.length);
        res.setHeader("Cache-Control", "private, no-store");

        return res.status(200).send(file.buffer);
      } catch (error) {
        handleError(res, error);
      }
    }
  );

  app.post(
    "/api/v1/master/legal-entities/:recordId/logo",
    guard,
    upload.single("logo"),
    async (req, res) => {
      try {
        const data = await legalEntityProfileService.uploadLogo(
          pool,
          req.params.recordId,
          req.file,
          req
        );
        res.status(200).json({
          success: true,
          message: "Legal entity logo uploaded.",
          data
        });
      } catch (error) {
        handleError(res, error);
      }
    }
  );

  app.delete("/api/v1/master/legal-entities/:recordId/logo", guard, async (req, res) => {
    try {
      const data = await legalEntityProfileService.removeLogo(
        pool,
        req.params.recordId,
        req
      );
      res.json({
        success: true,
        message: "Legal entity logo removed.",
        data
      });
    } catch (error) {
      handleError(res, error);
    }
  });

  app.get(
    "/api/v1/master/legal-entities/:recordId/signature",
    authorizeAsset,
    async (req, res) => {
      try {
        const file = await legalEntityProfileService.downloadSignature(
          pool,
          req.params.recordId
        );
        const disposition =
          req.query.download === "1" ? "attachment" : "inline";
        const safeFileName = String(file.fileName || "signature").replace(
          /"/g,
          ""
        );

        res.setHeader("Content-Type", file.contentType);
        res.setHeader(
          "Content-Disposition",
          `${disposition}; filename="${safeFileName}"`
        );
        res.setHeader("Content-Length", file.buffer.length);
        res.setHeader("Cache-Control", "private, no-store");

        return res.status(200).send(file.buffer);
      } catch (error) {
        handleError(res, error);
      }
    }
  );

  app.post(
    "/api/v1/master/legal-entities/:recordId/signature",
    guard,
    upload.single("signature"),
    async (req, res) => {
      try {
        const data = await legalEntityProfileService.uploadSignature(
          pool,
          req.params.recordId,
          req.file,
          req
        );
        res.status(200).json({
          success: true,
          message: "Signature image uploaded.",
          data
        });
      } catch (error) {
        handleError(res, error);
      }
    }
  );

  app.delete(
    "/api/v1/master/legal-entities/:recordId/signature",
    guard,
    async (req, res) => {
      try {
        const data = await legalEntityProfileService.removeSignature(
          pool,
          req.params.recordId,
          req
        );
        res.json({
          success: true,
          message: "Signature image removed.",
          data
        });
      } catch (error) {
        handleError(res, error);
      }
    }
  );

  console.log(
    "✅ Legal Entity Profile API routes registered (/api/v1/master/legal-entities/:id/profile)"
  );
}

module.exports = { registerLegalEntityProfileRoutes };