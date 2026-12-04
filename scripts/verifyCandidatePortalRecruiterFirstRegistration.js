/**
 * REQ-01 Phase 1: recruiter-created candidate can register on the portal (same email).
 * Run: node scripts/verifyCandidatePortalRecruiterFirstRegistration.js
 */
require("dotenv").config();

const { Pool } = require("pg");
const { REQUISITION_STATUS } = require("../constants/requisitionStatus");
const { allocateNextCandidateCode } = require("../utils/candidateCodeGenerator");
const {
  createCandidatePortalService
} = require("../services/candidatePortalService");
const recruitmentService = require("../services/recruitmentService");
const interviewService = require("../services/interviewService");

const RUN_ID = Date.now();

const pool = new Pool({
  host: process.env.DB_HOST,
  port: process.env.DB_PORT,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME
});

function pass(label) {
  console.log(`PASS: ${label}`);
}

function fail(label, detail) {
  console.error(`FAIL: ${label}${detail ? ` — ${detail}` : ""}`);
  process.exitCode = 1;
}

function skip(label, detail) {
  console.log(`SKIP: ${label}${detail ? ` — ${detail}` : ""}`);
}

function mockReq(user) {
  return {
    user: {
      user_id: user.user_id,
      employee_code: user.employee_code,
      email_id: user.email_id,
      role_name: user.role_name,
      secondary_role: user.secondary_role || null,
      full_name: user.full_name || user.email_id
    }
  };
}

async function tableExists(tableName) {
  const result = await pool.query(
    `SELECT EXISTS (
       SELECT 1 FROM information_schema.tables
       WHERE table_schema = 'public' AND table_name = $1
     ) AS exists`,
    [tableName]
  );
  return Boolean(result.rows[0]?.exists);
}

async function resolveUserByRole(roleName) {
  const result = await pool.query(
    `SELECT user_id, employee_code, email_id, role_name, secondary_role, full_name
     FROM user_mstr
     WHERE role_name = $1 AND COALESCE(is_active, TRUE) = TRUE
     ORDER BY user_id ASC
     LIMIT 1`,
    [roleName]
  );
  return result.rows[0] || null;
}

async function allocateReqId() {
  const result = await pool.query(
    `SELECT GREATEST(
      COALESCE((SELECT MAX(req_id) FROM rm_requisitions WHERE req_id IS NOT NULL), 0),
      COALESCE((SELECT MAX(req_id) FROM req_mstr), 0)
    ) + 1 AS next_id`
  );
  return result.rows[0].next_id;
}

async function insertApprovedRequisition(code, reqId) {
  await pool.query(
    `INSERT INTO rm_requisitions (
      requisition_code, req_id, position_title, department, headcount, req_status,
      budget_approved, created_by, modified_by
    ) VALUES ($1, $2, $3, 'REQ01 QA', 1, $4, 1000000, 'REQ01 Verify', 'REQ01 Verify')`,
    [code, reqId, `REQ01 ${code}`, REQUISITION_STATUS.APPROVED]
  );

  if (await tableExists("req_mstr")) {
    await pool.query(
      `INSERT INTO req_mstr (
        req_id, req_code, client_name, project_name, job_title, job_description,
        openings_count, req_status, created_by
      ) VALUES ($1, $2, 'REQ01', 'REQ01 QA', $3, 'Disposable requisition', 1, $4, 'REQ01 Verify')
      ON CONFLICT (req_id) DO NOTHING`,
      [reqId, code.replace(/^REQ-/, "REQ"), `REQ01 ${code}`, REQUISITION_STATUS.APPROVED]
    );
  }
}

async function createRecruiterStyleCandidate(emailId, mobileNumber, recruiterCode) {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");
    const candidateCode = await allocateNextCandidateCode(client);
    const result = await client.query(
      `
      INSERT INTO cand_mstr (
        candidate_code,
        first_name,
        last_name,
        email_id,
        mobile_number,
        primary_skill,
        total_experience,
        candidate_status,
        recruiter_id,
        created_by,
        resume_path
      )
      VALUES ($1, 'Recruiter', 'Created', $2, $3, 'Java', 3, 'To be screened', $4, $4, 'req01/resume.pdf')
      RETURNING candidate_id
      `,
      [candidateCode, emailId, mobileNumber, recruiterCode]
    );
    await client.query("COMMIT");
    return result.rows[0].candidate_id;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

async function resolvePanel() {
  const result = await pool.query(
    `SELECT panel_id, interviewer_name, email_id, interviewer_type
     FROM interview_panel_mstr
     WHERE COALESCE(is_active, TRUE) = TRUE
     ORDER BY panel_id ASC
     LIMIT 1`
  );
  return result.rows[0] || null;
}

async function resolveRoundType() {
  const fromMaster = await pool.query(
    `SELECT name
     FROM md_records
     WHERE entity_type = 'interview_types'
       AND COALESCE(is_deleted, FALSE) = FALSE
     ORDER BY name ASC
     LIMIT 1`
  );

  if (fromMaster.rows[0]?.name) {
    return fromMaster.rows[0].name;
  }

  return "L1 Technical";
}

async function cleanupInterviewArtifacts(interviewId) {
  if (!interviewId) {
    return;
  }

  await pool.query(`DELETE FROM im_panel_assignments WHERE interview_id = $1`, [
    interviewId
  ]).catch(() => undefined);
  await pool.query(`DELETE FROM im_interview_history WHERE interview_id = $1`, [
    interviewId
  ]).catch(() => undefined);

  const interviewRow = await pool.query(
    `SELECT schedule_id, workflow_instance_id FROM im_interviews WHERE interview_id = $1`,
    [interviewId]
  );
  const scheduleId = interviewRow.rows[0]?.schedule_id;
  const workflowInstanceId = interviewRow.rows[0]?.workflow_instance_id;

  if (scheduleId && (await tableExists("interview_schedule_trn"))) {
    await pool.query(`DELETE FROM interview_schedule_trn WHERE schedule_id = $1`, [
      scheduleId
    ]).catch(() => undefined);
  }

  await pool.query(`DELETE FROM im_interviews WHERE interview_id = $1`, [interviewId]);

  if (workflowInstanceId) {
    await pool.query(`DELETE FROM wf_stage_history WHERE instance_id = $1`, [
      workflowInstanceId
    ]).catch(() => undefined);
    await pool.query(`DELETE FROM wf_instances WHERE instance_id = $1`, [
      workflowInstanceId
    ]).catch(() => undefined);
  }
}

async function cleanupFixture(fixture) {
  if (!fixture) {
    return;
  }

  if (fixture.portalEmail) {
    await pool.query(
      `DELETE FROM candidate_portal_account WHERE LOWER(email_id) = LOWER($1)`,
      [fixture.portalEmail]
    );
  }

  if (fixture.candidateFirstEmail) {
    await pool.query(
      `DELETE FROM candidate_portal_account WHERE LOWER(email_id) = LOWER($1)`,
      [fixture.candidateFirstEmail]
    );
    await pool.query(`DELETE FROM cand_mstr WHERE LOWER(email_id) = LOWER($1)`, [
      fixture.candidateFirstEmail
    ]);
  }

  if (fixture.scheduledInterviewId) {
    await cleanupInterviewArtifacts(fixture.scheduledInterviewId);
  }

  if (fixture.map_id) {
    const interviews = await pool.query(
      `SELECT interview_id FROM im_interviews WHERE map_id = $1`,
      [fixture.map_id]
    );
    for (const row of interviews.rows) {
      await cleanupInterviewArtifacts(row.interview_id);
    }
  }

  if (fixture.map_id && (await tableExists("candidate_req_map"))) {
    await pool.query(`DELETE FROM candidate_req_map WHERE map_id = $1`, [fixture.map_id]);
  }

  if (fixture.requisitionCode) {
    await pool.query(
      `DELETE FROM rm_candidate_mappings WHERE requisition_code = $1`,
      [fixture.requisitionCode]
    );
    await pool.query(
      `DELETE FROM rm_recruiter_assignments WHERE requisition_code = $1`,
      [fixture.requisitionCode]
    );
    await pool.query(`DELETE FROM rm_requisitions WHERE requisition_code = $1`, [
      fixture.requisitionCode
    ]);
  }

  if (fixture.recruiterCandidateId) {
    await pool.query(`DELETE FROM cand_mstr WHERE candidate_id = $1`, [
      fixture.recruiterCandidateId
    ]);
  }

  if (fixture.reqId && (await tableExists("req_mstr"))) {
    await pool.query(`DELETE FROM req_mstr WHERE req_id = $1`, [fixture.reqId]);
  }
}

async function verifyRecruiterFirstFlow(portalService, recruiter, admin) {
  const emailId = `req01.recruiter.first.${RUN_ID}@example.com`;
  const recruiterMobile = `98765${String(RUN_ID).slice(-5)}`;
  const portalMobile = recruiterMobile;
  const password = "TestPass1!";
  const requisitionCode = `REQ-REQ01-${RUN_ID}`;
  const reqId = await allocateReqId();
  const fixture = {
    portalEmail: emailId,
    requisitionCode,
    reqId
  };

  try {
    fixture.recruiterCandidateId = await createRecruiterStyleCandidate(
      emailId,
      recruiterMobile,
      recruiter.employee_code
    );
    pass("recruiter-style candidate created");

  const countBefore = await pool.query(
    `SELECT COUNT(*)::int AS total FROM cand_mstr WHERE LOWER(email_id) = LOWER($1)`,
    [emailId]
  );

  if (countBefore.rows[0]?.total !== 1) {
    fail("single cand_mstr before portal register", String(countBefore.rows[0]?.total));
    return fixture;
  }

  pass("single cand_mstr before portal register");

  await insertApprovedRequisition(requisitionCode, reqId);

  const assignReq = admin ? mockReq(admin) : mockReq(recruiter);

  await recruitmentService.assignRecruiter(
    pool,
    requisitionCode,
    recruiter.employee_code,
    assignReq
  );

  const mapped = await recruitmentService.mapCandidate(
    pool,
    {
      candidate_id: fixture.recruiterCandidateId,
      requisition_code: requisitionCode,
      stage_name: "Applied",
      source_type: "Direct"
    },
    mockReq(recruiter)
  );

  const mapping = mapped.mapping || mapped;
  fixture.map_id = mapping.map_id || mapping.mapping_id;

  if (!fixture.map_id) {
    fail("candidate mapped to requisition");
    return fixture;
  }

  pass("candidate mapped to requisition");

  const panel = await resolvePanel();
  const roundType = await resolveRoundType();

  if (!panel) {
    skip("interview scheduled", "no active interview panel");
  } else {
    const interviewDate = new Date();
    interviewDate.setDate(interviewDate.getDate() + 7);

    try {
      const scheduled = await interviewService.scheduleInterview(
        pool,
        {
          map_id: fixture.map_id,
          req_id: reqId,
          interviewer_id: panel.panel_id,
          round_type: roundType,
          interview_date: interviewDate.toISOString().slice(0, 10),
          interview_time: "10:30",
          interviewer_name: panel.interviewer_name,
          interviewer_email: panel.email_id,
          interviewer_type: panel.interviewer_type || "Interviewer",
          remarks: `REQ01 verify ${RUN_ID}`
        },
        mockReq(recruiter)
      );

      fixture.scheduledInterviewId =
        scheduled?.interviewId || scheduled?.interview_id || null;

      if (!fixture.scheduledInterviewId) {
        fail("interview scheduled", "missing interview id");
      } else {
        pass(`interview scheduled (id=${fixture.scheduledInterviewId})`);
      }
    } catch (scheduleError) {
      fail("interview scheduled", scheduleError.message);
    }
  }

  const registerResult = await portalService.registerCandidateAccount({
    full_name: "Recruiter Created Candidate",
    mobile_number: portalMobile,
    email_id: emailId,
    password,
    confirm_password: password
  });

  if (!registerResult.ok) {
    fail("portal register with recruiter email", registerResult.message);
    return fixture;
  }

  pass("portal register with recruiter email");

  if (registerResult.data?.linked_existing_candidate !== true) {
    fail(
      "linked_existing_candidate true",
      String(registerResult.data?.linked_existing_candidate)
    );
  } else {
    pass("linked_existing_candidate true");
  }

  const portalCandidateId = registerResult.data?.account?.candidate_id;

  if (Number(portalCandidateId) !== Number(fixture.recruiterCandidateId)) {
    fail(
      "portal account uses original candidate_id",
      `portal=${portalCandidateId} recruiter=${fixture.recruiterCandidateId}`
    );
  } else {
    pass("portal account uses original candidate_id");
  }

  const countAfter = await pool.query(
    `SELECT COUNT(*)::int AS total FROM cand_mstr WHERE LOWER(email_id) = LOWER($1)`,
    [emailId]
  );

  if (countAfter.rows[0]?.total !== 1) {
    fail("no duplicate cand_mstr after portal register", String(countAfter.rows[0]?.total));
  } else {
    pass("no duplicate cand_mstr after portal register");
  }

  const mappingCheck = await pool.query(
    `SELECT candidate_id FROM rm_candidate_mappings WHERE map_id = $1 LIMIT 1`,
    [fixture.map_id]
  );

  if (
    Number(mappingCheck.rows[0]?.candidate_id) !== Number(fixture.recruiterCandidateId)
  ) {
    fail("requisition mapping still on original candidate_id");
  } else {
    pass("requisition mapping still on original candidate_id");
  }

  if (fixture.scheduledInterviewId) {
    const interviewCheck = await pool.query(
      `SELECT candidate_id FROM im_interviews WHERE interview_id = $1 LIMIT 1`,
      [fixture.scheduledInterviewId]
    );

    const interviewCandidateId = interviewCheck.rows[0]?.candidate_id;

    if (
      interviewCandidateId != null &&
      Number(interviewCandidateId) !== Number(fixture.recruiterCandidateId)
    ) {
      fail("interview still associated with original candidate_id");
    } else {
      pass("interview still associated with original candidate_id");
    }
  }

  const applications = await recruitmentService.listCandidatePortalApplications(pool, {
    candidate_id: portalCandidateId
  });

  const hasMappingRequisition = applications.some(
    (row) => String(row.requisition_code) === String(requisitionCode)
  );

  if (!hasMappingRequisition) {
    fail("portal applications list includes recruiter mapping");
  } else {
    pass("portal applications list includes recruiter mapping");
  }

  return fixture;
  } catch (error) {
    fail("recruiter-first flow", error.message);
    return fixture;
  }
}

async function verifyCandidateFirstRegression(portalService) {
  const emailId = `req01.candidate.first.${RUN_ID}@example.com`;
  const password = "TestPass1!";
  const fixture = { candidateFirstEmail: emailId };

  const registerResult = await portalService.registerCandidateAccount({
    full_name: "Candidate First User",
    mobile_number: `91234${String(RUN_ID).slice(-5)}`,
    email_id: emailId,
    password,
    confirm_password: password
  });

  if (!registerResult.ok) {
    fail("candidate-first registration succeeds", registerResult.message);
    return fixture;
  }

  pass("candidate-first registration succeeds");

  if (registerResult.data?.linked_existing_candidate === true) {
    fail("candidate-first linked_existing_candidate is not true");
  } else {
    pass("candidate-first linked_existing_candidate false/absent");
  }

  const candidateId = registerResult.data?.account?.candidate_id;
  const statusRow = await pool.query(
    `SELECT candidate_status FROM cand_mstr WHERE candidate_id = $1`,
    [candidateId]
  );

  if (String(statusRow.rows[0]?.candidate_status || "").toUpperCase() !== "DRAFT") {
    fail("candidate-first creates DRAFT", statusRow.rows[0]?.candidate_status);
  } else {
    pass("candidate-first creates DRAFT");
  }

  const countRow = await pool.query(
    `SELECT COUNT(*)::int AS total FROM cand_mstr WHERE LOWER(email_id) = LOWER($1)`,
    [emailId]
  );

  if (countRow.rows[0]?.total !== 1) {
    fail("candidate-first single cand_mstr row", String(countRow.rows[0]?.total));
  } else {
    pass("candidate-first single cand_mstr row");
  }

  return fixture;
}

async function main() {
  console.log("=== REQ-01 Recruiter-first portal registration ===\n");

  if (!process.env.JWT_SECRET) {
    fail("JWT_SECRET configured");
    await pool.end();
    return;
  }

  const recruiter = await resolveUserByRole("Recruiter");
  const admin = await resolveUserByRole("Admin");

  if (!recruiter) {
    fail("active recruiter exists for fixture");
    await pool.end();
    return;
  }

  if (!admin) {
    fail("active admin exists for recruiter assignment fixture");
    await pool.end();
    return;
  }

  const portalService = createCandidatePortalService(pool);
  let recruiterFixture = null;
  let candidateFirstFixture = null;

  try {
    recruiterFixture = await verifyRecruiterFirstFlow(portalService, recruiter, admin);
    console.log("");
    candidateFirstFixture = await verifyCandidateFirstRegression(portalService);
  } finally {
    await cleanupFixture({
      ...recruiterFixture,
      candidateFirstEmail: candidateFirstFixture?.candidateFirstEmail
    });
    await pool.end();
  }

  console.log("\nREQ-01 recruiter-first verification finished.");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});