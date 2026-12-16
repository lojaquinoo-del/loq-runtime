//! LOQ Runtime: read-only hardware monitoring.
//!
//! Every reading carries its own status and source. A sensor that cannot be
//! read has no value at all: the UI must never receive an invented number.
use serde::Serialize;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Status {
    Ok,
    /// A rate counter needs two samples. The next call has the value.
    Pending,
    /// The device or driver says it does not offer this reading.
    Unsupported,
    /// Windows or the driver refused access.
    Permission,
    /// Needs a separate kernel driver that LOQ Runtime does not install.
    NeedsDriver,
    Error,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Reading {
    pub value: Option<f64>,
    pub status: Status,
    pub source: &'static str,
}

impl Reading {
    pub fn ok(value: f64, source: &'static str) -> Self {
        if value.is_finite() {
            Self { value: Some(value), status: Status::Ok, source }
        } else {
            Self::missing(Status::Error, source)
        }
    }
    pub fn missing(status: Status, source: &'static str) -> Self {
        debug_assert!(status != Status::Ok);
        Self { value: None, status, source }
    }
}

/// Facts that do not change while the launcher is open.
#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Machine {
    pub manufacturer: Option<String>,
    pub model: Option<String>,
    pub cpu: Option<String>,
    pub performance_cores: Option<u32>,
    pub efficiency_cores: Option<u32>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Sample {
    pub cpu_usage: Reading,
    pub cpu_mhz: Reading,
    pub cpu_temperature: Reading,
    pub ram_used: Reading,
    pub ram_total: Reading,
    pub commit_used: Reading,
    pub commit_limit: Reading,
    pub gpu_usage: Reading,
    pub gpu_mhz: Reading,
    pub gpu_memory_mhz: Reading,
    pub gpu_temperature: Reading,
    pub gpu_watts: Reading,
    pub gpu_watts_limit: Reading,
    pub vram_used: Reading,
    pub vram_total: Reading,
    /// `None` when Windows does not know the power source.
    pub on_battery: Option<bool>,
}

#[tauri::command]
pub async fn machine_info() -> crate::Reply<Machine> {
    tauri::async_runtime::spawn_blocking(crate::platform::sensors::machine)
        .await
        .map_err(|e| e.to_string())
}

/// One sample on request. Nothing polls in the background: reading the NVIDIA
/// GPU keeps it awake, so the Dashboard asks only while it is visible.
#[tauri::command]
pub async fn hardware_sample() -> crate::Reply<Sample> {
    tauri::async_runtime::spawn_blocking(crate::platform::sensors::sample)
        .await
        .map_err(|e| e.to_string())
}

#[test]
fn a_missing_or_invalid_reading_never_carries_a_number() {
    for reading in [
        Reading::ok(f64::NAN, "x"),
        Reading::ok(f64::INFINITY, "x"),
        Reading::missing(Status::NeedsDriver, "x"),
    ] {
        assert_eq!(reading.value, None);
        assert_ne!(reading.status, Status::Ok);
    }
    assert_eq!(Reading::ok(0.0, "x").value, Some(0.0));
    assert_eq!(serde_json::to_value(Status::NeedsDriver).unwrap(), "needsDriver");
}
