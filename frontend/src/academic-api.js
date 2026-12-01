import { apiError, fallbackMessage, networkError } from "./management-api.js";

async function request(path, method = "GET", body) {
  let response;
  try {
    response = await fetch(`/api/management${path}`, {
      method,
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  } catch {
    throw networkError();
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok)
    throw apiError(response, data, fallbackMessage(response, { mutating: method !== "GET", path }));
  return data;
}
const course = (id, path) =>
  `/academics/offerings/${encodeURIComponent(id)}/${path}`;
export const academicApi = {
  offerings: () => request("/academics/offerings"),
  policies: () => request("/academics/policies"),
  obeGovernance: () => request("/academics/obe/governance"),
  createAccreditationReference: (body) => request("/academics/obe/accreditation-references", "POST", body),
  approveAccreditationReference: (referenceId, reason) => request(`/academics/obe/accreditation-references/${encodeURIComponent(referenceId)}/approve`, "POST", { reason }),
  createAgentEvaluationCase: (body) => request("/academics/obe/agent-evaluation-cases", "POST", body),
  approveAgentEvaluationCase: (caseId, reason) => request(`/academics/obe/agent-evaluation-cases/${encodeURIComponent(caseId)}/approve`, "POST", { reason }),
  runAgentEvaluationCase: (caseId) => request(`/academics/obe/agent-evaluation-cases/${encodeURIComponent(caseId)}/run`, "POST", {}),
  createProgram: (body) => request("/academics/obe/programs", "POST", body),
  createProgramVersion: (programId, body) => request(`/academics/obe/programs/${encodeURIComponent(programId)}/versions`, "POST", body),
  publishProgramVersion: (versionId, reason) => request(`/academics/obe/program-versions/${encodeURIComponent(versionId)}/publish`, "POST", { reason }),
  createCourseSpecification: (body) => request("/academics/obe/course-specifications", "POST", body),
  approveCourseSpecification: (specificationId, reason) => request(`/academics/obe/course-specifications/${encodeURIComponent(specificationId)}/approve`, "POST", { reason }),
  offeringGovernance: (id) => request(course(id, "obe/governance")),
  assignCourseSpecification: (id, specificationId) => request(course(id, "obe/course-specification"), "PUT", { specificationId }),
  addEvidence: (id, body) => request(course(id, "obe/evidence"), "POST", body),
  addCqi: (id, body) => request(course(id, "obe/cqi"), "POST", body),
  transitionCqi: (id, actionId, body) => request(course(id, `obe/cqi/${encodeURIComponent(actionId)}`), "PUT", body),
  moderate: (id, body) => request(course(id, "obe/moderations"), "POST", body),
  courseSurveys: (id) => request(course(id, "obe/surveys")),
  recordCourseSurvey: (id, body) => request(course(id, "obe/surveys"), "POST", body),
  remediations: (id) => request(course(id, "obe/remediations")),
  planRemediation: (id, body) => request(course(id, "obe/remediations"), "POST", body),
  transitionRemediation: (id, remediationId, body) => request(course(id, `obe/remediations/${encodeURIComponent(remediationId)}`), "PUT", body),
  programAttainment: (programId, target = 60) => request(`/academics/obe/programs/${encodeURIComponent(programId)}/attainment?target=${encodeURIComponent(target)}`),
  programCoverage: (versionId, query = "") => request(`/academics/obe/program-versions/${encodeURIComponent(versionId)}/coverage${query}`),
  programStudents: (programId, query = "") => request(`/academics/obe/programs/${encodeURIComponent(programId)}/students${query}`),
  programPeoAttainment: (programId, query = "") => request(`/academics/obe/programs/${encodeURIComponent(programId)}/peo-attainment${query}`),
  programSurveys: (programId) => request(`/academics/obe/programs/${encodeURIComponent(programId)}/surveys`),
  recordProgramSurvey: (programId, body) => request(`/academics/obe/programs/${encodeURIComponent(programId)}/surveys`, "POST", body),
  committeeMeetings: (programId) => request(`/academics/obe/programs/${encodeURIComponent(programId)}/committee-meetings`),
  recordCommitteeMeeting: (programId, body) => request(`/academics/obe/programs/${encodeURIComponent(programId)}/committee-meetings`, "POST", body),
  programSar: (programId, query = "") => request(`/academics/obe/programs/${encodeURIComponent(programId)}/sar${query}`),
  longitudinalAttainment: (programId, target = 60) => request(`/academics/obe/programs/${encodeURIComponent(programId)}/longitudinal?target=${encodeURIComponent(target)}`),
  createPolicy: (body) => request("/academics/policies", "POST", body),
  assignPolicy: (id, policyId) =>
    request(course(id, "policy"), "PUT", { policyId }),
  enroll: (id, students) =>
    request(course(id, "students"), "POST", { students }),
  get: (id, module) => request(course(id, module)),
  save: (id, module, body) => request(course(id, module), "PUT", body),
  transition: (id, action, body) =>
    request(course(id, `obe/${action}`), "POST", body),
  obeWorkflows: (id) => request(course(id, "obe/workflows")),
  runObeWorkflow: (id, workflowType) =>
    request(course(id, "obe/workflows"), "POST", { workflowType }),
  reviewObeWorkflow: (id, workflowId, decision, reason) =>
    request(
      course(
        id,
        `obe/workflows/${encodeURIComponent(workflowId)}/${decision}`,
      ),
      "POST",
      { reason },
    ),
  submit: (id) => request(course(id, "assessments/submit"), "POST", {}),
  switchOrganization: (organizationId) =>
    request("/active-organization", "PUT", { organizationId }),
  async download(id, module, format) {
    const response = await fetch(
      `/api/management${course(id, module)}?format=${format}`,
      { credentials: "include" },
    );
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw apiError(response, data, "Export failed.");
    }
    const url = URL.createObjectURL(await response.blob());
    const a = document.createElement("a");
    a.href = url;
    a.download = `${module}.${format}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  },
};
