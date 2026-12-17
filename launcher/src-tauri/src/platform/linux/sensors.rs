//! LOQ Runtime monitors hardware on Windows only.
use crate::sensors::{Machine, Reading, Sample, Status};

pub fn machine() -> Machine {
    Machine::default()
}

pub fn sample() -> Sample {
    let none = || Reading::missing(Status::Unsupported, "");
    Sample {
        cpu_usage: none(), cpu_mhz: none(), cpu_temperature: none(),
        ram_used: none(), ram_total: none(), commit_used: none(), commit_limit: none(),
        gpu_usage: none(), gpu_mhz: none(), gpu_memory_mhz: none(), gpu_temperature: none(),
        gpu_watts: none(), gpu_watts_limit: none(), gpu_held: none(), vram_used: none(), vram_total: none(),
        on_battery: None,
    }
}

pub fn top_programs() -> anyhow::Result<Vec<crate::sensors::Program>> {
    Ok(Vec::new())
}

pub fn program_load() -> anyhow::Result<Vec<crate::sensors::Program>> {
    Ok(Vec::new())
}
