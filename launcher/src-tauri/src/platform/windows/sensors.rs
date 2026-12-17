//! Windows readings: PDH (CPU), GlobalMemoryStatusEx (RAM) and NVML (NVIDIA).
//! All calls only read. None needs administrator rights.
use std::{
    ffi::{CStr, c_int, c_uint, c_void},
    sync::Mutex,
};

use anyhow::{Context, Result, bail};
use windows::{
    Wdk::System::SystemInformation::{NtQuerySystemInformation, SYSTEM_INFORMATION_CLASS},
    Win32::{
        Foundation::{FILETIME, HMODULE},
        System::{
            LibraryLoader::{GetProcAddress, LOAD_LIBRARY_SEARCH_SYSTEM32, LoadLibraryExW},
            Performance::{
                PDH_FMT_COUNTERVALUE, PDH_FMT, PDH_FMT_DOUBLE, PDH_HCOUNTER, PDH_HQUERY,
                PdhAddEnglishCounterW, PdhCollectQueryData, PdhGetFormattedCounterValue, PdhOpenQueryW,
            },
            Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS},
            Registry::{HKEY_LOCAL_MACHINE, RRF_RT_REG_SZ, RegGetValueW},
            SystemInformation::{
                GetLogicalProcessorInformationEx, GlobalMemoryStatusEx, MEMORYSTATUSEX, RelationProcessorCore,
            },
            Threading::GetSystemTimes,
        },
    },
    core::{HSTRING, PCSTR, PCWSTR, w},
};

use crate::sensors::{Machine, Program, RawProcess, Reading, Sample, Status, Times};

/// pdh.h PDH_FMT_NOCAP100: turbo takes performance above 100%.
const NOCAP100: u32 = 0x8000;
const PDH: &str = "Windows PDH";
const TIMES: &str = "GetSystemTimes";
const MEMORY: &str = "GlobalMemoryStatusEx";
const NVML: &str = "NVIDIA NVML";

// ---------------------------------------------------------------- machine

fn registry_text(path: &str, name: &str) -> Option<String> {
    let mut buffer = [0u16; 512];
    let mut size = size_of_val(&buffer) as u32;
    // SAFETY: the size is in bytes and describes the buffer.
    let result = unsafe {
        RegGetValueW(
            HKEY_LOCAL_MACHINE,
            &HSTRING::from(path),
            &HSTRING::from(name),
            RRF_RT_REG_SZ,
            None,
            Some(buffer.as_mut_ptr().cast()),
            Some(&mut size),
        )
    };
    if result.is_err() {
        return None;
    }
    let text = String::from_utf16_lossy(&buffer[..(size as usize / 2).min(buffer.len())]);
    let text = text.trim_matches(|c: char| c == '\0' || c.is_whitespace());
    (!text.is_empty()).then(|| text.split_whitespace().collect::<Vec<_>>().join(" "))
}

/// Counts cores per efficiency class in the variable-size records Windows
/// returns. Equal classes mean a CPU without separate efficiency cores.
fn count_cores(buffer: &[u8]) -> Option<(u32, u32)> {
    let mut classes = Vec::new();
    let mut at = 0;
    while at < buffer.len() {
        // Relationship: u32, Size: u32, Flags: u8, EfficiencyClass: u8
        let size = u32::from_ne_bytes(buffer.get(at + 4..at + 8)?.try_into().ok()?) as usize;
        if size < 10 || at + size > buffer.len() {
            return None;
        }
        classes.push(buffer[at + 9]);
        at += size;
    }
    let top = *classes.iter().max()?;
    let fast = classes.iter().filter(|class| **class == top).count() as u32;
    Some((fast, classes.len() as u32 - fast))
}

fn cores() -> Option<(u32, u32)> {
    let mut size = 0u32;
    // SAFETY: the first call only asks for the size. The second one gets an
    // 8-byte aligned buffer of at least that size.
    unsafe {
        let _ = GetLogicalProcessorInformationEx(RelationProcessorCore, None, &mut size);
        if size == 0 || size > 1 << 20 {
            return None;
        }
        let mut buffer = vec![0u64; (size as usize).div_ceil(8)];
        GetLogicalProcessorInformationEx(RelationProcessorCore, Some(buffer.as_mut_ptr().cast()), &mut size).ok()?;
        let bytes = std::slice::from_raw_parts(buffer.as_ptr().cast::<u8>(), (size as usize).min(buffer.len() * 8));
        count_cores(bytes)
    }
}

pub fn machine() -> Machine {
    const BIOS: &str = r"HARDWARE\DESCRIPTION\System\BIOS";
    let manufacturer = registry_text(BIOS, "SystemManufacturer");
    // Lenovo keeps the commercial name in SystemVersion and a code such as
    // "83GS" in SystemProductName.
    let lenovo = manufacturer.as_deref().is_some_and(|name| name.eq_ignore_ascii_case("lenovo"));
    let model = lenovo
        .then(|| registry_text(BIOS, "SystemVersion"))
        .flatten()
        .or_else(|| registry_text(BIOS, "SystemProductName"));
    let cores = cores();
    Machine {
        manufacturer,
        model,
        cpu: registry_text(r"HARDWARE\DESCRIPTION\System\CentralProcessor\0", "ProcessorNameString"),
        performance_cores: cores.map(|(fast, _)| fast),
        efficiency_cores: cores.map(|(_, slow)| slow),
    }
}

// -------------------------------------------------------------------- CPU

struct Cpu {
    query: PDH_HQUERY,
    usage: Option<PDH_HCOUNTER>,
    speed: Option<(PDH_HCOUNTER, PDH_HCOUNTER)>,
    /// idle and total ticks of the previous sample, for the fallback
    times: Option<(u64, u64)>,
}
// SAFETY: PDH handles may be used from any thread. The mutex serializes them.
unsafe impl Send for Cpu {}

fn add(query: PDH_HQUERY, path: PCWSTR) -> Option<PDH_HCOUNTER> {
    let mut counter = PDH_HCOUNTER::default();
    // SAFETY: the query is open and the path is a terminated literal.
    (unsafe { PdhAddEnglishCounterW(query, path, 0, &mut counter) } == 0).then_some(counter)
}

impl Cpu {
    fn open() -> Self {
        let mut query = PDH_HQUERY::default();
        // SAFETY: plain out parameter.
        if unsafe { PdhOpenQueryW(PCWSTR::null(), 0, &mut query) } != 0 {
            return Self { query, usage: None, speed: None, times: None };
        }
        // "Utility" is what Task Manager shows. Speed is the nominal frequency
        // scaled by the measured performance, so it includes Turbo Boost.
        let usage = add(query, w!(r"\Processor Information(_Total)\% Processor Utility"));
        let speed = add(query, w!(r"\Processor Information(_Total)\Processor Frequency"))
            .zip(add(query, w!(r"\Processor Information(_Total)\% Processor Performance")));
        Self { query, usage, speed, times: None }
    }

    fn value(counter: PDH_HCOUNTER) -> Option<f64> {
        let mut value = PDH_FMT_COUNTERVALUE::default();
        // SAFETY: a zero status means the double member was written.
        unsafe {
            let status = PdhGetFormattedCounterValue(counter, PDH_FMT(PDH_FMT_DOUBLE.0 | NOCAP100), None, &mut value);
            (status == 0 && value.CStatus <= 1).then(|| value.Anonymous.doubleValue)
        }
    }

    fn from_times(&mut self) -> Reading {
        let ticks = |t: FILETIME| u64::from(t.dwHighDateTime) << 32 | u64::from(t.dwLowDateTime);
        let (mut idle, mut kernel, mut user) = Default::default();
        // SAFETY: three out parameters.
        if unsafe { GetSystemTimes(Some(&mut idle), Some(&mut kernel), Some(&mut user)) }.is_err() {
            return Reading::missing(Status::Error, TIMES);
        }
        // Kernel time includes idle time.
        let now = (ticks(idle), ticks(kernel) + ticks(user));
        let before = self.times.replace(now);
        match before {
            Some(old) if now.1 > old.1 => Reading::ok(busy_percent(old, now), TIMES),
            _ => Reading::missing(Status::Pending, TIMES),
        }
    }

    fn sample(&mut self) -> (Reading, Reading) {
        // SAFETY: a failed collection leaves counters without valid data.
        let collected = self.usage.is_some() || self.speed.is_some();
        let collected = collected && unsafe { PdhCollectQueryData(self.query) } == 0;
        let usage = match self.usage.filter(|_| collected).and_then(Self::value) {
            Some(value) => {
                self.from_times();
                Reading::ok(value.clamp(0.0, 100.0), PDH)
            }
            None => self.from_times(),
        };
        let speed = match self.speed {
            None => Reading::missing(Status::Unsupported, PDH),
            Some(_) if !collected => Reading::missing(Status::Error, PDH),
            Some((nominal, performance)) => match Self::value(nominal).zip(Self::value(performance)) {
                Some((mhz, percent)) if mhz > 0.0 && percent > 0.0 => Reading::ok(mhz * percent / 100.0, PDH),
                _ => Reading::missing(Status::Pending, PDH),
            },
        };
        (usage, speed)
    }
}

fn busy_percent(old: (u64, u64), now: (u64, u64)) -> f64 {
    let total = now.1.saturating_sub(old.1) as f64;
    let idle = now.0.saturating_sub(old.0) as f64;
    (100.0 * (1.0 - idle / total)).clamp(0.0, 100.0)
}

// ------------------------------------------------------------------- NVML

type Device = *mut c_void;
type Query<T> = unsafe extern "C" fn(Device, *mut T) -> c_int;
type QueryKind<T> = unsafe extern "C" fn(Device, c_uint, *mut T) -> c_int;

#[repr(C)]
#[derive(Default)]
struct Utilization {
    gpu: c_uint,
    memory: c_uint,
}

#[repr(C)]
#[derive(Default)]
struct Memory {
    total: u64,
    free: u64,
    used: u64,
}

const SUCCESS: c_int = 0;
const CLOCK_GRAPHICS: c_uint = 0;
const CLOCK_MEMORY: c_uint = 2;
const TEMPERATURE_GPU: c_uint = 0;

struct Gpu {
    device: Device,
    utilization: Option<Query<Utilization>>,
    memory: Option<Query<Memory>>,
    power: Option<Query<c_uint>>,
    power_limit: Option<Query<c_uint>>,
    temperature: Option<QueryKind<c_uint>>,
    clock: Option<QueryKind<c_uint>>,
    held: Option<Query<u64>>,
}
// SAFETY: NVML is thread safe and its device handles are process-wide.
unsafe impl Send for Gpu {}

fn nvml_status(code: c_int) -> Status {
    match code {
        3 => Status::Unsupported, // NVML_ERROR_NOT_SUPPORTED
        4 => Status::Permission,  // NVML_ERROR_NO_PERMISSION
        _ => Status::Error,
    }
}

impl Gpu {
    /// The NVIDIA driver installs nvml.dll in System32. Search only there, so
    /// a file planted beside the launcher is never loaded.
    fn open() -> Result<Self, Status> {
        // SAFETY: a terminated literal and a restricted search path.
        let library = unsafe { LoadLibraryExW(w!("nvml.dll"), None, LOAD_LIBRARY_SEARCH_SYSTEM32) }
            .map_err(|_| Status::Unsupported)?;
        Self::bind(library)
    }

    fn bind(library: HMODULE) -> Result<Self, Status> {
        /// SAFETY: `T` must be the documented signature of `name`.
        unsafe fn symbol<T: Copy>(library: HMODULE, name: &CStr) -> Option<T> {
            const { assert!(size_of::<T>() == size_of::<usize>()) };
            let address = unsafe { GetProcAddress(library, PCSTR(name.as_ptr().cast())) }?;
            Some(unsafe { std::mem::transmute_copy(&address) })
        }
        // SAFETY: signatures follow nvml.h. The library stays loaded.
        unsafe {
            let init: unsafe extern "C" fn() -> c_int = symbol(library, c"nvmlInit_v2").ok_or(Status::Error)?;
            let code = init();
            if code != SUCCESS {
                return Err(nvml_status(code));
            }
            let by_index: unsafe extern "C" fn(c_uint, *mut Device) -> c_int =
                symbol(library, c"nvmlDeviceGetHandleByIndex_v2").ok_or(Status::Error)?;
            let mut device: Device = std::ptr::null_mut();
            let code = by_index(0, &mut device);
            if code != SUCCESS || device.is_null() {
                return Err(nvml_status(code));
            }
            Ok(Self {
                device,
                utilization: symbol(library, c"nvmlDeviceGetUtilizationRates"),
                memory: symbol(library, c"nvmlDeviceGetMemoryInfo"),
                power: symbol(library, c"nvmlDeviceGetPowerUsage"),
                power_limit: symbol(library, c"nvmlDeviceGetEnforcedPowerLimit"),
                temperature: symbol(library, c"nvmlDeviceGetTemperature"),
                clock: symbol(library, c"nvmlDeviceGetClockInfo"),
                // The second name is the one of drivers before 535.
                held: symbol(library, c"nvmlDeviceGetCurrentClocksEventReasons")
                    .or_else(|| symbol(library, c"nvmlDeviceGetCurrentClocksThrottleReasons")),
            })
        }
    }

    fn query<T: Default>(&self, call: Option<Query<T>>) -> Result<T, Reading> {
        let call = call.ok_or(Reading::missing(Status::Unsupported, NVML))?;
        let mut out = T::default();
        // SAFETY: a live device handle and an out value of the documented type.
        match unsafe { call(self.device, &mut out) } {
            SUCCESS => Ok(out),
            code => Err(Reading::missing(nvml_status(code), NVML)),
        }
    }

    fn query_kind(&self, call: Option<QueryKind<c_uint>>, kind: c_uint) -> Reading {
        let Some(call) = call else { return Reading::missing(Status::Unsupported, NVML) };
        let mut out = 0;
        // SAFETY: as above.
        match unsafe { call(self.device, kind, &mut out) } {
            SUCCESS => Reading::ok(f64::from(out), NVML),
            code => Reading::missing(nvml_status(code), NVML),
        }
    }

    fn read(&self) -> GpuSample {
        let memory = self.query(self.memory);
        let watts = |milliwatts: c_uint| Reading::ok(f64::from(milliwatts) / 1000.0, NVML);
        GpuSample {
            usage: self.query(self.utilization).map_or_else(|e| e, |u| Reading::ok(f64::from(u.gpu), NVML)),
            mhz: self.query_kind(self.clock, CLOCK_GRAPHICS),
            memory_mhz: self.query_kind(self.clock, CLOCK_MEMORY),
            temperature: self.query_kind(self.temperature, TEMPERATURE_GPU),
            watts: self.query(self.power).map_or_else(|e| e, watts),
            watts_limit: self.query(self.power_limit).map_or_else(|e| e, watts),
            held: self.query(self.held).map_or_else(|e| e, |bits| Reading::ok(bits as f64, NVML)),
            vram_used: memory.as_ref().map_or_else(Clone::clone, |m| Reading::ok(m.used as f64, NVML)),
            vram_total: memory.as_ref().map_or_else(Clone::clone, |m| Reading::ok(m.total as f64, NVML)),
        }
    }
}

struct GpuSample {
    usage: Reading,
    mhz: Reading,
    memory_mhz: Reading,
    temperature: Reading,
    watts: Reading,
    watts_limit: Reading,
    held: Reading,
    vram_used: Reading,
    vram_total: Reading,
}

impl GpuSample {
    fn missing(status: Status) -> Self {
        let none = || Reading::missing(status, NVML);
        Self {
            usage: none(), mhz: none(), memory_mhz: none(), temperature: none(),
            watts: none(), watts_limit: none(), held: none(), vram_used: none(), vram_total: none(),
        }
    }
}

// --------------------------------------------------------------- programs

/// SystemProcessInformation: one record per process, the source of Task
/// Manager's list. It needs no handle to any process and no extra rights.
fn snapshot() -> Result<Vec<u64>> {
    const PROCESSES: SYSTEM_INFORMATION_CLASS = SYSTEM_INFORMATION_CLASS(5);
    const TOO_SMALL: i32 = 0xC000_0004_u32 as i32;
    let mut bytes = 512 * 1024usize;
    for _ in 0..8 {
        // u64 elements keep every record aligned.
        let mut buffer = vec![0u64; bytes.div_ceil(8)];
        let mut needed = 0;
        // SAFETY: the size describes the buffer.
        let status = unsafe {
            NtQuerySystemInformation(PROCESSES, buffer.as_mut_ptr().cast(), (buffer.len() * 8) as u32, &mut needed)
        };
        if status.0 == TOO_SMALL {
            // Processes may start before the next attempt.
            bytes = (needed as usize).max(bytes) + 256 * 1024;
            continue;
        }
        status.ok().context("Reading the process list")?;
        return Ok(buffer);
    }
    bail!("The process list kept growing")
}

/// Offsets of the 64-bit SYSTEM_PROCESS_INFORMATION record.
fn records(buffer: &[u64]) -> Vec<RawProcess> {
    const HEADER: usize = 0x98;
    let base = buffer.as_ptr() as usize;
    let length = buffer.len() * 8;
    let word = |at: usize| buffer[at / 8];
    let mut list = Vec::new();
    let mut at = 0;
    while at % 8 == 0 && at + HEADER <= length {
        let pid = word(at + 0x50) as usize;
        // PID 0 is the idle time of the processors, not a program.
        if pid != 0 {
            let chars = (word(at + 0x38) as u16 / 2) as usize;
            let name = (word(at + 0x40) as usize).checked_sub(base)
                .filter(|start| start % 2 == 0 && start + chars * 2 <= length)
                .map(|start| (0..chars).map(|i| {
                    let byte = start + i * 2;
                    (buffer[byte / 8] >> (8 * (byte % 8))) as u16
                }).collect::<Vec<_>>())
                .map(|text| String::from_utf16_lossy(&text))
                .filter(|text| !text.is_empty())
                .unwrap_or_else(|| "System".into());
            list.push(RawProcess {
                pid,
                created: word(at + 0x20) as i64,
                name,
                memory: word(at + 0x08),
                time: word(at + 0x28) as i64 + word(at + 0x30) as i64,
            });
        }
        match word(at) as u32 as usize {
            0 => break,
            next => at += next,
        }
    }
    list
}

type Previous = Mutex<Option<(std::time::Instant, Times)>>;

/// The eight largest in memory, for the Dashboard.
pub fn top_programs() -> Result<Vec<Program>> {
    static PREVIOUS: Previous = Mutex::new(None);
    let mut result = compared(&PREVIOUS)?;
    result.truncate(8);
    Ok(result)
}

/// Every program, for the session report. Each reader keeps its own interval.
pub fn program_load() -> Result<Vec<Program>> {
    static PREVIOUS: Previous = Mutex::new(None);
    compared(&PREVIOUS)
}

fn compared(previous: &Previous) -> Result<Vec<Program>> {
    let mut previous = previous.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    let list = records(&snapshot()?);
    let now = std::time::Instant::now();
    let processors = std::thread::available_parallelism().map_or(1, usize::from) as f64;
    let before = previous.as_ref()
        .map(|(then, times)| (times, (now - *then).as_secs_f64() * 1e7 * processors));
    let result = crate::sensors::programs(&list, before);
    *previous = Some((now, list.iter().map(|p| ((p.pid, p.created), p.time)).collect()));
    Ok(result)
}

pub fn total_ram() -> Option<u64> {
    let mut memory = MEMORYSTATUSEX { dwLength: size_of::<MEMORYSTATUSEX>() as u32, ..Default::default() };
    // SAFETY: the structure carries its own size.
    unsafe { GlobalMemoryStatusEx(&mut memory) }.ok()?;
    Some(memory.ullTotalPhys)
}

// ----------------------------------------------------------------- sample

struct Monitor {
    cpu: Cpu,
    gpu: Result<Gpu, Status>,
}

static MONITOR: Mutex<Option<Monitor>> = Mutex::new(None);

pub fn sample() -> Sample {
    let mut guard = MONITOR.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    let monitor = guard.get_or_insert_with(|| Monitor { cpu: Cpu::open(), gpu: Gpu::open() });
    let (cpu_usage, cpu_mhz) = monitor.cpu.sample();
    let gpu = monitor.gpu.as_ref().map_or_else(|status| GpuSample::missing(*status), Gpu::read);

    let mut memory = MEMORYSTATUSEX { dwLength: size_of::<MEMORYSTATUSEX>() as u32, ..Default::default() };
    // SAFETY: the structure carries its own size.
    let known = unsafe { GlobalMemoryStatusEx(&mut memory) }.is_ok();
    let bytes = |value: u64| if known { Reading::ok(value as f64, MEMORY) } else { Reading::missing(Status::Error, MEMORY) };

    let mut power = SYSTEM_POWER_STATUS::default();
    // SAFETY: plain out parameter.
    let on_battery = unsafe { GetSystemPowerStatus(&mut power) }.ok().and(match power.ACLineStatus {
        0 => Some(true),
        1 => Some(false),
        _ => None,
    });

    Sample {
        cpu_usage,
        cpu_mhz,
        // Intel exposes it through model-specific registers: kernel access only.
        cpu_temperature: Reading::missing(Status::NeedsDriver, ""),
        ram_used: bytes(memory.ullTotalPhys.saturating_sub(memory.ullAvailPhys)),
        ram_total: bytes(memory.ullTotalPhys),
        commit_used: bytes(memory.ullTotalPageFile.saturating_sub(memory.ullAvailPageFile)),
        commit_limit: bytes(memory.ullTotalPageFile),
        gpu_usage: gpu.usage,
        gpu_mhz: gpu.mhz,
        gpu_memory_mhz: gpu.memory_mhz,
        gpu_temperature: gpu.temperature,
        gpu_watts: gpu.watts,
        gpu_watts_limit: gpu.watts_limit,
        gpu_held: gpu.held,
        vram_used: gpu.vram_used,
        vram_total: gpu.vram_total,
        on_battery,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn record(class: u8, size: usize) -> Vec<u8> {
        let mut bytes = vec![0; size];
        bytes[4..8].copy_from_slice(&(size as u32).to_ne_bytes());
        bytes[9] = class;
        bytes
    }

    #[test]
    fn the_process_list_contains_this_test() {
        let list = records(&snapshot().unwrap());
        let me = list.iter().find(|p| p.pid == std::process::id() as usize).expect("own process");
        let exe = std::env::current_exe().unwrap();
        assert_eq!(me.name.to_lowercase(), exe.file_name().unwrap().to_string_lossy().to_lowercase());
        assert!(me.created > 0 && me.time >= 0);
        assert!(list.iter().all(|p| p.pid != 0));
    }

    #[test]
    fn hybrid_cpu_cores_are_counted_by_class() {
        // i7-12650HX: 6 performance and 8 efficiency cores.
        let hybrid: Vec<u8> = (0..14).flat_map(|i| record(u8::from(i < 6), 48)).collect();
        assert_eq!(count_cores(&hybrid), Some((6, 8)));
        let uniform: Vec<u8> = (0..4).flat_map(|_| record(0, 48)).collect();
        assert_eq!(count_cores(&uniform), Some((4, 0)));
        assert_eq!(count_cores(&hybrid[..50]), None);
        assert_eq!(count_cores(&record(0, 48)[..6]), None);
        assert_eq!(count_cores(&[]), None);
    }

    #[test]
    fn cpu_time_fallback_uses_only_the_interval() {
        assert_eq!(busy_percent((100, 1000), (150, 1200)), 75.0);
        assert_eq!(busy_percent((0, 0), (300, 200)), 0.0);
    }

    #[test]
    fn this_computer_reports_memory_and_never_a_number_without_a_source() {
        sample();
        std::thread::sleep(std::time::Duration::from_millis(400));
        let now = sample();
        assert_eq!(now.ram_total.status, Status::Ok, "{now:?}");
        assert!(now.ram_used.value < now.ram_total.value);
        assert_eq!(now.cpu_usage.status, Status::Ok, "{now:?}");
        assert!((0.0..=100.0).contains(&now.cpu_usage.value.unwrap()));
        assert_eq!(now.cpu_temperature.value, None);
        for reading in [&now.gpu_usage, &now.gpu_watts, &now.vram_used, &now.cpu_mhz] {
            assert_eq!(reading.value.is_some(), reading.status == Status::Ok, "{reading:?}");
        }
        println!("{:#?}\n{now:#?}", machine());
    }

    /// Checks the NVML binding against a stand-in library with known answers.
    #[test]
    fn nvml_values_units_and_refusals_survive_the_binding() {
        let Some(path) = std::env::var_os("LOQ_TEST_NVML") else {
            eprintln!("LOQ_TEST_NVML not set: skipped");
            return;
        };
        // SAFETY: a test library chosen by the developer.
        let library = unsafe { LoadLibraryExW(&HSTRING::from(path.as_os_str()), None, Default::default()) }.unwrap();
        let gpu = Gpu::bind(library).unwrap_or_else(|s| panic!("{s:?}")).read();
        assert_eq!(gpu.usage.value, Some(97.0));
        assert_eq!(gpu.vram_total.value, Some(6_439_305_216.0));
        assert_eq!(gpu.vram_used.value, Some(5_000_000_000.0));
        assert_eq!(gpu.temperature.value, Some(71.0));
        assert_eq!((gpu.mhz.value, gpu.memory_mhz.value), (Some(2370.0), Some(8000.0)));
        assert_eq!(gpu.watts.value, Some(94.5));
        assert_eq!((gpu.watts_limit.value, gpu.watts_limit.status), (None, Status::Unsupported));
    }
}
