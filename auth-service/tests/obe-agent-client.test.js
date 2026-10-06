import assert from 'node:assert/strict';
import test from 'node:test';
import { runLangGraphObeAgents } from '../src/obe-agent-client.js';

const input = { workflowType:'course_review', document:{}, roster:[], file:{id:'f',revision:1,state:'draft'}, policy:null };

test('LangGraph client sends only to configured internal service and validates governance result', async () => {
  const previousFetch=global.fetch;
  process.env.OBE_AGENT_SERVICE_URL='http://agent:8010';
  process.env.OBE_AGENT_SHARED_SECRET='test-secret';
  delete process.env.OBE_AGENT_MODE;
  let request;
  global.fetch=async(url,options)=>{request={url,options};return {ok:true,json:async()=>({orchestrator:'langgraph',agents:[],summary:{requiresHumanApproval:true}})};};
  try {
    const result=await runLangGraphObeAgents(input);
    assert.equal(result.orchestrator,'langgraph');
    assert.equal(request.url,'http://agent:8010/v1/obe/workflows');
    assert.equal(request.options.headers['X-iridai-agent-secret'],'test-secret');
    assert.equal(JSON.parse(request.options.body).file.id,'f');
  } finally {global.fetch=previousFetch;delete process.env.OBE_AGENT_SERVICE_URL;delete process.env.OBE_AGENT_SHARED_SECRET;}
});

test('LangGraph client rejects ungoverned model output', async () => {
  const previousFetch=global.fetch;
  process.env.OBE_AGENT_SERVICE_URL='http://agent:8010';
  process.env.OBE_AGENT_SHARED_SECRET='test-secret';
  delete process.env.OBE_AGENT_MODE;
  global.fetch=async()=>({ok:true,json:async()=>({orchestrator:'other',agents:[]})});
  try {await assert.rejects(()=>runLangGraphObeAgents(input),/invalid governed/);}
  finally {global.fetch=previousFetch;delete process.env.OBE_AGENT_SERVICE_URL;delete process.env.OBE_AGENT_SHARED_SECRET;}
});
