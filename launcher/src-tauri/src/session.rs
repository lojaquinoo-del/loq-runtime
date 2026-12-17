//! The last game in numbers: what the engine logs about frames and video
//! memory, plus this computer's own readings. It leaves the computer only through `crate::sharing`.
use crate::sensors::Sample;
use serde::{Deserialize, Serialize};
use std::{collections::HashMap, fs, path::{Path, PathBuf}, sync::{Arc, Mutex, mpsc}, time::{Duration, Instant, SystemTime, UNIX_EPOCH}};

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Share {
    pub name: String,
    pub cpu: f64,
}

/// A step of the engine's own timing, in ms of work per frame.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Step {
    pub name: String,
    pub ms: f64,
}

/// One option of the engine's automatic test against the turns without it
/// right before and after, averaged over its turns.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Trial {
    pub arm: String,
    pub turns: u32,
    /// Of them, those where the option was the faster one.
    pub faster: u32,
    pub fps: f64,
    pub base_fps: f64,
    pub long: f64,
    pub base_long: f64,
    pub card_mb: f64,
    pub base_card_mb: f64,
}

/// Anything that was not measured stays absent.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Session {
    pub ended: u64,
    pub seconds: u64,
    pub fps: Option<f64>,
    /// The slowest stretch between two engine reports.
    pub worst_fps: Option<f64>,
    /// The worst 99th percentile of a frame's time, in ms.
    pub slow_frame_ms: Option<f64>,
    pub hitches: u64,
    pub vram_peak_mb: Option<u64>,
    pub vram_budget_mb: Option<u64>,
    /// Percent of the engine's own checks with the memory full.
    pub vram_full: Option<f64>,
    pub gpu: Option<f64>,
    pub gpu_watts: Option<f64>,
    pub gpu_temperature: Option<f64>,
    pub cpu: Option<f64>,
    pub cpu_mhz: Option<f64>,
    pub ram_free_min: Option<f64>,
    pub engine_cpu: Option<f64>,
    /// Least RAM plus pagefile that Windows still had to give, in MB.
    pub commit_free_min_mb: Option<u64>,
    /// Game file with records that could not be unpacked.
    pub damaged_file: Option<String>,
    pub damaged_records: u64,
    /// Changes the autopilot made, and its lightest step (0: it never ran).
    #[serde(default)]
    pub pilot_moves: u64,
    #[serde(default)]
    pub pilot_lightest: u64,
    /// Frames over 150 ms, which are felt as a freeze.
    #[serde(default)]
    pub long_hitches: u64,
    /// Objects drawn and ms spent preparing them, averaged over the frames.
    #[serde(default)]
    pub draws: Option<f64>,
    #[serde(default)]
    pub prepare_ms: Option<f64>,
    /// Streamed textures moved to give video memory back, in MB.
    #[serde(default)]
    pub moved_mb: Option<u64>,
    /// Seconds with the game's world on screen, without menus and loading.
    #[serde(default)]
    pub play_seconds: u64,
    /// Most video memory that the engine's copies held without using it.
    #[serde(default)]
    pub idle_copies_mb: Option<u64>,
    /// Copies that got a buffer of their own, and the ms that making them took.
    #[serde(default)]
    pub own_copies: Option<(u64, u64)>,
    /// Results of the automatic test, if this game was one.
    #[serde(default)]
    pub trials: Vec<Trial>,
    /// Where the engine's work per frame went, the dearest first.
    #[serde(default)]
    pub steps: Vec<Step>,
    /// Only while the game's world was on screen: percent of the readings where
    /// heat, or the power limit, held the card back, and those on battery.
    #[serde(default)]
    pub held_heat: Option<f64>,
    #[serde(default)]
    pub held_power: Option<f64>,
    #[serde(default)]
    pub on_battery: Option<f64>,
    #[serde(default)]
    pub play_watts: Option<f64>,
    #[serde(default)]
    pub watts_limit: Option<f64>,
    #[serde(default)]
    pub play_gpu_mhz: Option<f64>,
    #[serde(default)]
    pub play_cpu_mhz: Option<f64>,
    pub others: Vec<Share>,
    pub boosted: bool,
    /// The settings used, as `key=value`.
    pub settings: Vec<String>,
}

#[derive(Default)]
struct Mean(f64, u32);
impl Mean {
    fn add(&mut self, value: Option<f64>) {
        if let Some(value) = value {
            self.0 += value;
            self.1 += 1;
        }
    }
    fn get(&self) -> Option<f64> {
        (self.1 > 0).then(|| (self.0 / f64::from(self.1) * 10.0).round() / 10.0)
    }
}

/// The number right after `label`.
fn after(text: &str, label: &str) -> Option<f64> {
    let mut from = 0;
    while let Some(at) = text[from..].find(label) {
        let start = from + at;
        let rest = text[start + label.len()..].trim_start();
        // `card_mb=` must not match inside `other_card_mb=`.
        if !text[..start].ends_with(|c: char| c.is_alphanumeric() || c == '_') {
            let end = rest.find(|c: char| !c.is_ascii_digit() && c != '.').unwrap_or(rest.len());
            return rest[..end].trim_end_matches('.').parse().ok();
        }
        from = start + label.len();
    }
    None
}

/// Some five seconds of frames, kept once the engine has said what was drawn.
struct Stretch {
    frames: f64,
    us: f64,
    slow: Option<f64>,
    steps: Vec<(String, f64)>,
}

struct Turn {
    arm: String,
    fps: f64,
    long: f64,
    card_mb: f64,
}

/// Each option's turn counts only between two base turns: a street changes by
/// the minute, so what stands beside it is what it is compared with.
fn trials(turns: &[Turn]) -> Vec<Trial> {
    let mut list: Vec<Trial> = Vec::new();
    for w in turns.windows(3) {
        let [before, turn, after] = w else { continue };
        if before.arm != "base" || after.arm != "base" || turn.arm == "base" {
            continue;
        }
        let mean = |of: fn(&Turn) -> f64| (of(before) + of(after)) / 2.0;
        let at = list.iter().position(|t| t.arm == turn.arm).unwrap_or_else(|| {
            list.push(Trial { arm: turn.arm.clone(), ..Trial::default() });
            list.len() - 1
        });
        let trial = &mut list[at];
        trial.turns += 1;
        trial.faster += u32::from(turn.fps > mean(|t| t.fps));
        trial.fps += turn.fps;
        trial.base_fps += mean(|t| t.fps);
        trial.long += turn.long;
        trial.base_long += mean(|t| t.long);
        trial.card_mb += turn.card_mb;
        trial.base_card_mb += mean(|t| t.card_mb);
    }
    for t in &mut list {
        let n = f64::from(t.turns);
        for value in [&mut t.fps, &mut t.base_fps, &mut t.long, &mut t.base_long, &mut t.card_mb, &mut t.base_card_mb] {
            *value = (*value / n * 10.0).round() / 10.0;
        }
    }
    list
}

#[derive(Default)]
struct Totals {
    turns: Vec<Turn>,
    pending: Option<Stretch>,
    steps: HashMap<String, f64>,
    steps_frames: f64,
    idle_copies: Option<u64>,
    own_copies: Option<(u64, u64)>,
    frames: f64,
    time: f64,
    worst: Option<f64>,
    slow: Option<f64>,
    hitches: u64,
    vram: Option<(u64, u64)>,
    checks: f64,
    full: f64,
    gpu: Mean,
    watts: Mean,
    temperature: Option<f64>,
    cpu: Mean,
    mhz: Mean,
    ram_free: Option<f64>,
    programs: HashMap<String, f64>,
    rounds: u32,
    commit_free: Option<u64>,
    long_hitches: u64,
    draws: Mean,
    prepare: Mean,
    moved: Option<u64>,
    damaged: Option<String>,
    pilot_steps: u64,
    pilot_lightest: u64,
    damaged_records: u64,
    playing: bool,
    held_heat: Mean,
    held_power: Mean,
    on_battery: Mean,
    play_watts: Mean,
    watts_limit: Mean,
    play_gpu_mhz: Mean,
    play_cpu_mhz: Mean,
}

fn least(old: Option<f64>, new: f64) -> Option<f64> {
    Some(old.map_or(new, |old| old.min(new)))
}
fn most(old: Option<f64>, new: f64) -> Option<f64> {
    Some(old.map_or(new, |old| old.max(new)))
}

impl Totals {
    fn commit(&mut self) {
        let Some(stretch) = self.pending.take() else { return };
        self.frames += stretch.frames;
        self.time += stretch.us / 1e6;
        // A few frames are a loading screen, not a stretch of play.
        if stretch.us >= 1e6 && stretch.frames >= 10.0 {
            self.worst = least(self.worst, stretch.frames * 1e6 / stretch.us);
            if let Some(ms) = stretch.slow {
                self.slow = most(self.slow, ms);
            }
        }
        if !stretch.steps.is_empty() {
            self.steps_frames += stretch.frames;
            for (name, ms) in stretch.steps {
                *self.steps.entry(name).or_default() += ms * stretch.frames;
            }
        }
    }

    fn line(&mut self, text: &str) {
        if text.contains("times between presents over") {
            let (Some(frames), Some(us)) = (after(text, "presents over"), after(text, "total interval")) else { return };
            if frames <= 0.0 || us <= 0.0 {
                return;
            }
            self.commit();
            self.pending = Some(Stretch { frames, us, slow: after(text, "99th"), steps: Vec::new() });
        } else if text.contains("card memory summary") {
            let whole = |label| after(text, label).map(|value| value as u64);
            if let (Some(used), Some(budget)) = (whole("card_mb="), whole("budget_mb="))
                && budget > 0
                && self.vram.is_none_or(|(old, _)| used > old)
            {
                self.vram = Some((used, budget));
            }
            if let Some(free) = whole("pc_commit_free_mb=") {
                self.commit_free = Some(self.commit_free.map_or(free, |old| old.min(free)));
            }
            if let (Some(checks), Some(full)) = (after(text, "budget_samples="), after(text, "at_budget_samples=")) {
                self.checks += checks;
                self.full += full;
            }
            // Counted by the engine since the game started.
            if let Some(moved) = whole("moved_mb=") {
                self.moved = Some(moved);
            }
            if let (Some(count), Some(ms)) = (whole("own_copies="), whole("own_copies_ms=")) {
                self.own_copies = Some((count, ms));
            }
            if let (Some(live), Some(kept)) = (whole("copy_heaps_live_mb="), whole("copy_heaps_kept_mb=")) {
                let idle = kept.saturating_sub(live);
                self.idle_copies = Some(self.idle_copies.map_or(idle, |old| old.max(idle)));
            }
        } else if text.contains(" ms/frame (") {
            // "15.9 fps, 62.7 ms/frame (23.4 ms preparing: ...), 6311 draws/frame; ..."
            let draws = text.split_once(" draws/frame").and_then(|(head, _)| head.rsplit(' ').next()?.parse::<f64>().ok());
            self.playing = draws.is_some_and(|draws| draws >= 1000.0);
            // A menu or a loading screen draws next to nothing.
            if draws.is_some_and(|n| n >= 500.0) {
                self.draws.add(draws);
                self.prepare.add(after(text, "ms/frame ("));
                self.commit();
            } else if draws.is_some() {
                self.pending = None;
            }
        } else if let Some((_, steps)) = text.split_once("frame x-ray, ").and_then(|(_, rest)| rest.split_once(" frames: ")) {
            if let Some(stretch) = &mut self.pending {
                stretch.steps = steps.split_whitespace().filter_map(|step| {
                    let (name, value) = step.split_once('=')?;
                    Some((name.chars().take(24).collect(), value.split('(').next()?.parse().ok()?))
                }).collect();
            }
        } else if let Some((_, turn)) = text.split_once("autolab        arm=") {
            if let (Some(arm), Some(fps), Some(long), Some(card_mb)) =
                (turn.split_whitespace().next(), after(turn, "fps="), after(turn, "long="), after(turn, "card_mb="))
            {
                self.turns.push(Turn { arm: arm.chars().take(16).collect(), fps, long, card_mb });
            }
        } else if text.contains("autopilot      step") {
            // The first line is the starting step, not a change.
            self.pilot_steps += 1;
            self.pilot_lightest = self.pilot_lightest.max(after(text, "autopilot      step").unwrap_or(0.0) as u64);
        } else if text.contains("dstorage: request failed: zlib")
            && let Some((name, _)) = text.split_once("archive=\"").and_then(|(_, rest)| rest.split_once('"'))
        {
            // The engine has already read the record twice by now.
            self.damaged.get_or_insert_with(|| name.chars().take(80).collect());
            self.damaged_records += 1;
        } else if text.contains("hitch: frame interval exceeded threshold") {
            self.hitches += 1;
            self.long_hitches += u64::from(after(text, "dt_ms=").is_some_and(|ms| ms >= 150.0));
        }
    }

    fn sample(&mut self, sample: &Sample) {
        self.gpu.add(sample.gpu_usage.value);
        self.watts.add(sample.gpu_watts.value);
        self.cpu.add(sample.cpu_usage.value);
        self.mhz.add(sample.cpu_mhz.value);
        if self.playing {
            // NVML: 0x8 and 0x40 hardware slowdown, 0x20 driver heat limit; 0x4 and 0x80 power.
            let share = |mask: u64| sample.gpu_held.value.map(|bits| if bits as u64 & mask != 0 { 100.0 } else { 0.0 });
            self.held_heat.add(share(0x68));
            self.held_power.add(share(0x84));
            self.on_battery.add(sample.on_battery.map(|on| if on { 100.0 } else { 0.0 }));
            self.play_watts.add(sample.gpu_watts.value);
            self.watts_limit.add(sample.gpu_watts_limit.value);
            self.play_gpu_mhz.add(sample.gpu_mhz.value);
            self.play_cpu_mhz.add(sample.cpu_mhz.value);
        }
        if let Some(value) = sample.gpu_temperature.value {
            self.temperature = most(self.temperature, value);
        }
        if let (Some(total), Some(used)) = (sample.ram_total.value, sample.ram_used.value) {
            self.ram_free = least(self.ram_free, total - used);
        }
    }

    fn programs(&mut self, list: &[crate::sensors::Program]) {
        if list.iter().all(|program| program.cpu.is_none()) {
            return;
        }
        self.rounds += 1;
        for program in list {
            *self.programs.entry(program.name.to_lowercase()).or_default() += program.cpu.unwrap_or_default();
        }
    }

    fn finish(&mut self) -> Session {
        self.commit();
        let round = |value: f64| (value * 10.0).round() / 10.0;
        let mut steps: Vec<_> = self.steps.iter()
            .map(|(name, sum)| Step { name: name.clone(), ms: round(sum / self.steps_frames.max(1.0)) })
            .filter(|step| step.ms >= 0.1)
            .collect();
        steps.sort_by(|a, b| b.ms.total_cmp(&a.ms).then_with(|| a.name.cmp(&b.name)));
        steps.truncate(24);
        let share = |total: f64| round(total / f64::from(self.rounds.max(1)));
        let mut others: Vec<_> = self.programs.iter()
            .filter(|(name, _)| !matches!(name.as_str(), "vodka.exe" | "larp.exe" | "loq-runtime.exe"))
            .map(|(name, total)| Share { name: name.clone(), cpu: share(*total) })
            .filter(|program| program.cpu >= 1.0)
            .collect();
        others.sort_by(|a, b| b.cpu.total_cmp(&a.cpu).then_with(|| a.name.cmp(&b.name)));
        others.truncate(4);
        Session {
            fps: (self.time > 0.0).then(|| round(self.frames / self.time)),
            worst_fps: self.worst.map(round),
            slow_frame_ms: self.slow,
            hitches: self.hitches,
            long_hitches: self.long_hitches,
            draws: self.draws.get().map(f64::round),
            prepare_ms: self.prepare.get(),
            moved_mb: self.moved,
            play_seconds: self.time.round() as u64,
            idle_copies_mb: self.idle_copies,
            own_copies: self.own_copies,
            trials: trials(&self.turns),
            steps,
            vram_peak_mb: self.vram.map(|v| v.0),
            vram_budget_mb: self.vram.map(|v| v.1),
            vram_full: (self.checks > 0.0).then(|| round(100.0 * self.full / self.checks)),
            gpu: self.gpu.get(),
            gpu_watts: self.watts.get(),
            gpu_temperature: self.temperature,
            cpu: self.cpu.get(),
            cpu_mhz: self.mhz.get(),
            ram_free_min: self.ram_free,
            engine_cpu: self.programs.get("vodka.exe").or_else(|| self.programs.get("larp.exe")).map(|total| share(*total)),
            others,
            commit_free_min_mb: self.commit_free,
            damaged_file: self.damaged.clone(),
            damaged_records: self.damaged_records,
            pilot_moves: self.pilot_steps.saturating_sub(1),
            pilot_lightest: self.pilot_lightest,
            held_heat: self.held_heat.get(),
            held_power: self.held_power.get(),
            on_battery: self.on_battery.get(),
            play_watts: self.play_watts.get(),
            watts_limit: self.watts_limit.get(),
            play_gpu_mhz: self.play_gpu_mhz.get(),
            play_cpu_mhz: self.play_cpu_mhz.get(),
            ..Session::default()
        }
    }
}

fn path(base: &Path) -> PathBuf {
    base.join("last-session.json")
}

/// Measures from the start of the game until `finish`.
pub struct Recorder {
    lines: Mutex<crate::sharing::Lines>,
    totals: Arc<Mutex<Totals>>,
    started: Instant,
    // Dropping the sender ends the thread at once.
    _stop: mpsc::Sender<()>,
}

impl Recorder {
    pub fn start() -> Self {
        let totals = Arc::new(Mutex::new(Totals::default()));
        let (stop, stopped) = mpsc::channel();
        let shared = totals.clone();
        std::thread::spawn(move || {
            let mut round = 0u32;
            // Few, cheap readings: the report must not cost frames.
            while stopped.recv_timeout(Duration::from_secs(5)) == Err(mpsc::RecvTimeoutError::Timeout) {
                let sample = crate::platform::sensors::sample();
                shared.lock().unwrap().sample(&sample);
                if round.is_multiple_of(3)
                    && let Ok(list) = crate::platform::sensors::program_load()
                {
                    shared.lock().unwrap().programs(&list);
                }
                round += 1;
            }
        });
        Self { lines: Mutex::default(), totals, started: Instant::now(), _stop: stop }
    }

    pub fn line(&self, text: &str) {
        self.totals.lock().unwrap().line(text);
        self.lines.lock().unwrap().add(text);
    }

    /// A game that closed before any frame report leaves the older one alone.
    pub fn finish(self, base: &Path, boosted: bool, settings: Vec<String>) -> anyhow::Result<bool> {
        let mut session = self.totals.lock().unwrap().finish();
        if session.fps.is_none() {
            return Ok(false);
        }
        session.seconds = self.started.elapsed().as_secs();
        session.ended = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_secs();
        session.boosted = boosted;
        session.settings = settings;
        fs::write(path(base), serde_json::to_vec(&session)?)?;
        remember(base, session)?;
        crate::sharing::after_game(base, self.lines.into_inner().unwrap().take());
        Ok(true)
    }
}

fn history_path(base: &Path) -> PathBuf {
    base.join("session-history.json")
}

fn history(base: &Path) -> Vec<Session> {
    fs::read(history_path(base)).ok().and_then(|bytes| serde_json::from_slice(&bytes).ok()).unwrap_or_default()
}

/// Newest first. Under three minutes there is too little play to compare.
fn remember(base: &Path, session: Session) -> anyhow::Result<()> {
    if session.play_seconds < 180 {
        return Ok(());
    }
    let mut list = history(base);
    list.insert(0, session);
    list.truncate(12);
    Ok(fs::write(history_path(base), serde_json::to_vec(&list)?)?)
}

#[tauri::command]
pub fn session_history(state: tauri::State<'_, crate::Launcher>) -> Vec<Session> {
    history(&state.base)
}

pub(crate) fn last(base: &Path) -> Option<Session> {
    serde_json::from_slice(&fs::read(path(base)).ok()?).ok()
}

#[tauri::command]
pub fn last_session(state: tauri::State<'_, crate::Launcher>) -> Option<Session> {
    last(&state.base)
}

#[cfg(test)]
mod tests {
    use super::*;

    const FRAMES: &str = "INFO times between presents over 300 frames: shortest 20.1 ms, median 33.3, 95th percentile 60.2, 99th 88.4, longest 120.0; change from one to the next: median 1.0 ms, 95th percentile 9.0, largest 50.0; total interval 10000000 us";

    #[test]
    fn engine_lines_become_totals() {
        let mut totals = Totals::default();
        totals.line(FRAMES);
        totals.line("times between presents over 120 frames: shortest 1.0 ms, median 80.0, 95th percentile 90.0, 99th 140.5, longest 200.0; change from one to the next: median 1.0 ms; total interval 10000000 us");
        totals.line("times between presents over 2 frames: 99th 9000.0; total interval 9000000 us");
        totals.line("INFO card memory summary pools=Copies 947, Geometry 892 free_in_layer_heaps_mb=333 card_mb=5427 budget_mb=5120 target_mb=5017 budget_samples=200 over_target_samples=150 at_budget_samples=50");
        totals.line("card memory summary card_mb=4000 budget_mb=5120 budget_samples=200 at_budget_samples=0");
        totals.line("WARN hitch: frame interval exceeded threshold dt_ms=90");
        totals.line("unrelated 60 fps");
        let session = totals.finish();
        assert_eq!((session.fps, session.worst_fps, session.slow_frame_ms), (Some(14.6), Some(12.0), Some(140.5)));
        assert_eq!((session.vram_peak_mb, session.vram_budget_mb, session.vram_full), (Some(5427), Some(5120), Some(12.5)));
        assert_eq!(session.hitches, 1);
        assert_eq!(session.gpu, None);
    }

    #[test]
    fn the_cost_of_frames_and_of_moving_textures_is_kept() {
        let mut totals = Totals::default();
        for line in [
            "INFO larp_gpu::host: 30.0 fps, 33.3 ms/frame (0.2 ms preparing: copies 0.0 ms 0.0 MB; 0.0 ms on the GPU; 0.0 ms copying back 0.0 MB), 11 draws/frame; dropped per frame: 0",
            "INFO larp_gpu::host: 15.9 fps, 62.7 ms/frame (23.4 ms preparing: copies 1.2 ms 1.1 MB; 0.0 ms on the GPU; 0.2 ms copying back 0.0 MB), 6311 draws/frame; dropped per frame: 0",
            "card memory summary card_mb=5430 budget_mb=5152 removed_mb=9 moved=42406 moved_mb=6957 dropped=466",
            "WARN larp_gpu::host: hitch: frame interval exceeded threshold dt_ms=72.2 present_ms=1.4",
            "WARN larp_gpu::host: hitch: frame interval exceeded threshold dt_ms=368.6 present_ms=1.4",
        ] {
            totals.line(line);
        }
        let session = totals.finish();
        assert_eq!((session.draws, session.prepare_ms, session.moved_mb), (Some(6311.0), Some(23.4), Some(6957)));
        assert_eq!((session.hitches, session.long_hitches), (2, 1));
    }

    #[test]
    fn menus_leave_the_rate_alone_and_steps_are_weighed_by_frames() {
        let mut totals = Totals::default();
        let play = |totals: &mut Totals, frames: u32, steps: &str, draws: u32| {
            totals.line(&format!("INFO times between presents over {frames} frames: 99th 50.0, longest 60.0; total interval 5000000 us"));
            totals.line(&format!("INFO larp_gpu::xray: frame x-ray, ms(calls) per frame over {frames} frames: {steps}"));
            totals.line(&format!("INFO larp_gpu::host: 1.0 fps, 1.0 ms/frame (9.0 ms preparing: copies 0.0 ms), {draws} draws/frame; dropped"));
        };
        play(&mut totals, 150, "steps=99.00(1.0)", 3);
        play(&mut totals, 100, "steps=8.00(60.1) translate_threads=40.50 host_call=1.00(2.0)", 5000);
        play(&mut totals, 50, "steps=2.00(60.1) host_call=1.00(2.0)", 2000);
        totals.line("card memory summary card_mb=1 budget_mb=2 copy_heaps_live_mb=500 copy_heaps_kept_mb=900");
        totals.line("card memory summary card_mb=1 budget_mb=2 copy_heaps_live_mb=600 copy_heaps_kept_mb=700 own_copies=50 own_copies_ms=12");
        let session = totals.finish();
        assert_eq!((session.fps, session.worst_fps, session.play_seconds, session.idle_copies_mb), (Some(15.0), Some(10.0), 10, Some(400)));
        assert_eq!(session.own_copies, Some((50, 12)));
        let steps: Vec<_> = session.steps.iter().map(|s| (s.name.as_str(), s.ms)).collect();
        assert_eq!(steps, [("translate_threads", 27.0), ("steps", 6.0), ("host_call", 1.0)]);
    }

    #[test]
    fn an_option_is_compared_with_the_turns_beside_it() {
        let mut totals = Totals::default();
        let mut turn = |arm: &str, fps: f64, card: u32| totals.line(&format!(
            "autolab        arm={arm} fps={fps:.2} p95_ms=60.0 long=1 draws=5000 card_mb={card} seconds=22.0"));
        turn("base", 20.0, 5000);
        turn("cores", 24.0, 5000);
        // The street gets heavier: the next option is not blamed for it.
        turn("base", 10.0, 5200);
        turn("trees", 9.0, 5400);
        turn("base", 10.0, 5200);
        turn("cores", 9.0, 5200);
        turn("base", 10.0, 5200);
        turn("frames", 10.0, 5600);
        let list = totals.finish().trials;
        assert_eq!(list.iter().map(|t| (t.arm.as_str(), t.turns, t.faster, t.fps, t.base_fps)).collect::<Vec<_>>(),
            [("cores", 2, 1, 16.5, 12.5), ("trees", 1, 0, 9.0, 10.0)]);
        assert_eq!((list[1].card_mb, list[1].base_card_mb, list[1].long), (5400.0, 5200.0, 1.0));
    }

    #[test]
    fn the_history_keeps_the_newest_games_long_enough_to_compare() {
        let dir = tempfile::tempdir().unwrap();
        assert!(history(dir.path()).is_empty());
        for seconds in [60, 200, 300] {
            remember(dir.path(), Session { play_seconds: seconds, ..Session::default() }).unwrap();
        }
        assert_eq!(history(dir.path()).iter().map(|s| s.play_seconds).collect::<Vec<_>>(), [300, 200]);
        for _ in 0..20 {
            remember(dir.path(), Session { play_seconds: 999, ..Session::default() }).unwrap();
        }
        assert_eq!(history(dir.path()).len(), 12);
    }

    #[test]
    fn the_autopilot_is_counted() {
        let mut totals = Totals::default();
        assert_eq!(totals.finish().pilot_lightest, 0);
        for line in [
            "autopilot      step 4 of 6 at - fps, limit 30: draw distance 30%, crowd and traffic 25%",
            "autopilot      step 5 of 6 at 18.2 fps, limit 30: draw distance 30%, crowd and traffic 10%",
            "autopilot      step 4 of 6 at 30.0 fps, limit 30: draw distance 30%, crowd and traffic 25%",
        ] {
            totals.line(line);
        }
        let session = totals.finish();
        assert_eq!((session.pilot_moves, session.pilot_lightest), (2, 5));
    }

    #[test]
    fn damaged_records_and_the_least_commit_are_kept() {
        let mut totals = Totals::default();
        totals.line("card memory summary pc_ram_free_mb=1956 pc_commit_free_mb=3319 card_mb=5255 budget_mb=5152");
        totals.line("card memory summary pc_ram_free_mb=1200 pc_commit_free_mb=286 card_mb=5255 budget_mb=5152");
        totals.line("card memory summary pc_ram_free_mb=1956 pc_commit_free_mb=900 card_mb=5255 budget_mb=5152");
        // A retry alone may still succeed.
        totals.line("dstorage: retried archive read with zlib-rs archive=\"levels.rpf\" offset=1 recovered=true");
        assert_eq!(totals.finish().damaged_file, None);
        for _ in 0..2 {
            totals.line("dstorage: request failed: zlib (unknown compression method) options=0x1 archive=\"levels.rpf\" offset=38685593728");
        }
        let session = totals.finish();
        assert_eq!((session.commit_free_min_mb, session.damaged_file.as_deref(), session.damaged_records), (Some(286), Some("levels.rpf"), 2));
    }

    #[test]
    fn other_programs_are_averaged_and_the_game_is_kept_apart() {
        let program = |name: &str, cpu| crate::sensors::Program { name: name.into(), count: 1, memory: 1, cpu };
        let mut totals = Totals::default();
        totals.programs(&[program("chrome.exe", None)]);
        totals.programs(&[program("vodka.exe", Some(50.0)), program("chrome.exe", Some(20.0)), program("idle.exe", Some(0.1))]);
        totals.programs(&[program("vodka.exe", Some(60.0)), program("Chrome.exe", Some(10.0))]);
        let session = totals.finish();
        assert_eq!(session.engine_cpu, Some(55.0));
        assert_eq!(session.others, [Share { name: "chrome.exe".into(), cpu: 15.0 }]);
    }

    #[test]
    fn a_report_survives_the_disk_and_an_empty_game_writes_none() {
        let temp = tempfile::tempdir().unwrap();
        assert!(!Recorder::start().finish(temp.path(), false, vec![]).unwrap());
        assert!(!path(temp.path()).exists());
        let recorder = Recorder::start();
        recorder.line(FRAMES);
        assert!(recorder.finish(temp.path(), true, vec!["a=b".into()]).unwrap());
        let read: Session = serde_json::from_slice(&fs::read(path(temp.path())).unwrap()).unwrap();
        assert_eq!((read.fps, read.boosted, read.settings), (Some(30.0), true, vec!["a=b".to_string()]));
    }

    #[test]
    fn heat_power_and_battery_count_only_in_the_world() {
        let mut totals = Totals::default();
        let mut sample = crate::platform::sensors::sample();
        sample.gpu_held = crate::sensors::Reading::ok(0x24 as f64, "");
        sample.on_battery = Some(false);
        totals.sample(&sample);
        assert_eq!(totals.finish().held_heat, None);
        totals.line("INFO larp_gpu::host: 8.0 fps, 1.0 ms/frame (9.0 ms preparing: copies 0.0 ms), 8000 draws/frame; dropped");
        totals.sample(&sample);
        sample.gpu_held = crate::sensors::Reading::ok(0.0, "");
        totals.sample(&sample);
        let s = totals.finish();
        assert_eq!((s.held_heat, s.held_power, s.on_battery), (Some(50.0), Some(50.0), Some(0.0)));
    }
}
