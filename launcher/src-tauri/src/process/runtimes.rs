use super::*;

pub fn runtime_dir(exe: &Path) -> Result<PathBuf> {
    config::validate_path("larpExe", exe)?;
    Ok(exe
        .parent()
        .context("The LARP executable needs a parent directory")?
        .to_owned())
}

pub(super) fn resolve_runtime_dir(
    root: &Path,
    game_dir: &Path,
    subdir: &str,
    marker: &str,
) -> Option<PathBuf> {
    [root.join(subdir), game_dir.join("bin").join(subdir)]
        .into_iter()
        .find(|dir| dir.join(marker).is_file())
}

pub(super) fn resolve_mfg_unlocker(
    root: &Path,
    game_dir: &Path,
    launch: &config::LaunchOptions,
    streamline_present: bool,
) -> Result<Option<PathBuf>> {
    if !launch.use_mfg_unlocker || !streamline_present {
        return Ok(None);
    }
    if !launch.mfg_unlocker.as_os_str().is_empty() {
        config::validate_path("mfgUnlocker", &launch.mfg_unlocker)?;
        return Ok(Some(launch.mfg_unlocker.clone()));
    }
    Ok([
        root.join("mfg").join("MFGUnlocker.dll"),
        game_dir.join("bin").join("mfg").join("MFGUnlocker.dll"),
    ]
    .into_iter()
    .find(|file| file.is_file()))
}

/// The MFG Unlocker's overlay settings, beside the working directory.
pub(super) const MFG_UI_INI: &str = "RTX40MFG-UI.ini";

/// `text` (an `RTX40MFG-UI.ini`) with `[Overlay] FirstLaunchMenuShown=1`, so
/// the unlocker does not open its menu over the game on the first start, or
/// `None` when it already says so. Users still open it with its hotkey.
pub(super) fn mfg_menu_marked_seen(text: &str) -> Option<String> {
    let mut lines: Vec<String> = text.lines().map(str::to_owned).collect();
    let mut section = String::new();
    let mut overlay_end = None;
    for (i, line) in lines.iter_mut().enumerate() {
        let trimmed = line.trim();
        if trimmed.starts_with('[') {
            section = trimmed.to_ascii_lowercase();
            continue;
        }
        if section == "[overlay]" {
            overlay_end = Some(i + 1);
            if let Some((key, value)) = trimmed.split_once('=')
                && key.trim().eq_ignore_ascii_case("FirstLaunchMenuShown")
            {
                if value.trim() == "1" {
                    return None;
                }
                *line = "FirstLaunchMenuShown=1".to_owned();
                return Some(lines.join("\r\n") + "\r\n");
            }
        }
    }
    match overlay_end.or_else(|| {
        lines
            .iter()
            .position(|l| l.trim().eq_ignore_ascii_case("[overlay]"))
            .map(|i| i + 1)
    }) {
        Some(at) => lines.insert(at, "FirstLaunchMenuShown=1".to_owned()),
        None => {
            if lines.last().is_some_and(|l| !l.trim().is_empty()) {
                lines.push(String::new());
            }
            lines.push("[Overlay]".to_owned());
            lines.push("FirstLaunchMenuShown=1".to_owned());
        }
    }
    Some(lines.join("\r\n") + "\r\n")
}

/// Where the unlocker keeps the multiplier picked in its own menu (Backspace).
pub(super) const MFG_CHOICE: &str = "RTXMFG-Universal.json";

/// `text` with `"followGame":false` turned to true, or `None` when nothing
/// has to change. Only that word is touched: the unlocker reads its own layout.
pub(super) fn mfg_following_game(text: &str) -> Option<String> {
    const KEY: &str = "\"followGame\"";
    let after = text.find(KEY)? + KEY.len();
    let rest = text[after..].trim_start().strip_prefix(':')?.trim_start();
    let tail = rest.strip_prefix("false")?;
    let at = text.len() - rest.len();
    Some(format!("{}true{tail}", &text[..at]))
}

/// The multiplier picked in the unlocker's menu stays saved and wins over the
/// Frame generation setting: at 6x a real 9 FPS was shown as 48. Each game
/// starts with the setting of LOQ Runtime.
pub(super) fn let_mfg_follow_game(root: &Path) {
    let path = root.join(MFG_CHOICE);
    let Ok(text) = fs::read_to_string(&path) else {
        return;
    };
    if let Some(following) = mfg_following_game(&text)
        && let Err(error) = fs::write(&path, following)
    {
        eprintln!("could not write {}: {error}", path.display());
    }
}

/// The picture the player approved ran with 6 frames shown per real one (2.9.0, 06:36). The game's own
/// setting stops at 4x, so the unlocker's saved choice carries it.
pub(super) fn pin_six_frames(root: &Path) {
    let path = root.join(MFG_CHOICE);
    let text = r#"{"followGame":false,"mode":"fixed","multiplier":6,"dynamicTargetFrameRate":0,"version":13}"#;
    if let Err(error) = fs::write(&path, text) {
        eprintln!("could not write {}: {error}", path.display());
    }
}

pub(super) fn mark_mfg_menu_seen(root: &Path) {
    // VODKA already configures the unlocker: keep its first-launch menu closed.
    let ini = root.join(MFG_UI_INI);
    // Only a missing file is an empty one: a file that cannot be read as
    // text keeps the user's settings instead of being replaced.
    let text = match fs::read_to_string(&ini) {
        Ok(text) => Some(text),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Some(String::new()),
        Err(error) => {
            eprintln!("could not read {}: {error}", ini.display());
            None
        }
    };
    if let Some(seen) = text.as_deref().and_then(mfg_menu_marked_seen)
        && let Err(error) = fs::write(&ini, seen)
    {
        eprintln!("could not write {}: {error}", ini.display());
    }
}
