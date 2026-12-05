use crate::spectrum::{Meter, SpectrumTap};
use rodio::{Decoder, OutputStream, Sink, Source};
use std::fs::File;
use std::io::BufReader;
use std::sync::mpsc::{channel, RecvTimeoutError, Sender};
use std::sync::{atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering}, Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter};
mod vinyl;
mod output;
pub(crate) use output::AudioBus;
pub use vinyl::Lead;
pub enum Cmd {
    Play { path: String, duration: Option<Duration>, id: u64, lead: Option<Lead>, after: Option<u64>, last_track: bool, runout_seconds: u32, change: bool, confirmed: Option<tokio::sync::oneshot::Sender<crate::R<()>>> },
    Runout(u64, u32, bool),
    VinylVolume(u8),
    Timeline(bool),
    Seek(u64, Duration, tokio::sync::oneshot::Sender<crate::R<f64>>),
    Pause,
    Resume,
    Stop,
    Spectrum(bool),
}

/// Audio lives on its own thread because the output stream is not `Send`.
pub struct Player {
    tx: Mutex<Sender<Cmd>>,
    meter_windows: Mutex<std::collections::HashSet<String>>,
    pub(crate) bus: AudioBus,
}

fn music_source<S: Source<Item = i16>>(
    source: S, library_duration: Option<Duration>, offset: Duration, position: Arc<AtomicU64>, meter: Meter,
    spectrum_on: Arc<AtomicBool>, ending: Arc<AtomicBool>,
) -> impl Source<Item = i16> {
    let mut reveal_at = source.total_duration().filter(|d| !d.is_zero())
        .or(library_duration).filter(|d| !d.is_zero())
        .map(|d| d.saturating_sub(Duration::from_secs(2)));
    // Count only music samples, excluding pauses and the vinyl lead-in.
    SpectrumTap::new(source, meter).track_position().periodic_access(Duration::from_millis(20), move |track| {
        track.inner_mut().set_enabled(spectrum_on.load(Ordering::Relaxed));
        let elapsed = offset + track.get_pos();
        position.store(elapsed.as_millis() as u64, Ordering::Relaxed);
        if reveal_at.is_some_and(|at| elapsed >= at) {
            ending.store(true, Ordering::Relaxed);
            reveal_at = None;
        }
    })
}

fn append_tail(sink: &Sink, started: &Arc<AtomicBool>, duration: &Arc<AtomicU32>,
    armed: &Arc<AtomicBool>, changing: &Arc<AtomicBool>, volume: &Arc<AtomicU32>) {
    let marker = started.clone();
    sink.append(rodio::source::EmptyCallback::<i16>::new(Box::new(move || marker.store(true, Ordering::Relaxed))));
    sink.append(vinyl::with_volume(vinyl::Groove::new(duration.clone()), volume));
    sink.append(vinyl::with_volume(vinyl::Change::new(armed.clone(), changing.clone()), volume));
}

fn open_music(path: &str) -> crate::R<Decoder<BufReader<File>>> {
    Decoder::new(BufReader::new(File::open(path).map_err(crate::err)?)).map_err(crate::err)
}

pub(crate) fn check_track(path: &str) -> crate::R<()> {
    open_music(path).map(drop)
}

#[tauri::command]
pub async fn track_waveform(path: String) -> crate::R<Vec<u8>> {
    tauri::async_runtime::spawn_blocking(move || {
        let decoder = open_music(&path)?;
        let block = usize::from(decoder.channels()).max(1) * 256;
        Ok(waveform_bars(decoder, block))
    }).await.map_err(crate::err)?
}

fn waveform_bars(samples: impl Iterator<Item = i16>, mut block: usize) -> Vec<u8> {
    const BARS: usize = 180;
    let mut energy = Vec::with_capacity(BARS * 16);
    let (mut sum, mut count) = (0.0, 0);
    for sample in samples {
        sum += f64::from(sample).powi(2);
        count += 1;
        if count == block {
            energy.push(sum);
            (sum, count) = (0.0, 0);
            // Keep a bounded envelope even for hour-long tracks with no duration tag.
            if energy.len() == BARS * 16 {
                for i in 0..energy.len() / 2 {
                    energy[i] = energy[i * 2] + energy[i * 2 + 1];
                }
                energy.truncate(energy.len() / 2);
                block *= 2;
            }
        }
    }
    let length = energy.len() * block + count;
    if length == 0 { return Vec::new(); }
    if count > 0 { energy.push(sum); }
    let mut bars = Vec::with_capacity(BARS);
    for i in 0..BARS {
        let start = length * i / BARS;
        let end = (length * (i + 1) / BARS).max(start + 1);
        let mut total = 0.0;
        for j in start / block..=(end - 1) / block {
            let a = j * block;
            let b = (a + block).min(length);
            total += energy[j] * (end.min(b) - start.max(a)) as f64 / (b - a) as f64;
        }
        bars.push((total / (end - start) as f64).sqrt());
    }
    let peak = bars.iter().copied().fold(1.0, f64::max);
    bars.into_iter().map(|v| (255.0 * (v / peak).powf(0.75)).round() as u8).collect()
}

impl Player {
    pub fn new(app: AppHandle) -> Self {
        let (tx, rx) = channel::<Cmd>();
        let bus = AudioBus::new();
        let playback_bus = bus.clone();
        std::thread::Builder::new()
            .name("muso-audio".into())
            .spawn(move || {
                let local = OutputStream::try_default().map_err(crate::err).and_then(|(stream, handle)| {
                    handle.play_raw(playback_bus.reader(0)).map_err(crate::err)?;
                    Ok(stream)
                });
                let mut sink: Option<Sink> = None;
                let mut cover_intro = None;
                let mut track_ending = Arc::new(AtomicBool::new(false));
                let spectrum_on = Arc::new(AtomicBool::new(false));
                let mut meter = Meter::default();
                let mut current_id = 0;
                let mut groove_duration = Arc::new(AtomicU32::new(0));
                let vinyl_volume = Arc::new(AtomicU32::new(100));
                let mut groove_started = Arc::new(AtomicBool::new(false));
                let mut change_armed = Arc::new(AtomicBool::new(false));
                let mut change_started = Arc::new(AtomicBool::new(false));
                let mut handing_off = false;
                let mut media: Option<(String, Duration, bool)> = None;
                let mut position = Arc::new(AtomicU64::new(0));
                let mut timeline = false;
                let mut last_position = None;
                let mut tick = std::time::Instant::now();
                loop {
                    let metering = spectrum_on.load(Ordering::Relaxed);
                    match rx.recv_timeout(Duration::from_millis(if metering || change_armed.load(Ordering::Relaxed) { 40 } else { 250 })) {
                        Ok(Cmd::Play { path, duration, id: playback_id, lead, after, last_track, runout_seconds, change, confirmed }) => {
                            media = None;
                            if let Err(e) = &local {
                                if playback_bus.local() {
                                    let error = format!("No local audio device: {e}");
                                    if let Some(reply) = confirmed { let _ = reply.send(Err(error)); }
                                    else { let _ = app.emit("playback-error", (Some(playback_id), error)); }
                                    continue;
                                }
                            }
                            cover_intro = None;
                            let continuing = handing_off && after == Some(current_id) && sink.is_some();
                            let outgoing = if continuing { None } else { sink.take() };
                            handing_off = false;
                            match open_music(&path) {
                                Ok(src) => {
                                    let s = sink.take().unwrap_or_else(|| playback_bus.sink());
                                    meter = Meter::default();
                                    current_id = playback_id;
                                    track_ending = Arc::new(AtomicBool::new(false));
                                    let length = duration.filter(|d| !d.is_zero()).or_else(|| src.total_duration()).unwrap_or_default();
                                    media = Some((path, length, last_track));
                                    position = Arc::new(AtomicU64::new(0));
                                    last_position = None;
                                    let source = music_source(src, duration, Duration::ZERO, position.clone(), meter.clone(), spectrum_on.clone(), track_ending.clone());
                                    groove_duration = Arc::new(AtomicU32::new(runout_seconds));
                                    groove_started = Arc::new(AtomicBool::new(false));
                                    change_armed = Arc::new(AtomicBool::new(change && last_track));
                                    change_started = Arc::new(AtomicBool::new(false));
                                    // Prepare the adjacent sources before starting the audio device queue.
                                    if !continuing {
                                        s.pause();
                                        if let Some(sound) = lead { s.append(vinyl::with_volume(sound.sound(), &vinyl_volume)); }
                                    }
                                    s.append(source);
                                    if last_track {
                                        append_tail(&s, &groove_started, &groove_duration, &change_armed, &change_started, &vinyl_volume);
                                    }
                                    s.play();
                                    if let Some(old) = outgoing {
                                        if matches!(lead, Some(Lead::Change)) && !old.empty() && !old.is_paused() {
                                            // Ease the playing record out under the needle sound on a manual change.
                                            for step in (0..4).rev() {
                                                old.set_volume(step as f32 / 4.0);
                                                std::thread::sleep(Duration::from_millis(6));
                                            }
                                        }
                                        old.stop();
                                    }
                                    sink = Some(s);
                                    cover_intro = Some(playback_id);
                                    if let Some(reply) = confirmed { let _ = reply.send(Ok(())); }
                                    let _ = app.emit("track-started", playback_id);
                                }
                                Err(e) => {
                                    if let Some(reply) = confirmed { let _ = reply.send(Err(e)); }
                                    else { let _ = app.emit("playback-error", (Some(playback_id), e)); }
                                }
                            }
                        }
                        Ok(Cmd::Runout(id, seconds, change)) => {
                            if current_id == id {
                                change_armed.store(change, Ordering::Relaxed);
                                groove_duration.store(seconds, Ordering::Relaxed);
                            }
                        }
                        Ok(Cmd::VinylVolume(percent)) => vinyl_volume.store(u32::from(percent), Ordering::Relaxed),
                        Ok(Cmd::Timeline(enabled)) => {
                            timeline = enabled;
                            last_position = None;
                        }
                        Ok(Cmd::Seek(id, at, reply)) => {
                            let result = (|| {
                                let (path, length, last_track) = media.as_ref().ok_or("Track has ended")?;
                                let old = sink.as_ref().filter(|s| !s.empty()).ok_or("Track has ended")?;
                                if id != current_id || handing_off || length.is_zero() || groove_started.load(Ordering::Relaxed) {
                                    return Err("Track has changed".into());
                                }
                                let offset = at.min(length.saturating_sub(Duration::from_millis(1)));
                                let mut decoder = open_music(path)?;
                                decoder.try_seek(offset).map_err(crate::err)?;
                                let new = playback_bus.sink();
                                new.pause();
                                position = Arc::new(AtomicU64::new(offset.as_millis() as u64));
                                track_ending = Default::default();
                                groove_started = Default::default();
                                change_started = Default::default();
                                new.append(music_source(decoder, Some(*length), offset, position.clone(), meter.clone(), spectrum_on.clone(), track_ending.clone()));
                                if *last_track {
                                    append_tail(&new, &groove_started, &groove_duration, &change_armed, &change_started, &vinyl_volume);
                                }
                                let paused = old.is_paused();
                                old.stop();
                                if !paused { new.play(); }
                                sink = Some(new);
                                last_position = None;
                                Ok(offset.as_secs_f64())
                            })();
                            let _ = reply.send(result);
                        }
                        Ok(Cmd::Pause) => {
                            if let Some(s) = &sink {
                                s.pause();
                            }
                        }
                        Ok(Cmd::Resume) => {
                            if let Some(s) = &sink {
                                s.play();
                            }
                        }
                        Ok(Cmd::Stop) => {
                            media = None;
                            if let Some(s) = sink.take() {
                                s.stop();
                            }
                        }
                        Ok(Cmd::Spectrum(enabled)) => {
                            spectrum_on.store(enabled, Ordering::Relaxed);
                            if let Ok(mut slot) = meter.lock() { slot.take(); }
                        }
                        Err(RecvTimeoutError::Timeout) => {}
                        Err(RecvTimeoutError::Disconnected) => break,
                    }
                    if tick.elapsed() >= Duration::from_millis(if metering || change_armed.load(Ordering::Relaxed) { 35 } else { 150 }) {
                        tick = std::time::Instant::now();
                        if timeline {
                            if let Some((_, length, _)) = &media {
                                let ms = position.load(Ordering::Relaxed);
                                let running = ms > 0 && sink.as_ref().is_some_and(|s| !s.is_paused());
                                if last_position != Some((ms / 150, running)) {
                                    last_position = Some((ms / 150, running));
                                    let _ = app.emit("track-position", (current_id, ms, length.as_millis() as u64, running));
                                }
                            }
                        }
                        if track_ending.swap(false, Ordering::Relaxed) && sink.is_some() {
                            let _ = app.emit("track-ending", current_id);
                        }
                        if change_started.swap(false, Ordering::Relaxed) {
                            handing_off = true;
                            let _ = app.emit("record-changing", current_id);
                        }
                        if groove_started.load(Ordering::Relaxed) && media.take().is_some() {
                            if groove_duration.load(Ordering::Relaxed) > 0 { let _ = app.emit("runout-started", current_id); }
                        }
                        if metering && sink.as_ref().is_some_and(|s| !s.is_paused() && !s.empty()) {
                            let levels = meter.lock().ok().and_then(|mut slot| slot.take());
                            if let Some(levels) = levels {
                                let _ = app.emit("audio-spectrum", (current_id, levels));
                            }
                        }
                        if !handing_off && sink.as_ref().is_some_and(|s| s.empty()) {
                            sink = None;
                            media = None;
                            let _ = app.emit("track-ended", current_id);
                        } else if sink.as_ref().is_some_and(|s| s.get_pos() >= Duration::from_secs(10)) || position.load(Ordering::Relaxed) >= 10_000 {
                            if let Some(id) = cover_intro.take() {
                                let _ = app.emit("cover-intro-ended", id);
                            }
                        }
                    }
                }
            })
            .expect("failed to spawn audio thread");
        Self { tx: Mutex::new(tx), meter_windows: Mutex::default(), bus }
    }

    pub fn set_meter(&self, window: &str, enabled: bool) {
        let mut windows = self.meter_windows.lock().unwrap();
        let was_active = !windows.is_empty();
        if enabled { windows.insert(window.to_owned()); } else { windows.remove(window); }
        let active = !windows.is_empty();
        if active != was_active { self.send(Cmd::Spectrum(active)); }
    }

    pub fn send(&self, cmd: Cmd) {
        if let Ok(tx) = self.tx.lock() {
            let _ = tx.send(cmd);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::Decoder;
    use std::io::Cursor;

    #[test]
    fn waveform_preserves_quiet_and_loud_sections_after_compaction() {
        let samples = (0..10001).map(|i| if i < 5000 { 0 } else { i16::MIN });
        let bars = super::waveform_bars(samples, 2);
        assert_eq!(bars.len(), 180);
        assert!(bars[..89].iter().all(|v| *v == 0));
        assert!(bars[91..].iter().all(|v| *v == 255));
    }

    #[test]
    fn the_cover_cue_fires_once_two_seconds_before_the_music_ends() {
        use super::*;
        let ending = Arc::new(AtomicBool::new(false));
        let samples = rodio::buffer::SamplesBuffer::new(2, 1000, vec![0i16; 10000]);
        let mut music = music_source(samples, None, Duration::ZERO, Default::default(), Meter::default(), Default::default(), ending.clone());
        assert_eq!(music.by_ref().take(6000).count(), 6000);
        assert!(!ending.load(Ordering::Relaxed));
        music.next();
        assert!(ending.swap(false, Ordering::Relaxed));
        assert_eq!(music.count(), 3999);
        assert!(!ending.load(Ordering::Relaxed));
    }

    #[test]
    fn seeking_an_mp3_starts_its_clock_at_the_requested_offset_and_pausing_freezes_it() {
        use super::*;
        let mut decoder = Decoder::new(Cursor::new(include_bytes!("../../assets/Muso_Needle_drop2.mp3").as_slice())).unwrap();
        let at = Duration::from_millis(200);
        decoder.try_seek(at).unwrap();
        let clock = Arc::new(AtomicU64::new(200));
        let source = music_source(decoder, None, at, clock.clone(), Meter::default(), Default::default(), Default::default());
        let (sink, mut output) = Sink::new_idle();
        sink.pause();
        sink.append(source);
        output.by_ref().take(8000).for_each(drop);
        assert_eq!(clock.load(Ordering::Relaxed), 200);
        sink.play();
        output.take(12000).for_each(drop);
        assert!(clock.load(Ordering::Relaxed) > 250);
    }

    #[test]
    fn tv_keeps_the_meter_running_when_the_controller_stops_listening() {
        let (tx, rx) = super::channel();
        let player = super::Player {
            tx: std::sync::Mutex::new(tx),
            meter_windows: Default::default(),
            bus: super::AudioBus::with_format(2, 44100),
        };
        player.set_meter("main", true);
        assert!(matches!(rx.try_recv(), Ok(super::Cmd::Spectrum(true))));
        player.set_meter("presenter", true);
        player.set_meter("main", false);
        assert!(rx.try_recv().is_err());
        player.set_meter("presenter", false);
        assert!(matches!(rx.try_recv(), Ok(super::Cmd::Spectrum(false))));
    }

    #[test]
    fn silent_mp3_channels_at_the_end_of_the_bit_reservoir_play_in_full() {
        // A 32 kbps MPEG-1 Layer III stereo frame has 68 bytes of main data.
        // The first channel uses all 544 bits. The remaining channels need zero bits.
        let mut frame = [0u8; 104];
        frame[..4].copy_from_slice(&[0xff, 0xfb, 0x10, 0]);
        frame[6..8].copy_from_slice(&544u16.to_be_bytes());
        frame[36..].fill(0xff);
        let decoded = Decoder::new(Cursor::new(frame.repeat(8))).unwrap();
        assert_eq!(decoded.count(), 8 * 1152 * 2);
    }
}
