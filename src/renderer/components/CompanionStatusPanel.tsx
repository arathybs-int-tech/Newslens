import { useEffect, useState } from 'react';

interface Status {
  bridge: 'active' | 'inactive';
  companion: 'online' | 'offline';
  jwt: 'received' | 'pending';
  anthropicKey: 'received' | 'pending';
  elevenLabsKey: 'received' | 'pending';
  voiceId: string | null;
}

// Mirrors the bottom-left "Connected" panel from the Learning Napp recording:
// Bridge active / Companion online / JWT received / Anthropic key received,
// plus a "Test avatar voice" button that fires talk_with_context via every
// channel (Bridge + napps-api + local ElevenLabs) so you immediately hear
// which path is alive.
export default function CompanionStatusPanel() {
  const [s, setS] = useState<Status | null>(null);
  const [testing, setTesting] = useState(false);
  const [lastResult, setLastResult] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    async function poll() {
      try {
        const r: Status = await (window as any).newslens.companionStatus();
        if (alive) setS(r);
      } catch (_) {}
    }
    poll();
    const id = setInterval(poll, 1000); // poll every 1s for snappier status updates
    return () => { alive = false; clearInterval(id); };
  }, []);

  async function handleTest() {
    setTesting(true);
    setLastResult(null);
    try {
      const r = await (window as any).newslens.testAvatarVoice();
      const parts = [];
      if (r?.bridge) parts.push('Bridge ✓');
      if (r?.avatar) parts.push('Companion ✓');
      if (r?.local) parts.push('Local ✓');
      setLastResult(parts.length ? parts.join(' · ') : 'no channel succeeded');
    } catch (e: any) {
      setLastResult('error: ' + (e?.message || 'unknown'));
    } finally {
      setTesting(false);
    }
  }

  const allConnected =
    s?.bridge === 'active' &&
    s?.companion === 'online' &&
    s?.jwt === 'received' &&
    s?.anthropicKey === 'received';

  return (
    <div className="border-t border-white/10 px-4 py-3 text-[11px]">
      <div className="flex items-center justify-between mb-2">
        <div className="flex items-center gap-1.5">
          <span className={`size-[7px] rounded-full ${allConnected ? 'bg-success' : 'bg-accent-amber animate-pulse'}`} />
          <span className="font-semibold text-white/85">{allConnected ? 'Connected' : 'Connecting…'}</span>
        </div>
      </div>
      <ul className="space-y-1 text-white/55 mb-2.5">
        <Row label="Bridge"        value={s?.bridge}        ok={s?.bridge === 'active'} />
        <Row label="Companion"     value={s?.companion}     ok={s?.companion === 'online'} />
        <Row label="JWT"           value={s?.jwt}           ok={s?.jwt === 'received'} />
        <Row label="Anthropic key" value={s?.anthropicKey}  ok={s?.anthropicKey === 'received'} />
      </ul>
      <div className="flex gap-1.5">
        <button
          onClick={handleTest}
          disabled={testing}
          className="flex-1 text-[11px] font-medium px-3 py-1.5 rounded-md border border-white/15 bg-white/5 hover:bg-white/10 hover:border-white/25 disabled:opacity-50 transition"
          title="Send a hello phrase through Bridge + napps-api + local fallback"
        >
          {testing ? 'Testing…' : 'Test voice'}
        </button>
        <button
          onClick={async () => {
            const r = await (window as any).newslens.startCompanionCall?.();
            if (!r?.ok) {
              // Fall back to bringing Napster forward if start_session didn't fire
              (window as any).newslens.focusCompanion?.();
            }
          }}
          className="flex-1 text-[11px] font-medium px-3 py-1.5 rounded-md border border-primary/40 bg-primary/15 hover:bg-primary/25 text-primary-light transition"
          title="Ask Companion to open Jane's floating call window targeting this napp"
        >
          Open Jane call
        </button>
      </div>
      {lastResult && (
        <div className="text-[10px] text-white/45 text-center mt-1.5">{lastResult}</div>
      )}
      <div className="text-[10px] text-white/35 text-center mt-1.5 leading-snug">
        Click <span className="text-white/55">Open Jane call</span> → in Napster click Jane → her window will float on top of NewsLens.
      </div>
    </div>
  );
}

function Row({ label, value, ok }: { label: string; value?: string; ok: boolean }) {
  return (
    <li className="flex items-center justify-between">
      <span>{label}</span>
      <span className={ok ? 'text-success font-medium' : 'text-white/40'}>{value || '…'}</span>
    </li>
  );
}
