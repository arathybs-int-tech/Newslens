const WebSocket = require('ws');
const log = require('electron-log');
const { GATEWAY_WS_URL } = require('./env-config');

const CONNECT_TIMEOUT_MS = 20_000;
const INACTIVITY_TIMEOUT_MS = 10 * 60 * 1000;

class GatewayClient {
  constructor() {
    this._jwt = null;
  }

  setJwt(jwt) {
    this._jwt = jwt;
  }

  hasJwt() {
    return !!this._jwt;
  }

  /**
   * Run an agent turn against the gateway.
   * @param {object} opts
   * @param {string} opts.nappName
   * @param {string} opts.systemPrompt
   * @param {string} opts.message
   * @param {(name: string, input: any) => Promise<any>} opts.toolExecutor
   * @param {(delta: string) => void} [opts.onText]
   * @param {(name: string) => void} [opts.onTool]
   * @param {(msg: string) => void} [opts.onStatus]
   * @param {AbortSignal} [opts.signal]
   */
  run({ nappName, systemPrompt, message, toolExecutor, onText, onTool, onStatus, signal }) {
    if (!this._jwt) {
      const err = new Error('Gateway not authorized — no JWT yet. Open the Companion and sign in.');
      err.code = 'NO_JWT';
      err.retryable = false;
      return Promise.reject(err);
    }

    return new Promise((resolve, reject) => {
      const url = `${GATEWAY_WS_URL}?token=${encodeURIComponent(this._jwt)}`;
      const ws = new WebSocket(url);
      let settled = false;
      let messagesRecvd = 0;
      let fullText = '';
      let usage = null;
      let inactivityTimer = null;
      let connectTimer = setTimeout(() => {
        if (settled) return;
        const e = new Error('Gateway connect timeout');
        e.code = 'CONNECT_TIMEOUT';
        e.retryable = true;
        settle(null, e);
      }, CONNECT_TIMEOUT_MS);

      const requestId = `nl-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

      const settle = (value, error) => {
        if (settled) return;
        settled = true;
        if (inactivityTimer) clearTimeout(inactivityTimer);
        if (connectTimer) clearTimeout(connectTimer);
        try { ws.close(); } catch (_) {}
        if (error) reject(error);
        else resolve(value);
      };

      const bumpInactivity = () => {
        if (inactivityTimer) clearTimeout(inactivityTimer);
        inactivityTimer = setTimeout(() => settle({ text: fullText, usage }, null), INACTIVITY_TIMEOUT_MS);
      };

      const onAbort = () => {
        const e = new Error('Aborted');
        e.code = 'ABORTED';
        e.retryable = false;
        settle(null, e);
      };
      if (signal) {
        if (signal.aborted) { onAbort(); return; }
        signal.addEventListener('abort', onAbort, { once: true });
      }

      ws.on('open', () => {
        clearTimeout(connectTimer);
        connectTimer = null;
        bumpInactivity();
        log.info(`[gateway] WS open → run_client_agent napp=${nappName} req=${requestId} msglen=${message?.length || 0}`);
        ws.send(JSON.stringify({
          action: 'run_client_agent',
          request_id: requestId,
          napp_name: nappName,
          system_prompt: systemPrompt,
          message,
        }));
      });

      ws.on('message', async (raw) => {
        messagesRecvd++;
        bumpInactivity();
        let msg;
        try { msg = JSON.parse(raw.toString()); } catch (_) { return; }
        if (msg.type === 'error' || msg.type === 'tool_request' || msg.type === 'complete') {
          log.info(`[gateway] ← ${msg.type}${msg.code ? ' code=' + msg.code : ''}${msg.tool ? ' tool=' + msg.tool : ''}${msg.text ? ' text=' + (msg.text.length > 80 ? msg.text.slice(0, 80) + '…' : msg.text) : ''}`);
        }
        switch (msg.type) {
          case 'chat':
            if (msg.text) {
              fullText += msg.text;
              if (onText) onText(msg.text);
            }
            break;
          case 'status':
            if (onStatus) onStatus(msg.text || '');
            break;
          case 'tool_request': {
            const toolName = msg.tool;
            if (onTool) onTool(toolName);
            let result;
            try {
              result = await toolExecutor(toolName, msg.input || {});
            } catch (err) {
              result = { error: err.message };
            }
            const resultStr = typeof result === 'string' ? result : JSON.stringify(result);
            if (!settled) {
              try {
                ws.send(JSON.stringify({
                  action: 'tool_result',
                  request_id: msg.request_id || requestId,
                  call_id: msg.call_id,
                  result: resultStr,
                }));
              } catch (_) { /* ws may have closed — ignore */ }
            }
            break;
          }
          case 'turn':
          case 'tool':
            break;
          case 'result':
            usage = msg.usage || null;
            break;
          case 'complete':
            if (!fullText && msg.text) fullText = msg.text;
            settle({ text: fullText, usage }, null);
            break;
          case 'error': {
            const e = new Error(msg.text || 'Gateway error');
            e.code = msg.code || 'GATEWAY_ERROR';
            e.retryable = false;
            settle(null, e);
            break;
          }
          default:
            break;
        }
      });

      ws.on('error', (err) => {
        log.error('[gateway] ws error:', err.message);
        const e = new Error(`Gateway WebSocket error: ${err.message}`);
        e.code = 'WS_ERROR';
        e.retryable = (messagesRecvd === 0);
        settle(null, e);
      });

      ws.on('close', (code, reason) => {
        if (settled) return;
        // Close before any message arrived → almost always an expired/invalid token.
        // Surface it explicitly so the user sees "session expired" instead of silent retries.
        if (messagesRecvd === 0) {
          const closeReason = reason?.toString() || '';
          log.error(`[gateway] closed before any message (code=${code}${closeReason ? ' reason=' + closeReason : ''}) — likely expired/invalid token`);
          const e = new Error('Connection closed by gateway — your session may have expired. Please sign in to the Companion again.');
          e.code = 'AUTH_EXPIRED';
          e.retryable = false;
          settle(null, e);
          return;
        }
        // Normal close (server closed without sending 'complete')
        settle({ text: fullText, usage }, null);
      });
    });
  }
}

module.exports = { GatewayClient };
