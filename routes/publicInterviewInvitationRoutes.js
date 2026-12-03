"use strict";

const interviewInvitationService = require("../services/interviewInvitationService");

function envelope(success, message, data, status) {
  return { success, message, data, status };
}

function registerPublicInterviewInvitationRoutes(app, pool) {
  app.get("/api/public/interview-invitations/preview", async (req, res) => {
    try {
      const token = req.query.token;
      const result = await interviewInvitationService.previewInvitation(pool, token);
      res.status(200).json({
        success: true,
        message: "Invitation preview loaded.",
        data: result.data
      });
    } catch (error) {
      res.status(error.status || 500).json({
        success: false,
        message: error.message || "Unable to load invitation.",
        code: error.code || null
      });
    }
  });

  app.post("/api/public/interview-invitations/confirm", async (req, res) => {
    try {
      const token = req.body?.token;
      const confirm = req.body?.confirm === true;
      const result = await interviewInvitationService.confirmInvitation(pool, token, confirm);
      res.status(200).json({
        success: result.success,
        message: result.message,
        data: result.data
      });
    } catch (error) {
      res.status(error.status || 500).json({
        success: false,
        message: error.message || "Unable to confirm invitation.",
        code: error.code || null
      });
    }
  });
}

module.exports = {
  registerPublicInterviewInvitationRoutes
};