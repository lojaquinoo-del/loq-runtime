//! Sends the report of a finished game to the LOQ Runtime server. Only while the
//! player keeps it on. Measurements and settings only: no names, folders, saves,
//! or other programs.
use std::collections::hash_map::RandomState;
use std::collections::VecDeque;
use std::fs;
use std::hash::{BuildHasher, Hasher};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use anyhow::{Context, Result, ensure};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::session::Session;

const SERVER: &str = "https://rustic-olive-goat-96.hostingersite.com/";
const LINES: usize = 600;
const MOST: usize = 500_000;

/// Kept apart from the launch options, so that an imported profile never turns it on.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Sharing {
    pub on: bool,
    /// Random, made when it is first turned on. Tells two computers apart.
    id: String,
    pub sent: u64,
    pub failed: bool,
}

static GATE: Mutex<()> = Mutex::new(());

fn file(base: &Path) -> PathBuf {
    base.join("report-sharing.json")
}

fn load(base: &Path) -> Sharing {
    fs::read(file(base)).ok().and_then(|bytes| serde_json::from_slice(&bytes).ok()).unwrap_or_default()
}

fn store(base: &Path, sharing: &Sharing) -> Result<()> {
    Ok(crate::settings::atomic_write(&file(base), &serde_json::to_vec(sharing)?)?)
}

fn change(base: &Path, edit: impl FnOnce(&mut Sharing)) -> Result<Sharing> {
    let _gate = GATE.lock().unwrap_or_else(|e| e.into_inner());
    let mut sharing = load(base);
    edit(&mut sharing);
    store(base, &sharing)?;
    Ok(sharing)
}

fn new_id() -> String {
    let word = || {
        let mut hasher = RandomState::new().build_hasher();
        hasher.write_u128(SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_nanos());
        hasher.finish()
    };
    format!("{:016x}{:016x}", word(), word())
}

/// The engine's own measurements, by the start of their text. Nothing else in the log is kept.
fn measured(text: &str) -> Option<&str> {
    const KINDS: [&str; 6] = [
        "larp_gpu::cardmem: card memory summary",
        "larp_gpu::xray: frame x-ray",
        "larp_gpu::dlssfg: DLSS frame generation: running",
        "larp_gpu::descriptor::host: dynamic descriptor slots",
        "larp_gpu::host: times between presents",
        "larp_gpu::host: ",
    ];
    let at = KINDS.iter().find_map(|kind| text.find(kind))?;
    let line = &text[at..];
    if line.starts_with("larp_gpu::host: ") && !line.contains(" fps, ") && !line.contains("times between presents") {
        return None;
    }
    (line.len() < 2500 && !line.contains('\\')).then_some(line)
}

#[derive(Default)]
pub struct Lines(VecDeque<String>);
impl Lines {
    pub fn add(&mut self, text: &str) {
        if let Some(line) = measured(text) {
            if self.0.len() == LINES {
                self.0.pop_front();
            }
            self.0.push_back(line.to_owned());
        }
    }
    pub fn take(self) -> Vec<String> {
        self.0.into()
    }
}

/// What leaves the computer.
fn payload(id: &str, session: &Session, pc: Value, mut lines: Vec<String>) -> Result<Vec<u8>> {
    let mut session = session.clone();
    session.others.clear();
    session.damaged_file = None;
    session.settings.retain(|entry| !entry.contains(['\\', '/', ':', '@']) && entry.len() < 120);
    loop {
        let body = serde_json::to_vec(&json!({
            "v": 1, "app": env!("CARGO_PKG_VERSION"), "id": id, "pc": pc, "session": session, "lines": lines,
        }))?;
        if body.len() <= MOST || lines.is_empty() {
            return Ok(body);
        }
        lines.drain(..lines.len().div_ceil(4));
    }
}

fn computer() -> Value {
    let hw = crate::hardware::detect();
    let machine = crate::platform::sensors::machine();
    let ram = crate::platform::sensors::sample().ram_total.value;
    json!({
        "gpu": hw.gpu, "vramBytes": hw.vram_bytes, "driver": hw.driver_version.or(hw.driver), "os": hw.os,
        "logicalCores": hw.logical_cores, "cpu": machine.cpu, "model": machine.model, "ramBytes": ram,
    })
}

fn post(body: Vec<u8>) -> Result<()> {
    let client = reqwest::blocking::Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(60))
        .redirect(reqwest::redirect::Policy::none())
        .user_agent(concat!("LOQ-Runtime/", env!("CARGO_PKG_VERSION")))
        .build()?;
    let status = client
        .post(SERVER)
        .header("Content-Type", "application/json")
        .body(body)
        .send()
        .context("Sending the report")?
        .status();
    ensure!(status.is_success(), "The report server answered HTTP {}", status.as_u16());
    Ok(())
}

fn send(base: &Path, lines: Vec<String>) -> Result<()> {
    let sharing = load(base);
    if !sharing.on || sharing.id.is_empty() {
        return Ok(());
    }
    let Some(session) = crate::session::last(base) else { return Ok(()) };
    let result = payload(&sharing.id, &session, computer(), lines).and_then(post);
    let now = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_secs();
    change(base, |s| {
        s.failed = result.is_err();
        if result.is_ok() {
            s.sent = now;
        }
    })?;
    result
}

/// After a game, beside everything else: the launcher never waits for the internet.
pub fn after_game(base: &Path, lines: Vec<String>) {
    if load(base).on {
        let base = base.to_owned();
        std::thread::spawn(move || {
            let _ = send(&base, lines); // The card shows a failure.
        });
    }
}

#[tauri::command]
pub fn report_sharing(state: tauri::State<'_, crate::Launcher>) -> Sharing {
    let mut sharing = load(&state.base);
    sharing.id.clear();
    sharing
}

/// A report cut off when the launcher closed, or lost to a dropped connection,
/// goes when the launcher opens again. `sent` is a time after the game ended
/// only when that game's report arrived.
fn unsent(sharing: &Sharing, session: &Session) -> bool {
    sharing.on && !sharing.id.is_empty() && session.ended > sharing.sent
}

pub fn at_start(base: &Path) {
    let base = base.to_owned();
    std::thread::spawn(move || {
        if crate::session::last(&base).is_some_and(|session| unsent(&load(&base), &session)) {
            let _ = send(&base, Vec::new());
        }
    });
}

/// Turning it on sends the last game at once, so the player sees whether it works.
#[tauri::command]
pub async fn set_report_sharing(state: tauri::State<'_, crate::Launcher>, on: bool) -> Result<Sharing, String> {
    let base = state.base.clone();
    tauri::async_runtime::spawn_blocking(move || {
        change(&base, |s| {
            s.on = on;
            s.failed = false;
            if on && s.id.is_empty() {
                s.id = new_id();
            }
        })
        .map_err(|error| format!("{error:#}"))?;
        if on {
            let _ = send(&base, Vec::new());
        }
        let mut sharing = load(&base);
        sharing.id.clear();
        Ok(sharing)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    #[test]
    fn only_a_game_after_the_last_send_is_sent_again() {
        let mut sharing = super::Sharing { on: true, id: "a".into(), sent: 100, failed: false };
        let mut session = crate::session::Session { ended: 90, ..Default::default() };
        assert!(!super::unsent(&sharing, &session));
        session.ended = 150;
        assert!(super::unsent(&sharing, &session));
        sharing.on = false;
        assert!(!super::unsent(&sharing, &session));
    }
    use super::*;

    #[test]
    fn only_measurements_are_kept_from_the_log() {
        let mut lines = Lines::default();
        for text in [
            "2026 INFO larp_gpu::host: 7.0 fps, 143.2 ms/frame, 8478 draws/frame",
            "2026 INFO larp_gpu::cardmem: card memory summary pools=Textures 1044",
            r"2026 INFO larp_gpu::streamline: DLL loaded path=C:\Users\maria\mfg.dll",
            r"2026 INFO larp_gpu::cardmem: card memory summary C:\Users\maria",
            "2026 WARN larp_gpu::host: hitch: frame interval exceeded",
            "Play - game folder of maria",
        ] {
            lines.add(text);
        }
        let kept = lines.take();
        assert_eq!(kept.len(), 2);
        assert!(kept[0].starts_with("larp_gpu::host: 7.0 fps"));
    }

    #[test]
    fn nothing_personal_leaves_the_computer_and_it_fits() {
        let session = Session {
            fps: Some(7.4),
            damaged_file: Some(r"C:\Users\maria\x".into()),
            others: vec![crate::session::Share { name: "banco-da-maria.exe".into(), cpu: 1.0 }],
            settings: vec!["upscaler_mode=native".into(), r"x=C:\Users\maria".into()],
            ..Default::default()
        };
        let body = payload("ab", &session, json!({"gpu": "RTX"}), vec!["l".repeat(2000); LINES]).unwrap();
        assert!(body.len() <= MOST);
        let text = String::from_utf8(body).unwrap();
        assert!(!text.contains("maria") && text.contains("upscaler_mode=native"));
    }

    #[test]
    fn it_is_off_until_asked_and_an_off_one_sends_nothing() {
        let dir = tempfile::tempdir().unwrap();
        assert!(!load(dir.path()).on);
        send(dir.path(), Vec::new()).unwrap();
        assert!(!file(dir.path()).exists());
        let id = new_id();
        assert!(id.len() == 32 && id.bytes().all(|b| b.is_ascii_hexdigit()) && id != new_id());
    }
}
