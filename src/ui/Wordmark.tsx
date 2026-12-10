/** The ECLIPSE SLASH wordmark (Chakra Petch) with the small LGH STUDIOS line. */
export function Wordmark({ size = "md", sub = "LGH STUDIOS" }: { size?: "sm" | "md" | "lg"; sub?: string | null }) {
  return (
    <div className={`wordmark wm-${size}`}>
      <span className="wm-name">
        ECLIPSE <span className="wm-slash">SLASH</span>
      </span>
      {sub ? <span className="wm-sub">{sub}</span> : null}
    </div>
  );
}
