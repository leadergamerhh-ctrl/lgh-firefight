/** Settings → Cinematic Open. M6: what the shot finder measures, in plain English, and where each recording stands. */
import { useApp } from "../../state/store";
import { cinematicVerdict, useCinematic } from "../../cinematic/store";
import { MusicFolder } from "./MusicFolder";

export function CineSettings() {
  const p = useApp((s) => s.h?.present ?? null);
  const media = useApp((s) => s.media);
  const jobs = useApp((s) => s.jobs);
  const shots = useCinematic((s) => s.shots);
  return (
    <div className="settings-grid" data-testid="cine-settings">
      <div className="col">
        <h3 className="sub">Shot finder</h3>
        <p className="dim">
          After a recording is analysed, and only when nothing else is waiting, Eclipse Slash looks through its picture
          twice a second at a small size, on this PC, to find what each stretch of footage is good for in an intro. It
          pauses while you play video. It reads your recording and never changes it.
        </p>
        <ul className="cine-explain">
          <li>
            <b>Game HUD.</b> The minimap, health bars, hotbar and kill feed stay still and sharp in the corners while the
            picture moves. Corners like that mean HUD; a recording that is at least 90% free of it gets the{" "}
            <span className="chip cine">CINEMATIC</span> badge in the bin (usually a Replay Mode capture). Wrong? Right-click
            the recording in the bin.
          </li>
          <li>
            <b>Camera.</b> Still, slow push, slow pan, orbit or fast, from how each frame lines up with the one before.
          </li>
          <li>
            <b>Look.</b> Brightness, contrast, how colourful it is and its main colour (blue night, magenta, gold, green
            day), sharpness, open sky, a figure in the centre, a dark silhouette against a bright background, and white or
            black flashes already in the footage.
          </li>
          <li>
            <b>What you already have.</b> Fights, shot-like sounds, your ★ reactions, talking and your tags (Cinematic,
            Emotional, Funny, ★) from the analysis. Footage in the Cut pile is never used.
          </li>
        </ul>
        <p className="faint">These become scores for each kind of shot an intro needs: Establishing, Walk-in, Portrait, Detail, Overhead, Action, Reaction, Hero and Backplate.</p>
      </div>
      <div className="col">
        <h3 className="sub">Your recordings</h3>
        {!p?.media.length ? (
          <p className="faint">Open a project to see what the shot finder found.</p>
        ) : (
          <ul className="cine-recs" data-testid="cine-recs">
            {p.media.map((m) => {
              const v = cinematicVerdict(m.key, p, shots);
              const job = jobs.find((j) => j.key === m.key && j.kind === "shots");
              const failed = job?.status.state === "failed";
              const ix = shots[m.key];
              const text = failed
                ? "Couldn't read the picture: skipped (it won't be used for intros)"
                : v
                  ? `${v.cinematic ? "Cinematic footage" : "Has a HUD"}${v.byHayden ? " (your call)" : ix ? ` · ${Math.round(ix.hudFree * 100)}% without HUD · ${ix.windows.length} shots` : ""}`
                  : job && ["running", "queued", "held"].includes(job.status.state)
                    ? job.status.state === "running"
                      ? `Finding shots… ${Math.round(job.progress * 100)}%`
                      : "Waiting for other work to finish"
                    : media[m.key]?.view?.probe.video
                      ? "Not looked at yet"
                      : "No picture";
              return (
                <li key={m.key}>
                  <span className="ellipsis">{m.name}</span>
                  <span className={failed ? "bad-text" : "dim"}>{text}</span>
                </li>
              );
            })}
          </ul>
        )}
        <h3 className="sub">Music folder</h3>
        <p className="dim">
          Songs for your intros, for example <span className="mono">E:\VIDEO DIRECTOR\Music</span>. They are only read: never
          copied, converted or changed. Length, BPM and energy show once a song has been used.
        </p>
        <MusicFolder />
      </div>
    </div>
  );
}
