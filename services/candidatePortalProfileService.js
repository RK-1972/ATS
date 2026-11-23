const {
  PORTAL_SOURCE_CODE,
  PORTAL_SOURCE_REFERENCE_PREFIX,
  applyParsedResumeToDraftCandidate
} = require("./candidateDraftService");
const candidateRegistrationValidation = require("./candidateRegistrationValidation");
const {
  writeEnterpriseAudit
} = require("./enterpriseAuditService");

const PORTAL_RESUBMISSION_LABEL = "Updated profile from candidate";

function buildPortalSourceReference(candidateId) {
  return `${PORTAL_SOURCE_REFERENCE_PREFIX}${candidateId}`;
}

function portalHttpError(message, status = 400) {
  const error = new Error(message);
  error.status = status;
  return error;
}

async function assertCandidatePortalApplicationReady(pool, candidateId) {
  const normalizedId = Number(candidateId);

  if (!Number.isInteger(normalizedId) || normalizedId <= 0) {
    throw portalHttpError("Invalid candidate session.", 401);
  }

  const candidateResult = await pool.query(
    `
    SELECT candidate_id, resume_path
    FROM cand_mstr
    WHERE candidate_id = $1
    LIMIT 1
    `,
    [normalizedId]
  );

  if (!candidateResult.rows[0]) {
    throw portalHttpError("Candidate profile not found.", 404);
  }

  if (!String(candidateResult.rows[0].resume_path || "").trim()) {
    throw portalHttpError("Upload your resume before applying.");
  }

  const intakeResult = await pool.query(
    `
    SELECT review_status
    FROM rm_candidate_intake
    WHERE source_reference = $1
    ORDER BY created_on DESC
    LIMIT 1
    `,
    [buildPortalSourceReference(normalizedId)]
  );

  const reviewStatus = String(intakeResult.rows[0]?.review_status || "")
    .trim()
    .toUpperCase();

  if (reviewStatus !== "SUBMITTED") {
    throw portalHttpError("Complete your profile before applying.");
  }
}

function parsePortalSourceReference(sourceReference) {
  if (
    typeof sourceReference !== "string" ||
    !sourceReference.startsWith(PORTAL_SOURCE_REFERENCE_PREFIX)
  ) {
    return null;
  }

  const candidateId = Number(
    sourceReference.slice(PORTAL_SOURCE_REFERENCE_PREFIX.length)
  );

  return Number.isFinite(candidateId) ? candidateId : null;
}

async function listIntakeReviewQueue(pool) {
  let hasSourceMaster = true;

  try {
    const sourceTable = await pool.query(
      `
      SELECT 1
      FROM information_schema.tables
      WHERE table_schema = 'public'
        AND table_name = 'rm_candidate_sources'
      LIMIT 1
      `
    );

    hasSourceMaster = sourceTable.rowCount > 0;
  } catch {
    hasSourceMaster = false;
  }

  const sourceJoin = hasSourceMaster
    ? `
    LEFT JOIN rm_candidate_sources s
      ON s.source_id::text = i.source_id::text
    `
    : "";

  const sourceSelect = hasSourceMaster
    ? `
      COALESCE(s.source_code, c.candidate_source_code) AS source_code,
      CASE
        WHEN COALESCE(s.source_code, c.candidate_source_code) = 'PORTAL'
          THEN 'Candidate portal'
        ELSE COALESCE(s.source_name, 'Candidate Intake')
      END AS source_name,
    `
    : `
      c.candidate_source_code AS source_code,
      CASE
        WHEN c.candidate_source_code = 'PORTAL' THEN 'Candidate portal'
        ELSE COALESCE(c.candidate_source_code, 'Candidate Intake')
      END AS source_name,
    `;

  const result = await pool.query(
    `
    SELECT
      i.intake_id,
      i.review_status,
      i.parsing_status,
      i.source_reference,
      i.source_id,
      ${sourceSelect}
      i.created_on AS submitted_on,
      c.candidate_id,
      c.candidate_code,
      c.first_name,
      c.last_name,
      c.email_id,
      c.mobile_number,
      c.profile_completion,
      COALESCE(
        NULLIF(TRIM(c.resume_path), ''),
        NULLIF(TRIM(i.resume_path), '')
      ) AS resume_path,
      c.candidate_status,
      c.candidate_source_code,
      c.pan_number,
      CASE
        WHEN UPPER(c.candidate_status) = 'REGISTERED'
          AND i.review_status = 'SUBMITTED'
        THEN $2
        ELSE NULL
      END AS submission_label
    FROM rm_candidate_intake i
    JOIN cand_mstr c
      ON c.candidate_id = COALESCE(
        i.created_draft_id,
        CASE
          WHEN i.source_reference LIKE $1
          THEN NULLIF(
            substring(i.source_reference from 'portal-candidate:([0-9]+)'),
            ''
          )::integer
          ELSE NULL
        END
      )
    ${sourceJoin}
    WHERE (
      (
        i.source_reference LIKE $1
        AND i.review_status = 'SUBMITTED'
        AND UPPER(c.candidate_status) = 'DRAFT'
      )
      OR (
        i.parsing_status = 'COMPLETED'
        AND i.created_draft_id IS NOT NULL
        AND i.review_status = 'PENDING'
        AND UPPER(c.candidate_status) = 'DRAFT'
        AND (
          i.source_reference IS NULL
          OR i.source_reference NOT LIKE 'oti-external-lead:%'
        )
      )
      OR (
        i.source_reference LIKE $1
        AND i.review_status = 'SUBMITTED'
        AND UPPER(c.candidate_status) = 'REGISTERED'
      )
    )
    ORDER BY i.created_on DESC
    `,
    [`${PORTAL_SOURCE_REFERENCE_PREFIX}%`, PORTAL_RESUBMISSION_LABEL]
  );

  return result.rows;
}

/**
 * Authoritative Ready for Review queue membership for a single candidate.
 * Mirrors listIntakeReviewQueue eligibility rules.
 */
async function isCandidateInIntakeReviewQueue(pool, candidateId) {
  const normalizedId = Number(candidateId);

  if (!Number.isInteger(normalizedId) || normalizedId <= 0) {
    return false;
  }

  const result = await pool.query(
    `
    SELECT 1
    FROM rm_candidate_intake i
    JOIN cand_mstr c
      ON c.candidate_id = COALESCE(
        i.created_draft_id,
        CASE
          WHEN i.source_reference LIKE $1
          THEN NULLIF(
            substring(i.source_reference from 'portal-candidate:([0-9]+)'),
            ''
          )::integer
          ELSE NULL
        END
      )
    WHERE c.candidate_id = $2
      AND UPPER(c.candidate_status) = 'DRAFT'
      AND (
        (
          i.source_reference LIKE $1
          AND i.review_status = 'SUBMITTED'
        )
        OR (
          i.parsing_status = 'COMPLETED'
          AND i.created_draft_id IS NOT NULL
          AND i.review_status = 'PENDING'
          AND (
            i.source_reference IS NULL
            OR i.source_reference NOT LIKE 'oti-external-lead:%'
          )
        )
      )
    LIMIT 1
    `,
    [`${PORTAL_SOURCE_REFERENCE_PREFIX}%`, normalizedId]
  );

  return result.rowCount > 0;
}

function calculateProfileCompletion(candidate = {}) {
  const fields = [
    candidate.first_name,
    candidate.last_name,
    candidate.email_id,
    candidate.mobile_number,
    candidate.resume_path,
    candidate.primary_skill,
    candidate.total_experience,
    candidate.current_company
  ];

  const filledCount = fields.filter((value) => {
    if (value === null || value === undefined) {
      return false;
    }

    return String(value).trim() !== "";
  }).length;

  return Math.round((filledCount / fields.length) * 100);
}

function mapParsedCandidateToProfile(parsedCandidate = {}) {
  const candidateName = String(
    parsedCandidate.candidate_name || parsedCandidate.name || ""
  ).trim();

  const nameParts = candidateName ? candidateName.split(/\s+/) : [];
  const fallbackFirstName = nameParts[0] || "";
  const fallbackLastName =
    nameParts.length > 1 ? nameParts.slice(1).join(" ") : "";

  const rawSkills = parsedCandidate.skills;
  const skills = Array.isArray(rawSkills)
    ? rawSkills.join(", ")
    : String(rawSkills || "");

  return {
    first_name: String(parsedCandidate.first_name || fallbackFirstName || ""),
    last_name: String(parsedCandidate.last_name || fallbackLastName || ""),
    email: String(parsedCandidate.email || parsedCandidate.email_id || ""),
    mobile: String(
      parsedCandidate.mobile || parsedCandidate.mobile_number || ""
    ),
    current_company: String(
      parsedCandidate.current_company || parsedCandidate.company || ""
    ),
    designation: String(parsedCandidate.designation || parsedCandidate.role || ""),
    experience: String(parsedCandidate.experience || ""),
    skills: String(skills || ""),
    education: String(parsedCandidate.education || "")
  };
}

function createCandidatePortalProfileService(pool, parserDeps) {
  const {
    uploadResumeToStorage,
    downloadResumeFromStorage,
    extractPdfText,
    parseBasicCandidateInfo,
    splitCandidateName,
    normalizeExperience,
    markIntakeParsingFailed
  } = parserDeps;

  async function resolvePortalSourceId() {
    try {
      const rmResult = await pool.query(
        `
        SELECT source_id
        FROM rm_candidate_sources
        WHERE source_code = $1
        LIMIT 1
        `,
        [PORTAL_SOURCE_CODE]
      );

      if (rmResult.rows.length > 0) {
        return String(rmResult.rows[0].source_id);
      }
    } catch (error) {
      if (!error.message?.includes("rm_candidate_sources")) {
        throw error;
      }
    }

    return PORTAL_SOURCE_CODE;
  }

  async function getOwnedCandidate(candidateId) {
    const result = await pool.query(
      `
      SELECT *
      FROM cand_mstr
      WHERE candidate_id = $1
      LIMIT 1
      `,
      [candidateId]
    );

    return result.rows[0] || null;
  }

  async function syncPortalMasterResumeFromIntake(client, candidateId) {
    const normalizedId = Number(candidateId);

    if (!Number.isInteger(normalizedId) || normalizedId <= 0) {
      return;
    }

    const masterResult = await client.query(
      `
      SELECT resume_path
      FROM cand_mstr
      WHERE candidate_id = $1
      FOR UPDATE
      `,
      [normalizedId]
    );

    const existingPath = String(masterResult.rows[0]?.resume_path || "").trim();

    if (existingPath) {
      return;
    }

    const intakeResult = await client.query(
      `
      SELECT resume_path
      FROM rm_candidate_intake
      WHERE source_reference = $1
        AND resume_path IS NOT NULL
        AND TRIM(resume_path) <> ''
      ORDER BY created_on DESC
      LIMIT 1
      `,
      [buildPortalSourceReference(normalizedId)]
    );

    const intakePath = String(intakeResult.rows[0]?.resume_path || "").trim();

    if (!intakePath) {
      return;
    }

    await client.query(
      `
      UPDATE cand_mstr
      SET
        resume_path = $1,
        resume_uploaded_on = NOW(),
        updated_on = NOW()
      WHERE candidate_id = $2
        AND (resume_path IS NULL OR TRIM(resume_path) = '')
      `,
      [intakePath, normalizedId]
    );
  }

  async function getOwnedIntake(intakeId, candidateId) {
    const result = await pool.query(
      `
      SELECT *
      FROM rm_candidate_intake
      WHERE intake_id = $1
        AND source_reference = $2
      LIMIT 1
      `,
      [intakeId, buildPortalSourceReference(candidateId)]
    );

    return result.rows[0] || null;
  }

  async function createProfileIntake(candidateId) {
    const candidate = await getOwnedCandidate(candidateId);

    if (!candidate) {
      return { ok: false, status: 404, message: "Candidate profile not found" };
    }

    if (String(candidate.candidate_status || "").toUpperCase() === "REGISTERED") {
      return {
        ok: false,
        status: 409,
        message: "Your profile is already registered with a recruiter."
      };
    }

    const sourceId = await resolvePortalSourceId();

    const result = await pool.query(
      `
      INSERT INTO rm_candidate_intake (
        source_id,
        source_reference,
        intake_status,
        parsing_status,
        review_status
      )
      VALUES ($1, $2, 'NEW', 'PENDING', 'PENDING')
      RETURNING *
      `,
      [sourceId, buildPortalSourceReference(candidateId)]
    );

    return {
      ok: true,
      data: result.rows[0]
    };
  }

  async function processProfileIntake(candidateId, intakeId, file) {
    if (!file) {
      return {
        ok: false,
        status: 400,
        message: "Resume file is required."
      };
    }

    const intake = await getOwnedIntake(intakeId, candidateId);

    if (!intake) {
      return {
        ok: false,
        status: 404,
        message: "Candidate intake record not found."
      };
    }

    const resumePath = await uploadResumeToStorage(file);

    const result = await pool.query(
      `
      UPDATE rm_candidate_intake
      SET
        resume_path = $1,
        original_file_name = $2,
        intake_status = 'RESUME_UPLOADED'
      WHERE intake_id = $3
      RETURNING intake_id, intake_status, original_file_name, resume_path
      `,
      [resumePath, file.originalname, intakeId]
    );

    return {
      ok: true,
      data: result.rows[0]
    };
  }

  async function applyParsedDataToCandidate(client, candidateId, parsedCandidate, resumePath) {
    const updatedRow = await applyParsedResumeToDraftCandidate(
      client,
      candidateId,
      parsedCandidate,
      resumePath,
      { splitCandidateName, normalizeExperience }
    );

    const profileCompletion = calculateProfileCompletion(updatedRow);

    const updated = await client.query(
      `
      UPDATE cand_mstr
      SET profile_completion = $1
      WHERE candidate_id = $2
      RETURNING *
      `,
      [profileCompletion, candidateId]
    );

    return updated.rows[0] || updatedRow;
  }

  async function parseProfileIntake(candidateId, intakeId) {
    const intake = await getOwnedIntake(intakeId, candidateId);

    if (!intake) {
      return {
        ok: false,
        status: 404,
        message: "Candidate intake record not found."
      };
    }

    if (!intake.resume_path) {
      const errorMessage = "Resume path is not set for this intake record.";

      await markIntakeParsingFailed(intakeId, errorMessage);

      return {
        ok: false,
        status: 400,
        message: errorMessage
      };
    }

    const originalFileName = String(intake.original_file_name || "").toLowerCase();

    if (originalFileName && !originalFileName.endsWith(".pdf")) {
      const errorMessage = "Only PDF resume parsing is currently supported.";

      await markIntakeParsingFailed(intakeId, errorMessage);

      return {
        ok: false,
        status: 400,
        message: errorMessage
      };
    }

    let resumeBuffer;

    try {
      resumeBuffer = await downloadResumeFromStorage(intake.resume_path);
    } catch (downloadError) {
      const errorMessage =
        downloadError.message || "Failed to download resume from storage.";

      await markIntakeParsingFailed(intakeId, errorMessage);

      return {
        ok: false,
        status: 500,
        message: errorMessage
      };
    }

    let extractedText;

    try {
      extractedText = await extractPdfText(resumeBuffer);
    } catch (parseError) {
      const errorMessage =
        parseError.message || "Failed to extract text from resume PDF.";

      await markIntakeParsingFailed(intakeId, errorMessage);

      return {
        ok: false,
        status: 500,
        message: errorMessage
      };
    }

    const parsedCandidate = parseBasicCandidateInfo(extractedText);
    const client = await pool.connect();

    try {
      await client.query("BEGIN");

      const updatedCandidate = await applyParsedDataToCandidate(
        client,
        candidateId,
        parsedCandidate,
        intake.resume_path
      );

      const intakeUpdate = await client.query(
        `
        UPDATE rm_candidate_intake
        SET
          parsing_status = 'COMPLETED',
          error_message = NULL,
          created_draft_id = $1
        WHERE intake_id = $2
        RETURNING intake_id, parsing_status, created_draft_id, review_status
        `,
        [candidateId, intakeId]
      );

      await client.query("COMMIT");

      return {
        ok: true,
        data: {
          intake_id: intakeUpdate.rows[0].intake_id,
          parsing_status: intakeUpdate.rows[0].parsing_status,
          draft_candidate_id: candidateId,
          parsed_candidate: parsedCandidate,
          profile: mapParsedCandidateToProfile({
            ...parsedCandidate,
            first_name: updatedCandidate.first_name,
            last_name: updatedCandidate.last_name,
            email: updatedCandidate.email_id,
            mobile: updatedCandidate.mobile_number,
            skills: updatedCandidate.primary_skill
          }),
          extracted_text: extractedText,
          profile_completion: Number(updatedCandidate.profile_completion || 0)
        }
      };
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  function validateProfilePayload(profile = {}, { requirePan = true } = {}) {
    const errors = {};

    if (!String(profile.first_name || "").trim()) {
      errors.first_name = "First name is required.";
    }

    if (!String(profile.last_name || "").trim()) {
      errors.last_name = "Last name is required.";
    }

    candidateRegistrationValidation
      .validateRegisteredContactFields({
        email_id: profile.email || profile.email_id,
        mobile_number: profile.mobile || profile.mobile_number
      })
      .forEach((message) => {
        if (message.includes("email")) {
          errors.email = message;
        } else if (message.includes("mobile")) {
          errors.mobile = message;
        }
      });

    if (requirePan) {
      const panCheck = candidateRegistrationValidation.validatePanFormat(
        profile.pan_number || profile.pan
      );

      if (!panCheck.valid) {
        errors.pan_number = panCheck.message;
      }
    }

    return errors;
  }

  async function resubmitRegisteredCandidateProfile(
    candidateId,
    profileInput = {}
  ) {
    const candidate = await getOwnedCandidate(candidateId);

    if (!candidate) {
      return { ok: false, status: 404, message: "Candidate profile not found" };
    }

    if (
      !candidateRegistrationValidation.isRegisteredStatus(
        candidate.candidate_status
      )
    ) {
      return {
        ok: false,
        status: 409,
        message: "Only registered candidates can resubmit an updated profile."
      };
    }

    if (
      profileInput.pan_number !== undefined ||
      profileInput.pan !== undefined
    ) {
      try {
        candidateRegistrationValidation.assertPanImmutable(
          candidate.pan_number,
          profileInput.pan_number || profileInput.pan
        );
      } catch (panError) {
        return {
          ok: false,
          status: panError.status || 400,
          message: panError.message
        };
      }
    }

    const validationErrors = validateProfilePayload(
      {
        ...profileInput,
        pan_number: candidate.pan_number
      },
      { requirePan: true }
    );

    if (Object.keys(validationErrors).length > 0) {
      return {
        ok: false,
        status: 400,
        message: "Profile validation failed",
        errors: validationErrors
      };
    }

    const client = await pool.connect();

    try {
      await client.query("BEGIN");

      const updateResult = await client.query(
        `
        UPDATE cand_mstr
        SET
          first_name = $1,
          last_name = $2,
          email_id = COALESCE(NULLIF($3, ''), email_id),
          mobile_number = COALESCE(NULLIF($4, ''), mobile_number),
          current_company = COALESCE(NULLIF($5, ''), current_company),
          current_designation = COALESCE(NULLIF($6, ''), current_designation),
          total_experience = COALESCE($7, total_experience),
          primary_skill = COALESCE(NULLIF($8, ''), primary_skill),
          updated_on = NOW()
        WHERE candidate_id = $9
          AND UPPER(candidate_status) = 'REGISTERED'
        RETURNING *
        `,
        [
          String(profileInput.first_name || "").trim(),
          String(profileInput.last_name || "").trim(),
          String(profileInput.email || profileInput.email_id || "").trim(),
          String(profileInput.mobile || profileInput.mobile_number || "").trim(),
          String(profileInput.current_company || "").trim() || null,
          String(profileInput.designation || profileInput.current_designation || "").trim() ||
            null,
          normalizeExperience(
            profileInput.experience ?? profileInput.total_experience
          ),
          String(profileInput.skills || profileInput.primary_skill || "").trim() ||
            null,
          candidateId
        ]
      );

      if (updateResult.rows.length === 0) {
        await client.query("ROLLBACK");
        return {
          ok: false,
          status: 409,
          message: "Candidate profile cannot be updated in the current status."
        };
      }

      const profileCompletion = calculateProfileCompletion(updateResult.rows[0]);

      await client.query(
        `
        UPDATE cand_mstr
        SET profile_completion = $1
        WHERE candidate_id = $2
        `,
        [profileCompletion, candidateId]
      );

      const sourceId = await resolvePortalSourceId();

      await client.query(
        `
        INSERT INTO rm_candidate_intake (
          source_id,
          source_reference,
          intake_status,
          parsing_status,
          review_status
        )
        VALUES ($1, $2, 'COMPLETED', 'COMPLETED', 'SUBMITTED')
        `,
        [sourceId, buildPortalSourceReference(candidateId)]
      );

      await client.query(
        `
        UPDATE candidate_portal_account
        SET
          full_name = $1,
          mobile_number = COALESCE(NULLIF($2, ''), mobile_number),
          updated_on = NOW()
        WHERE candidate_id = $3
        `,
        [
          `${String(profileInput.first_name || "").trim()} ${String(
            profileInput.last_name || ""
          ).trim()}`.trim(),
          String(profileInput.mobile || profileInput.mobile_number || "").trim(),
          candidateId
        ]
      );

      await writeEnterpriseAudit(client, {
        eventType: "CANDIDATE_PROFILE",
        module: "Candidate Portal",
        entity: "cand_mstr",
        entityId: String(candidateId),
        action: PORTAL_RESUBMISSION_LABEL,
        userName: candidate.email_id || "Candidate",
        userRole: "Candidate",
        metadata: {
          submission_label: PORTAL_RESUBMISSION_LABEL,
          candidate_id: candidateId
        }
      });

      await client.query("COMMIT");

      return {
        ok: true,
        data: {
          candidate: updateResult.rows[0],
          profile_completion: profileCompletion,
          profile_status: PORTAL_RESUBMISSION_LABEL,
          submission_label: PORTAL_RESUBMISSION_LABEL
        }
      };
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async function saveCandidateProfile(candidateId, profileInput = {}) {
    const candidate = await getOwnedCandidate(candidateId);

    if (!candidate) {
      return { ok: false, status: 404, message: "Candidate profile not found" };
    }

    const status = String(candidate.candidate_status || "").trim().toUpperCase();

    if (profileInput.resubmit === true) {
      if (!candidateRegistrationValidation.isRegisteredStatus(status)) {
        return {
          ok: false,
          status: 409,
          message:
            "Profile resubmission is only available for registered candidates."
        };
      }

      return resubmitRegisteredCandidateProfile(candidateId, profileInput);
    }

    if (status !== "DRAFT") {
      return {
        ok: false,
        status: 409,
        message: "Only draft candidate profiles can be updated."
      };
    }

    const validationErrors = validateProfilePayload(profileInput, {
      requirePan: false
    });

    if (Object.keys(validationErrors).length > 0) {
      return {
        ok: false,
        status: 400,
        message: "Profile validation failed",
        errors: validationErrors
      };
    }

    const client = await pool.connect();

    try {
      await client.query("BEGIN");

      const effectiveEmail = String(
        profileInput.email ||
          profileInput.email_id ||
          candidate.email_id ||
          ""
      ).trim();
      const effectiveMobile = String(
        profileInput.mobile ||
          profileInput.mobile_number ||
          candidate.mobile_number ||
          ""
      ).trim();

      const normalizedPan = candidateRegistrationValidation.normalizePan(
        profileInput.pan_number || profileInput.pan
      );

      const draftLockKeys = [];

      const emailLockKey =
        candidateRegistrationValidation.normalizeEmail(effectiveEmail);

      if (emailLockKey) {
        draftLockKeys.push(`portal-draft-email:${emailLockKey}`);
      }

      const mobileLockKey =
        candidateRegistrationValidation.normalizeMobileDigits(effectiveMobile);

      if (mobileLockKey) {
        draftLockKeys.push(`portal-draft-mobile:${mobileLockKey}`);
      }

      if (normalizedPan) {
        draftLockKeys.push(`portal-draft-pan:${normalizedPan}`);
      }

      for (const lockKey of draftLockKeys) {
        await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
          lockKey
        ]);
      }

      try {
        await candidateRegistrationValidation.assertNoDuplicateRegisteredContact(
          client,
          {
            email_id: effectiveEmail,
            mobile_number: effectiveMobile
          },
          candidateId
        );
      } catch (duplicateError) {
        await client.query("ROLLBACK");
        return {
          ok: false,
          status: duplicateError.status || 409,
          message: duplicateError.message,
          code: duplicateError.code || undefined
        };
      }

      if (normalizedPan) {
        const panFormatCheck =
          candidateRegistrationValidation.validatePanFormat(normalizedPan);

        if (!panFormatCheck.valid) {
          await client.query("ROLLBACK");
          return {
            ok: false,
            status: 400,
            message: panFormatCheck.message,
            errors: { pan_number: panFormatCheck.message }
          };
        }

        try {
          await candidateRegistrationValidation.assertNoDuplicateRegisteredPan(
            client,
            normalizedPan,
            candidateId
          );
        } catch (duplicateError) {
          await client.query("ROLLBACK");
          return {
            ok: false,
            status: duplicateError.status || 409,
            message: duplicateError.message,
            code: duplicateError.code || undefined
          };
        }
      }

      const updateResult = await client.query(
        `
        UPDATE cand_mstr
        SET
          first_name = $1,
          last_name = $2,
          email_id = COALESCE(NULLIF($3, ''), email_id),
          mobile_number = COALESCE(NULLIF($4, ''), mobile_number),
          pan_number = COALESCE($5, pan_number),
          current_company = COALESCE(NULLIF($6, ''), current_company),
          current_designation = COALESCE(NULLIF($7, ''), current_designation),
          total_experience = COALESCE($8, total_experience),
          primary_skill = COALESCE(NULLIF($9, ''), primary_skill),
          updated_on = NOW()
        WHERE candidate_id = $10
          AND UPPER(candidate_status) = 'DRAFT'
        RETURNING *
        `,
        [
          String(profileInput.first_name || "").trim(),
          String(profileInput.last_name || "").trim(),
          String(profileInput.email || profileInput.email_id || "").trim(),
          String(profileInput.mobile || profileInput.mobile_number || "").trim(),
          normalizedPan,
          String(profileInput.current_company || "").trim() || null,
          String(profileInput.designation || profileInput.current_designation || "").trim() || null,
          normalizeExperience(profileInput.experience ?? profileInput.total_experience),
          String(profileInput.skills || profileInput.primary_skill || "").trim() || null,
          candidateId
        ]
      );

      if (updateResult.rows.length === 0) {
        await client.query("ROLLBACK");
        return {
          ok: false,
          status: 409,
          message: "Candidate profile cannot be saved in the current status."
        };
      }

      await syncPortalMasterResumeFromIntake(client, candidateId);

      const candidateAfterSync = await client.query(
        `
        SELECT *
        FROM cand_mstr
        WHERE candidate_id = $1
        LIMIT 1
        `,
        [candidateId]
      );

      const profileCompletion = calculateProfileCompletion(
        candidateAfterSync.rows[0] || updateResult.rows[0]
      );

      const finalCandidateResult = await client.query(
        `
        UPDATE cand_mstr
        SET profile_completion = $1
        WHERE candidate_id = $2
        RETURNING *
        `,
        [profileCompletion, candidateId]
      );

      await client.query(
        `
        UPDATE rm_candidate_intake
        SET review_status = 'SUBMITTED'
        WHERE source_reference = $1
        `,
        [buildPortalSourceReference(candidateId)]
      );

      await client.query(
        `
        UPDATE candidate_portal_account
        SET
          full_name = $1,
          mobile_number = COALESCE(NULLIF($2, ''), mobile_number),
          updated_on = NOW()
        WHERE candidate_id = $3
        `,
        [
          `${String(profileInput.first_name || "").trim()} ${String(profileInput.last_name || "").trim()}`.trim(),
          String(profileInput.mobile || profileInput.mobile_number || "").trim(),
          candidateId
        ]
      );

      await client.query("COMMIT");

      return {
        ok: true,
        data: {
          candidate: finalCandidateResult.rows[0],
          profile_completion: profileCompletion,
          profile_status: "Under Recruiter Review"
        }
      };
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async function getCandidateProfile(candidateId) {
    const candidate = await getOwnedCandidate(candidateId);

    if (!candidate) {
      return { ok: false, status: 404, message: "Candidate profile not found" };
    }

    const intakeResult = await pool.query(
      `
      SELECT
        intake_id,
        review_status,
        parsing_status,
        intake_status,
        created_on
      FROM rm_candidate_intake
      WHERE source_reference = $1
      ORDER BY created_on DESC
      LIMIT 1
      `,
      [buildPortalSourceReference(candidateId)]
    );

    const latestIntake = intakeResult.rows[0] || null;

    return {
      ok: true,
      data: {
        candidate,
        profile: mapParsedCandidateToProfile({
          candidate_name: `${candidate.first_name || ""} ${candidate.last_name || ""}`.trim(),
          first_name: candidate.first_name,
          last_name: candidate.last_name,
          email: candidate.email_id,
          mobile: candidate.mobile_number,
          current_company: candidate.current_company,
          designation: candidate.current_designation,
          experience: candidate.total_experience,
          skills: candidate.primary_skill
        }),
        intake: latestIntake,
        profile_completion: Number(candidate.profile_completion || 0)
      }
    };
  }

  async function listPortalReviewQueue() {
    return listIntakeReviewQueue(pool);
  }

  return {
    buildPortalSourceReference,
    parsePortalSourceReference,
    calculateProfileCompletion,
    mapParsedCandidateToProfile,
    createProfileIntake,
    processProfileIntake,
    parseProfileIntake,
    saveCandidateProfile,
    getCandidateProfile,
    listPortalReviewQueue,
    getOwnedIntake
  };
}

module.exports = {
  PORTAL_RESUBMISSION_LABEL,
  PORTAL_SOURCE_REFERENCE_PREFIX,
  listIntakeReviewQueue,
  isCandidateInIntakeReviewQueue,
  createCandidatePortalProfileService,
  calculateProfileCompletion,
  mapParsedCandidateToProfile,
  assertCandidatePortalApplicationReady
};
