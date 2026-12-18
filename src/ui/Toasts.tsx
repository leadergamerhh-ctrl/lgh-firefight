import { dismissToast, pauseToast, resumeToast, useApp } from "../state/store";

export function Toasts() {
  const toasts = useApp((s) => s.toasts);
  // While a dialog is open the toasts sit behind it (still readable through the dim), so they never cover its buttons.
  const behind = useApp((s) => s.dialog !== null);
  return (
    <div className={behind ? "toasts behind" : "toasts"} role="status" aria-live="polite" data-testid="toasts">
      {toasts.map((t) => (
        <div
          key={t.id}
          className={`toast ${t.kind}`}
          data-testid="toast"
          style={t.ttl ? ({ "--ttl": `${t.ttl}ms` } as React.CSSProperties) : undefined}
          onPointerEnter={() => pauseToast(t.id)}
          onPointerLeave={() => resumeToast(t.id)}
        >
          <span className="msg">{t.text}</span>
          {t.actions?.map((a) => (
            <button
              key={a.label}
              className="btn small"
              onClick={() => {
                dismissToast(t.id);
                a.run();
              }}
            >
              {a.label}
            </button>
          ))}
          <button className="btn small ghost" onClick={() => dismissToast(t.id)} aria-label="Dismiss">
            ✕
          </button>
        </div>
      ))}
    </div>
  );
}
