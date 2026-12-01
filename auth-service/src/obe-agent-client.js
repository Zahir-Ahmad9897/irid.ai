import { runObeAgents as runDeterministicTestAgents } from './obe-agents.js';

const DEFAULT_TIMEOUT_MS = 60_000;

export async function runLangGraphObeAgents(input) {
  if (process.env.OBE_AGENT_MODE === 'deterministic_test') return runDeterministicTestAgents(input);
  const url = process.env.OBE_AGENT_SERVICE_URL;
  const secret = process.env.OBE_AGENT_SHARED_SECRET;
  if (!url || !secret) throw new Error('The LangGraph OBE service is not configured. Ask an administrator to check the agent-service environment.');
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
    if (!response.ok) throw new Error(data.detail || 'The OBE agent service could not complete this review.');
    if (data.orchestrator !== 'langgraph' || data.summary?.requiresHumanApproval !== true || !Array.isArray(data.agents)
      || typeof data.version !== 'string' || typeof data.promptVersion !== 'string'
      || typeof data.modelProvider !== 'string' || typeof data.model !== 'string'
      || typeof data.calculationVersion !== 'string')
      throw new Error('The OBE agent service returned an invalid governed workflow result.');
    return data;
  } catch (error) {
    if (error?.name === 'AbortError') throw new Error('The OBE agent review timed out. Try again, or ask an administrator to check the OBE model connection.');
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}
