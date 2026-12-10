# Premiere import check (one time, about 3 minutes)

Firefight's Premiere export is tested automatically against the XML format. Every export is also checked before it
is written, and the tests read it back. What only you can confirm is that **your** copy of Premiere Pro opens it the
way it should. Do this once with a real recording, and again if Premiere has a major update.

1. **Export.** In Firefight, open a project with one real OBS recording (MKV is fine), do a quick Auto rough cut
   (`Ctrl+Shift+R`), then press `Ctrl+E` → **Premiere Pro** → **Export**. If it's an MKV, say **yes** to the MP4
   copy. Note how long the timeline is: the runtime is shown top right.
2. **Import.** In Premiere: **File → Import…**, pick the `.xml` file. A bin appears with a sequence named after your
   project. Open the sequence.
3. **Check the tracks.**
   - V1 has your clips, in the same order as Firefight's timeline.
   - **One audio track per Firefight track, in the same order** (with the usual OBS setup: A1 = Mix, A2 = Mic,
     A3 = Game, A4 = Party). A 4-track recording gives 4 audio tracks. Solo each one: it should be that sound alone.
     A marker at the very start lists the track names, in case Premiere shows them as "Audio 1…".
   - If you added music or sound effects, they're on their own tracks after those, at the same places; any fades
     show as clip markers ("fade in 1.0 s").
   - Optional: export again with **Stereo tracks as: two mono tracks** and check each pair is left/right.
   - The sequence length matches the runtime from step 1, give or take a frame.
4. **Check sync and cuts.** Play across three or four edits.
   - Voices line up with lips and the crosshair. Shots line up with the muzzle flash.
   - No cut lands mid-word or on a shot.
   - Every audio track's clips move with V1 when you drag a clip (they're linked).
   - Clip colours match Firefight's labels. Fights are Mango, so they look orange-yellow.
5. **Check markers and media.**
   - Any notes you added appear as markers.
   - Right-click a clip → **Reveal in Project**. Its media points at your original recording, or at the MP4 copy
     next to it, never at anything in Firefight's cache.

6. **Callout's subtitles (about 1 more minute).** Wait until the Callout tab shows the recording's words. In
   Callout, delete a sentence and press `Ctrl+Shift+C` → **Clean up**. Export the **Premiere Pro** XML again, then
   `Ctrl+E` → **SRT subtitles** → **Export**.
   - Import the new XML as in step 2, open its sequence, then **File → Import…** the `.srt` and drag it onto the
     sequence. Premiere makes a captions track.
   - Play across the place you deleted from and two or three Clean up cuts. Each caption appears while those words
     are spoken (give or take a few frames), and the deleted sentence never appears.
   - The last caption ends before the sequence does.
   - The XML still has exactly the cuts the timeline shows: Callout's cuts are ordinary cuts, and nothing about words
     is written into the XML.

**All good?** Then you're done; tell Claude "Premiere check passed".
**Something off?** Note the step number and what you saw (a screenshot helps), and Firefight will be fixed to match.
