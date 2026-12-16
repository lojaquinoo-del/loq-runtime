//! LOQ Runtime: cover images that already exist in the player's game folder.
//! Files are only read and shown on this computer. Nothing is copied,
//! bundled or sent.
use std::{
    fs::{self, File},
    io::Read,
    path::{Path, PathBuf},
};

use base64::{Engine, engine::general_purpose::STANDARD};
use serde::Serialize;

use crate::Reply;

const MAX_IMAGE: u64 = 24 * 1024 * 1024;
const MAX_DEPTH: usize = 3;
const MAX_ENTRIES: usize = 6000;
const MAX_RESULTS: usize = 12;

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Art {
    pub path: PathBuf,
    pub width: u32,
    pub height: u32,
}

#[tauri::command]
pub async fn find_game_art(game_dir: PathBuf) -> Reply<Vec<Art>> {
    tauri::async_runtime::spawn_blocking(move || find(&game_dir))
        .await
        .map_err(|e| e.to_string())
}

/// A `data:` URL, so the window needs no access to the file system.
#[tauri::command]
pub async fn read_game_art(path: PathBuf) -> Reply<String> {
    tauri::async_runtime::spawn_blocking(move || read(&path))
        .await
        .map_err(|e| e.to_string())?
}

fn read(path: &Path) -> Reply<String> {
    let file = File::open(path).map_err(|e| e.to_string())?;
    let meta = file.metadata().map_err(|e| e.to_string())?;
    if !path.is_absolute() || !meta.is_file() || meta.len() > MAX_IMAGE {
        return Err("Choose a PNG or JPG image up to 24 MB.".into());
    }
    let mut bytes = Vec::new();
    file.take(MAX_IMAGE).read_to_end(&mut bytes).map_err(|e| e.to_string())?;
    // Trust the content, never the extension.
    let (kind, _, _) = describe(&bytes).ok_or("Choose a PNG or JPG image up to 24 MB.")?;
    Ok(format!("data:image/{kind};base64,{}", STANDARD.encode(&bytes)))
}

/// Format and pixel size from the header.
fn describe(bytes: &[u8]) -> Option<(&'static str, u32, u32)> {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        let size = |at: usize| Some(u32::from_be_bytes(bytes.get(at..at + 4)?.try_into().ok()?));
        return (bytes.get(12..16)? == b"IHDR").then_some(("png", size(16)?, size(20)?));
    }
    if !bytes.starts_with(&[0xff, 0xd8]) {
        return None;
    }
    let mut at = 2;
    loop {
        if *bytes.get(at)? != 0xff {
            return None;
        }
        let marker = *bytes.get(at + 1)?;
        if marker == 0xff {
            at += 1; // padding
            continue;
        }
        let word = |at: usize| Some(u16::from_be_bytes(bytes.get(at..at + 2)?.try_into().ok()?));
        // Start of frame, except the table markers in the same range.
        if matches!(marker, 0xc0..=0xcf) && !matches!(marker, 0xc4 | 0xc8 | 0xcc) {
            return Some(("jpeg", u32::from(word(at + 7)?), u32::from(word(at + 5)?)));
        }
        let length = usize::from(word(at + 2)?);
        if length < 2 || marker == 0xda {
            return None;
        }
        at += 2 + length;
    }
}

/// Larger is a better cover.
fn score(name: &str, width: u32, height: u32) -> i32 {
    let name = name.to_ascii_lowercase();
    let mut score = 0;
    for (word, points) in [
        ("cover", 60), ("capa", 60), ("poster", 60), ("keyart", 60), ("hero", 55),
        ("splash", 45), ("background", 30), ("graphicslogo", 25), ("480x480", 20), ("storelogo", 5),
        ("small", -30), ("icon", -15),
    ] {
        if name.contains(word) {
            score += points;
        }
    }
    let wide = width * 10 >= height * 14;
    score + if wide { 30 } else { 0 } + (width.min(height) / 100).min(12) as i32
}

fn find(root: &Path) -> Vec<Art> {
    let mut found = Vec::new();
    let mut left = MAX_ENTRIES;
    let mut folders = std::collections::VecDeque::from([(root.to_owned(), 0)]);
    while let Some((folder, depth)) = folders.pop_front() {
        for entry in fs::read_dir(&folder).into_iter().flatten().flatten() {
            if left == 0 {
                break;
            }
            left -= 1;
            // Links and junctions are neither files nor folders here.
            let Ok(kind) = entry.file_type() else { continue };
            let path = entry.path();
            if kind.is_dir() {
                if depth < MAX_DEPTH {
                    folders.push_back((path, depth + 1));
                }
                continue;
            }
            let image = path.extension().is_some_and(|ext| ["png", "jpg", "jpeg"].iter().any(|e| ext.eq_ignore_ascii_case(e)));
            if !kind.is_file() || !image || entry.metadata().is_ok_and(|m| m.len() > MAX_IMAGE) {
                continue;
            }
            let mut head = Vec::new();
            if File::open(&path).and_then(|f| f.take(256 * 1024).read_to_end(&mut head)).is_err() {
                continue;
            }
            if let Some((_, width, height)) = describe(&head)
                && width.min(height) >= 150
                && width.max(height) <= 8192
                && width <= height * 4
                && height <= width * 3
            {
                let name = entry.file_name().to_string_lossy().into_owned();
                found.push((score(&name, width, height) - depth as i32 * 4, Art { path, width, height }));
            }
        }
    }
    found.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.path.cmp(&b.1.path)));
    found.truncate(MAX_RESULTS);
    found.into_iter().map(|(_, art)| art).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn png(width: u32, height: u32) -> Vec<u8> {
        let mut bytes = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR".to_vec();
        bytes.extend(width.to_be_bytes());
        bytes.extend(height.to_be_bytes());
        bytes
    }

    fn jpeg(width: u16, height: u16) -> Vec<u8> {
        let mut bytes = vec![0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xff, 0xc4, 0, 3, 0, 0xff, 0xc2, 0, 17, 8];
        bytes.extend(height.to_be_bytes());
        bytes.extend(width.to_be_bytes());
        bytes
    }

    #[test]
    fn sizes_come_from_the_content() {
        assert_eq!(describe(&png(1920, 1080)), Some(("png", 1920, 1080)));
        assert_eq!(describe(&jpeg(1600, 900)), Some(("jpeg", 1600, 900)));
        for bad in [&b""[..], b"MZ", b"\x89PNG\r\n\x1a\n", &[0xff, 0xd8], &[0xff, 0xd8, 0xff, 0xe0, 0, 0], &[0xff, 0xd8, 1, 2]] {
            assert_eq!(describe(bad), None);
        }
    }

    #[test]
    fn the_best_cover_comes_first_and_other_files_are_ignored() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        let put = |name: &str, bytes: Vec<u8>| {
            let path = root.join(name);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, bytes).unwrap();
        };
        put("StoreLogo.png", png(300, 300));
        put("Square480x480Logo.png", png(480, 480));
        put("SplashScreen.png", png(1920, 1080));
        put("tiny.png", png(44, 44));
        put("fake.png", b"MZ not an image".to_vec());
        put("a/b/c/d/cover.png", png(1920, 1080));
        put("art/photo.JPG", jpeg(1280, 720));
        let names: Vec<_> = find(root).into_iter().map(|a| a.path.file_name().unwrap().to_string_lossy().into_owned()).collect();
        assert_eq!(names, ["SplashScreen.png", "photo.JPG", "Square480x480Logo.png", "StoreLogo.png"]);
        assert!(find(&root.join("missing")).is_empty());
        assert!(read(&root.join("SplashScreen.png")).unwrap().starts_with("data:image/png;base64,iVBORw0KGgo"));
        assert!(read(&root.join("fake.png")).is_err());
        assert!(read(Path::new("SplashScreen.png")).is_err());
    }
}
