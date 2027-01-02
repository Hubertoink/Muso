# Muso

A desktop music player for Windows and Linux that lets you browse your local collection like a crate of records. Flip through the covers, put on an album and listen while its artwork dissolves into a visual atmosphere.

## Download

Download the Windows x64 installer, the Linux x86_64 AppImage or the Debian package from [GitHub Releases](https://github.com/Hubertoink/Muso/releases/latest). On Linux, make the AppImage executable before launching it. Linux release packages are built on Ubuntu 24.04.

Built with Rust, Tauri 2, SQLite, Symphonia/Rodio and the `image` crate. Local playback, saved articles and saved images work offline. New AI articles and visual atmospheres use the OpenAI API.

Click the version number at the bottom of the side menu to check for a release. When an update is available, click **Install** to download the signed package for your installation.

Pause on a sleeve to see the beginning of its article. **Read album article** opens the full text. **Write album article with AI** requests an original German music feature for that album with GPT-6.2 Sol and stores it in the local database. For ambient albums, the editorial brief draws on [Headphone Commute](https://headphonecommute.com/)’s attention to changes in sound and space. For other music it combines track-level analysis in the tradition of Pitchfork with the cultural and biographical context of The New Yorker. With research enabled, generating atmospheres also writes a missing article. Muso saves the research locally and includes it in collection archives so later sets can reuse it. Explicitly rewriting an article with research enabled requests a fresh search.

In **Settings → Collection archive**, export a ZIP containing local articles, covers, generated paintings and their styles, plus your genre list, tag mapping and album genres. On another computer, first scan the same music, then import the ZIP. The importer keeps existing articles, style sets and genre choices, fills missing covers and accepts higher-resolution covers. It reports unmatched albums, so you can scan additional folders and import again. Music files, folder paths and credentials stay on their original computer.

The **•••** menu in the article footer lets you delete the saved text or commission a new version. Regeneration follows your current AI research setting and replaces the article after the new text has been saved.

## Using Muso

On computers with limited graphics performance, turn on **Settings → Graphics → Low GPU mode**. Muso keeps the centre cover at full size and uses fewer, flat side covers. The player still shows atmosphere images and crossfades between them. The animated backdrop, film grain, light effects, pointer ripples, library meter and the Ripple line, Rising pigment and Echo lines styles pause. Division, Walldots, Runner and Sumi remain available at full quality in the player and on the TV. Turn the mode off to restore your saved effects. The setting is local to this device.

If cover scrolling is repeatedly slow in the foreground, Muso suggests Low GPU mode after the covers settle. Choose **Use Low GPU mode** or **No thanks**. Either choice stops future suggestions on this device. You can still change the mode in Settings at any time.

| Where | Action |
| --- | --- |
| Library | Swipe left on the touchscreen to move the covers right, or swipe right to move them left. Choose **Settings → Touch → Library swipe direction** to make the covers follow your finger. You can also scroll, drag with the mouse or use ← →. PgUp/PgDn jumps 10, Home/End jumps to the ends. |
| Library | Click **Artist** at the left of the alphabet to switch to **Album** (browse by title) and then **Genre**. Click a letter to jump to its first match. In Artist order, “The Beatles” appears under B. In Genre order the bar lists your top-level genres; click the current one again to show its subgenres. Muso remembers the order and selected album on launch. |
| Genres | **AI Features → Organise genres…** opens three steps. **Tidy tags** shows every genre tag from your files as a chip with its album count. Drag one chip onto another (for example Score onto Soundtrack) to merge them into a Muso genre; click a genre chip to rename it, nest it one level deep or take tags out again. Sort the chips by album count or A–Z. **Suggest genres with AI** plays its proposal back as the tags fly into their genres. **Sort albums** asks the AI to place albums from broad categories (for example Dance & DJ) or without a genre into your genres, optionally checking uncertain ones on the web. The optional sorting instructions are saved on this device and accompany both batch classification and web research. They initially ask for Ambient as a separate genre. With web research enabled, Muso counts uncertain albums as it sorts. More than 50 require confirmation before the first lookup. Skipping research keeps the initial suggestions available for review. **Review** shows every suggestion with confidence and reason; nothing changes until you accept. Enable **Replace MP3 genre tags when I accept suggestions** in Sort albums or Review to write the accepted genre or subgenre to the MP3 genre field (ID3 TCON). This preference is off by default. In the player, **⋯ → Genre** sets a genre by hand, which always wins. Muso stores genre changes in its own database and includes them in collection archives. |
| Albums with guests | Both browsing modes keep the complete release under its tagged album artist when the available album-artist credits agree. Without those tags, an artist credited on more than two thirds of the tracks leads the release. Guest performers remain visible in the track row. |
| Compilations | Album order groups tracks with the same album title and release folder, including numbered disc subfolders. Compilations without a principal artist retain their individual artist entries in Artist order. |
| Library | Click the centred sleeve or press Enter to put the record on. |
| While a record plays | Select another album to queue it. Up to five sleeves wait behind the playing record in selection order. Swipe or drag a waiting sleeve up to play it immediately, or down to remove it. On the keyboard, focus the sleeve and use ↑ or ↓. The other records keep their places. |
| New arrivals | Select **NEU** before **#** to browse albums first found in the past 28 days, newest first. Select it again to return to your previous sleeve, or choose a letter to jump into the full collection. Albums already indexed when upgrading count as existing records. |
| Crates | Tap the cover stacks peeking up from the bottom of the library to choose a crate. Browse, search and play its records with the usual library controls. Each crate opens in **Order**, following the sequence you set by dragging its covers. Play any record in a crate and the player continues from there to the end in the saved order, even if you browse elsewhere. Starting another album switches playback to that selection. The sort button cycles through Order, Artist, Album and Genre. The gear in the lower-right corner opens the current crate for renaming, reordering or removing records. The × beside the crate name returns to your place in the full collection. Pull a sleeve downward and your crates rise from the bottom edge as cover stacks. Drop the sleeve on a stack, or on **New crate** to start another. In the player, drag the current cover onto a crate on the left to file it during playback. Open **Menu → Crates** to see all crates on a shelf. Click a stack to spread it out: drag covers to change the order, drag one down to take it out, click a cover to play from there, and use the icons to play, rename or delete the crate. |
| Library | Just start typing to search, or use Ctrl+F. |
| Back | Use the mouse Back button, the browser Back key or Alt+← to dismiss the top dialog or menu, return from the player, or leave NEU and a crate one step at a time. Playback continues. In the TV window, Back closes the presentation. |
| Corner ● | Opens Search · Settings · Refresh Library · AI Features. |
| Album | Space plays or pauses, ← → change tracks, F or F11 toggles fullscreen, Esc goes back. Visible fullscreen keeps the display awake until you minimize Muso or leave fullscreen. |
| Album track row | Swipe, drag or scroll through the album. Click a title to play it. The playing track is centered with earlier tracks to the left and later tracks to the right. |
| Album ⋯ | Enter or exit fullscreen, show saved Visual Atmospheres, generate new images or find a higher-resolution cover. |

Supported formats are FLAC, MP3, AAC/M4A (including ALAC), OGG Vorbis, WAV and AIFF. Artwork comes from embedded covers first, then from `cover`, `folder` or `front` images in the album folder.

**Suggest genres with AI** uses GPT-6.2 Sol to organise file tags. **Sort albums** sends up to 25 albums per request to GPT-6 Luna. If you enable web research, GPT-6.1 Terra checks uncertain matches with one search per album. Each stage runs up to five requests at a time. **Stop** prevents new requests and lets active ones finish. You can review saved suggestions even if you stop early.

In **Genre** order, click the current genre to open its subgenres in the row above the albums. The cover-stack button opens an illustrated genre browser. In the player, **Album ⋯ → Genre** opens the same cards to assign a genre. Swipe, scroll or use the arrow keys to flip through the abstract black-and-white prints.

Bundled prints are available offline. When you save a new genre or subgenre with AI enabled and an OpenAI API key configured, Muso requests one custom abstract illustration using its name and parent. This uses your OpenAI API billing. The genre is available immediately and its finished illustration is stored on this computer.

**Settings → Find better covers** searches MusicBrainz and retrieves front covers from the Cover Art Archive. If the lookup is unavailable, ambiguous or missing artwork, Muso also searches [TheAudioDB](https://www.theaudiodb.com/) by artist and album title. Muso fills missing covers and keeps an upgrade when at least one dimension increases and neither decreases. Covers are cached in Muso at up to 3000 pixels on the longest side. Enable **Also write updated front covers to the album’s MP3 files** to embed each accepted cover in the MP3 tracks during an individual or library-wide cover search. This setting is off by default. Newly retrieved covers carry their source and album link across collection exports and imports.

In an individual album search, choose between plausible editions using their previews and provider credits. If both catalogues come up empty, Muso can offer one paid web search with GPT-6.2 Sol using your configured API key. It sends the artist, title, year and up to twelve track titles to identify the release using artist and label discographies, then checks both catalogues as needed. You confirm the match before applying it. Library-wide searches skip ambiguous editions and use only the free catalogues.

**AI Features → Enable AI** controls all OpenAI requests on this device. Paste a project key in **OpenAI API key** or use the `OPENAI_API_KEY` environment variable. **Open my OpenAI API keys** opens the OpenAI Platform in your browser. The same switch and key are available in **Settings**. OpenAI API charges apply.

On first setup, AI is on only if a saved key or environment key is already available. Muso remembers your choice even if you change the key. Switching AI off blocks new requests, including the next step of a running job. Requests already sent may finish and incur charges. Saved images, articles, local matching, manual genre editing and catalogue cover searches remain available. When you turn AI back on, pending genre illustrations can resume.

A small wave of grain appears behind the status text only while Muso generates or repaints a Visual Atmosphere. Planning, review and saving use text alone. Playback checks and unrelated AI requests leave the grain off. With reduced motion enabled, the grain stays still. If generation stops with an error, open **Generation stopped · Show details** in the album player to see the last step and the reason. Muso remembers the latest error for that album on this device until you dismiss it or a new generation succeeds.

**AI Features → Visual direction** sets how much the sleeve shapes new images on this device. Choose **Research-led** (the default), **Cover accents**, **Balanced**, **Cover-inspired** or **Cover style**. With **Cover-inspired**, people and other motifs can recur in new scenes. **Cover style** plans an album artbook in the same visual world. At least one composition features the original lead subject. Other images may show just a detail or the surroundings. Both modes plan at least three compositional changes per scene, such as a new viewpoint, scale and placement. With artwork available, the last two positions let Muso derive the technique from the sleeve. An explicitly chosen album preset always keeps its technique and surface. For an album without artwork, Muso uses the release information and the usual style choice. Moving the slider saves a preference without starting a request or replacing existing images.

With **Cover style** and available artwork, Muso pauses artist personas and remembers your selection. With the default album style, Muso sends a reduced copy of the sleeve directly to the image model for each scene and optional repaint. Image input charges apply. The plan keeps the sleeve’s technique, lighting character and palette while varying the composition. With an explicit album preset, the image model receives a description of the selected motifs. Only planning and review use the actual artwork. For the closest portrait match, use the default album style. A precise likeness is not guaranteed. Choose **Cover-inspired** to keep an artist persona active with strong cover influence.

**AI Features → Research the artist and album before generating** separately controls new research for the exact release, using up to five web searches. Muso reuses the saved brief. Turning research off still lets it use existing notes, credits, track order and available durations. No audio is analysed. The [genre taxonomy](GENRE-TAXONOMIE.md) supplies vocabulary for genre suggestions and helps the scene planner distinguish voice, tempo, energy and visual abstraction. Your own genre assignments and sorting preferences guide classification.

With **Cover style** or **Cover-inspired** and the default album style, photographic covers guide new photographs. A street scene with distant pedestrians keeps the focus on the setting. The reviewer checks photographic texture and optics, and checks depicted interactions for physical errors such as a hand reaching through glass. Images that fail these checks wait for manual approval. An optional repaint can simplify the gesture or remove it.

Muso plans and reviews all three to five scenes together before painting. If published information does not support a scene, the planner can use verified credits or track order alongside the selected cover direction. It does not have to cite an unrelated production credit. Each request includes the target scene, a concrete visual detail and shared style features. With artwork and either of the two strongest cover settings, each image request focuses on a single scene. Other requests include the ordered scene descriptions for context. GPT-6.1 Terra researches the album. GPT-6.2 Sol plans the series and reviews each image painted by the selected GPT Image 2.6 model. The reviewer checks the visible connection to the selected evidence, the technique and surface, explicit constraints and resemblance to the sleeve. It compares each composition with descriptions of previously accepted scenes. For both cover-led settings, Muso checks the planned changes before rendering. The image reviewer then looks for at least three visible compositional differences from the cover and checks the motifs selected for that scene. A wider canvas or a colour adjustment alone does not count. When the sleeve guides the image model directly, the artistic process and visual world must also match. A clear failure on any of these checks prevents publication.

Enable **AI Features → Allow one automatic repaint per scene** to permit one high-quality correction and a second review per scene. This option is off by default. Minor craft or mood issues can prompt a correction. Muso keeps each image and its prompt, including both versions of a repainted scene. See the [German design notes and four-album trial](KI-HARNESS.md).

Open **⋯ → Generated images…** in the album player to browse all saved styles. Orange dots mark images awaiting your review. Select one to read the reason, then choose **Allow in player** to include it in playback. Click the large image to enlarge it and use the arrow keys to browse. **Delete** asks for confirmation and works on any generated image. Personal photos stay outside this gallery. A series awaiting review counts as saved, so playing the album again will not start another paid series.

The shared folder and ZIP archives retain review decisions. Use a gallery-capable version of Muso on all devices. An older version cannot import an archive containing images awaiting review.

Under **AI Features → Image generation**, choose **GPT Image 2.6 Flare** or **Sunburst** and a resolution for new atmospheres. Flare and **1080p** (1920 × 1080) are the defaults. **4K** (3840 × 2160) generates a native widescreen JPEG at a higher API cost. The same choices apply to manually started series, automatic generation during playback and repaints. **Show Visual Atmospheres** in the album menu displays the saved images across the player window.

**Settings → Visual Atmospheres** can store generated paintings in a synced folder. On the first computer, choose **Copy collection to folder…** and select a dedicated folder inside OneDrive. Muso verifies the copied JPEGs and keeps the source collection. After OneDrive finishes syncing, select the same folder on the second computer. Choose **Copy collection to folder…** to merge that computer’s local paintings into the shared collection, or **Use existing folder…** to open the shared collection directly. Scan the music library on both computers. If several editions match, select the edition once in Settings.

The shared folder shows JPEGs by album, visual style and image number, with a short ID to distinguish separate series. The `.muso` subfolder holds their prompts and sync metadata. Muso converts older hash-named images as they finish syncing. All computers using the converted folder need a version that supports this layout.

Muso checks for changes every 30 seconds while running, when the window regains focus, and when you choose **Sync now**. Delete images from the player to propagate the deletion. **Use local collection** returns to the original library on that computer. Automatic generation pauses when the shared folder is unavailable or files are still arriving. Two disconnected computers can each start a paid generation before either receives the other's images.

**Menu → Images** indexes JPEG, PNG and WebP files in selected folders and their subfolders. Use **Rescan folders** after adding, changing or deleting files. Removing a folder releases its entries in Muso and keeps your originals on disk. Connect external drives when playing their images.

The player and TV share a random selection of up to five personal images when an album has no saved atmospheres. Enable **Mix up to 5 folder images** in **Images** to include that selection alongside an album’s saved atmospheres. Folder images are spaced throughout the series on both screens. **Classify images** sends a reduced preview of each pending image to GPT-6 Luna using your OpenAI key. You can stop after the current image and continue later. **Match classified images to the playing album** uses saved album profiles offline. Mood and visual density carry extra weight alongside energy and abstraction. Muso draws at random among the closest available pictures. Older profiles still match on their known dimensions. Without a saved profile, Muso uses broad visual cues for recognised genres and otherwise chooses freely. To create an album-specific profile, enable **Allow paid analysis** and play an album that uses personal images. GPT-6.1 Terra evaluates its metadata and available research. After the profile is saved, paid analysis can be turned off again.

**Settings → Vinyl playback** adds the sound of dropping the needle at the start of an album, changing the record when another album takes over, and the end groove when the last record finishes. The groove runs for two minutes by default. Tap **−** or **+** to adjust it by half a minute, or enter a duration in minutes. A waiting record takes over directly.

**Menu → Audio output** lets you switch between this computer, a Denon HEOS room and an existing multi-room group. **Create group** lets you choose the main room and tick the rooms to play with it. **Edit group** changes its members or separates all rooms. Group changes apply to your HEOS system. Use **Refresh** to pick up changes made in the HEOS app. Muso looks on the local network and also accepts a speaker’s IPv4 address.

On Linux, HEOS control uses outgoing TCP 1255 to the speaker. For audio, the speaker connects back to TCP 48125 on the computer's LAN address. If no rooms appear, try **Connect by IP address**. If rooms appear but playback fails, check Wi-Fi client isolation and incoming firewall rules. On Omarchy, check `sudo ufw status`. With UFW active, allow the speaker to reach the stream, for example `sudo ufw allow proto tcp from 192.168.1.42 to any port 48125`. Replace the example IP with your speaker's address or the group leader's address.

**Dashbohub desktop** can show the current cover and track, control playback and volume, choose an output, or bring the Muso library to the front. Run both apps under the same desktop account. Muso publishes the local control endpoint when its player window is ready. Windows uses an owner-only named pipe and Linux uses a private Unix socket. Dashbo can launch the Windows installation from the widget. Voice requests can search the collection by artist, album, genre and release year and suggest up to three playable records. Requests can also target **NEU** (the last 28 days, newest first), all saved crates, or a crate identified by its name. Crate searches follow the saved record IDs and order. Open playback requests shuffle matching releases and remember confirmed starts for the current session’s 24 most recently used filters. Different copies of the same album count once. When another match is playable, Muso avoids repeating the current or paused album. Asking for another album skips the current or paused release and its duplicate editions, then cycles through the playable matches. Selecting a specific suggestion uses its Muso album ID. A specified year must match the album’s catalogued year. Undated albums remain available in searches without a year filter. Genre searches use Muso's assignments and tag data, including subgenres and common spellings such as DnB, Drum-Bass and Drum & Bass. A request naming a room starts playback only after Muso identifies a unique, reachable HEOS output. For a development build, set `MUSO_EXECUTABLE` in Dashbo's environment to the full path of the Muso executable.

In the player, move the pointer or tap to reveal the volume button at the bottom right. The icon shows a cross at zero and one to three sound waves as the volume rises. Select it and drag up or down to adjust Muso on this computer, the selected HEOS room, or the whole active group. Muso remembers the local volume. During HEOS playback, **⋯ → HEOS volume** also gives each room in the group its own slider.

Hover over the volume button or tap it to check for HEOS rooms. When rooms are available, a speaker button appears to the left. Select it to switch between this computer, a room, and a group.

Muso sends the playback mix, including the vinyl sounds, as a continuous 320 kbps stereo MP3 stream over the home network. The computer must stay awake and reachable from the speakers. Pause and resume also control the speaker directly. Receivers that only support stopping a live stream need to buffer it again on resume. Initial playback and TV synchronization depend on the receiver’s buffer.

**Menu → TV display** opens a separate fullscreen window on the selected screen. Use an extended desktop on Windows or Omarchy. The controller shares the album queue. Swipe a waiting sleeve up to switch and return to the library, or go back and let it play in turn. The TV shows the playing track’s artist and title for the first ten seconds of playback and cycles through the album’s saved atmospheres. The cover fills in when no paintings are available. Open **Visualizer** and enable **Show visualizer on atmosphere images** to show the live spectrum over the TV artwork. Changes to the wave style, colour, sensitivity, height and intensity also apply to the TV. After one minute of inactivity in the library, the controller fades in the artwork currently on the TV. Move the mouse or touch the controller to fade back to the same spot in the library. On Linux the TV is display-only, so the touchscreen controller can take input with the mouse parked on the TV. Close the TV from the same menu, or press Escape in the controller library on Linux or in the TV window on Windows.

Each track opens with its cover for the first ten seconds of playback. When an atmosphere is ready, the cover dissolves into it. Moving the pointer brings back the track details and controls. Click or tap the atmosphere to see the cover and any queued sleeves. Two seconds before a track with a known duration ends, the player brings back the cover and track list so you can see the selection move to the next song. In **Album ⋯ → Atmosphere style**, choose from 22 visual styles, including Postmodern Realism, Surreal Realism, Urban Photography, Landscape Photography and Pixel Art. Pixel Art uses crisp silhouettes and flat pixel clusters; Dithered Worlds builds tonal transitions with patterned dots. Modern Street Art paints one continuous mural. Bauhaus Study is the preset for cut-paper compositions. Muso previews the look on available images and remembers the choice per album. Generating adds images after the existing paintings in the selected style. Each scene pairs an album-specific emotional interpretation with a visible detail that carries it. Older atmospheres are available under Cinematic.

The first finished painting fades in as soon as the track’s cover intro has ended. The remaining paintings join the rotation as they are saved. Each JPEG includes the album title, visual style and sequence number in its filename. While a generated painting is visible, choose **Delete this atmosphere** from the player menu and confirm its preview to remove that image. **Album ⋯ → Open image folder** opens the generated images in your file manager. On Windows, Explorer selects an image from the current album when one is available.

In **AI Features**, enable **Generate on playback for albums without atmospheres** and choose 3, 4 or 5 images. This is off by default. When playback starts, Muso checks for saved images across all styles before using your API key. The chosen style and research settings apply to the new set.

In **AI Features**, turn on **Use AI choice as the default atmosphere style** to let the scene planner develop a medium for the whole album from the music, optional research and the visual language of its cover. It can adapt or combine techniques and choose outside the catalogue. The planner sees the most frequent underlying techniques and the last eight automatic choices in order. When several techniques suit the music equally well, it favours variety. Each series keeps its own style name. A manually selected preset uses its specified medium and surface. Open **Album ⋯ → Atmosphere style** or **AI Features → Style for this album** to flip through the style covers with a swipe, drag, mouse wheel or arrow keys. Click a side cover to centre it. Click the centre cover or **Use this style** to apply it to this album. Muso remembers it for that album. Use the default button below the covers to restore the default. Images generated with AI choice are saved as a separate set and the menu shows the chosen medium by name.

Open **Album ⋯ → Artist persona** to choose who interprets the next series. **Match the music** lets the scene planner choose among seven artists using the album’s genre, vocal perspective, energy and listening context. For introspective rap it might commission an intimate ink drawing. For edits heard in DJ sets it might choose street or club photography from inside the crowd. The Mangaka works with expressive faces, screentone and movement in depth. The chosen role appears during scene review and in the saved image credits. A preset fixes the medium and surface for the artist. You can pick an artist yourself, choose **Random artist** or **No persona**, or follow **AI Features → Default artist selection**. Match the music is the new default, including for the former global random-artist switch when enabled. An explicitly disabled switch and saved album choices keep their settings.

Select **Enter fullscreen** in the main menu, or press **F11** anywhere to toggle fullscreen. Under **Settings → Atmosphere effects**, choose drifting light, film grain, colour haze or off for the images shown in the player after the cover intro. Pointer and touch ripples respond to speed and changes of direction.

Select **Visualizer** in the main menu or the album menu. Enable **Show visualizer on atmosphere images** and choose a **Wave style**. All styles use sixteen frequency bands arranged from bass on the left to treble on the right. **Ripple line** bends image details, **Echo lines** adds parallel contours, and **Rising pigment** sends a gradient of your chosen colour up from the wave.

Four more styles draw over the lower part of the artwork in the player and on the TV. **Division** stacks fine contours from the last few seconds of music. **Walldots** reflects a dotted spectrum across a rippling surface. **Runner** follows a winding grid through the peaks. **Sumi** layers soft ink washes at a slower pace. Use **Accent colour** to tint these styles or Rising pigment. Sensitivity, wave height and intensity are saved independently of the other image effects. The system’s reduced-motion setting disables animated effects.

Your data (the SQLite index, cached artwork and atmospheres) is stored in the app data directory:
- Windows: `%APPDATA%\app.muso.player`
- Linux: `~/.local/share/app.muso.player`

## Development

```sh
npm install
npm run dev                      # run with hot reload of the UI
npx tauri build --no-bundle      # release binary in src-tauri/target/release/
npx tauri build                  # installers / packages
```

To run the library touch regression tests, install the headless test browser once with `npx playwright-core install chromium --only-shell`, then run `npm test`. To use an existing Chromium installation, set `CHROMIUM_PATH` to its executable.

Run `node tests/library-performance.mjs` with the same browser to compare standard and Low GPU mode in software rendering. It scrolls through 15 of 1,112 simulated albums in 90 frames and reports mean frame intervals and Chromium raster task counts. These figures are specific to the test machine and browser, and do not measure physical GPU usage.

### Windows

Install [Rust](https://rustup.rs), Node.js and the Visual Studio C++ Build Tools. WebView2 is preinstalled on Windows 10 and 11.

### Arch Linux / Omarchy

```sh
sudo pacman -S --needed base-devel rustup nodejs npm webkit2gtk-4.1 \
  libappindicator-gtk3 librsvg openssl alsa-lib pipewire-alsa xdotool
rustup default stable
npm install
npm run dev
```

To install it as a normal desktop app, build a package with `npx tauri build --bundles appimage` (or `deb` / `rpm`). You can also just run `src-tauri/target/release/muso`.

On some NVIDIA or Hyprland setups, WebKitGTK renders a blank window. If that happens, start Muso with:

```sh
WEBKIT_DISABLE_DMABUF_RENDERER=1 ./muso
```

## Architecture

```
ui/                  Vanilla HTML/CSS/JS (no bundler) – crate, overlay, album view
src-tauri/src/
  main.rs            Tauri commands, muso:// protocol for cached images
  db.rs              SQLite schema + queries (folders, albums, tracks, atmospheres, settings)
  scanner.rs         Incremental recursive scan (mtime based), tags via lofty, artwork → JPEG cache
  audio.rs           Dedicated audio thread (rodio + symphonia), emits track-ended
  ai.rs              GPT-6.2 Sol suggests genres, identifies releases for cover searches, writes articles, plans and reviews scenes
                     GPT-6.1 Terra researches albums and uncertain genres and creates album profiles
                     GPT-6 Luna sorts albums by genre and classifies personal images
                     GPT Image 2.6 Flare or Sunburst paints
```

The crate only renders about 19 sleeves around the focused record, so scrolling stays smooth with more than 10,000 albums.

## License

Muso is available under the [MIT License](LICENSE). The bundled Lucide icons retain their [original license notices](ui/icons/LICENSE-Lucide.txt).

Division, Walldots, Runner and Sumi are Canvas adaptations of presets from [pulsrweb](https://github.com/1337raspberry/pulsrweb) by 1337raspberry, licensed under the [MIT License](ui/LICENSE-pulsrweb.txt).
