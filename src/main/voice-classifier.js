const CLASSIFIER_SYSTEM = `You are a fast voice-turn classifier for the NewsLens napp. Decide if a transcribed user utterance is an actionable request that the assistant should respond to.

Return a single word: ACT or SKIP.

ACT — the user is asking for news, a comparison, a clarification, or anything that wants a response.
SKIP — fillers, false starts, throat-clearing ("um", "hmm"), thanks, "ok", side conversation, or speech directed at someone else.

Be lenient toward ACT for short news questions ("what's happening", "tell me more"). Be strict against ACT for one-word acknowledgements.`;

const INTERRUPT_SYSTEM = `You are deciding whether to stop the assistant mid-speech because the user just said something. Return STOP or KEEP.

STOP — the user is interrupting with a new request, contradicting, redirecting, or asking the assistant to pause.
KEEP — backchannel ("yeah", "right", "mhm"), agreement that doesn't change the trajectory.`;

async function classify(llmClient, text, system) {
  if (!text || text.trim().length < 2) return '';
  try {
    const out = await llmClient.run({
      systemPrompt: system,
      message: text,
      toolDefs: [],
      toolExecutor: async () => ({}),
    });
    return (out.text || '').toUpperCase();
  } catch (_) {
    return '';
  }
}

async function isActionableUtterance(llmClient, text) {
  const r = await classify(llmClient, text, CLASSIFIER_SYSTEM);
  return r.includes('ACT');
}

async function resolveInterrupt(llmClient, text) {
  const r = await classify(llmClient, text, INTERRUPT_SYSTEM);
  return r.includes('STOP');
}

module.exports = { isActionableUtterance, resolveInterrupt };
