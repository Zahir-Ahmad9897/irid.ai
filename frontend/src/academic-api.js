async function request(path, method = "GET", body) {
  const response = await fetch(`/api/management${path}`, {
    method,
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok)
    throw new Error(data.error?.message || "Academic request failed.");
  return data;
}
const course = (id, path) =>
  `/academics/offerings/${encodeURIComponent(id)}/${path}`;
export const academicApi = {
  offerings: () => request("/academics/offerings"),
  policies: () => request("/academics/policies"),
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
      const data = await response.json();
      throw new Error(data.error?.message || "Export failed.");
    }
    const url = URL.createObjectURL(await response.blob());
    const a = document.createElement("a");
    a.href = url;
    a.download = `${module}.${format}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  },
};
