import { runObeAgents as runDeterministicTestAgents } from './obe-agents.js';

const DEFAULT_TIMEOUT_MS = 60_000;

// FR-OBE-AGENT-BREAKER-001: after repeated failures of the agent service (or the
// model behind it), stop calling it for a short time and fail at once, instead of
// making every reviewer wait for a full timeout. A success closes the breaker.
// Request errors (4xx) are the caller's problem and do not count.
const breaker = { failures: 0, openUntil: 0 };
const breakerThreshold = () => Math.max(1, Number(process.env.OBE_AGENT_BREAKER_THRESHOLD || 3));
const breakerCooldownMs = () => Math.max(1000, Number(process.env.OBE_AGENT_BREAKER_COOLDOWN_MS || 30_000));

export function resetObeAgentBreaker() { breaker.failures = 0; breaker.openUntil = 0; }

class AgentServiceFailure extends Error {}

export async function runLangGraphObeAgents(input) {
  if (process.env.OBE_AGENT_MODE === 'deterministic_test') return runDeterministicTestAgents(input);
  const url = process.env.OBE_AGENT_SERVICE_URL;
  const secret = process.env.OBE_AGENT_SHARED_SECRET;
  if (!url || !secret) throw new Error('The LangGraph OBE service is not configured. Ask an administrator to check the agent-service environment.');
  const waitMs = breaker.openUntil - Date.now();
  if (waitMs > 0)
    throw new Error(`AI review is unavailable after repeated failures of the OBE agent service. Try again in ${Math.ceil(waitMs / 1000)} seconds; the calculated results are not affected.`);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), Number(process.env.OBE_AGENT_TIMEOUT_MS || DEFAULT_TIMEOUT_MS));
  try {
    const response = await fetch(`${url.replace(/\/$/, '')}/v1/obe/workflows`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-iridai-agent-secret': secret },
      body: JSON.stringify(input),
      signal: controller.signal,
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const message = data.detail || 'The OBE agent service could not complete this review.';
      throw response.status >= 500 ? new AgentServiceFailure(message) : new Error(message);
    }
    if (data.orchestrator !== 'langgraph' || data.summary?.requiresHumanApproval !== true || !Array.isArray(data.agents)
      || typeof data.version !== 'string' || typeof data.promptVersion !== 'string'
      || typeof data.modelProvider !== 'string' || typeof data.model !== 'string'
      || typeof data.calculationVersion !== 'string')
      throw new AgentServiceFailure('The OBE agent service returned an invalid governed workflow result.');
    resetObeAgentBreaker();
    return data;
  } catch (error) {
    const serviceFailure = error instanceof AgentServiceFailure || error?.name === 'AbortError' || error?.name === 'TypeError';
    // After a cooldown the first call is a probe: one more failure reopens at once.
    if (serviceFailure && (breaker.openUntil > 0 || ++breaker.failures >= breakerThreshold())) {
      breaker.openUntil = Date.now() + breakerCooldownMs();
      breaker.failures = 0;
    }
    if (error?.name === 'AbortError') throw new Error('The OBE agent review timed out. Try again, or ask an administrator to check the OBE model connection.');
    if (error instanceof AgentServiceFailure) throw new Error(error.message);
    if (error?.name === 'TypeError') throw new Error('The OBE agent service could not be reached. Try again, or ask an administrator to check it.');
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}
