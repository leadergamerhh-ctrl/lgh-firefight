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

7. **SFX Board sounds (about 2 more minutes).** Tag a clip Funny (`2`), press `G`, click **List** at the top of the SFX
   Board panel and **Approve** one sound. Do the same on a second clip. Export the **Premiere Pro** XML (SFX Board section: markers on, track off) and import it.
   - The sequence shows one marker per approved sound, named `SFX: <sound name>`, at the moment you picked. Open a
     marker: its comment has the category, gain, moment, the sound's full path and its licence note.
   - Export again with **Change → Also place the sounds on an SFX track** ticked and import that XML. A new audio track
     named **SFX Board** sits after all your other tracks (they keep their order and count). Each sound is on it at its
     marker, at the gain shown, and **Reveal in Project** points at the file in your own sound folder (nothing copied).
   - `Ctrl+E` → **Sound cue sheet** saves a `_sound_cues.csv` and a `_sound_cues.md`. Open the CSV in Excel: one row per
     approved sound with the recording, timestamps, why, the file and the licence.

8. **Cinematic Open (about 3 more minutes).** Pick a song in **Cinematic Open** (`Alt+O`), press **B** to build, then
   **Export ▾ → Premiere Pro sequence (.xml)** and import that XML as in step 2.
   - A sequence named **Cinematic Open – Version 1** appears, separate from your main sequence (which is unchanged).
     Its length matches the length shown under the intro strip.
   - Play it: the shots are in the order of the intro strip; **slow-motion shots play slowed** (Time Remapping), and
     shots that dissolve in show a **Cross Dissolve**.
   - The song is on an audio track named **Cinematic Music** and its drop lines up with the **Drop** marker; your
     recording's tracks sit underneath it, quieter. A **Narration** track is there (empty until you add narration).
   - Markers name each act (Bumper, Opening…) and each card (Time card, Episode title…).
   - Optional: **Export ▾ → Edit list** saves a `.md` and a `.csv` with every shot's file, in/out, speed and why.

9. **Cinematic Open extras (about 3 more minutes).** Type a place and an episode title (Story text), add a
   voiceover under **Narration**, approve one intro sound (a ◇ on the strip), tick **Export ▾ → Approved sounds on
   an SFX track**, then export the XML again and import it.
   - Video tracks above the shots: **Effects**, **Cards**, **Captions**, **Look**. The episode title is a **.mov**
     that **animates** (the slash wipes in) over the picture, with the shot visible around it (transparent).
   - **Captions** show the voiceover's words; the `… - captions.srt` next to the XML also imports (File → Import).
   - The voiceover is on the **Narration** track, read from your own file.
   - The approved sound is on an **SFX** track and a **SFX: …** marker sits at the same spot.
   - The `… LUT.cube` files apply via Lumetri → Creative → Look on an adjustment layer (a **Look:** marker says
     where).
   - Experimental: tick **Text behind the character** on the shot under the place card before exporting. On the
     Effects track, the place name should pass behind the character. If the cut-out looks wrong, untick it; that's
     useful to know too.

10. **Swipe Picks (about 2 more minutes).** Click **Swipe** at the top of the SFX Board panel. On a third funny clip,
    swipe one card left (it's swapped), press **Re-roll**, then swipe one card right (it turns gold: **Kept**). Export
    the Premiere Pro XML again and import it.
    - There is a new `SFX: <sound name>` marker for the kept sound only, at the moment shown on its card. The swapped
      and re-rolled cards left nothing behind: no extra markers, no extra clips.
    - The markers from step 7 are still there, unchanged.

**All good?** Then you're done; tell Claude "Premiere check passed".
**Something off?** Note the step number and what you saw (a screenshot helps), and Firefight will be fixed to match.

## 2.6 Separate tracks: the 2-minute check

1. In Eclipse Slash, open a project that uses a 4-track OBS recording and has 2 kept sounds (SFX Board).
2. Export → Premiere Pro. Leave **Separate WAV per track** selected and press Export. Wait for "Writing WAVs…" to
   finish. Next to the XML you get a folder `<project>_audio` with one WAV per track.
3. In Premiere: File → Import the XML, then open its sequence.
4. You should see A1 Game, A2 Mic, A3 Party, A4 Mix (in your track order), then **SFX 1**. If Premiere shows
   "Audio 1, Audio 2…" instead, the marker at 0:00 lists the map, and every clip name ends with its track
   ("… · Mic").
5. Solo each track in turn: each plays only its own sound (your voice only on Mic, party chat only on Party…).
6. The two sound effects sit on SFX 1 only, never on a game, mic, party or mix track.

**If it fails:** send Claude Code a screenshot of the Premiere timeline (with the track headers visible).

## 2.6 Drag Anywhere: the 3-minute check

1. In Eclipse Slash, keep one sound on a clip (SFX Board), then drag its block on the SFX lane to another clip, and
   drop one library sound on a gap. Trim the end of one block a little (drag its right edge).
2. Press Ctrl+G somewhere else and keep one card. Note the four times shown on the lane.
3. Export → Premiere Pro (SFX track on) and import the XML.
4. Each sound's marker sits at the time you noted, and on the SFX 1 track each sound starts where its block started
   on the lane (within a frame). The trimmed one is shorter by the amount you trimmed.
5. Open the `_sound_cues.md` next to the XML: it has a "Placed by" column (Dragged, Library, Swipe).

**If it fails:** send Claude Code a screenshot of the Premiere timeline with the markers panel open.


## 2.8 Move the SFX lane: the 2-minute check

1. In Eclipse Slash, open a project with a 4-track OBS recording and at least one kept sound.
2. Drag the SFX lane's grip (the ⋮⋮ on its header) so it sits between Mic and Game. Its header should now say "→ A3 in Premiere" (or the number the Export dialog shows).
3. Export → Premiere Pro with the SFX track ticked. The "Premiere tracks:" line in the dialog should list the same order you see on the timeline.
4. Import the XML in Premiere and open the sequence. Check Premiere shows the SFX track between Mic and Game, with your sounds on it.
5. Move the SFX lane to the very top and then to the very bottom, export each time, and check Premiere follows.

**If it fails:** send Claude Code a screenshot of the timeline's track headers and of Premiere's track headers.

## 2.9 Music Board: the 4-minute check

1. In Eclipse Slash, open a project with a fight, open **Music Board** (Shift+B), mark two or three elims (E), press the star on
   one of them, and keep one song. Note the time of that starred elim on the timeline.
2. Export → Premiere Pro with **Music: Song clips**. Import the XML and open the sequence.
   - The song is on a track called Music (or the number the "Premiere tracks:" line shows), starting and ending
     where it does in Eclipse Slash.
   - There is one **♪ Song name** marker over it. Its text says where the drop is.
   - Put the playhead on your elim and turn on audio waveforms: the drop starts on that same frame (one frame either
     way is fine).
   - Follow the marker's ducking line: select the music → Essential Sound → Music → Ducking → Generate Keyframes.
3. Export again with **One rendered WAV**. Import it: there is one clip, `<project>_Music.wav`, on the Music track. It
   sounds exactly like the preview, already quieter under your voice. The drop is still on the elim.
4. Drag the Music track above Game on the Eclipse Slash timeline and export once more: Premiere follows.
5. Export → **Music cue sheet**: next to it is `<project>_music_credits.txt`, ready for your description. Any song
   without a licence is under "Check before upload".

**If it fails:** send Claude Code a screenshot of the Premiere timeline with the markers panel open, and the frame
the drop landed on.
