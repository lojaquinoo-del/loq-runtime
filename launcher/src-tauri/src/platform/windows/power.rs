//! Windows power mode "Best performance" while the game is open, plugged in.
//!
//! This is the same choice as Settings > System > Power. It changes no clock,
//! voltage or power limit of its own. The previous choice is written to disk
//! before the change, so a crash or a power cut cannot lose it.
use anyhow::{Context, Result, ensure};
use std::{fs, path::{Path, PathBuf}};
use windows::{
    Win32::System::LibraryLoader::{GetProcAddress, LOAD_LIBRARY_SEARCH_SYSTEM32, LoadLibraryExW},
    core::{GUID, s, w},
};

const BEST: GUID = GUID::from_u128(0xded574b5_45a0_4f42_8737_46345c09c238);

type Get = unsafe extern "system" fn(*mut GUID) -> u32;
type Set = unsafe extern "system" fn(*const GUID) -> u32;

/// Older Windows versions do not export these two.
fn api() -> Option<(Get, Set)> {
    // SAFETY: documented signatures of powersetting.h, and the library stays loaded.
    unsafe {
        let library = LoadLibraryExW(w!("powrprof.dll"), None, LOAD_LIBRARY_SEARCH_SYSTEM32).ok()?;
        let get = GetProcAddress(library, s!("PowerGetUserConfiguredACPowerMode"))?;
        let set = GetProcAddress(library, s!("PowerSetUserConfiguredACPowerMode"))?;
        Some((
            std::mem::transmute::<unsafe extern "system" fn() -> isize, Get>(get),
            std::mem::transmute::<unsafe extern "system" fn() -> isize, Set>(set),
        ))
    }
}

fn current(get: Get) -> Result<GUID> {
    let mut mode = GUID::zeroed();
    // SAFETY: the function writes one GUID.
    let code = unsafe { get(&mut mode) };
    ensure!(code == 0, "Reading the Windows power mode: error {code}");
    Ok(mode)
}

fn change(set: Set, mode: GUID) -> Result<()> {
    // SAFETY: the function reads one GUID.
    let code = unsafe { set(&mode) };
    ensure!(code == 0, "Changing the Windows power mode: error {code}");
    Ok(())
}

fn record(base: &Path) -> PathBuf {
    base.join("power-mode.restore")
}

/// What to go back to. A choice the player made during the game stays.
fn restoration(saved: &str, now: GUID) -> Option<GUID> {
    let saved = u128::from_str_radix(saved.trim(), 16).ok().map(GUID::from_u128)?;
    (now == BEST && saved != BEST).then_some(saved)
}

pub(crate) struct Boost(PathBuf);

/// `None` when the mode is already the best one or Windows does not offer it.
pub(crate) fn boost(base: &Path) -> Result<Option<Boost>> {
    restore(base);
    let Some((get, set)) = api() else { return Ok(None) };
    let before = current(get)?;
    if before == BEST {
        return Ok(None);
    }
    fs::write(record(base), format!("{:032x}", before.to_u128())).context("Saving the Windows power mode")?;
    let boost = Boost(base.to_owned());
    change(set, BEST)?; // On error the guard removes the record.
    Ok(Some(boost))
}

/// Also runs when the launcher opens, for a session that ended abruptly.
pub(crate) fn restore(base: &Path) {
    let path = record(base);
    let Ok(saved) = fs::read_to_string(&path) else { return };
    let Some((get, set)) = api() else { return };
    let Ok(now) = current(get) else { return };
    if let Some(mode) = restoration(&saved, now)
        && change(set, mode).is_err()
    {
        return; // Keep the record for the next attempt.
    }
    let _ = fs::remove_file(path);
}

impl Drop for Boost {
    fn drop(&mut self) {
        restore(&self.0);
    }
}

#[test]
fn only_our_own_change_is_undone() {
    let balanced = GUID::zeroed();
    let saved = format!("{:032x}", balanced.to_u128());
    assert_eq!(restoration(&saved, BEST), Some(balanced));
    // The player picked another mode meanwhile.
    assert_eq!(restoration(&saved, GUID::from_u128(7)), None);
    assert_eq!(restoration(&format!("{:032x}", BEST.to_u128()), BEST), None);
    assert_eq!(restoration("damaged", BEST), None);
}
