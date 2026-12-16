/**
 * One intro card in the preview (§B6), drawn from Hayden's text and the chosen look. The time card's words appear in
 * step with the intro clock (scrubbing shows the right words); with no text yet, a dashed hint says what to type.
 */
import type { Card } from "../../cinematic/assemble";
import { revealTimes, type CardFace } from "../../cinematic/cards";
import { Wordmark } from "../Wordmark";

export function CardView({ c, face, t }: { c: Card; face: CardFace; t: number }) {
  const solo = c.slotId === null;
  const cls = `cine-overlay-card k-${c.kind} p-${face.preset} ${solo ? "solo" : "over"}`;
  if (!face.lines.length)
    return face.hint ? (
      <div className={`${cls} is-blank`} data-testid="cine-card-live">
        <span className="cine-card-hint">{face.hint}</span>
      </div>
    ) : (
      <div className={cls} data-testid="cine-card-live" />
    );
  if (c.kind === "bumper")
    return (
      <div className={cls} data-testid="cine-card-live">
        <div className="cine-bumper">
          <Wordmark size="lg" />
          {face.lines[0] !== "LGH STUDIOS" ? <span>{face.lines[0]}</span> : null}
        </div>
      </div>
    );
  if (face.reveal) {
    const words = revealTimes(face.lines.join(" "), c.startMs, c.endMs);
    return (
      <div className={cls} data-testid="cine-card-live">
        <span>
          {words.map((w, i) => (
            <b key={i} className={t >= w.atMs ? "in" : ""}>
              {w.word}{" "}
            </b>
          ))}
        </span>
      </div>
    );
  }
  return (
    <div className={cls} data-testid="cine-card-live">
      <div className="cine-card-lines">
        {face.lines.map((l, i) => (
          <span key={i} data-text={l}>
            {l}
          </span>
        ))}
      </div>
    </div>
  );
}
