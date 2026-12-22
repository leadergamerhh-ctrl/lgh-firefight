# Eclipse Slash · LGH Studios

*Formerly Eclipse Slash.* Same app, new name and a new black-and-gold look. Your projects, settings and backups carry
over, and `.firefight` project files still open (new projects save as `.eclipse`).

**A rough-cut editor for long FPS sessions.** Drop in a 1–6 hour OBS recording. Eclipse Slash reads every audio track
separately, finds the fights, the talking, the quiet play and the dead air, and lays the whole session out on a
timeline. Then you cut it down fast, with the keyboard, the mouse, or one clip at a time in Swipe review, and send
it to Premiere Pro.

Everything happens on your PC. No account, and the only time Eclipse Slash goes online is to check for its own updates
(you can turn that off). No cloud AI, no cost. The only model is the local
speech-to-text model for Callout, bundled with the app. Eclipse Slash never changes, moves, renames or deletes your
recordings.

---

## Install

Download from **the releases page**: https://github.com/leadergamerhh-ctrl/lgh-firefight-releases/releases/latest

**Installer:** run `Eclipse-Slash_<version>_x64-setup.exe`. It installs for your Windows user only, so it doesn't need
admin. Eclipse Slash then appears in the Start menu. **From then on it updates itself:** a few seconds after it starts,
it checks for a newer version. If there is one, a card in the bottom-left corner shows what's new. Press **Update
now**: Eclipse Slash saves your project, downloads the update, checks its signature, installs it and reopens. **Later**
puts it off until next time; **Skip this version** stops that version being offered. Settings → Updates has the
switch, the version you have, and **Check now**.

**Portable copy:** unzip `Eclipse-Slash-<version>-portable-x64.zip` anywhere you like, for example `E:\Eclipse Slash\`, and run
`Eclipse Slash.exe`. While the file called `portable` sits next to it, Eclipse Slash keeps its cache, backups and settings
in an `Eclipse Slash data` folder beside the exe instead of in AppData.

**Coming from Firefight 1.x?** Eclipse Slash is Firefight's new name; nothing you made is lost. The update (or the
2.0 installer) installs Eclipse Slash, removes the old Firefight app and its shortcuts, and leaves your data alone. The
first time Eclipse Slash opens it moves `%LOCALAPPDATA%\LGH Firefight` to `%LOCALAPPDATA%\LGH Eclipse Slash` (or a
portable copy's `Firefight data` to `Eclipse Slash data`). If something holds a file open it copies and checks
everything instead and leaves the old folder as it was. Your `*.firefight` projects open as before.

**Or use it in a browser:** the browser edition at https://claude.ai/artifact/6nYdqSd8rtxN9tBfVDWHtC is the same
interface working on your own recordings. Press **Add recordings** (or drop files on the window) and pick your OBS
MP4 or MKV files. The page reads them where they are: nothing is uploaded, copied or changed. It splits OBS's
separate tracks (Game, Mic, Party), runs the same analysis as the desktop app, and then review, Auto rough cut and
exports work as normal. What's different in the browser:
- it's slower than the desktop app: an hour of 1080p60 takes a few minutes to analyse, and longer when OBS's
  keyframe interval is left on "auto";
- the video has to be one the browser can play: H.264 always works; HEVC works where the PC has hardware support,
  and otherwise the analysis still runs but the picture won't play;
- analysis is kept in the browser's storage, but after a page reload you pick the recordings again (browsers don't
  remember file access). Picking all of a project's files at once reconnects every one;
- XML and EDL downloads arrive inside a small .zip, because the page can only hand over common file types;
- Quick render and MP4 copies need the desktop app.

The installer is bigger than you might expect (about 340 MB more than without Callout) because Callout's two speech
models ship inside it, so nothing is ever downloaded later.

Needs: Windows 10 or 11 (64-bit). WebView2 is already part of Windows 11. No NVIDIA card is needed: video encoding
uses AMD AMF when your PC has it (Radeon 780M on the Beelink SER8), and the CPU otherwise. FFmpeg comes bundled.

## Your first project (2 minutes)

1. **New project**, then **Add recordings**, or drag MKV/MP4 files from Explorer onto the window. Adding a whole
   folder works too.
2. **Check the audio tracks.** Eclipse Slash shows every track with a little waveform and its guess: *Game*, *Mic*,
   *Party* or *Mix*. Fix any wrong guess and press OK. It remembers that track layout, so the next recording from
   the same OBS setup skips this step.
3. **Watch the chips** on each recording: READING → PLAYABLE → ANALYSING → READY. You can play and scrub as soon as it
   says PLAYABLE, usually within seconds. MKV files get a quick video-only copy in the cache, made without
   re-encoding.
4. **Read the timeline.** Every clip has a label:
   - ✕ **FIGHT** (orange), protected.
   - ✦ **TALK** (cyan).
   - ⌖ **QUIET PLAY** (violet).
   - ◌ **DOWNTIME** (slate).
   - ··· **DEAD AIR** (dark).
   - **?** **UNSURE** (grey).

   Clips Eclipse Slash suggests cutting are hatched red. Hover any clip to see *why*: "≈ 14 shot-like sounds, game 18
   dB over its quiet level". These are honest measurements, not kill counts.
5. **Cut it down** in whichever way suits you:
   - **Swipe review** (`R`): one clip at a time.
   - **Tab / Enter / Backspace**: walk through the suggestions.
   - **Auto rough cut** (`Ctrl+Shift+R`): one click, and undoable in one step.
6. **Export** (`Ctrl+E`) → **Premiere Pro**. In Premiere, use File → Import and pick the `.xml` file.

Eclipse Slash autosaves within about a second of every change once the project has a name (`Ctrl+S` the first time).

## How Eclipse Slash decides (and what it will never do)

**Labels** come from the audio:
- Talking is found on the Mic and Party tracks.
- Game action is found on the Game track: shot-like sounds, rumbles, and loud passages measured against that
  session's own quiet level.
- The picture adds still and menu-like screens, and low motion.

Fights closer than 8 s join into one. Each fight gets a 2 s lead-in and a 2.5 s tail. Talk that starts within 6 s of
a fight ending is marked ★ REACTION. Every cut point is placed at least 0.5 s from a shot-like sound and outside a
spoken word. Settings → Analysis has presets (FPS, the default; Battle royale; Chill) and every threshold. Changing one
re-labels instantly, without re-reading the audio.

**Suggestions:**
- KEEP for FIGHT, TALK and ★ REACTION.
- CUT for DOWNTIME and DEAD AIR.
- No suggestion for QUIET PLAY and UNSURE, because you decide those.

**Auto rough cut** does exactly the suggestions, in one undo step:
- Keeps fights, talk and reactions.
- Cuts downtime and dead air.
- Handles QUIET PLAY and UNSURE the way you chose in Settings. By default it keeps QUIET PLAY and leaves UNSURE
  for you (the Battle royale preset leaves QUIET PLAY too).

Every decision it makes carries an **AUTO** chip. `Ctrl+Tab` jumps between them. It skips any clip you've already
touched or locked.

**Swipe review** shows every clip in timeline order. Filters (labels, tag, search) and "skip clips shorter than…"
narrow the deck.

| Swipe | Key | What happens |
|---|---|---|
| → keep | `→` | The clip is kept and locked |
| ← cut | `←` | The clip ripples to the Cut pile |
| ↑ star | `↑` | The clip is kept, locked and starred |
| ↓ later | `↓` | The clip is marked for later |

You can swipe with the keys, by dragging the card past 30 % of its width, with a two-finger trackpad swipe, or with a
gamepad. Each swipe is one undo (`Backspace` / `Ctrl+Z`).

**Fights are protected.** No suggestion, bulk action, Auto rough cut or filter will ever cut a FIGHT clip. You can
still cut one by hand: in Swipe review, a fight bounces back on the first ← and a second ← within 3 s cuts it. On the
timeline, a delete asks once. Both are logged.

Nothing is ever really thrown away. Cuts go to the **Cut pile**, where one click puts them back.

## Callout: edit by the words

Callout writes down what you and your party say, on your PC, and lets you cut the video by cutting the words.
Open it with the **Callout** tab next to the Inspector, or `Ctrl+T`.

**It listens by itself.** After a recording is analysed, Callout transcribes its Mic and Party tracks (or the Mix,
if that's all there is) in the background with the speech engine bundled in Eclipse Slash. It runs on the Radeon's
Vulkan when it can and on the processor otherwise. It's a background job like the others: it waits while you play
video (Settings → Callout → *Pause while I'm playing video*), shows its progress in Jobs, and picks up where it
stopped after a restart. Nothing leaves your PC.

**Two models, both bundled:**
- **Accurate**, the default, the better one.
- **Fast**, roughly three times quicker and a little less exact.

Callout times Accurate on your PC the first time. If it can't keep up at 8× real time, it tells you and switches to
Fast for new recordings. Change this any time in Settings → Callout.

**Reading the words:**
- Each paragraph shows who's talking: **YOU** (Mic), **PARTY**, or **VOICE** (a mixed track).
- Fillers (*um, uh, er, ah, hmm*) are underlined. Words the engine wasn't sure about have a dotted underline:
  double-click one to fix it.
- `[··· 2.6 s]` marks a pause. `[✕ FIGHT 40 s 🔒]` marks a fight. Click either one to go there.
- The word being played lights up and the text follows the playhead. Scroll it yourself and it waits 5 s before
  following again.

**Cutting by the words:**
- Click a word, then shift-click another (or drag) to select. `Delete` cuts those words from the timeline. It's a
  ripple delete, so no gap is left, and the cut goes to the Cut pile.
- Cuts land in the silence around words, never inside one.
- A small `✂ 1.2 s` pill marks the place. Click it, or press `Alt+R` near it, to put the words back. `Ctrl+Z` works as
  always.
- Fights stay protected: if the words you select run through a fight, Callout asks first, exactly like the
  timeline does.

**Clean up** (`Ctrl+Shift+C`) removes long pauses and fillers in one step:
- You choose:
  - *Pauses longer than 1.0 s*: shorten them to 0.3 s, or remove them.
  - *Fillers*: um, uh, er, ah, hmm.
  - Optional chips for "like", "you know", "I mean", "so" and "basically".
  - *Possible fillers*: short sounds with no word.
  - Scope: the whole timeline, the selected clips, or one recording.
- **Preview first.** What would go is struck through in the text, pause chips show what they shrink to
  (`2.6 s → 0.3 s`), and the summary says how much time it saves. Nothing changes until you press **Clean up**.
- **Review each…** walks through them one by one, playing from a second before: `Enter` remove, `Backspace` keep,
  `Tab` skip, `Esc` stop.
- It is **one undo step**, every piece is tagged **AUTO**, and everything removed is in the Cut pile.
- **It never touches a fight, game action or a locked clip.** Fillers said during gunfire stay. The summary tells you
  how many were left alone and why.
- If someone is talking in a silence (talk the engine missed), that pause is left alone too.

**Find** (`Ctrl+F` in the panel) searches the words:
- Use ↑ / ↓ to step through the hits.
- **Tag all hits** puts a tag on every clip where it was said. **Add hits to bin** makes a bin called *Said "…"*.
- The bins' and timeline's own search boxes find spoken words too.

**Elsewhere in the app:**
- The Inspector shows the first words of the selected clip, with **Open in Callout**.
- Swipe cards can show captions (Settings → Callout).
- **⇆ Swipe this** opens Swipe review on the clips you're reading.

**Exports:**
- **SRT subtitles** and a **TXT transcript**, timed to your edit, not the raw recording. Your word fixes are
  included, and speaker names are optional.
- They appear on the Export screen only once there are words.
- The Premiere XML is unchanged by Callout: it describes the same cuts it always did.

**Honest limits:**
- Measured on the test recording: Accurate got 97 % of the words exactly right on the separate Mic track and 100 % on
  Party, and caught 94 % of the fillers (see PERFORMANCE.md). On a single mixed track it is less exact (about 91 %).
- Very quiet mumbles, overlapping voices and in-game voice lines can be missed or wrong. Words it wasn't sure about are
  marked, never hidden.

## SFX Board: sound ideas for funny clips

SFX Board suggests sound effects from **your own** sound folders for the funny moments in your video. It only ever
suggests: nothing is placed until you approve it, and there is no "approve all".

**Point it at your sounds.** Settings → SFX Board → **Choose folder…**. Choose the folders that hold your sound effects
(WAV, MP3, OGG, FLAC, M4A, AIFF). Eclipse Slash reads them in place: it never copies, renames, moves, converts or deletes
them, and it never downloads sounds. The scan runs in the background, pauses while you play video, and sorts each
sound into a category (comedy, reaction, fail, impact, stop, transition, suspense, ambience) from its name, folder and
sound. You can change any category in the library table, and mark a folder's licence.

**Getting ideas.** Tag a clip **Funny** (key `2`), then press `G` (or open the **SFX Board** tab next to the
Inspector). `Shift+G` jumps to the next clip that still needs a decision. For each clip you get 2–3 ideas, each with:
- **where**: a real moment found in the clip — a ★ reaction, a sudden loud sound, a pause after talk, a fail, or a
  marker you placed;
- **which sound**: picked to suit that kind of moment, levelled so it sits under your voice;
- **why**, in one sentence built only from what was measured.

`P` previews it with the video, `Alt+P` plays the sound alone, `,` / `.` nudge it (`Shift` for bigger steps),
`Enter` approves, `Shift+Backspace` rejects, `Alt+E` picks a different sound. Approved sounds show as gold diamonds
on the timeline, and every decision is one undo step.

**Guardrails:**
- Clips tagged **Cinematic** or **Emotional** never get comedy sounds, and no comedy sound goes within 2 s of where
  one of those clips starts. **Allow comedy sounds on this clip** overrides this for one clip.
- The same sound isn't suggested again within 3 minutes of where you already used it.
- If you approve a comedy sound when there are already others within 20 s, it asks first (*Approve anyway*).
- It learns a little from what you approve and reject (your "taste"); that only nudges which ideas come first. It never
  turns a guardrail off.

**In Premiere.** Each approved sound arrives as a marker named `SFX: <sound name>` at the right moment. Tick
**Also place the sounds on an SFX track** on the Export screen to also get the sounds on their own audio track at the approved level. The
EDL gets a comment per sound, the markers CSV a row, and **Sound cue sheet (CSV)** lists every sound with its time,
level and file. With no approved sounds, every export is exactly what it was before SFX Board.

**Move the SFX lane anywhere (2.8).** The SFX lane is one more row among your audio tracks. Drag the ⋮⋮ grip on its header,
right-click it (Move up, Move down, Move to top, Move to bottom, Collapse, Hide), or select it and press **Alt+Up** /
**Alt+Down**. Its header says where Premiere will put it ("→ A2 in Premiere"), and the Export screen lists the Premiere
tracks in the same order, so what you see is what Premiere gets. It starts directly under the picture; Settings → SFX Board
→ **Where the SFX lane starts in a new project** can start it after your tracks instead.

**Where its files live:**
- The library index: `%LOCALAPPDATA%\LGH Eclipse Slash\sound-library.json`. **Rescan all** in Settings → SFX Board
  rebuilds it. Deleting the file just makes it scan again.
- What it learned: `%LOCALAPPDATA%\LGH Eclipse Slash\sfx-board-taste.json`. Settings → SFX Board → **Forget what SFX
  Board learned** resets it.
- Your approved sounds are saved in the project file.

## Swipe Picks: swipe your sound effects

Since 2.5 the SFX Board opens as **Swipe Picks**: three sound cards that fit the selected clip, best on the left.
Swipe a card the way you swipe clips in Swipe review:

- **Your keep direction (→ by default) keeps the sound.** That is the only way a sound gets added. The card turns
  gold, a gold diamond appears on the clip, and you can keep a second sound on the same clip if you like.
- **Your cut direction (← by default) swaps just that card** for the next best one. That sound won't come back for
  this clip, and nor will others from the same family (Boing 01, Boing 02…).
- **Up** keeps it and marks it a ★ favourite; **down** swaps it without counting as a dislike.
- **⟳ Re-roll** (`Shift+R`) swaps every card you haven't kept for ones you haven't seen yet. When you've seen
  everything that fits, it says so and starts again from the best.
- **Leave it clean** means no sound on this clip (a real decision). **Done → next clip** (`Enter`) moves on.
- Every swipe, re-roll and change is one `Ctrl+Z`.

**Open it:** select a clip and press `G`, or right-click a clip → **Pick sounds (swipe)**. Clips tagged Funny are queued; `Shift+G` jumps to the next one.
Keys on the cards: `1`–`3` pick a card, the arrows swipe it, `P` plays it in the clip, `Alt+P` the sound alone,
`,` / `.` nudge a kept sound by a frame. They only work while the cards have focus, so they never get in the way of
editing, and you can change them in Settings → Keyboard → **SFX Board · Swipe Picks**.

**It has to make sense.** Each card says why it fits, using only what was measured or said ("After your 'oh no' ·
short fail sting · not used yet in this video"). Hover the bars for the breakdown. The **Moment** chip above the
cards shows what Swipe Picks thinks is happening (Fail, Surprise, Hype / win, Awkward pause…); click it to correct
it and the cards you haven't kept are dealt again for that moment. Clips tagged Cinematic or Emotional only ever get
cinematic sounds (whooshes, soft impacts, risers, ambience). If only one or two sounds in your library fit, you get
one or two cards and a note on what to tag, never filler.

**Settings → SFX Board → Swipe Picks:** use your clip swipe directions or set sound directions separately, hear a
card when you pick it, stay on the clip or go to the next one after a keep, **Big cards** (the hand opens in the
middle of the screen), how strict (Loose / Normal / Strict), the words that mean each moment, which kinds of sound
suit each moment, and **Reset learning**.

Nothing about this needs the internet or costs anything. Your sound files are only read. With nothing kept, every
export is exactly what it was before.

## Drag Anywhere: put sounds exactly where you want

Every kept sound is a block on the **SFX lane** under V1, at its real time and length. Nothing is ever added on its
own: a sound only lands where you keep or drop it.

- **Drag a sound in.** Every Swipe Picks card and every library row has a **⠿ grip**. Drag it over the timeline: a
  ghost block shows where it lands and a gold line shows what it snaps to. Let go to keep it there. Shift+Enter puts
  the focused card on the playhead.
- **Move, copy, trim, level.** Drag a block's middle to move it (Alt: copy), its edges to trim (the hit stays put;
  hold Ctrl on the start edge to keep the start instead), and its top line up or down for the level. `,` `.` nudge a
  selected sound one frame, `<` `>` ten frames.
- **Snapping.** Playhead, clip edges, markers, other sounds, words, where talking starts and stops, and game hits.
  S turns snapping off; holding Shift while dragging ignores it for that drag.
- **Picks for any spot.** Ctrl+G drops a gold pin at the playhead (or right-click → *Pick sounds for this spot*, or
  drag **♪ Pin** from the SFX Board header). You get three cards matched to that exact moment; Keep puts the
  sound's hit on the pin. Esc removes the pin and adds nothing.
- **Swap in place.** Right-click a block → *Suggest for this spot* (three cards) or *Swap sound…* (your library).
  The new sound takes the same spot and timing; your level stays if you changed it.
- **Guardrails.** A comedy sound on a protected clip (Cinematic, Emotional…) asks one line first. Too many sounds
  close together, or the same one again, only warns. Every action is one Ctrl+Z.
- **Edits keep up.** A sound on footage stays on that moment when you trim, move or ripple; a sound pinned to
  timeline time stays at that time, like a marker. Playback and every export (Premiere XML markers and SFX track,
  EDL, markers CSV, cue sheet) use the new positions and trims. The cue sheet gets a *Placed by* column once
  something was dragged or picked. With no sounds moved, exports are the same as 2.5.
- **Settings → SFX Board → Drag Anywhere** turns the lane, the quiet drag preview, snapping to words / talking /
  game hits, and the "Moment here looks like…" note on or off.

## Music Board: music that fits, lined up with your elims

Music Board deals **three songs from your own music folders** that fit the clip you selected, each already lined up
so the music lands on your eliminations. Swipe right to keep one, left to swap it. It never moves, trims or changes
your footage: only the music moves.

**Point it at your music.** Settings → Music Board → **Choose folder…** (WAV, MP3, FLAC, OGG, M4A). Songs are read where they
are: never copied, converted, renamed, moved, deleted or uploaded. Each one is listened to once, in the background,
to find its beat, its hits, its drop and its energy. Moods (Hype, Epic, Chill, Sad…) are guessed from the name and
the sound; fix any of them, the BPM, the beat or the drop in the song list. Set a **licence** per folder or song, with the credit
line it needs.

**Tell it where the elims are.** Put the playhead on an elimination and press `E`. Drag the gold crosshair to fine-tune it, and
right-click it to make it the **hero elim** (★), the one the drop should hit.
- **Teach it your elim sound once:** right-click a marked elim → **This is what an elim sounds like**. It then looks for that sound on the
  Game track and shows **possible elims** as faint crosshairs. Swipe through them to say yes or no.
- With nothing taught, it can guess from bursts of shot-like sounds. Those are guesses and always say so.
- Only marks you placed or confirmed are ever called elims, on screen and in every export.

**Pick a song.** Select a clip (or several) and press `Shift+B`, or right-click → **Pick music (swipe)**.
- **Your keep direction (→)** puts the song on its own **Music** track. That is the only way music gets added.
- **Your cut direction (←)** swaps just that card. **Up** keeps and stars it; **down** skips it without a dislike.
- **⟳ Re-roll** (`Shift+R`) swaps every card you haven't kept. **No music here** is a real answer too.
- Each card says why it fits, how many elims land on a hit and where the drop goes. Click that line to see the elims
  over the song's bars and hits.
- **Sync:** *Natural* plays one unbroken piece of the song. *Tight* also jumps from bar to bar so more elims land. *Drop only* lines up just the
  drop. *Soft* has no drop. `[` and `]` step through other ways to line the same song up.
- The preview dips the song under your voice. Everything is one `Ctrl+Z`.

**Guardrails.** Clips tagged Emotional or Cinematic never get hype or comedy music, or a drop, unless you allow it on that clip.
If only one or two songs fit you get one or two cards, never filler. If you trim a clip after keeping a song and the elims no longer line
up, it says **Out of sync** and offers **Re-sync**; it never changes the song by itself. Move or trim the song
yourself and Music Board leaves it alone from then on.

**In Premiere.** The Music track goes where it is on your timeline, with one marker per song. On the Export screen choose
**Song clips** (your own files, which you can still move; the marker says how to duck them in Premiere) or **One rendered
WAV** (exactly what you heard, with the dips under your voice in it). **Music cue sheet** saves a list of every song with its times,
file and licence, and a **credits** text to paste into your description. Songs with no licence noted are listed under "Check before upload".
With no kept songs, every export is exactly what it was before.

**Honest limits:** songs with a loose or changing tempo get *Soft* sync only, because their beat can't be trusted. A song file has to stay where it
is until you've exported. Music Board needs the desktop app; the browser edition doesn't have it.

Its files: `music-library.json` (the index), `elim-sounds.json` (the sounds you taught it) and `music-taste.json` (what it learned from
your swipes) in `%LOCALAPPDATA%\LGH Eclipse Slash`. **Reset learning** is in Settings → Music Board.

## Cinematic Open: your story intro, auto-edited

Cinematic Open (`Alt+O`, the **Cinematic Open** tab) builds a cinematic intro from your footage, cut to a song you
choose. It is a **first draft for you to shape**, not a finished edit: it never changes your main timeline unless you
press **Send to timeline**.

**1. Shot list first.** Pick a style and length and the Shot list says what to film in Fortnite's Replay Mode (wide
establishing shots, slow walk-ins, portraits, details, action) and how many of each the project already has. Film the
missing ones, add the recording, and it's analysed like any other.

**2. How shots are picked.** The shot finder measures every stretch of footage: camera movement, steadiness,
brightness and colour, and whether the game's HUD is on screen. Together with the existing analysis (fights, shot-like
sounds, ★ reactions, talk) and your tags, each stretch gets a score for each role. Calm parts of the intro only use
HUD-free footage. Clips tagged Cinematic or Emotional are never given comedy treatment. The **Burst** gets the most
action-packed bits. Because it's measuring, not watching, the result is a starting point: swap a shot (the
alternatives are listed in the inspector), lock the ones you like, and **Shuffle** the rest. Each **Build** and each
shuffle can be saved as a version to compare.

**3. The three styles:**
- **Episode Open**: bumper, a slow HUD-free opening, a time card, the story, a quick burst on the drop, then the big
  title.
- **The Briefing**: your narration drives it: one shot per phrase, word-by-word captions, a place card when you name
  one, then the burst and the title.
- **The Experience**: long, slow walk-ins and establishing shots with heavy vignette and letterbox, a sketch moment,
  the title held for two bars.

**Save my style…** (under the style cards) keeps the style as it is now — the extras you turned on, the lengths,
transitions, colour grades and the title and place-card looks — under your own name. **Export…** saves it as a
`.lghstyle` file to back up or share; **Import…** adds one; **Remove** deletes one of yours (it asks first).

**4. Fixing the beat grid.** Cuts land on the music's beats, bars and phrases, and the Burst on the drop. If the grid
is wrong: tap `T` eight times in time with the music, use **½×** / **2×** for half or double tempo, drag the white
downbeat flag, drag the gold **DROP**, or choose *No drop in this song*. **Start so the drop lands at the Burst** starts the
song so its drop lands on the Burst. Each fix is one undo step.

**5. Narration and captions.** **Add voiceover file** (a recording you made; it's only read), or use a line you said while playing: Callout's words show which
sentences would make a good hook (short, energetic, followed by a reaction). Captions come from the words, timed
word by word; double-click a word to fix it. Nothing is invented: captions only show words that were actually said.

**6. Look and effects.** Every shot gets a colour mood (Night Blue, Neon Magenta, Gold Hour, Natural, Mono) and a
gentle camera move (push in, drift, hold). Cards (bumper, time, place, recap, title) animate the same way in the
preview and in the export. Optional effects per shot: a **sketch moment**, a **comic-panel burst** with up to three
sticker words, and **Text behind the character** (*Experimental*, off by default): the place or title text sits behind
you. It uses a small person-finding model that runs on your PC's processor; on busy backgrounds it can cut out the
wrong shape, so check it before you use it.

**7. Intro sounds.** SFX Board's library also suggests risers, impacts and whooshes for the intro's cuts, the drop and
the title. Same rules: nothing is added until you approve it.

**What arrives in Premiere.** **Export** writes a Premiere XML for the intro as its own sequence: the shots on V1 (with
your speed changes), the song, the voiceover, the cards as animated MOV files with transparency (or PNGs), captions
as an SRT, one colour LUT (`.cube`) per mood, markers for every effect and approved intro sound (`SFX: <name>`), and an
optional SFX audio track. **Render preview** makes an MP4 to watch. Rendered files go only to the project's export
folder; your recordings, songs and voiceovers are only read. The main edit's exports are unchanged.

**Caches.** The shot finder's measurements, the music analysis and rendered effects are kept in the app cache, so a
second build is quick. Temporary card frames are deleted right after each render. Settings → Storage → **Clear cache**
removes all of it; anything needed is rebuilt next time.

## Keyboard map

Premiere-style defaults. Every key can be rebound in Settings → Keyboard, which warns about clashes, finds a
shortcut by name, shows only the ones you changed, saves and loads your keymap as a file, and has Reset. Press
`?` in the app for this list.

| Playback | |
|---|---|
| `Space` | Play / pause |
| `J` / `K` / `L` | Reverse / stop / forward. Press `J` or `L` again for 2×, 4×, 8×. Hold `K` with `J`/`L` to creep at ¼ speed |
| `←` / `→` | One frame back / forward (`Shift`: 10 frames) |
| `↑` / `↓` | Previous / next edit point |

| Editing | |
|---|---|
| `I` / `O` / `X` | Mark in / mark out / mark the clip under the playhead |
| `Ctrl+Shift+X` | Clear in and out |
| `Ctrl+K` | Split at the playhead |
| `V` / `C` | Selection tool / razor tool |
| `Q` / `W` | Ripple-trim the start / end to the playhead |
| `Delete` | Lift (leaves a gap) |
| `Shift+Delete` | Ripple delete (the selected clips, or the marked in–out range) |
| `Alt+←` / `Alt+→` | Move the clip one place left / right |
| `Alt+,` / `Alt+.` | Nudge one frame |
| `,` / `.` | Insert / overwrite the source monitor's marked range at the playhead (with a sound selected on the SFX lane: nudge it one frame) |

| Timeline | |
|---|---|
| `Ctrl+A` / `Ctrl+Shift+A` | Select all / none |
| `=` / `-` / `\` | Zoom in / out / to fit |
| `M` | Marker |
| `S` | Snapping on/off |
| `Ctrl+G` | Drop a pin at the playhead: three sound cards for that spot (`Esc` removes it) |
| `<` / `>` | Nudge the selected sound on the SFX lane ten frames |

| Review | |
|---|---|
| `Tab` / `Shift+Tab` | Next / previous suggestion |
| `Ctrl+Tab` | Next AUTO decision |
| `Enter` / `Backspace` | Accept / reject the suggestion (Backspace lifts a clip that has none) |
| `Ctrl+L` | Keep and lock |
| `T` | Trim to the action |
| `F` | Fight reel: play only the fights |
| `R` | Swipe review |
| `Ctrl+Shift+R` | Auto rough cut… |
| `1`–`8` | Tag (★ Select, Funny, Clutch, Fail, Cinematic, Hook, Ending, Maybe) |

| Callout | |
|---|---|
| `Ctrl+T` | Open / close the Callout panel (`Ctrl+E` stays Export) |
| `Ctrl+Shift+C` | Clean up pauses and fillers… |
| `Alt+R` | Put back the removed words nearest the playhead |
| In the panel: `Delete` / `Backspace` | Cut the selected words (ripple, into the Cut pile) |
| In the panel: `Tab` / `Shift+Tab` | Next / previous filler or long pause |
| In the panel: `Shift+←` / `Shift+→` | Grow the word selection |
| In the panel: `Ctrl+F` | Find words |
| In the panel: double-click a word | Fix it |

| Music Board | |
|---|---|
| `E` | Mark an elim at the playhead |
| `Shift+B` | Pick music for the selected clips |
| On the cards: `1`–`3`, arrows | Pick a card, swipe it |
| On the cards: `[` / `]` | Other ways to line the song up |
| On the cards: `P` / `Alt+P` | Hear it in the clip / on its own |
| On the cards: `Shift+R` / `Enter` / `Esc` | Re-roll / next fight without music / leave |

| App | |
|---|---|
| `Ctrl+Z` / `Ctrl+Shift+Z` (or `Ctrl+Y`) | Undo / redo |
| `Ctrl+S` / `Ctrl+Shift+S` | Save / save as |
| `Ctrl+O` / `Ctrl+Alt+N` | Open / new project |
| `Ctrl+I` / `Ctrl+E` | Add recordings / export |
| `Ctrl+B` / `F2` | New bin / rename |
| `Ctrl+P` | Command palette |
| `` ` `` | Maximise the panel under the mouse |
| `?` | Keyboard shortcuts |

## Organising

- **Tags:** as many as you like. Keys `1`–`9` and `Shift+1`–`9` tag the selected clips. Give any tag any of those
  keys in Settings → Tags & labels (picking a key another tag has swaps the two); tags without a chosen key take
  them in list order.
- **Bins:**
  - Recordings, Selects ★ and Cut pile are built in. `Ctrl+B` makes your own.
  - Drag a bin's tab to reorder it, or press `Alt+←/→` on it.
- **Drag and drop:** drag clips from a bin onto the timeline, where they insert at the nearest edit point. Drag
  timeline clips onto a bin tab to file them.
- **Filters:** labels, tag and text search, in the bin and on the timeline. On the timeline, clips that don't match
  are dimmed.
- **Group by tag** lays the bin out in story order: Hook, your other tags, untagged, Ending. **Send to timeline**
  appends the clips in that order.
- **Notes:** any clip can carry a note, and notes become Premiere markers.

All of this is saved in the project file (`.eclipse`, or `.firefight` for projects from Firefight 1.x).

## Export to Premiere Pro

**Export → Premiere Pro** writes a Final Cut Pro 7 XML (the format Premiere imports):
- **V1** holds the video.
- **Every audio track** on the timeline gets its own Premiere track, A1…An in the same order (with the usual OBS
  setup: Mix, Mic, Game, Party), each linked to V1. Music, SFX and voiceover tracks you added follow them. A marker
  at the start lists the track names. On the Export screen you can leave a track out of one export, skip empty
  tracks, or send stereo tracks as two mono tracks. (The EDL carries 2 audio tracks; use the XML for all of them.)
- Label colours, notes and markers come across.

**Separate tracks (2.6).** By default every audio track arrives in Premiere on **its own track, with only its own
sound**: Mix, Mic, Game and Party never get merged into one, and nor do your sound effects.
- **Separate WAV per track** (recommended, the default): Eclipse Slash copies each audio track of each recording you
  used into its own WAV (lossless 24-bit, same sample rate) in a `<project>_audio` folder next to the XML, lined up
  with the video to the sample. The XML points each Premiere track at its own WAV, linked to the picture. The Export
  screen shows the space and time first ("4 tracks × 52 min ≈ 3.1 GB, about 40 s") and warns before starting if the
  drive is too full. Your recordings are only read, never changed. Exporting again reuses WAVs that haven't changed,
  so it takes seconds. **Only the parts I used** makes the WAVs smaller (just the clips plus 2 s either side); leave
  it off to keep whole tracks for re-cutting in Premiere. **Cancel** stops it and removes half-written WAVs.
- **Link to the original recording**: no extra files; Premiere reads the recording's tracks itself. Use it once
  you've checked it imports separated on your PC.
- **Sound effects** go on their own **SFX 1, SFX 2…** tracks after all the others (a second one only when two sounds
  overlap), or one track per kind (SFX · Comedy, SFX · Impact…), or one single SFX track. Cinematic Open's intro
  sounds go on **SFX · Intro**. Markers are still added.
- The track table shows exactly what goes to Premiere (V1, A1 Mix, A2 Mic…). The **Mix** track has everything mixed
  together: switch it off if you only want the separate tracks. Your choices are remembered per project and can be
  saved in an export preset.
- Premiere may show its own track names (Audio 1, Audio 2…): the marker at 0:00 lists the map, and every WAV and
  audio clip name says its track.

**MKV:** Premiere's MKV support is patchy, so the export offers to make a lossless **MP4 copy** first. It is a remux,
not a re-encode. The copy goes next to the original, with the same name and `.mp4`. Eclipse Slash never overwrites an
existing file: if one is already there, it picks a new name.

Also on the Export screen:
- **EDL** (CMX 3600).
- **Markers CSV**: one row per clip, with timecodes, label, intensity, tags and note.
- **SRT subtitles** and **TXT transcript** (once Callout has words): timed to the edit. Premiere imports the SRT as a
  captions track; the check is in PREMIERE_IMPORT_CHECK.md.
- **Quick render**: an MP4 of the rough cut to watch on your phone. It is not for uploading; do the real edit in
  Premiere.

The first time, do the 3-minute check in [PREMIERE_IMPORT_CHECK.md](PREMIERE_IMPORT_CHECK.md).

## Make it yours

Settings has a search box at the top and a section for each part of the app. Every change shows at once and is
saved straight away; each section has **Reset to default** for just that section.

- **Workspaces:** a workspace remembers the editor's layout (bin and inspector widths, timeline height, and whether
  the right panel shows the Inspector, Callout or SFX Board). Built in: Editing (`Alt+1`), Swipe (`Alt+2`), Callout
  (`Alt+3`) and Big timeline (`Alt+4`). Save your own from the current screen; they take `Alt+5` onwards.
- **Look & sound:** accent colour (8 presets or any colour, with a plain-English warning when it's hard to read on
  the black panels), interface size 80–150 %, Callout's text size, pictures and label text inside timeline clips,
  intro on/off, interface sounds and volume, reduce motion. (Film grain was removed in the Eclipse Slash redesign,
  so there's no grain switch.)
- **Tags & labels:** rename, recolour and reorder tags; "Use these tags for new projects". Rename or recolour the
  labels (FIGHT, TALK, QUIET, DOWNTIME, DEAD AIR, UNSURE). Label changes are only how they look in the app: exports
  keep the standard names, so Premiere files are exactly as before.
- **Detection presets:** save this project's analysis settings by name (one per game), use one in any project,
  export/import a preset as a file, and choose a preset for an OBS layout: it switches on by itself when you add
  recordings with that layout (and a message says so).
- **Callout:** Clean up presets, and your own filler words ("bruh", a catchphrase) that Clean up offers to cut.
- **Swipe review:** what ↑ does (★ star, or keep and add a tag), card size, starting speed, which deck opens and
  in what order (timeline, longest or shortest first), and whether cards show the words said.
- **Tracks:** track templates (your music/SFX/voiceover tracks with their names, colours, order, volume and sync
  lock) to add to any project, to every new project, or to one new project with **New from template…** (start
  screen, or File → New project from template…); the colour of new recording tracks by role; sync lock on or
  off for new tracks.
- **Export presets:** which files (Premiere XML, EDL, CSV, SRT, TXT, MP4), a name pattern such as
  `{project}_{date}_roughcut`, a folder (or ask each time), stereo/mono, tracks to leave out, quick-render quality.
  Save the Export dialog's choices as a preset, run one from the dialog or File → Export with preset, or press
  `Ctrl+Shift+E` for the default one. A file that's already there is never replaced: the new one is named "… (2)".
- **Defaults:** autosave delay, backups kept per project (3–100), target length for new projects, and writing down
  the words of every recording automatically.
- **Backup & move:** every setting in one `.eclipse-settings` file. Importing shows what's in the file and brings in
  only the sections you tick. Projects, recordings, sounds, the recent list and the music folder are not in it.

Not offered, on purpose: switching off analysis when recordings are added (the analysis is what makes the clips and
playback), and moving the cache folder (Storage shows where it is).

## Where Eclipse Slash keeps its files

| What | Where (installed) |
|---|---|
| Cache: playable copies, proxies, audio tracks, analysis, thumbnails, Callout's transcripts (`transcript.json.gz`) | `%LOCALAPPDATA%\LGH Eclipse Slash\cache` |
| Project backups: about one a minute while you work, newest 20 per project | `%LOCALAPPDATA%\LGH Eclipse Slash\backups` |
| Crash recovery | `%LOCALAPPDATA%\LGH Eclipse Slash\recovery` |
| Settings and keymap (and your own Cinematic Open styles) | `%LOCALAPPDATA%\LGH Eclipse Slash\settings.json` |
| SFX Board's sound library index and what it learned | `%LOCALAPPDATA%\LGH Eclipse Slash\sound-library.json`, `sfx-board-taste.json` |
| Projects | Wherever you save them (`*.eclipse`; older `*.firefight` files open and save in place) |

In the portable copy, all of these are in `Eclipse Slash data\` next to `Eclipse Slash.exe`.

Short on space? **Settings → Storage → Choose cache folder…** moves the cache to another drive (Eclipse Slash makes an
`Eclipse Slash cache` folder inside the one you pick). It switches at the next start; "Restart now" saves your
project first. What's in the old folder stays there until you use Clear cache. If that drive is unplugged when you
start, Eclipse Slash uses the default folder and Settings tells you.

**To clear the cache**, use Settings → Storage → **Clear cache**. It shows how much space the cache uses. You can
also set a size limit there (default 50 GB). Past it, the recordings you used least recently are removed from the
cache first, never the open project's. Clearing only deletes
Eclipse Slash's own cache files. Your recordings and projects are not touched, and anything needed again is simply
rebuilt. Eclipse Slash's file-deleting code refuses any path outside its own folders, and that is enforced by tests.

You can also open **File → Backups** to restore any backup.

## Privacy

Eclipse Slash makes one kind of network request: the update check, and only if you leave it on (Settings → Updates).
- It asks the public releases page on GitHub for `latest.json`, the newest version's number, notes and signature. It
  sends nothing of yours: no projects, recordings, file names or words. GitHub sees an ordinary download request.
- An update downloads only when you press **Update now**, and installs only if it's signed with LGH Studios' key
  (built into the app; only the build system holds the private half) for the exact version it claims. A changed
  file, another key, or an older build passed off as newer is refused, and nothing is installed.
- The check runs in the app's Rust side with the address fixed in the build. The window itself still can't reach
  the internet.
- No telemetry and no web fonts (the fonts are bundled).
- Callout's speech engine and both models are inside the app. They run on your PC, and the words stay in your cache
  and project file.
- The app's Content Security Policy blocks every outside address.
- Video is served to the window by a tiny server that listens on `127.0.0.1` only.

Tests check all of this on every build, including the real updater refusing tampered, wrongly signed and relabelled
builds.

## For developers

```
npm ci
bash scripts/setup-linux-dev.sh        # Linux: link system FFmpeg as the sidecars
powershell -File scripts\fetch-ffmpeg.ps1   # Windows: pinned FFmpeg 9.1 with AMD AMF, SHA-256 checked
npm run tauri dev
```

To run every test, use `bash scripts/test-all.sh` (Linux) or `powershell -ExecutionPolicy Bypass -File
scripts\test-all.ps1` (Windows). These cover:
- types and lint;
- unit and property tests;
- Rust tests, including a real FFmpeg pipeline on generated recordings and a file-safety audit;
- ground-truth labelling on synthetic sessions;
- the Playwright UI tests;
- the browser edition on the fixture recordings (real decoding in Chromium);
- a SHA-256 check that no test recording changed.

The browser edition: `npm run build:web` (output in `dist-web/`, published as a claude.ai artifact). Its tests,
`npx playwright test -c playwright.web.config.ts`, pick the fixture recordings through the file chooser and check
the browser's own labels against the ground truth and the desktop pipeline.

`npm run tauri build` makes the installer. CI (`.github/workflows/ci.yml`) builds it on Windows, together with the
portable zip.

See also:
- [PERFORMANCE.md](PERFORMANCE.md): measured speeds.
- [DEVLOG.md](DEVLOG.md): decisions and deviations.
- [THIRD_PARTY.md](THIRD_PARTY.md): bundled software and licences.
