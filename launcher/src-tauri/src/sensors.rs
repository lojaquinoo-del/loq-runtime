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
    /// Why the driver holds the clock back, as NVML's bits.
    pub gpu_held: Reading,
    pub vram_used: Reading,
    pub vram_total: Reading,
    /// `None` when Windows does not know the power source.
    pub on_battery: Option<bool>,
}

/// Every process with the same executable name, added up.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Program {
    pub name: String,
    pub count: u32,
    /// Private working set: the number Task Manager shows under Memory.
    pub memory: u64,
    /// Share of the whole CPU since the previous call. Absent on the first one.
    pub cpu: Option<f64>,
}

pub struct RawProcess {
    pub pid: usize,
    pub created: i64,
    pub name: String,
    pub memory: u64,
    /// kernel and user time, in 100 ns units
    pub time: i64,
}

pub type Times = std::collections::HashMap<(usize, i64), i64>;

/// `interval` is the time between both snapshots multiplied by the number of
/// logical processors, in 100 ns units. A process is only compared with
/// itself: Windows reuses PIDs, so the creation time is part of its identity.
pub fn programs(list: &[RawProcess], before: Option<(&Times, f64)>) -> Vec<Program> {
    let mut groups = std::collections::HashMap::<String, (Program, f64)>::new();
    for process in list {
        let (program, time) = groups.entry(process.name.to_lowercase()).or_insert_with(|| {
            (Program { name: process.name.clone(), count: 0, memory: 0, cpu: None }, 0.0)
        });
        program.count += 1;
        program.memory += process.memory;
        if let Some((times, _)) = before {
            let old = times.get(&(process.pid, process.created)).copied().unwrap_or(process.time);
            *time += (process.time - old).max(0) as f64;
        }
    }
    let mut result: Vec<_> = groups
        .into_values()
        .map(|(mut program, time)| {
            program.cpu = before
                .filter(|(_, interval)| *interval > 0.0)
                .map(|(_, interval)| (100.0 * time / interval).clamp(0.0, 100.0));
            program
        })
        .collect();
    result.sort_by(|a, b| b.memory.cmp(&a.memory).then_with(|| a.name.cmp(&b.name)));
    result
}

/// Names and totals only. Nothing is opened, changed or closed.
#[tauri::command]
pub async fn top_programs() -> crate::Reply<Vec<Program>> {
    tauri::async_runtime::spawn_blocking(crate::platform::sensors::top_programs)
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}

#[test]
fn programs_add_up_by_name_and_never_compare_a_reused_pid() {
    let process = |pid, created, name: &str, memory, time| RawProcess { pid, created, name: name.into(), memory, time };
    let list = [
        process(1, 10, "chrome.exe", 100, 500),
        process(2, 10, "Chrome.exe", 50, 300),
        process(3, 99, "game.exe", 900, 1000),
    ];
    let first = programs(&list, None);
    assert_eq!((first[0].name.as_str(), first[1].count, first[1].memory), ("game.exe", 2, 150));
    assert!(first.iter().all(|p| p.cpu.is_none()));
    // PID 3 belonged to another process before: its old time means nothing.
    let times = Times::from([((1, 10), 400), ((2, 10), 300), ((3, 5), 1)]);
    let next = programs(&list, Some((&times, 1000.0)));
    assert_eq!((next[0].cpu, next[1].cpu), (Some(0.0), Some(10.0)));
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
