# Copy deck (Eclipse Slash polish pass)

Review sheet for every user-visible string: **where · kind · old text · new text**. "New" is filled in as the text pass (M2) goes. A dash means "kept as is".

## Glossary (use exactly these words everywhere)

| Word | Means | Never say |
|---|---|---|
| recording | an OBS file you add | video, footage file, source file |
| clip | a piece of a recording on the timeline | segment, chunk |
| track | one audio track of a recording, or a timeline lane | channel, stream |
| SFX | a sound effect | sound fx, sfx sound |
| rough cut | the automatic first edit | auto edit, v2 |
| Swipe review | keep/cut review of clips | tinder mode |
| Swipe Picks | three SFX picks you keep, swap or re-roll | suggestions |
| Cinematic Open | the intro builder | intro maker |
| Callout | transcription and words panel | transcript tool |
| project | an .eclipse file | session |

## Inventory (762 strings found)

| Where | Kind | Old text | New text |
|---|---|---|---|
| `src/cinematic/commands.ts:54` | toast | Pick a slot in the intro strip first. | — |
| `src/cinematic/commands.ts:56` | toast | That slot is locked. Unlock it (L) to shuffle it. | — |
| `src/cinematic/commands.ts:59` | toast | No other shot fits this slot. | — |
| `src/cinematic/commands.ts:67` | toast | Pick a slot with a shot to lock it. | — |
| `src/cinematic/commands.ts:95` | toast | Saved "${mine.name}" as your own style. | — |
| `src/cinematic/commands.ts:105` | toast | Removed the style "${s.name}". | — |
| `src/cinematic/commands.ts:115` | toast | Saved the style "${s.name}". | — |
| `src/cinematic/commands.ts:131` | toast | Added the style "${mine.name}". | — |
| `src/cinematic/commands.ts:151` | toast | Up to ${MAX_VERSIONS} intro versions per project. Delete one first. | — |
| `src/cinematic/commands.ts:195` | toast | No shots to send: every shot's recording is offline. | — |
| `src/cinematic/commands.ts:210` | toast | Sent ${clips.length} shots to the timeline. Ctrl+Z takes them back.${extra.length ?  | — |
| `src/cinematic/narrationStore.ts:51` | toast | Captions are ready from ${name}. | — |
| `src/settings/exportPresets.ts:50` | toast | No export preset yet. Make one in Settings → Export presets. | — |
| `src/settings/exportPresets.ts:56` | toast | Nothing on the timeline to export yet. | — |
| `src/settings/exportPresets.ts:61` | toast | “${pr.name}” has no files to write for this project. | — |
| `src/settings/exportPresets.ts:109` | toast | Exported with “${pr.name}”: ${written.join(", ")}${kinds.includes("mp4") ? " (the MP4 renders in the background)" : ""}${notes.length ?  | — |
| `src/settings/exportPresets.ts:112` | toast | Couldn't export${written.length ?  | — |
| `src/settings/workspaces.ts:23` | toast | No workspace ${n} yet. Save one in Settings → Workspaces. | — |
| `src/settings/workspaces.ts:25` | toast | Workspace: ${w.name} | — |
| `src/sfxboard/actions.ts:67` | toast | This clip is protected (Cinematic or Emotional). Allow comedy sounds on it first. | — |
| `src/sfxboard/drag/dropActions.ts:69` | toast | ${what}${notes.length ?  | — |
| `src/sfxboard/drag/dropActions.ts:90` | toast | That sound isn't in your library any more. | — |
| `src/sfxboard/drag/dropActions.ts:94` | toast | File missing: relink "${s.name}" in Settings → SFX Board, then drop it again. | — |
| `src/sfxboard/drag/laneActions.ts:83` | toast | Took “${q.soundName ?? "the sound"}” off the timeline. | — |
| `src/sfxboard/drag/laneActions.ts:103` | toast | Added a copy right after it. | — |
| `src/sfxboard/drag/laneActions.ts:111` | toast | Pinned to the timeline: it stays at this time when you edit the clips under it. | — |
| `src/sfxboard/drag/laneActions.ts:114` | toast | No footage under this sound to pin it to. | — |
| `src/sfxboard/drag/laneActions.ts:115` | toast | Pinned to the footage: it moves with this moment when you edit. | — |
| `src/sfxboard/store.ts:52` | toast | ${fail}: ${(e as Error)?.message ?? e} | — |
| `src/sfxboard/swipepicks/commands.ts:110` | toast | This clip is protected (Cinematic or Emotional). Allow comedy sounds on it first. | — |
| `src/state/callout.ts:170` | toast | Accurate speech-to-text ran at ×${speed} real time on this PC, so Callout will use Fast for new recordings. Change it in Settings → Callout. | — |
| `src/state/callout.ts:247` | toast | Cut ${b - a + 1} word${b === a ? "" : "s"} to the Cut pile. | — |
| `src/state/callout.ts:248` | toast | Those words are too short to cut on a video frame. | — |
| `src/state/callout.ts:259` | toast | Put the words back. | — |
| `src/state/callout.ts:280` | toast | Tagged ${ids.size} clip${ids.size === 1 ? "" : "s"} where you said "${q}". | — |
| `src/state/callout.ts:288` | toast | Made a bin "${q}" with ${ids.length} clip${ids.length === 1 ? "" : "s"}. | — |
| `src/state/callout.ts:366` | toast | Nothing to clean up. | — |
| `src/state/callout.ts:376` | toast | Cleaned up: saved ${clock(saved)}. | — |
| `src/state/store.ts:224` | toast | Nothing to undo. | — |
| `src/state/store.ts:228` | toast | Undid: ${label} | — |
| `src/state/store.ts:232` | toast | Nothing to redo. | — |
| `src/state/store.ts:235` | toast | Redid: ${get().h!.label} | — |
| `src/state/store.ts:272` | toast | Couldn't save your preferences. | — |
| `src/state/store.ts:318` | toast | Opened ${p.name}. | — |
| `src/state/store.ts:374` | toast | Couldn't save: ${e instanceof Error ? e.message : e} | — |
| `src/state/store.ts:414` | toast | Restored your unsaved work. Save it to keep it. | — |
| `src/state/store.ts:460` | toast | Used your remembered track layout. Change it any time from the recording's Tracks button. | — |
| `src/state/store.ts:466` | toast | Using your “${d.name}” detection preset for this OBS layout. | — |
| `src/state/store.ts:469` | toast | Added without analysing (Settings → Defaults). Press Analyse on a recording when you want its clips. | — |
| `src/state/store.ts:472` | toast | Skipped ${r.skipped.length} file${r.skipped.length === 1 ? "" : "s"} that aren't recordings. | — |
| `src/state/store.ts:473` | toast | Those recordings are already in this project. | — |
| `src/state/store.ts:480` | toast | Couldn't add recordings: ${e instanceof Error ? e.message : e} | — |
| `src/state/store.ts:525` | toast | ${keys.length - n} recording${keys.length - n === 1 ? " is" : "s are"} offline: relink ${keys.length - n === 1 ? "it" : "them"} first. | — |
| `src/state/store.ts:528` | toast | Couldn't start the analysis: ${e instanceof Error ? e.message : e} | — |
| `src/state/store.ts:573` | toast | Couldn't load the analysis for ${m.name}. | — |
| `src/state/store.ts:653` | toast | ${off.map((i) => streamLabel(m, i)).join(", ")} in ${m.name} couldn't be read, so ${off.length === 1 ? "it's" : "they're"} left off the timeline. | — |
| `src/state/store.ts:694` | toast | MP4 copy ready: ${j.result} | — |
| `src/state/store.ts:696` | toast | Rendered ${j.result} | — |
| `src/state/store.ts:699` | toast | ${j.label}: ${"detail" in j.status ? j.status.detail : "failed"} | — |
| `src/state/update.ts:55` | toast | Eclipse Slash ${info.current} is the newest version. | — |
| `src/state/update.ts:76` | toast | Skipped. You can still get it from Settings → Updates. | — |
| `src/swipe/Card.tsx:73` | text | Getting this recording ready to play… | — |
| `src/swipe/Card.tsx:85` | text | AUTO | — |
| `src/swipe/Card.tsx:86` | text | KEPT | — |
| `src/swipe/Card.tsx:88` | text | LATER | — |
| `src/swipe/Card.tsx:107` | text | Protected fight | — |
| `src/swipe/SwipeReview.tsx:196` | toast | Nothing to undo in this review. | — |
| `src/swipe/SwipeReview.tsx:199` | toast | The timeline changed outside Swipe review, so use Ctrl+Z there. | — |
| `src/swipe/SwipeReview.tsx:311` | aria-label | Swipe review | — |
| `src/swipe/SwipeReview.tsx:313` | text | SWIPE REVIEW | — |
| `src/swipe/SwipeReview.tsx:320` | title | Kept | — |
| `src/swipe/SwipeReview.tsx:323` | title | Cut | — |
| `src/swipe/SwipeReview.tsx:326` | title | Starred | — |
| `src/swipe/SwipeReview.tsx:329` | title | Later | — |
| `src/swipe/SwipeReview.tsx:333` | title | Funny clips waiting for sounds (SFX Board) | — |
| `src/swipe/SwipeReview.tsx:337` | title | Runtime of the timeline vs your target | — |
| `src/swipe/SwipeReview.tsx:349` | aria-label | Which clips | — |
| `src/swipe/SwipeReview.tsx:352` | text | From Callout | — |
| `src/swipe/SwipeReview.tsx:376` | text | Esc | — |
| `src/swipe/SwipeReview.tsx:383` | text | Nothing to review here | — |
| `src/swipe/SwipeReview.tsx:442` | text | Space | — |
| `src/swipe/SwipeReview.tsx:448` | text | Shift | — |
| `src/swipe/SwipeReview.tsx:457` | text | Enter | — |
| `src/swipe/SwipeReview.tsx:497` | text | Review done | — |
| `src/tracks/importAudio.ts:43` | toast | ${files.length === 1 ? files[0]!.name :  | — |
| `src/tracks/importAudio.ts:51` | toast | Some of those were videos: add recordings with Add recordings (Ctrl+I). | — |
| `src/tracks/importAudio.ts:54` | toast | Skipped ${r.skipped.length} file${r.skipped.length === 1 ? "" : "s"} that aren't audio Eclipse Slash can read (WAV, MP3, M4A, AAC, FLAC, OGG). | — |
| `src/tracks/importAudio.ts:56` | toast | Couldn't import audio: ${e instanceof Error ? e.message : e} | — |
| `src/tracks/importAudio.ts:62` | toast | Importing music and sound effects needs the Eclipse Slash desktop app. | — |
| `src/ui/Bin.tsx:38` | text | Bin | — |
| `src/ui/Bin.tsx:40` | title | Add recordings (Ctrl+I) | — |
| `src/ui/Bin.tsx:43` | aria-label | New bin | — |
| `src/ui/Bin.tsx:43` | title | New bin (Ctrl+B) | — |
| `src/ui/Bin.tsx:52` | title | Funny clips and their sounds (SFX Board) | — |
| `src/ui/Bin.tsx:89` | text | Drop your recordings here | — |
| `src/ui/Bin.tsx:92` | text | Ctrl+I | — |
| `src/ui/Bin.tsx:111` | text | READING | — |
| `src/ui/Bin.tsx:157` | title | Find the clips in this recording (auto-analyse is off in Settings → Defaults) | — |
| `src/ui/Bin.tsx:167` | title | Teach Eclipse Slash what a fight and a quiet moment sound like in this recording | — |
| `src/ui/Bin.tsx:189` | title | Double-click to open in the Source monitor | — |
| `src/ui/Bin.tsx:205` | text | The Cut pile is empty | — |
| `src/ui/Bin.tsx:217` | aria-label | Show | — |
| `src/ui/Bin.tsx:218` | text | All | — |
| `src/ui/Bin.tsx:219` | text | AUTO only | — |
| `src/ui/Bin.tsx:220` | text | Mine only | — |
| `src/ui/Bin.tsx:239` | toast | Restored to the timeline. | — |
| `src/ui/Bin.tsx:274` | toast | Filed ${ids.length} clip${ids.length === 1 ? "" : "s"} in ${bin.name}. | — |
| `src/ui/Bin.tsx:374` | aria-label | Remove from bin | — |
| `src/ui/Bin.tsx:375` | title | Remove from this bin (the clip stays on the timeline) | — |
| `src/ui/Bin.tsx:435` | aria-label | View | — |
| `src/ui/Bin.tsx:436` | aria-label | List view | — |
| `src/ui/Bin.tsx:436` | title | List view | — |
| `src/ui/Bin.tsx:439` | aria-label | Grid view | — |
| `src/ui/Bin.tsx:439` | title | Grid view (large thumbnails) | — |
| `src/ui/Bin.tsx:449` | toast | Sent ${sendable.length} clip${sendable.length === 1 ? "" : "s"} to the end of the timeline${group ? ", in tag order" : ""}. | — |
| `src/ui/Bin.tsx:451` | title | Copies these clips to the end of the timeline, in the order shown | — |
| `src/ui/Bin.tsx:464` | text | Nothing here matches the filter. | — |
| `src/ui/Bin.tsx:489` | toast | Mark an in point before the out point first. | — |
| `src/ui/Bin.tsx:494` | toast | Subclip made${bin ?  | — |
| `src/ui/Bin.tsx:503` | text | No clips are tagged Funny yet. Tag one (key 2) and it shows up here. | — |
| `src/ui/Editor.tsx:146` | aria-label | Resize bin | — |
| `src/ui/Editor.tsx:154` | aria-label | Resize inspector | — |
| `src/ui/Editor.tsx:162` | aria-label | Resize timeline | — |
| `src/ui/Editor.tsx:218` | aria-label | Undo | — |
| `src/ui/Editor.tsx:226` | title | Redo (Ctrl+Shift+Z) | — |
| `src/ui/Editor.tsx:227` | aria-label | Redo | — |
| `src/ui/Editor.tsx:232` | aria-label | Workspace | — |
| `src/ui/Editor.tsx:247` | title | Cinematic Open: plan and build the intro (Alt+O) | — |
| `src/ui/Editor.tsx:256` | title | Swipe review (R) | — |
| `src/ui/Editor.tsx:259` | title | Auto rough cut (Ctrl+Shift+R) | — |
| `src/ui/Editor.tsx:264` | text | FIGHT REEL | — |
| `src/ui/Editor.tsx:269` | title | Background jobs | — |
| `src/ui/Editor.tsx:275` | title | Save (Ctrl+S) | — |
| `src/ui/Editor.tsx:281` | title | Export (Ctrl+E) | — |
| `src/ui/Editor.tsx:289` | title | Commands (Ctrl+P) | — |
| `src/ui/Editor.tsx:290` | aria-label | Commands | — |
| `src/ui/Editor.tsx:297` | title | Settings | — |
| `src/ui/Editor.tsx:298` | aria-label | Settings | — |
| `src/ui/Editor.tsx:305` | title | Keyboard shortcuts (?) | — |
| `src/ui/Editor.tsx:306` | aria-label | Keyboard shortcuts | — |
| `src/ui/FilterBar.tsx:12` | aria-label | Search notes and spoken words | — |
| `src/ui/FilterBar.tsx:12` | placeholder | Search notes and words… | — |
| `src/ui/FilterBar.tsx:26` | aria-label | Filter by tag | — |
| `src/ui/FilterBar.tsx:27` | text | Any tag | — |
| `src/ui/Inspector.tsx:45` | title | Deselect (Ctrl+Shift+A) | — |
| `src/ui/Inspector.tsx:49` | title | Analysis settings | — |
| `src/ui/Inspector.tsx:68` | aria-label | Inspector, Callout or SFX Board | — |
| `src/ui/Inspector.tsx:73` | aria-label | writing down words | — |
| `src/ui/Inspector.tsx:75` | title | SFX Board: sound ideas for funny clips (G) | — |
| `src/ui/Inspector.tsx:92` | text | Words | — |
| `src/ui/Inspector.tsx:101` | text | Nobody talks in this clip. | — |
| `src/ui/Inspector.tsx:124` | text | AUTO | — |
| `src/ui/Inspector.tsx:125` | text | KEPT | — |
| `src/ui/Inspector.tsx:126` | text | LATER | — |
| `src/ui/Inspector.tsx:130` | text | Length | — |
| `src/ui/Inspector.tsx:132` | text | From | — |
| `src/ui/Inspector.tsx:138` | text | Action | — |
| `src/ui/Inspector.tsx:140` | text | Intensity | — |
| `src/ui/Inspector.tsx:145` | text | Talking | — |
| `src/ui/Inspector.tsx:147` | text | Sure? | — |
| `src/ui/Inspector.tsx:152` | text | Made by | — |
| `src/ui/Inspector.tsx:153` | text | You (not from the analysis) | — |
| `src/ui/Inspector.tsx:169` | text | Nothing happens until you say so. | — |
| `src/ui/Inspector.tsx:169` | text | Suggestion: cut it. | — |
| `src/ui/Inspector.tsx:173` | text | Suggestion: keep it. | — |
| `src/ui/Inspector.tsx:176` | text | You've decided on this clip; suggestions leave it alone. | — |
| `src/ui/Inspector.tsx:178` | text | No suggestion. This one's your call. | — |
| `src/ui/Inspector.tsx:183` | text | Enter | — |
| `src/ui/Inspector.tsx:193` | text | Ctrl+L | — |
| `src/ui/Inspector.tsx:205` | text | Tags | — |
| `src/ui/Inspector.tsx:217` | title | Edit tags | — |
| `src/ui/Inspector.tsx:221` | text | Note | — |
| `src/ui/Inspector.tsx:222` | placeholder | A note for this clip (exported as a marker in Premiere)… | — |
| `src/ui/Inspector.tsx:225` | text | Add to bin: | — |
| `src/ui/Inspector.tsx:235` | text | Show details | — |
| `src/ui/Inspector.tsx:278` | text | Tags | — |
| `src/ui/Inspector.tsx:302` | text | Suggestions show up here | — |
| `src/ui/Inspector.tsx:310` | text | Suggested cuts | — |
| `src/ui/Inspector.tsx:318` | text | Tab | — |
| `src/ui/Inspector.tsx:329` | text | Runtime | — |
| `src/ui/Inspector.tsx:340` | text | On the timeline | — |
| `src/ui/Inspector.tsx:351` | text | Bulk actions | — |
| `src/ui/Inspector.tsx:369` | text | Bulk actions never touch fights, talk, reactions or clips you've decided on. | — |
| `src/ui/Inspector.tsx:371` | text | Preset | — |
| `src/ui/Inspector.tsx:372` | aria-label | Preset | — |
| `src/ui/Inspector.tsx:379` | text | Custom settings (changed in Settings). | — |
| `src/ui/Intro.tsx:24` | aria-label | Eclipse Slash | — |
| `src/ui/Jobs.tsx:28` | aria-label | Background jobs | — |
| `src/ui/Jobs.tsx:30` | text | Jobs | — |
| `src/ui/Jobs.tsx:32` | aria-label | Close jobs | — |
| `src/ui/Jobs.tsx:37` | text | Nothing running. Eclipse Slash does its heavy work here while you edit. | — |
| `src/ui/Jobs.tsx:78` | text | Finished | — |
| `src/ui/Start.tsx:33` | text | Eclipse Slash | — |
| `src/ui/Start.tsx:60` | text | You have unsaved work from last time. | — |
| `src/ui/Start.tsx:79` | text | Recent | — |
| `src/ui/Start.tsx:99` | text | MISSING | — |
| `src/ui/Start.tsx:102` | aria-label | Remove from recent | — |
| `src/ui/Toasts.tsx:24` | aria-label | Dismiss | — |
| `src/ui/UpdateCard.tsx:12` | aria-label | Update | — |
| `src/ui/UpdateCard.tsx:18` | text | New version | — |
| `src/ui/UpdateCard.tsx:32` | aria-label | Downloading the update | — |
| `src/ui/Viewer.tsx:49` | title | Preview volume | — |
| `src/ui/Viewer.tsx:57` | aria-label | Preview volume | — |
| `src/ui/Viewer.tsx:105` | text | You can keep editing: the timeline already works. | — |
| `src/ui/Viewer.tsx:112` | text | AUTO | — |
| `src/ui/Viewer.tsx:113` | text | KEPT | — |
| `src/ui/Viewer.tsx:116` | text | FIGHT REEL | — |
| `src/ui/Viewer.tsx:131` | aria-label | Timecode | — |
| `src/ui/Viewer.tsx:135` | aria-label | Previous edit | — |
| `src/ui/Viewer.tsx:135` | title | Previous edit (↑) | — |
| `src/ui/Viewer.tsx:138` | aria-label | Back one frame | — |
| `src/ui/Viewer.tsx:138` | title | Back one frame (←) | — |
| `src/ui/Viewer.tsx:141` | aria-label | Play backwards | — |
| `src/ui/Viewer.tsx:141` | title | Play backwards (J) | — |
| `src/ui/Viewer.tsx:144` | title | Play / pause (Space) | — |
| `src/ui/Viewer.tsx:147` | aria-label | Play forwards | — |
| `src/ui/Viewer.tsx:147` | title | Play forwards (L) | — |
| `src/ui/Viewer.tsx:150` | aria-label | Forward one frame | — |
| `src/ui/Viewer.tsx:150` | title | Forward one frame (→) | — |
| `src/ui/Viewer.tsx:153` | aria-label | Next edit | — |
| `src/ui/Viewer.tsx:153` | title | Next edit (↓) | — |
| `src/ui/Viewer.tsx:159` | title | Mark in (I) | — |
| `src/ui/Viewer.tsx:162` | title | Mark out (O) | — |
| `src/ui/Viewer.tsx:229` | text | Getting this recording ready to play… | — |
| `src/ui/Viewer.tsx:250` | aria-label | Back one frame | — |
| `src/ui/Viewer.tsx:256` | aria-label | Forward one frame | — |
| `src/ui/Viewer.tsx:267` | title | Insert at the playhead (,) | — |
| `src/ui/Viewer.tsx:270` | title | Overwrite at the playhead (.) | — |
| `src/ui/Viewer.tsx:273` | title | Keep this in/out range as a subclip (goes into the open bin) | — |
| `src/ui/Wordmark.tsx:6` | text | SLASH | — |
| `src/ui/callout/CalloutPanel.tsx:119` | title | Find words (Ctrl+F) | — |
| `src/ui/callout/CalloutPanel.tsx:123` | title | Swipe review the clips you're reading | — |
| `src/ui/callout/CalloutPanel.tsx:126` | title | Clean up pauses and fillers (Ctrl+Shift+C) | — |
| `src/ui/callout/CalloutPanel.tsx:175` | toast | Nothing to swipe here yet. | — |
| `src/ui/callout/CalloutPanel.tsx:441` | title | Go there | — |
| `src/ui/callout/CalloutPanel.tsx:482` | title | A fight. Protected: Clean up never touches it, and cutting words in it asks first. | — |
| `src/ui/callout/CalloutPanel.tsx:489` | title | Removed here. Click (or Alt+R) to put it back. | — |
| `src/ui/callout/CalloutPanel.tsx:516` | aria-label | Fix this word | — |
| `src/ui/callout/CleanupSheet.tsx:57` | aria-label | Clean up | — |
| `src/ui/callout/CleanupSheet.tsx:59` | text | Clean up | — |
| `src/ui/callout/CleanupSheet.tsx:61` | aria-label | Close Clean up | — |
| `src/ui/callout/CleanupSheet.tsx:68` | text | Pauses | — |
| `src/ui/callout/CleanupSheet.tsx:69` | aria-label | Pause threshold in seconds | — |
| `src/ui/callout/CleanupSheet.tsx:71` | aria-label | What to do with pauses | — |
| `src/ui/callout/CleanupSheet.tsx:81` | text | Fillers | — |
| `src/ui/callout/CleanupSheet.tsx:102` | text | Preset | — |
| `src/ui/callout/CleanupSheet.tsx:111` | text | Use a preset… | — |
| `src/ui/callout/CleanupSheet.tsx:120` | aria-label | Where | — |
| `src/ui/callout/CleanupSheet.tsx:148` | text | One undo step · AUTO-tagged · everything goes to the Cut pile | — |
| `src/ui/callout/CleanupSheet.tsx:169` | aria-label | Review each | — |
| `src/ui/callout/CleanupSheet.tsx:171` | text | Review each | — |
| `src/ui/callout/CleanupSheet.tsx:189` | text | Enter | — |
| `src/ui/callout/CleanupSheet.tsx:195` | text | Tab | — |
| `src/ui/callout/CleanupSheet.tsx:198` | text | Esc | — |
| `src/ui/callout/SearchBar.tsx:28` | placeholder | Find what you said… | — |
| `src/ui/callout/SearchBar.tsx:36` | aria-label | Find words | — |
| `src/ui/callout/SearchBar.tsx:40` | aria-label | Previous hit | — |
| `src/ui/callout/SearchBar.tsx:40` | title | Previous (Shift+Enter) | — |
| `src/ui/callout/SearchBar.tsx:43` | aria-label | Next hit | — |
| `src/ui/callout/SearchBar.tsx:43` | title | Next (Enter) | — |
| `src/ui/callout/SearchBar.tsx:47` | aria-label | Tag to use | — |
| `src/ui/callout/SearchBar.tsx:60` | aria-label | Close search | — |
| `src/ui/cinematic/CineBadge.tsx:59` | text | Cinematic Open | — |
| `src/ui/cinematic/CineSettings.tsx:14` | text | Shot finder | — |
| `src/ui/cinematic/CineSettings.tsx:22` | text | Game HUD. | — |
| `src/ui/cinematic/CineSettings.tsx:24` | text | CINEMATIC | — |
| `src/ui/cinematic/CineSettings.tsx:28` | text | Camera. | — |
| `src/ui/cinematic/CineSettings.tsx:31` | text | Look. | — |
| `src/ui/cinematic/CineSettings.tsx:36` | text | What you already have. | — |
| `src/ui/cinematic/CineSettings.tsx:43` | text | Your recordings | — |
| `src/ui/cinematic/CineSettings.tsx:45` | text | Open a project to see what the shot finder found. | — |
| `src/ui/cinematic/CineSettings.tsx:73` | text | Music folder | — |
| `src/ui/cinematic/CineSettings.tsx:75` | text | E:\VIDEO DIRECTOR\Music | — |
| `src/ui/cinematic/CinematicOpen.tsx:46` | text | Intro version | — |
| `src/ui/cinematic/CinematicOpen.tsx:47` | aria-label | Intro version | — |
| `src/ui/cinematic/CinematicOpen.tsx:48` | text | Version 1 | — |
| `src/ui/cinematic/CinematicOpen.tsx:53` | title | Build the intro (B) | — |
| `src/ui/cinematic/CinematicOpen.tsx:56` | title | New shots everywhere except locked slots (Shift+B) | — |
| `src/ui/cinematic/CinematicOpen.tsx:57` | text | Shift+B | — |
| `src/ui/cinematic/CinematicOpen.tsx:75` | text | Cinematic Open needs your clips analysed first. | — |
| `src/ui/cinematic/CinematicOpen.tsx:84` | text | Add recordings to the project first (File ▾ → Add recordings). | — |
| `src/ui/cinematic/CinematicOpen.tsx:132` | aria-label | Version name | — |
| `src/ui/cinematic/CinematicOpen.tsx:140` | title | A new, empty intro version | — |
| `src/ui/cinematic/CinematicOpen.tsx:143` | title | A copy of this version to try something else | — |
| `src/ui/cinematic/ExportCinematic.tsx:63` | text | Cinematic Open | — |
| `src/ui/cinematic/IntroExport.tsx:98` | toast | Exported ${path.split(/[\\/]/).pop()}: a separate "Cinematic Open – ${v.name}" sequence.${notes.length ?  | — |
| `src/ui/cinematic/IntroExport.tsx:100` | toast | Couldn't export: ${e instanceof Error ? e.message : e} | — |
| `src/ui/cinematic/IntroExport.tsx:111` | toast | Saved ${path.split(/[\\/]/).pop()} and ${csv.split(/[\\/]/).pop()} | — |
| `src/ui/cinematic/IntroExport.tsx:113` | toast | Couldn't save: ${e instanceof Error ? e.message : e} | — |
| `src/ui/cinematic/IntroExport.tsx:136` | toast | Rendering the intro preview in the background (1080p). | — |
| `src/ui/cinematic/IntroExport.tsx:138` | toast | Couldn't render: ${e instanceof Error ? e.message : e} | — |
| `src/ui/cinematic/IntroPreview.tsx:264` | text | Build the intro to watch it here. | — |
| `src/ui/cinematic/IntroPreview.tsx:265` | text | Empty slot | — |
| `src/ui/cinematic/IntroPreview.tsx:282` | text | Space | — |
| `src/ui/cinematic/IntroPreview.tsx:287` | aria-label | Intro position | — |
| `src/ui/cinematic/IntroSoundCards.tsx:40` | title | Play the intro here with this sound | — |
| `src/ui/cinematic/IntroSoundCards.tsx:86` | text | Level | — |
| `src/ui/cinematic/IntroSoundCards.tsx:87` | aria-label | Quieter | — |
| `src/ui/cinematic/IntroSoundCards.tsx:89` | aria-label | Louder | — |
| `src/ui/cinematic/IntroSoundCards.tsx:90` | text | Nudge | — |
| `src/ui/cinematic/IntroSoundCards.tsx:91` | aria-label | One frame earlier | — |
| `src/ui/cinematic/IntroSoundCards.tsx:92` | aria-label | One frame later | — |
| `src/ui/cinematic/IntroSoundCards.tsx:111` | text | No sound in your library fits this one. | — |
| `src/ui/cinematic/IntroSoundCards.tsx:129` | text | Sound | — |
| `src/ui/cinematic/IntroSoundCards.tsx:149` | text | Sound | — |
| `src/ui/cinematic/IntroSoundCards.tsx:162` | aria-label | Sound ideas | — |
| `src/ui/cinematic/IntroStrip.tsx:49` | aria-label | Intro strip | — |
| `src/ui/cinematic/IntroStrip.tsx:53` | aria-label | Zoom out | — |
| `src/ui/cinematic/IntroStrip.tsx:54` | aria-label | Zoom in | — |
| `src/ui/cinematic/IntroStrip.tsx:117` | text | HUD | — |
| `src/ui/cinematic/MusicFolder.tsx:34` | text | The music folder needs the desktop app. | — |
| `src/ui/cinematic/MusicFolder.tsx:58` | text | Licence note | — |
| `src/ui/cinematic/MusicFolder.tsx:62` | placeholder | Where these songs are from and what you may do with them | — |
| `src/ui/cinematic/MusicFolder.tsx:69` | text | No WAV, MP3, M4A, AAC, FLAC or OGG files directly in this folder. | — |
| `src/ui/cinematic/MusicPanel.tsx:171` | text | Music needs the desktop app. | — |
| `src/ui/cinematic/MusicPanel.tsx:186` | aria-label | Music. Press T eight times in time to tap the tempo. | — |
| `src/ui/cinematic/MusicPanel.tsx:201` | aria-label | Remove the music | — |
| `src/ui/cinematic/MusicPanel.tsx:205` | text | Reading the music… | — |
| `src/ui/cinematic/MusicPanel.tsx:222` | aria-label | Music waveform with beats, bars, phrases and the drop | — |
| `src/ui/cinematic/MusicPanel.tsx:229` | title | Tap T (or this button) eight times in time with the music | — |
| `src/ui/cinematic/MusicPanel.tsx:257` | text | Hard cut to black | — |
| `src/ui/cinematic/MusicPanel.tsx:258` | text | Fade over the last bar | — |
| `src/ui/cinematic/Narration.tsx:114` | text | Waiting for the voiceover's words… | — |
| `src/ui/cinematic/Narration.tsx:115` | text | No commentary words yet: transcribe a recording in Callout to pick lines from it. | — |
| `src/ui/cinematic/Narration.tsx:118` | aria-label | Search your commentary | — |
| `src/ui/cinematic/Narration.tsx:118` | placeholder | Search what you said | — |
| `src/ui/cinematic/Narration.tsx:136` | text | Nothing matches. | — |
| `src/ui/cinematic/Narration.tsx:143` | aria-label | Start half a second earlier | — |
| `src/ui/cinematic/Narration.tsx:146` | aria-label | Start half a second later | — |
| `src/ui/cinematic/Narration.tsx:157` | aria-label | Caption look | — |
| `src/ui/cinematic/Narration.tsx:165` | text | Position | — |
| `src/ui/cinematic/Narration.tsx:169` | text | Size | — |
| `src/ui/cinematic/Narration.tsx:175` | title | Show it in the preview | — |
| `src/ui/cinematic/Setup.tsx:43` | text | Name for your style | — |
| `src/ui/cinematic/Setup.tsx:56` | aria-label | Remove style | — |
| `src/ui/cinematic/Setup.tsx:110` | text | Style | — |
| `src/ui/cinematic/Setup.tsx:111` | aria-label | Intro style | — |
| `src/ui/cinematic/Setup.tsx:121` | text | Length | — |
| `src/ui/cinematic/Setup.tsx:122` | aria-label | Intro length | — |
| `src/ui/cinematic/Setup.tsx:129` | text | Music | — |
| `src/ui/cinematic/Setup.tsx:133` | text | Story text | — |
| `src/ui/cinematic/Setup.tsx:139` | text | Narration | — |
| `src/ui/cinematic/Setup.tsx:145` | text | Extras | — |
| `src/ui/cinematic/Setup.tsx:154` | text | Source | — |
| `src/ui/cinematic/ShotList.tsx:28` | toast | Saved ${out.split(/[\\/]/).pop()} | — |
| `src/ui/cinematic/ShotList.tsx:29` | toast | Couldn't save: ${e instanceof Error ? e.message : e} | — |
| `src/ui/cinematic/ShotList.tsx:33` | aria-label | Shot list | — |
| `src/ui/cinematic/ShotList.tsx:37` | toast | Copied the shot list. | — |
| `src/ui/cinematic/ShotList.tsx:37` | toast | Couldn't copy. | — |
| `src/ui/cinematic/ShotList.tsx:43` | aria-label | Close the shot list | — |
| `src/ui/cinematic/ShotList.tsx:60` | text | Replay Mode tips | — |
| `src/ui/cinematic/SlotInspector.tsx:39` | text | Build the intro, then pick a slot to see why it was chosen and swap it. | — |
| `src/ui/cinematic/SlotInspector.tsx:40` | text | Pick a slot in the strip (← / → move between them). | — |
| `src/ui/cinematic/SlotInspector.tsx:57` | text | Nothing suitable is left for this slot. Film more with the Shot list. | — |
| `src/ui/cinematic/SlotInspector.tsx:59` | text | Doesn't fit the new grid. Trim or unlock. | — |
| `src/ui/cinematic/SlotInspector.tsx:61` | text | Source | — |
| `src/ui/cinematic/SlotInspector.tsx:63` | text | In / out | — |
| `src/ui/cinematic/SlotInspector.tsx:65` | text | In the intro | — |
| `src/ui/cinematic/SlotInspector.tsx:67` | text | Speed | — |
| `src/ui/cinematic/SlotInspector.tsx:69` | text | Camera | — |
| `src/ui/cinematic/SlotInspector.tsx:71` | text | Into it | — |
| `src/ui/cinematic/SlotInspector.tsx:73` | text | Grade | — |
| `src/ui/cinematic/SlotInspector.tsx:75` | text | Sound | — |
| `src/ui/cinematic/SlotInspector.tsx:81` | text | Feel | — |
| `src/ui/cinematic/SlotInspector.tsx:82` | aria-label | Camera feel | — |
| `src/ui/cinematic/SlotInspector.tsx:99` | title | A small model on this PC finds the character in this shot, and the title goes between the background and them. It renders when you export; the preview shows the title on top. If the cut-out looks wrong, untick it. | — |
| `src/ui/cinematic/SlotInspector.tsx:100` | text | Experimental | — |
| `src/ui/cinematic/SlotInspector.tsx:100` | text | Text behind the character | — |
| `src/ui/cinematic/SlotInspector.tsx:110` | placeholder | e.g. BOOM CLUTCH | — |
| `src/ui/cinematic/SlotInspector.tsx:125` | text | Alternatives | — |
| `src/ui/cinematic/SlotInspector.tsx:136` | text | HUD | — |
| `src/ui/cinematic/SlotInspector.tsx:142` | text | No other shot fits this slot. | — |
| `src/ui/cinematic/StoryText.tsx:67` | placeholder | LGH STUDIOS | — |
| `src/ui/cinematic/StoryText.tsx:73` | placeholder | e.g. ONE WEEK LATER | — |
| `src/ui/cinematic/StoryText.tsx:79` | placeholder | Type the place name | — |
| `src/ui/cinematic/StoryText.tsx:86` | aria-label | Place card look | — |
| `src/ui/cinematic/StoryText.tsx:107` | aria-label | Title look | — |
| `src/ui/commands.ts:89` | toast | Nothing between the in and out marks. | — |
| `src/ui/commands.ts:102` | toast | Removed the marked range (${n} clip${n === 1 ? "" : "s"}) to the Cut pile. | — |
| `src/ui/commands.ts:113` | toast | ${ripple ? "Removed" : "Lifted"} ${ids.length - blocked.length} clip${ids.length - blocked.length === 1 ? "" : "s"} to the Cut pile. | — |
| `src/ui/commands.ts:249` | toast | Open a recording in the Source monitor and mark an in and out point first. | — |
| `src/ui/commands.ts:338` | toast | There's no clip under the playhead to mark. | — |
| `src/ui/commands.ts:389` | toast | Select one clip to move it. | — |
| `src/ui/commands.ts:395` | toast | Select one clip to nudge it. | — |
| `src/ui/commands.ts:397` | toast | There's no gap to the left to nudge into. | — |
| `src/ui/commands.ts:408` | toast | SFX Board needs the desktop app. | — |
| `src/ui/commands.ts:414` | toast | Select a sound on the SFX lane first. | — |
| `src/ui/commands.ts:434` | toast | Snapping ${!s.prefs.snapping ? "on" : "off"}. | — |
| `src/ui/commands.ts:440` | toast | Saved. | — |
| `src/ui/commands.ts:442` | toast | Saved. | — |
| `src/ui/commands.ts:472` | toast | Add a recording first: there's nothing to review yet. | — |
| `src/ui/commands.ts:532` | toast | Added a Music track. Right-click its name for templates, colour and more; drop audio files on it. | — |
| `src/ui/commands.ts:549` | toast | Nothing for Auto rough cut to decide: every clip already has your decision. | — |
| `src/ui/commands.ts:561` | toast | No removed words to put back. | — |
| `src/ui/commands.ts:569` | toast | Auto rough cut done. ${cut} clip${cut === 1 ? "" : "s"} went to the Cut pile; fights are all still here. | — |
| `src/ui/commands.ts:577` | toast | ${ops.BULK[k].name}: done. | — |
| `src/ui/dialogs/Dialogs.tsx:31` | title | Auto rough cut | — |
| `src/ui/dialogs/Dialogs.tsx:103` | title | Restore your work? | — |
| `src/ui/dialogs/Dialogs.tsx:172` | title | Cut a fight? | — |
| `src/ui/dialogs/Dialogs.tsx:211` | title | Keyboard shortcuts | — |
| `src/ui/dialogs/Dialogs.tsx:260` | title | Command | — |
| `src/ui/dialogs/Dialogs.tsx:263` | placeholder | Type a command… | — |
| `src/ui/dialogs/Dialogs.tsx:280` | aria-label | Command | — |
| `src/ui/dialogs/Dialogs.tsx:324` | title | Calibrate | — |
| `src/ui/dialogs/Dialogs.tsx:338` | toast | Calibrated: ${r.message} | — |
| `src/ui/dialogs/Dialogs.tsx:348` | text | A real fight | — |
| `src/ui/dialogs/Dialogs.tsx:354` | text | Quiet play | — |
| `src/ui/dialogs/Dialogs.tsx:359` | text | This recording needs at least one fight and one quiet stretch to calibrate. | — |
| `src/ui/dialogs/Dialogs.tsx:361` | text | This recording has no Game track, so there's nothing to calibrate. | — |
| `src/ui/dialogs/Dialogs.tsx:382` | toast | Found it: ${v.name} | — |
| `src/ui/dialogs/Dialogs.tsx:397` | toast | Couldn't find that recording in the folder (it checks the content, not just the name). | — |
| `src/ui/dialogs/Dialogs.tsx:401` | title | Recording is offline | — |
| `src/ui/dialogs/Dialogs.tsx:442` | title | Backups | — |
| `src/ui/dialogs/Dialogs.tsx:444` | text | No backups yet. | — |
| `src/ui/dialogs/Dialogs.tsx:444` | text | Reading… | — |
| `src/ui/dialogs/Dialogs.tsx:494` | aria-label | Name | — |
| `src/ui/dialogs/Dialogs.tsx:510` | title | New project from template | — |
| `src/ui/dialogs/Dialogs.tsx:525` | aria-label | Track template | — |
| `src/ui/dialogs/Dialogs.tsx:536` | text | No template | — |
| `src/ui/dialogs/Export.tsx:102` | toast | Making MP4 copies next to your MKV files. They never replace anything. | — |
| `src/ui/dialogs/Export.tsx:121` | toast | Rendering in the background. You can keep editing. | — |
| `src/ui/dialogs/Export.tsx:127` | toast | Exported ${path.split(/[\\/]/).pop()} and ${md.split(/[\\/]/).pop()} | — |
| `src/ui/dialogs/Export.tsx:153` | toast | Exported ${path.split(/[\\/]/).pop()}${introPath ?  | — |
| `src/ui/dialogs/Export.tsx:158` | toast | Couldn't export: ${e instanceof Error ? e.message : e} | — |
| `src/ui/dialogs/Export.tsx:168` | title | Export | — |
| `src/ui/dialogs/Export.tsx:187` | text | The timeline is empty, so there's nothing to export yet. | — |
| `src/ui/dialogs/Export.tsx:202` | aria-label | Export type | — |
| `src/ui/dialogs/Export.tsx:212` | text | Premiere and MKV don't always get along. | — |
| `src/ui/dialogs/Export.tsx:273` | text | Size | — |
| `src/ui/dialogs/Export.tsx:289` | text | Parameters | — |
| `src/ui/dialogs/Export.tsx:297` | text | Presets | — |
| `src/ui/dialogs/Export.tsx:300` | aria-label | Export preset | — |
| `src/ui/dialogs/Export.tsx:313` | text | None yet. | — |
| `src/ui/dialogs/Export.tsx:329` | toast | Saved export preset “${pr.name}”. Change its file name and folder in Settings → Export presets. | — |
| `src/ui/dialogs/Export.tsx:332` | aria-label | Preset name | — |
| `src/ui/dialogs/Modal.tsx:41` | aria-label | Close | — |
| `src/ui/dialogs/Settings.tsx:69` | text | Speech model missing, reinstall Eclipse Slash. | — |
| `src/ui/dialogs/Settings.tsx:73` | text | Write down the words of every recording automatically | — |
| `src/ui/dialogs/Settings.tsx:76` | text | Speech model | — |
| `src/ui/dialogs/Settings.tsx:77` | aria-label | Speech model | — |
| `src/ui/dialogs/Settings.tsx:110` | text | Pause while I'm playing video | — |
| `src/ui/dialogs/Settings.tsx:121` | text | Show captions on Swipe review cards | — |
| `src/ui/dialogs/Settings.tsx:129` | text | Put the speaker (YOU, PARTY) before each subtitle line | — |
| `src/ui/dialogs/Settings.tsx:131` | text | About | — |
| `src/ui/dialogs/Settings.tsx:148` | title | Settings | — |
| `src/ui/dialogs/Settings.tsx:154` | placeholder | Search settings | — |
| `src/ui/dialogs/Settings.tsx:161` | aria-label | Search settings | — |
| `src/ui/dialogs/Settings.tsx:279` | aria-label | Preset | — |
| `src/ui/dialogs/Settings.tsx:291` | text | Custom | — |
| `src/ui/dialogs/Settings.tsx:294` | text | Fight sensitivity | — |
| `src/ui/dialogs/Settings.tsx:299` | text | Low (only loud fights) | — |
| `src/ui/dialogs/Settings.tsx:300` | text | Medium | — |
| `src/ui/dialogs/Settings.tsx:301` | text | High (catches small fights) | — |
| `src/ui/dialogs/Settings.tsx:323` | text | Use the picture too (menus and still screens count as downtime) | — |
| `src/ui/dialogs/Settings.tsx:327` | text | Ignore game sound leaking into the mic | — |
| `src/ui/dialogs/Settings.tsx:330` | text | Auto rough cut: quiet play | — |
| `src/ui/dialogs/Settings.tsx:332` | text | Keep it | — |
| `src/ui/dialogs/Settings.tsx:333` | text | Leave it for me | — |
| `src/ui/dialogs/Settings.tsx:337` | text | Auto rough cut: unsure clips | — |
| `src/ui/dialogs/Settings.tsx:339` | text | Keep them | — |
| `src/ui/dialogs/Settings.tsx:340` | text | Leave them for me | — |
| `src/ui/dialogs/Settings.tsx:349` | text | With these settings | — |
| `src/ui/dialogs/Settings.tsx:367` | toast | Settings applied. Undo puts the old labels back. | — |
| `src/ui/dialogs/Settings.tsx:416` | aria-label | Find a shortcut | — |
| `src/ui/dialogs/Settings.tsx:416` | placeholder | Find a shortcut | — |
| `src/ui/dialogs/Settings.tsx:427` | toast | Shortcuts saved. | — |
| `src/ui/dialogs/Settings.tsx:428` | toast | Couldn't save them: ${e instanceof Error ? e.message : e} | — |
| `src/ui/dialogs/Settings.tsx:444` | toast | Shortcuts imported. | — |
| `src/ui/dialogs/Settings.tsx:446` | toast | That file isn't an Eclipse Slash shortcuts file. | — |
| `src/ui/dialogs/Settings.tsx:460` | text | Click a shortcut, then press the new keys. Esc cancels. | — |
| `src/ui/dialogs/Settings.tsx:461` | text | No shortcuts match. | — |
| `src/ui/dialogs/Settings.tsx:514` | text | LGH Studios · rough-cut editor for OBS sessions | — |
| `src/ui/dialogs/Settings.tsx:518` | text | The browser edition is always the newest version: there's nothing to update. | — |
| `src/ui/dialogs/Settings.tsx:532` | text | Check for updates when Eclipse Slash starts | — |
| `src/ui/dialogs/Settings.tsx:552` | text | This version | — |
| `src/ui/dialogs/Settings.tsx:558` | text | Last checked | — |
| `src/ui/dialogs/Settings.tsx:591` | text | Show details | — |
| `src/ui/dialogs/Settings.tsx:619` | toast | New cache folder: ${r.dir} (${gb(r.free)} free). It's used after a restart. | — |
| `src/ui/dialogs/Settings.tsx:639` | title | Pick a folder on a drive with more room; Eclipse Slash makes its own folder inside it | — |
| `src/ui/dialogs/Settings.tsx:664` | title | Saves your project, then restarts Eclipse Slash | — |
| `src/ui/dialogs/Settings.tsx:695` | text | Cache size | — |
| `src/ui/dialogs/Settings.tsx:697` | text | Recordings cached | — |
| `src/ui/dialogs/Settings.tsx:703` | text | Folder | — |
| `src/ui/dialogs/Settings.tsx:711` | text | Reading… | — |
| `src/ui/dialogs/Settings.tsx:714` | text | Cache limit (oldest unused recordings are cleared first) | — |
| `src/ui/dialogs/Settings.tsx:722` | aria-label | Cache limit | — |
| `src/ui/dialogs/Settings.tsx:726` | text | Proxies pause by themselves when the drive has less than 5 GB free. | — |
| `src/ui/dialogs/Settings.tsx:743` | toast | Cleared ${gb(n)}. | — |
| `src/ui/dialogs/Settings.tsx:754` | text | Show details | — |
| `src/ui/dialogs/Tracks.tsx:50` | aria-label | Waveform of this track | — |
| `src/ui/dialogs/Tracks.tsx:108` | text | Partial | — |
| `src/ui/dialogs/Tracks.tsx:145` | title | Audio tracks | — |
| `src/ui/dialogs/Tracks.tsx:153` | aria-label | Layout name | — |
| `src/ui/dialogs/Tracks.tsx:174` | text | Track | — |
| `src/ui/dialogs/Tracks.tsx:175` | text | Sound | — |
| `src/ui/dialogs/Tracks.tsx:176` | text | Use as | — |
| `src/ui/dialogs/Tracks.tsx:177` | text | Include | — |
| `src/ui/dialogs/Tracks.tsx:178` | text | Timeline track | — |
| `src/ui/dialogs/Tracks.tsx:179` | text | Listen | — |
| `src/ui/dialogs/Tracks.tsx:234` | text | Automatic | — |
| `src/ui/septracks/SeparateTracks.tsx:67` | text | Separate tracks | — |
| `src/ui/septracks/SeparateTracks.tsx:68` | aria-label | Audio for Premiere | — |
| `src/ui/septracks/SeparateTracks.tsx:72` | text | Separate WAV per track | — |
| `src/ui/septracks/SeparateTracks.tsx:74` | text | Needs the desktop app. | — |
| `src/ui/septracks/SeparateTracks.tsx:91` | text | Link to the original recording | — |
| `src/ui/septracks/SeparateTracks.tsx:107` | text | Picture | — |
| `src/ui/settings/Customise.tsx:45` | toast | ${title}: back to the defaults. | — |
| `src/ui/settings/Customise.tsx:109` | aria-label | Name | — |
| `src/ui/settings/Customise.tsx:123` | toast | ${done} ${path.split(/[\\/]/).pop()} | — |
| `src/ui/settings/Customise.tsx:124` | toast | Couldn't save it: ${e instanceof Error ? e.message : e} | — |
| `src/ui/settings/Customise.tsx:136` | title | Workspaces | — |
| `src/ui/settings/Customise.tsx:152` | aria-label | Workspace name | — |
| `src/ui/settings/Customise.tsx:165` | title | Save the layout on screen into this workspace | — |
| `src/ui/settings/Customise.tsx:165` | toast | ${w.name} now matches the screen. | — |
| `src/ui/settings/Customise.tsx:188` | toast | Saved workspace “${saveWorkspace(n).name}”. | — |
| `src/ui/settings/Customise.tsx:189` | text | Open a project to use or save a workspace. | — |
| `src/ui/settings/Customise.tsx:207` | title | Look and sound | — |
| `src/ui/settings/Customise.tsx:214` | text | Interface size | — |
| `src/ui/settings/Customise.tsx:215` | aria-label | Interface size | — |
| `src/ui/settings/Customise.tsx:219` | text | Callout's words | — |
| `src/ui/settings/Customise.tsx:220` | aria-label | Transcript text size | — |
| `src/ui/settings/Customise.tsx:225` | text | Pictures in timeline clips | — |
| `src/ui/settings/Customise.tsx:229` | text | Label text in timeline clips | — |
| `src/ui/settings/Customise.tsx:233` | text | Reduce motion (no slides or shakes; quick fades instead) | — |
| `src/ui/settings/Customise.tsx:237` | text | Play the intro on start | — |
| `src/ui/settings/Customise.tsx:241` | text | Interface sounds (swipes, razor) | — |
| `src/ui/settings/Customise.tsx:244` | text | Sound volume | — |
| `src/ui/settings/Customise.tsx:245` | aria-label | Sound volume | — |
| `src/ui/settings/Customise.tsx:250` | text | Show the hints in Swipe review | — |
| `src/ui/settings/Customise.tsx:254` | text | Accent colour | — |
| `src/ui/settings/Customise.tsx:255` | aria-label | Accent colour | — |
| `src/ui/settings/Customise.tsx:269` | title | Pick any colour | — |
| `src/ui/settings/Customise.tsx:270` | aria-label | Pick any accent colour | — |
| `src/ui/settings/Customise.tsx:280` | text | Selected | — |
| `src/ui/settings/Customise.tsx:325` | title | The key that tags the selected clips with this tag | — |
| `src/ui/settings/Customise.tsx:378` | toast | New projects will start with these tags. | — |
| `src/ui/settings/Customise.tsx:408` | title | Tags | — |
| `src/ui/settings/Customise.tsx:409` | text | Open a project to edit its tags. | — |
| `src/ui/settings/Customise.tsx:413` | title | Labels | — |
| `src/ui/settings/Customise.tsx:447` | title | Detection presets | — |
| `src/ui/settings/Customise.tsx:452` | text | No presets yet. | — |
| `src/ui/settings/Customise.tsx:455` | aria-label | Preset name | — |
| `src/ui/settings/Customise.tsx:462` | toast | Using “${d.name}”. Clips you've decided on keep their labels; Undo puts the old ones back. | — |
| `src/ui/settings/Customise.tsx:477` | text | Open a project to save its settings as a preset. | — |
| `src/ui/settings/Customise.tsx:477` | toast | Saved preset “${add(n, cur).name}”. | — |
| `src/ui/settings/Customise.tsx:487` | toast | Imported preset “${add(d.name, d.s).name}”. | — |
| `src/ui/settings/Customise.tsx:489` | toast | That file isn't an Eclipse Slash detection preset. | — |
| `src/ui/settings/Customise.tsx:494` | text | Switch on by itself for an OBS layout | — |
| `src/ui/settings/Customise.tsx:512` | text | No preset | — |
| `src/ui/settings/Customise.tsx:536` | title | Clean up presets and your words | — |
| `src/ui/settings/Customise.tsx:544` | toast | Clean up will start from “${pr.name}”. | — |
| `src/ui/settings/Customise.tsx:558` | toast | Saved. Pick it in the Clean up sheet. | — |
| `src/ui/settings/Customise.tsx:562` | text | Your filler words | — |
| `src/ui/settings/Customise.tsx:583` | aria-label | Add a filler word | — |
| `src/ui/settings/Customise.tsx:583` | placeholder | Add a word | — |
| `src/ui/settings/Customise.tsx:601` | title | Swipe review | — |
| `src/ui/settings/Customise.tsx:617` | text | Keep | — |
| `src/ui/settings/Customise.tsx:618` | text | Cut | — |
| `src/ui/settings/Customise.tsx:620` | text | Later | — |
| `src/ui/settings/Customise.tsx:642` | text | Card size | — |
| `src/ui/settings/Customise.tsx:644` | text | Small | — |
| `src/ui/settings/Customise.tsx:645` | text | Medium | — |
| `src/ui/settings/Customise.tsx:646` | text | Large | — |
| `src/ui/settings/Customise.tsx:651` | text | Playback speed to start at | — |
| `src/ui/settings/Customise.tsx:662` | text | Deck to open with | — |
| `src/ui/settings/Customise.tsx:673` | text | Order | — |
| `src/ui/settings/Customise.tsx:675` | text | Timeline order | — |
| `src/ui/settings/Customise.tsx:676` | text | Longest first | — |
| `src/ui/settings/Customise.tsx:677` | text | Shortest first | — |
| `src/ui/settings/Customise.tsx:683` | text | Show the words said on each card (Callout) | — |
| `src/ui/settings/Customise.tsx:702` | title | Tracks | — |
| `src/ui/settings/Customise.tsx:704` | text | Every new project starts with | — |
| `src/ui/settings/Customise.tsx:706` | text | No extra tracks | — |
| `src/ui/settings/Customise.tsx:717` | text | Sync lock on for new music, SFX and voiceover tracks | — |
| `src/ui/settings/Customise.tsx:719` | text | Colour of new recording tracks | — |
| `src/ui/settings/Customise.tsx:727` | text | Tracks already on a timeline keep their colours. | — |
| `src/ui/settings/Customise.tsx:730` | text | Track templates | — |
| `src/ui/settings/Customise.tsx:733` | text | No templates yet. | — |
| `src/ui/settings/Customise.tsx:748` | toast | Added the tracks from “${t.name}” (any already here were left alone). | — |
| `src/ui/settings/Customise.tsx:762` | toast | Template saved. | — |
| `src/ui/settings/Customise.tsx:764` | text | Add a music, SFX or voiceover track to this project to save it as a template. | — |
| `src/ui/settings/Customise.tsx:767` | text | Open a project to save its tracks as a template. | — |
| `src/ui/settings/Customise.tsx:786` | toast | Layout forgotten. The next recording with these tracks will be guessed afresh. | — |
| `src/ui/settings/Customise.tsx:790` | text | OBS layouts | — |
| `src/ui/settings/Customise.tsx:806` | text | Name | — |
| `src/ui/settings/Customise.tsx:807` | aria-label | Layout name | — |
| `src/ui/settings/Customise.tsx:814` | text | OBS track | — |
| `src/ui/settings/Customise.tsx:815` | text | What it is | — |
| `src/ui/settings/Customise.tsx:816` | text | Comes in | — |
| `src/ui/settings/Customise.tsx:817` | text | Timeline name | — |
| `src/ui/settings/Customise.tsx:869` | text | Remembered by an older version (roles only): | — |
| `src/ui/settings/Customise.tsx:893` | text | Ctrl+Shift+E | — |
| `src/ui/settings/Customise.tsx:897` | text | Name | — |
| `src/ui/settings/Customise.tsx:898` | aria-label | Preset name | — |
| `src/ui/settings/Customise.tsx:902` | text | File name | — |
| `src/ui/settings/Customise.tsx:903` | aria-label | File name pattern | — |
| `src/ui/settings/Customise.tsx:910` | text | Folder | — |
| `src/ui/settings/Customise.tsx:934` | text | Stereo tracks as | — |
| `src/ui/settings/Customise.tsx:936` | text | Stereo clips | — |
| `src/ui/settings/Customise.tsx:937` | text | Two mono clips | — |
| `src/ui/settings/Customise.tsx:943` | text | Skip empty tracks | — |
| `src/ui/settings/Customise.tsx:946` | text | Leave out tracks named | — |
| `src/ui/settings/Customise.tsx:947` | aria-label | Tracks to leave out | — |
| `src/ui/settings/Customise.tsx:947` | placeholder | e.g. Party, Mix | — |
| `src/ui/settings/Customise.tsx:951` | text | Quick render quality | — |
| `src/ui/settings/Customise.tsx:980` | title | Export presets | — |
| `src/ui/settings/Customise.tsx:1012` | title | Defaults | — |
| `src/ui/settings/Customise.tsx:1014` | text | Autosave after the last change | — |
| `src/ui/settings/Customise.tsx:1025` | text | Backups kept per project | — |
| `src/ui/settings/Customise.tsx:1026` | aria-label | Backups kept per project | — |
| `src/ui/settings/Customise.tsx:1030` | text | Target length for new projects | — |
| `src/ui/settings/Customise.tsx:1031` | aria-label | Target length for new projects | — |
| `src/ui/settings/Customise.tsx:1036` | text | Write down the words of every recording automatically (Callout) | — |
| `src/ui/settings/Customise.tsx:1040` | text | Analyse recordings as soon as they're added | — |
| `src/ui/settings/Customise.tsx:1060` | title | Backup & move | — |
| `src/ui/settings/Customise.tsx:1106` | toast | Brought in ${pick.length} section${pick.length === 1 ? "" : "s"}. | — |
| `src/ui/sfxboard/ExportSfx.tsx:49` | text | SFX Board | — |
| `src/ui/sfxboard/LibrarySettings.tsx:54` | text | Include subfolders | — |
| `src/ui/sfxboard/LibrarySettings.tsx:58` | placeholder | Licence (e.g. Purchased pack, CC0) | — |
| `src/ui/sfxboard/LibrarySettings.tsx:59` | aria-label | Licence for this folder | — |
| `src/ui/sfxboard/LibrarySettings.tsx:178` | text | How SFX Board suggests | — |
| `src/ui/sfxboard/LibrarySettings.tsx:180` | text | Don't repeat a sound within | — |
| `src/ui/sfxboard/LibrarySettings.tsx:181` | aria-label | Repeat window in minutes | — |
| `src/ui/sfxboard/LibrarySettings.tsx:185` | text | Use one sound at most | — |
| `src/ui/sfxboard/LibrarySettings.tsx:186` | aria-label | Most uses of one sound | — |
| `src/ui/sfxboard/LibrarySettings.tsx:190` | text | Ask before two comedy sounds within | — |
| `src/ui/sfxboard/LibrarySettings.tsx:191` | aria-label | Density window in seconds | — |
| `src/ui/sfxboard/LibrarySettings.tsx:196` | text | Hear approved sounds while the timeline plays | — |
| `src/ui/sfxboard/LibrarySettings.tsx:198` | text | Drag Anywhere | — |
| `src/ui/sfxboard/LibrarySettings.tsx:216` | text | In Swipe review, pick sounds | — |
| `src/ui/sfxboard/LibrarySettings.tsx:217` | aria-label | When to pick sounds in Swipe review | — |
| `src/ui/sfxboard/LibrarySettings.tsx:231` | text | Words that hint at a funny moment (from Callout) | — |
| `src/ui/sfxboard/LibrarySettings.tsx:237` | aria-label | Trigger words | — |
| `src/ui/sfxboard/LibrarySettings.tsx:273` | text | SFX Board needs the desktop app | — |
| `src/ui/sfxboard/LibrarySettings.tsx:274` | text | It reads sounds from folders on your PC, which this edition can't open. | — |
| `src/ui/sfxboard/LibrarySettings.tsx:288` | text | Sound folders | — |
| `src/ui/sfxboard/LibrarySettings.tsx:299` | text | Point SFX Board at your sound folders. | — |
| `src/ui/sfxboard/LibrarySettings.tsx:335` | aria-label | Search sounds | — |
| `src/ui/sfxboard/LibrarySettings.tsx:335` | placeholder | Search sounds | — |
| `src/ui/sfxboard/LibrarySettings.tsx:336` | aria-label | Show category | — |
| `src/ui/sfxboard/LibrarySettings.tsx:337` | text | All categories | — |
| `src/ui/sfxboard/LibrarySettings.tsx:355` | text | Sound | — |
| `src/ui/sfxboard/LibrarySettings.tsx:356` | text | Category | — |
| `src/ui/sfxboard/LibrarySettings.tsx:357` | text | Tags | — |
| `src/ui/sfxboard/LibrarySettings.tsx:358` | text | Length | — |
| `src/ui/sfxboard/LibrarySettings.tsx:359` | text | Loudness | — |
| `src/ui/sfxboard/LibrarySettings.tsx:360` | text | Fav | — |
| `src/ui/sfxboard/LibrarySettings.tsx:361` | text | Never suggest | — |
| `src/ui/sfxboard/LibrarySettings.tsx:371` | text | ROWS ? | — |
| `src/ui/sfxboard/SfxPanel.tsx:95` | aria-label | Why not? | — |
| `src/ui/sfxboard/SfxPanel.tsx:107` | title | Preview in the clip (P) | — |
| `src/ui/sfxboard/SfxPanel.tsx:110` | title | Sound alone (Alt+P) | — |
| `src/ui/sfxboard/SfxPanel.tsx:114` | title | Reject (Shift+Backspace) | — |
| `src/ui/sfxboard/SfxPanel.tsx:117` | title | Approve (Enter) | — |
| `src/ui/sfxboard/SfxPanel.tsx:136` | text | Missing from your library | — |
| `src/ui/sfxboard/SfxPanel.tsx:140` | aria-label | Earlier | — |
| `src/ui/sfxboard/SfxPanel.tsx:140` | title | Earlier by a frame (,) | — |
| `src/ui/sfxboard/SfxPanel.tsx:143` | aria-label | Later | — |
| `src/ui/sfxboard/SfxPanel.tsx:143` | title | Later by a frame (.) | — |
| `src/ui/sfxboard/SfxPanel.tsx:154` | title | Preview in the clip (P) | — |
| `src/ui/sfxboard/SfxPanel.tsx:158` | title | Take back | — |
| `src/ui/sfxboard/SfxPanel.tsx:181` | text | No moment found in this clip. | — |
| `src/ui/sfxboard/SfxPanel.tsx:186` | aria-label | Search your sounds | — |
| `src/ui/sfxboard/SfxPanel.tsx:186` | placeholder | Search your sounds | — |
| `src/ui/sfxboard/SfxPanel.tsx:187` | aria-label | Category | — |
| `src/ui/sfxboard/SfxPanel.tsx:270` | text | Protected. | — |
| `src/ui/sfxboard/SfxPanel.tsx:300` | text | Analysis isn't ready for this recording yet, so the timing is a rough guess. | — |
| `src/ui/sfxboard/SfxPanel.tsx:314` | title | Pick any sound (Alt+E) | — |
| `src/ui/sfxboard/SfxPanel.tsx:385` | text | The cards for this clip open in the middle of the screen. | — |
| `src/ui/sfxboard/SfxPanel.tsx:397` | aria-label | SFX Board · Swipe Picks | — |
| `src/ui/sfxboard/SfxPanel.tsx:398` | text | SFX Board · Swipe Picks | — |
| `src/ui/sfxboard/SfxPanel.tsx:451` | aria-label | Cards | — |
| `src/ui/sfxboard/SfxPanel.tsx:452` | title | Cards: Swipe | — |
| `src/ui/sfxboard/SfxPanel.tsx:455` | title | Cards: List | — |
| `src/ui/sfxboard/SfxPanel.tsx:465` | aria-label | Drag the pin onto the timeline to pick sounds for that exact spot (or press Ctrl+G at the playhead) | — |
| `src/ui/sfxboard/SfxPanel.tsx:466` | title | Drag onto the timeline: cards for that exact spot (Ctrl+G = at the playhead) | — |
| `src/ui/sfxboard/SfxPanel.tsx:481` | text | SFX Board needs the desktop app: it reads sounds from folders on your PC. | — |
| `src/ui/sfxboard/SfxPanel.tsx:485` | text | Point SFX Board at your sound folders. | — |
| `src/ui/sfxboard/SfxPanel.tsx:487` | text | Then tag a clip Funny and pick from 2–3 ideas here. | — |
| `src/ui/sfxboard/SfxPanel.tsx:495` | text | Your sound folder is offline | — |
| `src/ui/sfxboard/SfxPanel.tsx:497` | text | Plug the drive in or choose another folder. | — |
| `src/ui/sfxboard/SfxPanel.tsx:544` | title | Play approved sounds on top while the timeline plays | — |
| `src/ui/sfxboard/SwipeSfxTray.tsx:30` | aria-label | Sound ideas for this funny clip | — |
| `src/ui/sfxboard/swipepicks/SpotPicks.tsx:129` | aria-label | Moment | — |
| `src/ui/sfxboard/swipepicks/SpotPicks.tsx:138` | title | Remove the pin (Esc). Nothing is added. | — |
| `src/ui/sfxboard/swipepicks/SpotPicks.tsx:162` | text | No more fitting sounds. | — |
| `src/ui/sfxboard/swipepicks/SpotPicks.tsx:171` | title | Re-roll the cards (Shift+R) | — |
| `src/ui/sfxboard/swipepicks/SpotPicks.tsx:196` | aria-label | Search your sounds | — |
| `src/ui/sfxboard/swipepicks/SpotPicks.tsx:196` | placeholder | Search your sounds | — |
| `src/ui/sfxboard/swipepicks/SpotPicks.tsx:197` | aria-label | Category | — |
| `src/ui/sfxboard/swipepicks/SpotPicks.tsx:198` | text | All | — |
| `src/ui/sfxboard/swipepicks/SpotPicks.tsx:206` | text | No sounds match. Try another word, or add sounds in Settings → SFX Board. | — |
| `src/ui/sfxboard/swipepicks/SpotPicks.tsx:263` | title | Hear it at the spot (P) | — |
| `src/ui/sfxboard/swipepicks/SpotPicks.tsx:266` | aria-label | Sound alone | — |
| `src/ui/sfxboard/swipepicks/SpotPicks.tsx:266` | title | The sound alone (Alt+P) | — |
| `src/ui/sfxboard/swipepicks/SwipePicks.tsx:274` | text | Protected. | — |
| `src/ui/sfxboard/swipepicks/SwipePicks.tsx:304` | text | What's happening here? | — |
| `src/ui/sfxboard/swipepicks/SwipePicks.tsx:333` | text | Back to what was detected | — |
| `src/ui/sfxboard/swipepicks/SwipePicks.tsx:348` | aria-label | Which moment in the clip | — |
| `src/ui/sfxboard/swipepicks/SwipePicks.tsx:349` | title | Other moments the cue finder found in this clip. Changing it deals new cards (kept ones stay). | — |
| `src/ui/sfxboard/swipepicks/SwipePicks.tsx:362` | aria-label | Close big cards | — |
| `src/ui/sfxboard/swipepicks/SwipePicks.tsx:362` | title | Close (the cards stay as they are) | — |
| `src/ui/sfxboard/swipepicks/SwipePicks.tsx:393` | aria-label | Sound cards | — |
| `src/ui/sfxboard/swipepicks/SwipePicks.tsx:420` | text | No more fitting sounds. | — |
| `src/ui/sfxboard/swipepicks/SwipePicks.tsx:459` | aria-label | Keys | — |
| `src/ui/sfxboard/swipepicks/SwipePicks.tsx:558` | title | Hear it in the clip (P) | — |
| `src/ui/sfxboard/swipepicks/SwipePicks.tsx:561` | aria-label | Sound alone | — |
| `src/ui/sfxboard/swipepicks/SwipePicks.tsx:561` | title | The sound alone (Alt+P) | — |
| `src/ui/sfxboard/swipepicks/SwipePicks.tsx:584` | title | Drag onto the timeline to put it exactly there (Shift+Enter puts it on the playhead) | — |
| `src/ui/sfxboard/swipepicks/SwipePicks.tsx:612` | text | Kept | — |
| `src/ui/sfxboard/swipepicks/SwipePicks.tsx:619` | aria-label | Earlier | — |
| `src/ui/sfxboard/swipepicks/SwipePicks.tsx:619` | title | Earlier by a frame (,) | — |
| `src/ui/sfxboard/swipepicks/SwipePicks.tsx:622` | aria-label | Later | — |
| `src/ui/sfxboard/swipepicks/SwipePicks.tsx:622` | title | Later by a frame (.) | — |
| `src/ui/sfxboard/swipepicks/SwipePicks.tsx:632` | title | Take it back | — |
| `src/ui/sfxboard/swipepicks/SwipePicksSettings.tsx:47` | text | Swipe Picks | — |
| `src/ui/sfxboard/swipepicks/SwipePicksSettings.tsx:76` | text | Use my clip swipe directions | — |
| `src/ui/sfxboard/swipepicks/SwipePicksSettings.tsx:110` | text | Hear a card when I pick it | — |
| `src/ui/sfxboard/swipepicks/SwipePicksSettings.tsx:115` | text | After I keep a sound | — |
| `src/ui/sfxboard/swipepicks/SwipePicksSettings.tsx:116` | aria-label | After I keep a sound | — |
| `src/ui/sfxboard/swipepicks/SwipePicksSettings.tsx:132` | text | Card size | — |
| `src/ui/sfxboard/swipepicks/SwipePicksSettings.tsx:133` | aria-label | Card size | — |
| `src/ui/sfxboard/swipepicks/SwipePicksSettings.tsx:146` | text | Big cards open over the editor in the middle of the screen. | — |
| `src/ui/sfxboard/swipepicks/SwipePicksSettings.tsx:149` | text | How strict | — |
| `src/ui/sfxboard/swipepicks/SwipePicksSettings.tsx:150` | aria-label | How strict | — |
| `src/ui/sfxboard/swipepicks/SwipePicksSettings.tsx:160` | text | Words that mean… | — |
| `src/ui/sfxboard/swipepicks/SwipePicksSettings.tsx:168` | text | Which sounds suit each moment | — |
| `src/ui/sfxboard/swipepicks/SwipePicksSettings.tsx:174` | text | Moment | — |
| `src/ui/sfxboard/swipepicks/SwipePicksSettings.tsx:205` | text | Learning | — |
| `src/ui/sfxboard/swipepicks/SwipePicksSettings.tsx:248` | placeholder | No words yet | — |
| `src/ui/timeline/Timeline.tsx:180` | toast | Put ${cs.length} clip${cs.length === 1 ? "" : "s"} on the timeline. | — |
| `src/ui/timeline/Timeline.tsx:385` | text | Math.abs(xOf(g, q.end) - x) | — |
| `src/ui/timeline/Timeline.tsx:475` | toast | Split the audio clip. | — |
| `src/ui/timeline/Timeline.tsx:659` | toast | There's already a clip there: audio clips on one track can't overlap. | — |
| `src/ui/timeline/Timeline.tsx:773` | text | Timeline | — |
| `src/ui/timeline/Timeline.tsx:774` | aria-label | Tools | — |
| `src/ui/timeline/Timeline.tsx:775` | title | Selection tool (V) | — |
| `src/ui/timeline/Timeline.tsx:778` | title | Razor (C) | — |
| `src/ui/timeline/Timeline.tsx:782` | title | Snapping (S) | — |
| `src/ui/timeline/Timeline.tsx:785` | title | Fight reel: play only fights (F) | — |
| `src/ui/timeline/Timeline.tsx:789` | title | SFX lane: your kept sounds as blocks under the picture | — |
| `src/ui/timeline/Timeline.tsx:793` | title | Filter: dim clips that don't match a label, tag or note | — |
| `src/ui/timeline/Timeline.tsx:797` | title | Clips the analysis suggests cutting (hatched red) | — |
| `src/ui/timeline/Timeline.tsx:802` | aria-label | Zoom out | — |
| `src/ui/timeline/Timeline.tsx:802` | title | Zoom out (−) | — |
| `src/ui/timeline/Timeline.tsx:805` | aria-label | Zoom | — |
| `src/ui/timeline/Timeline.tsx:806` | aria-label | Zoom in | — |
| `src/ui/timeline/Timeline.tsx:806` | title | Zoom in (=) | — |
| `src/ui/timeline/Timeline.tsx:809` | title | Zoom to fit (\) | — |
| `src/ui/timeline/Timeline.tsx:818` | text | Drop a recording here, or press Ctrl+I. Eclipse Slash will find the fights. | — |
| `src/ui/timeline/Timeline.tsx:822` | text | Ctrl+I | — |
| `src/ui/timeline/Timeline.tsx:845` | aria-label | Timeline. Use the keyboard shortcuts to edit; press ? for the list. | — |
| `src/ui/timeline/TrackHeaders.tsx:83` | title | Drag to move this track | — |
| `src/ui/timeline/TrackHeaders.tsx:94` | aria-label | Track name | — |
| `src/ui/timeline/TrackHeaders.tsx:115` | title | Mute (this track is silent while you edit; exports still include it) | — |
| `src/ui/timeline/TrackHeaders.tsx:121` | title | Solo (hear only soloed tracks). Alt+click: solo only this one | — |
| `src/ui/timeline/TrackHeaders.tsx:134` | title | Lock (no edits on this track) | — |
| `src/ui/timeline/TrackHeaders.tsx:139` | title | Sync lock: this track's clips stay lined up with the recordings when you cut or move them | — |
| `src/ui/timeline/TrackHeaders.tsx:165` | title | Add a track for music, sound effects or voiceover (Ctrl+Shift+T) | — |
| `src/ui/timeline/TrackHeaders.tsx:252` | aria-label | Colour | — |
| `src/ui/timeline/TrackHeaders.tsx:268` | aria-label | Height | — |
| `src/ui/timeline/TrackHeaders.tsx:286` | toast | Deleted ${t.name}. | — |

## M2 changes (reviewed text)

Errors now say what happened, then why, then what to do. The raw technical text sits behind **Details** (a "What went wrong" box with **Copy details**).

| Where | Old text | New text |
|---|---|---|
| Any failed action | the raw system error | "Couldn't <do the thing>. <plain cause> <what to do>" + Details |
| Open project | raw error | "Couldn't open that project." |
| Save | "Couldn't save: <raw>" | "Couldn't save your project." |
| Restore | raw error | "Couldn't restore that project." |
| Add recordings | "Couldn't add recordings: <raw>" | "Couldn't add those recordings." |
| Analyse | "Couldn't start the analysis: <raw>" | "Couldn't start the analysis." |
| Import audio | "Couldn't import audio: <raw>" | "Couldn't import that audio." |
| Export | "Couldn't export: <raw>" | "Couldn't export." |
| MP4 copy | raw error | "Couldn't make the MP4 copy." |
| Intro export / shot list / preview | "Couldn't export/save/render: <raw>" | "Couldn't export the intro." / "Couldn't save the shot list." / "Couldn't render the intro preview." |
| Shortcuts file | "Couldn't save them: <raw>" | "Couldn't save your shortcuts file." |
| Transcribe | raw error | "Couldn't transcribe this recording." |
| Relink | raw error | "Couldn't use that file." |
| Background job failed | "<label>: <detail>" | "<label> didn't finish." + Details |
| Save (menu / Ctrl+S) | "Saved." | "Project saved." |
| MP4 copy done | "MP4 copy ready: <path>" | "MP4 copy ready. Saved to <path>" |
| Render done | "Rendered <path>" | "Render finished. Saved to <path>" |
| Restore dialog | "No, start fresh" | "Start fresh" |
| Music folder error | raw error | plain cause + what to do |

Our own plain messages (for example "Cancelled. Nothing was exported…") are kept word for word.

## 2.8 Move the SFX lane

| Where | Kind | Text |
|---|---|---|
| SFX lane header | caption | "→ A2 in Premiere" / "→ A2–A3 in Premiere" / "not in the export" |
| SFX lane header | tooltip | "SFX lane: your kept sounds. Drag the grip to put it between any two tracks; Premiere gets the same order. Right-click for more." |
| SFX lane menu | items | Move up · Move down · Move to top · Move to bottom · Collapse / Expand · Hide SFX lane |
| First move | toast | "You can now drag the SFX lane anywhere. Premiere gets the same order." |
| Export dialog | line | "Premiere tracks: V1 · A1 SFX 1 · A2 Mix …" |
| Export dialog | note + link | "The SFX track goes at A2 in Premiere, the same place as the SFX lane on the timeline." · "Move the SFX lane" |
| Settings → SFX Board | setting | "Where the SFX lane starts in a new project": Under the picture · After my tracks |
| Keys | names | "Move the selected track or SFX lane up" / "…down" (Alt+Up / Alt+Down) |
| Alt+Up/Down with nothing selected | toast | "Click a track or the SFX lane first. Alt+Up / Alt+Down moves it one place." |

## 2.9 Music Board

Words: **elim** = a mark Hayden placed or confirmed. **possible elim** = anything the app found or guessed. Never "kill".

| Where | Kind | Text |
|---|---|---|
| Panel, no folder | empty state | "Point Music Board at your music folder." · "Songs are read where they are. Nothing is copied, changed or uploaded." · [Choose folder] |
| Panel, folder with no songs | empty state | "Reading your music folder…" while it looks, then "No songs found in your music folder. Add songs to it, or choose another one in Settings → Music Board." |
| Panel, nothing selected | empty state | "Select a clip, or several, and three songs that fit are dealt here." · [Start with the first fight] |
| Range under 3 s | note | "Too short for music. Select a longer stretch, or pick a song yourself." |
| Fewer than 3 fit | note | "Only 2 songs in your library fit a Fight. Tag more songs as Hype / Aggressive in Settings → Music Board." |
| Slot with nothing left | empty state | "No more fitting songs." · [Browse library] |
| All fitting songs seen | note | "You've seen them all; showing the best again." |
| A second keep in one range | question | "Replace the kept song?" |
| Song can't be played | toast | "Can't play "<song>". The file is missing or damaged, so it won't be suggested. Check it, then rescan in Settings → Music Board." |
| Fights to do | counter | "♪ 3 fights without music" |
| After an edit moved an elim | badge + button | "Out of sync" · [Re-sync] |
| Export | row | "Song clips (you can still move and trim them)" / "One rendered WAV (exactly what you heard)" |
| Export, licence unknown | warning | "⚠ Check before you upload: 1 song has no licence noted (<song>)." |
| Export, song offline | stop | "Music file is offline: <file>" · [Look again] · [Export without music] |
| Jobs | names | "Music Board: listening to your songs" / "finding possible elims" / "writing the Music track" |
