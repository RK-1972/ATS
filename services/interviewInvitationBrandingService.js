"use strict";

const {
  loadLegalEntityByRecordId,
  isEligibleLegalEntity
} = require("./offerLegalEntityService");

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
      ok: false,
      reason: "missing_config",
      recordId: null
    };
  }

  const entity = await loadLegalEntityByRecordId(pool, recordId);

  if (!isEligibleLegalEntity(entity)) {
    return {
      ok: false,
      reason: "invalid_legal_entity",
      recordId
    };
  }

  return {
    ok: true,
    organizationName: entity.registeredLegalName || entity.code,
    recordId: entity.recordId
  };
}

module.exports = {
  resolveInterviewCommunicationsLegalEntityRecordId,
  resolveInterviewInvitationBranding
};