"use strict";

const offerLegalEntityService = require("./offerLegalEntityService");

function resolveInterviewCommunicationsLegalEntityRecordId(platformConfig) {
  const interviewModule = (platformConfig?.modules || []).find(
    (item) => item.key === "interview_management"
  );

  const recordId = String(
    interviewModule?.settings?.communications_legal_entity_record_id || ""
  ).trim();

  return recordId || null;
}

async function resolveInterviewInvitationBranding(pool, platformConfig) {
  const recordId = resolveInterviewCommunicationsLegalEntityRecordId(platformConfig);

  if (!recordId) {
    return {
      branded: false,
      organizationName: null,
      recordId: null,
      brandingReason: "missing_config"
    };
  }

  try {
    const entity = await offerLegalEntityService.loadLegalEntityByRecordId(pool, recordId);

    if (!offerLegalEntityService.isEligibleLegalEntity(entity)) {
      return {
        branded: false,
        organizationName: null,
        recordId,
        brandingReason: "invalid_legal_entity"
      };
    }

    return {
      branded: true,
      organizationName: entity.registeredLegalName || entity.code || null,
      recordId: entity.recordId,
      brandingReason: "configured"
    };
  } catch (error) {
    console.warn(
      "[interviewInvitationBranding] legal entity lookup failed:",
      error.message
    );

    return {
      branded: false,
      organizationName: null,
      recordId,
      brandingReason: "lookup_failed"
    };
  }
}

module.exports = {
  resolveInterviewCommunicationsLegalEntityRecordId,
  resolveInterviewInvitationBranding
};