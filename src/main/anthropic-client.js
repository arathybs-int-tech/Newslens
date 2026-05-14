const log = require('electron-log');

const API_URL = 'https://api.anthropic.com/v1/messages';
const MODEL = 'claude-sonnet-4-6';
const DEFAULT_MAX_TOKENS = 4096;
const DEFAULT_MAX_TOOL_TURNS = 6;

/**
 * Direct-to-Anthropic client used while the gateway namespace isn't registered.
 * Interface matches GatewayClient.run({ nappName, systemPrompt, message,
 * toolDefs, toolExecutor, onText, onTool, onStatus, signal }) so callers don't care
 * which transport is in use.
 *
 * Tool definitions must be provided in Anthropic format with `input_schema` (the
 * caller is responsible for converting from JSON-Schema gateway format).
 */
class AnthropicClient {
  constructor() {
    this._key = null;
  }

  setKey(key) { this._key = key; }
  hasKey() { return !!this._key; }

  async run({
    systemPrompt, message, history = [], toolDefs = [], toolExecutor,
    onText, onTool, onStatus, signal,
    maxTokens, maxToolTurns,
  }) {
    if (!this._key) {
      const err = new Error('No Anthropic key — service_params not received yet.');
      err.code = 'NO_KEY';
      throw err;
    }

    const _maxTokens    = maxTokens    || DEFAULT_MAX_TOKENS;
    const _maxToolTurns = maxToolTurns || DEFAULT_MAX_TOOL_TURNS;

    // Include conversation history so Jane remembers previous turns. Strip
    // to JUST {role, content} — chatStore entries carry extra fields (ts,
    // meta, etc.) that Anthropic 400s on with "Extra inputs are not
    // permitted".
    const sanitizedHistory = (history || [])
      .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim())
      .slice(-12)
      .map((m) => ({ role: m.role, content: m.content }));   // ← extra-field stripper
    const messages = [...sanitizedHistory, { role: 'user', content: message }];
    let fullText = '';

    for (let turn = 0; turn < _maxToolTurns; turn++) {
      const { stopReason, contentBlocks } = await this._streamOnce({
        systemPrompt, messages, toolDefs, signal, maxTokens: _maxTokens,
        onText: (delta) => { fullText += delta; if (onText) onText(delta); },
        onStatus,
      });

      if (stopReason !== 'tool_use') {
        log.info(`[anthropic] turn done stop=${stopReason} text=${fullText.length}ch`);
        return { text: fullText };
      }

      // Append assistant content to the messages array verbatim (Anthropic requires this).
      messages.push({ role: 'assistant', content: contentBlocks });

      // Execute tool_use blocks IN PARALLEL — Anthropic sometimes returns 2-3
      // tool calls per turn (e.g. web_search + reddit_news). Running them
      // sequentially adds 2-3 seconds of avoidable latency on voice replies.
      const toolUseBlocks = contentBlocks.filter((b) => b.type === 'tool_use');
      const toolResults = await Promise.all(
        toolUseBlocks.map(async (tu) => {
          log.info(`[anthropic] → tool_use ${tu.name} id=${tu.id}`);
          if (onTool) onTool(tu.name);
          let result, isError = false;
          try {
            result = await toolExecutor(tu.name, tu.input || {});
          } catch (err) {
            isError = true;
            result = { error: err.message };
          }
          const resultStr = typeof result === 'string' ? result : JSON.stringify(result);
          return {
            type: 'tool_result',
            tool_use_id: tu.id,
            content: resultStr,
            ...(isError ? { is_error: true } : {}),
          };
        })
      );
      messages.push({ role: 'user', content: toolResults });
    }

    log.warn(`[anthropic] hit max_tool_turns=${_maxToolTurns}, returning best-effort text`);
    return { text: fullText };
  }

  async _streamOnce({ systemPrompt, messages, toolDefs, signal, onText, onStatus, maxTokens }) {
    const body = {
      model: MODEL,
      max_tokens: maxTokens,
      system: systemPrompt,
      messages,
      stream: true,
      ...(toolDefs && toolDefs.length > 0 ? { tools: toolDefs } : {}),
    };

    const res = await fetch(API_URL, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': this._key,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify(body),
      signal,
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`Anthropic API ${res.status}: ${text.slice(0, 300)}`);
    }

    // Parse the SSE stream: collect content blocks, surface text deltas live.
    const contentBlocks = []; // index → { type, ... }
    let stopReason = null;
    let textInTurn = '';

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const lines = buf.split('\n');
      buf = lines.pop() || '';
      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line.startsWith('data:')) continue;
        const payload = line.slice(5).trim();
        if (!payload || payload === '[DONE]') continue;
        let evt;
        try { evt = JSON.parse(payload); } catch (_) { continue; }

        switch (evt.type) {
          case 'message_start':
            break;
          case 'content_block_start': {
            const idx = evt.index;
            const block = evt.content_block;
            contentBlocks[idx] = block.type === 'tool_use'
              ? { type: 'tool_use', id: block.id, name: block.name, input: {}, _inputJson: '' }
              : { type: 'text', text: '' };
            break;
          }
          case 'content_block_delta': {
            const idx = evt.index;
            const delta = evt.delta;
            const blk = contentBlocks[idx];
            if (!blk) break;
            if (delta.type === 'text_delta') {
              blk.text += delta.text;
              textInTurn += delta.text;
              onText(delta.text);
            } else if (delta.type === 'input_json_delta') {
              blk._inputJson += delta.partial_json || '';
            }
            break;
          }
          case 'content_block_stop': {
            const blk = contentBlocks[evt.index];
            if (blk && blk.type === 'tool_use' && blk._inputJson) {
              try { blk.input = JSON.parse(blk._inputJson); } catch (_) { blk.input = {}; }
              delete blk._inputJson;
            }
            break;
          }
          case 'message_delta':
            if (evt.delta?.stop_reason) stopReason = evt.delta.stop_reason;
            break;
          case 'message_stop':
            break;
          case 'error':
            throw new Error(`Anthropic stream error: ${evt.error?.message || JSON.stringify(evt.error)}`);
          default:
            break;
        }
      }
    }

    // Normalize: drop empty text blocks, strip internal _inputJson scratch.
    const cleanBlocks = contentBlocks
      .filter(Boolean)
      .map((b) => {
        if (b.type === 'tool_use') return { type: 'tool_use', id: b.id, name: b.name, input: b.input || {} };
        return { type: 'text', text: b.text || '' };
      })
      .filter((b) => b.type !== 'text' || b.text.length > 0);

    return { stopReason: stopReason || 'end_turn', contentBlocks: cleanBlocks, textInTurn };
  }
}

/** Convert gateway-format TOOL_SCHEMAS (with `inputSchema`) to Anthropic format (`input_schema`). */
function toAnthropicToolDefs(gatewaySchemas) {
  return (gatewaySchemas || []).map((t) => ({
    name: t.name,
    description: t.description,
    input_schema: t.inputSchema || { type: 'object', properties: {} },
  }));
}

module.exports = { AnthropicClient, toAnthropicToolDefs };
