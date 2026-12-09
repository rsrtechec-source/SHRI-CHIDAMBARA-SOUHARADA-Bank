import { FormEvent, useState } from 'react';
import { api } from '../api';

type Msg = { who: 'ai' | 'me'; text: string; sources?: string[] };

export function AiChat({ open, setOpen }: { open: boolean; setOpen: (v: boolean | ((p: boolean) => boolean)) => void }) {
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [msgs, setMsgs] = useState<Msg[]>([
    {
      who: 'ai',
      text: 'Hello! I am the Shri Chidambara Sahakari Banking Assistant. Ask me about live deposits, pending approvals, loans/NPA, or banking workflows.',
    },
  ]);

  const ask = async (q: string) => {
    if (!q.trim() || busy) return;
    setMsgs((m) => [...m, { who: 'me', text: q }]);
    setInput('');
    setBusy(true);
    try {
      const r = await api('/ai/chat', 'POST', { question: q });
      setMsgs((m) => [...m, { who: 'ai', text: r.answer, sources: r.sources }]);
    } catch (e: any) {
      setMsgs((m) => [...m, { who: 'ai', text: e.message }]);
    } finally {
      setBusy(false);
    }
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    ask(input);
  };

  return (
    <div className="ai-wrap">
      {open && (
        <div className="ai-box" role="dialog" aria-label="Banking Assistant">
          <div className="ai-head">
            <span>Banking Assistant</span>
            <button className="ai-x" onClick={() => setOpen(false)}>✕</button>
          </div>
          <div className="ai-msgs">
            {msgs.map((m, i) => (
              <div key={i} className={'ai-msg ' + m.who}>
                <div>{m.text}</div>
                {m.sources && m.sources.length > 0 && (
                  <small className="ai-src">{m.sources.join(' · ')}</small>
                )}
              </div>
            ))}
          </div>
          <div className="ai-quick">
            {["Show today's deposits", 'Pending approvals', 'How to register a customer?'].map((q) => (
              <button key={q} type="button" onClick={() => ask(q)}>{q}</button>
            ))}
          </div>
          <form className="ai-form" onSubmit={onSubmit}>
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask CoopSphere AI..."
            />
            <button className="btn sm" disabled={busy}>Send</button>
          </form>
        </div>
      )}
      <button className="ai-fab" onClick={() => setOpen((o) => !o)}>
        {open ? 'Close AI' : '✦ CoopSphere AI'}
      </button>
    </div>
  );
}
