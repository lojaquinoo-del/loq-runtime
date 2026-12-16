//! Where a frame's CPU time goes on the submit path, in a plain build: one
//! line every 5 seconds (`LARP_XRAY=0` turns it off).
//!
//! The places are those of `crate::submitzones`. A thread is in one slot at
//! a time, so each microsecond is counted once: a wait or host call inside a
//! stage is taken from that stage. The figures are summed over the threads
//! that submit. They are work per frame, not parts of the frame's length.

use std::cell::Cell;
use std::sync::atomic::{AtomicU64, Ordering::Relaxed};
use std::sync::OnceLock;
use std::time::Instant;

/// The slots, in the order of `submitzones::Place`, then of its `Kind`.
const NAMES: [&str; SLOTS] = [
    "submit_lock", "plan", "blocked", "sweep", "begin", "write_watch", "steps", "preludes", "flush", "snapshots",
    "pieces_send", "texture_send", "small_send", "card_before", "execute", "after", "sync", "title_execute", "join",
    "most", "land", "release", "present", "signal", "title_wait", "frame_wait", "wait_landings", "wait_lock", "host_call",
];
pub(crate) const SLOTS: usize = 29;
/// The first slot of a `Kind`.
pub(crate) const KINDS: usize = 26;
const NONE: usize = usize::MAX;

static NS: [AtomicU64; SLOTS] = [const { AtomicU64::new(0) }; SLOTS];
static CALLS: [AtomicU64; SLOTS] = [const { AtomicU64::new(0) }; SLOTS];
/// Work of the threads that translate the title's lists, waiting for them,
/// and frames, since the last line.
static TRANSLATE_US: AtomicU64 = AtomicU64::new(0);
/// Processor cycles of those threads: against the time they took, how much of
/// it they ran and did not stand behind another thread.
static TRANSLATE_CYCLES: AtomicU64 = AtomicU64::new(0);
static TRANSLATE_WAIT_US: AtomicU64 = AtomicU64::new(0);
static FRAMES: AtomicU64 = AtomicU64::new(0);

/// What a translated call is, and parts of a draw (within `draw`, not beside it).
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(crate) enum Op {
    Draw,
    Dispatch,
    Barrier,
    Copy,
    Reset,
    Close,
    State,
    Other,
    /// Inside draws and dispatches.
    InBind,
    InPrepare,
    InFlush,
    /// Inside `InBind`.
    InTables,
    InMemory,
    InPromoted,
    InRoots,
    InHeaps,
    InPso,
}
const OPS: usize = 17;
const OP_NAMES: [&str; OPS] =
    ["t.draw", "t.dispatch", "t.barrier", "t.copy", "t.reset", "t.close", "t.state", "t.other", "in.bind", "in.prepare", "in.flush",
     "bind.tables", "bind.memory", "bind.promoted", "bind.roots", "bind.heaps", "bind.pso"];
static OP_NS: [AtomicU64; OPS] = [const { AtomicU64::new(0) }; OPS];
static OP_CALLS: [AtomicU64; OPS] = [const { AtomicU64::new(0) }; OPS];
/// One stretch of calls in this many is timed call by call.
const SAMPLED: u32 = 16;

thread_local! {
    static STRETCH: Cell<u32> = const { Cell::new(0) };
    static TIMED: Cell<bool> = const { Cell::new(false) };
    /// The slot this thread is in, and since when it was last charged.
    static NOW: Cell<(usize, Option<Instant>)> = const { Cell::new((NONE, None)) };
}

#[inline]
pub(crate) fn on() -> bool {
    static ON: OnceLock<bool> = OnceLock::new();
    *ON.get_or_init(|| std::env::var("LARP_XRAY").map_or(true, |v| v.trim() != "0"))
}

/// Puts this thread in `slot`, charging the time so far to the slot it was
/// in, which is returned.
fn switch(slot: usize, at: Instant) -> usize {
    let (was, since) = NOW.replace((slot, Some(at)));
    if was < SLOTS
        && let Some(since) = since
    {
        NS[was].fetch_add(at.saturating_duration_since(since).as_nanos() as u64, Relaxed);
    }
    was
}

/// In a slot until it goes, then back in the one before.
#[must_use]
pub(crate) struct Within(Option<usize>);

impl Drop for Within {
    fn drop(&mut self) {
        if let Some(was) = self.0.take() {
            switch(was, Instant::now());
        }
    }
}

pub(crate) fn within(slot: usize) -> Within {
    if !on() {
        return Within(None);
    }
    CALLS[slot].fetch_add(1, Relaxed);
    Within(Some(switch(slot, Instant::now())))
}

/// The next stage of the place this thread is in.
pub(crate) fn to(slot: usize) {
    if on() {
        CALLS[slot].fetch_add(1, Relaxed);
        switch(slot, Instant::now());
    }
}

/// Counts a translating thread's work until it goes.
#[must_use]
pub(crate) struct Translating(Option<(Instant, u64)>);

/// The cycles this thread has run, at the clock of `QueryThreadCycleTime`.
fn cycles() -> u64 {
    #[cfg(windows)]
    {
        #[link(name = "kernel32")]
        unsafe extern "system" {
            fn GetCurrentThread() -> *mut core::ffi::c_void;
            fn QueryThreadCycleTime(thread: *mut core::ffi::c_void, cycles: *mut u64) -> i32;
        }
        let mut n = 0;
        // SAFETY: this thread's own handle and a place for the count.
        if unsafe { QueryThreadCycleTime(GetCurrentThread(), &mut n) } != 0 { n } else { 0 }
    }
    #[cfg(not(windows))]
    0
}

impl Drop for Translating {
    fn drop(&mut self) {
        if let Some((at, ran)) = self.0 {
            TRANSLATE_CYCLES.fetch_add(cycles().saturating_sub(ran), Relaxed);
            TRANSLATE_US.fetch_add(at.elapsed().as_nanos() as u64, Relaxed);
        }
    }
}

pub(crate) fn translating() -> Translating {
    Translating(on().then(|| (Instant::now(), cycles())))
}

/// Times the calls of one stretch, each from its start to the next's.
#[must_use]
pub(crate) struct Ops {
    now: Option<(Op, Instant)>,
    timed: bool,
}

pub(crate) fn ops() -> Ops {
    let timed = on()
        && STRETCH.with(|n| {
            n.set(n.get().wrapping_add(1));
            n.get() % SAMPLED == 0
        });
    TIMED.set(timed);
    Ops { now: None, timed }
}

impl Ops {
    #[inline]
    pub(crate) fn next(&mut self, op: impl FnOnce() -> Op) {
        if self.timed {
            let at = Instant::now();
            self.charge(at);
            self.now = Some((op(), at));
        }
    }

    fn charge(&mut self, at: Instant) {
        if let Some((op, since)) = self.now.take() {
            charge(op, at.saturating_duration_since(since).as_nanos() as u64);
        }
    }
}

impl Drop for Ops {
    fn drop(&mut self) {
        if self.timed {
            self.charge(Instant::now());
            TIMED.set(false);
        }
    }
}

fn charge(op: Op, ns: u64) {
    OP_NS[op as usize].fetch_add(ns * u64::from(SAMPLED), Relaxed);
    OP_CALLS[op as usize].fetch_add(u64::from(SAMPLED), Relaxed);
}

/// A part of a timed call until it goes.
#[must_use]
pub(crate) struct Part(Option<(Op, Instant)>);

#[inline]
pub(crate) fn part(op: Op) -> Part {
    Part(TIMED.get().then(|| (op, Instant::now())))
}

impl Drop for Part {
    fn drop(&mut self) {
        if let Some((op, since)) = self.0 {
            charge(op, since.elapsed().as_nanos() as u64);
        }
    }
}

pub(crate) fn translation_waited(us: u64) {
    if on() {
        TRANSLATE_WAIT_US.fetch_add(us * 1000, Relaxed);
    }
}

pub(crate) fn frame() {
    FRAMES.fetch_add(1, Relaxed);
}

/// `name=ms(calls)` per frame, the most first, down to a hundredth of a ms.
fn text<const N: usize>(names: &[&str; N], ns: &[u64; N], calls: &[u64; N], frames: u64) -> String {
    let mut order: Vec<usize> = (0..N).collect();
    order.sort_by_key(|&i| std::cmp::Reverse(ns[i]));
    order
        .into_iter()
        .map(|i| (i, ns[i] as f64 / 1e6 / frames as f64))
        .filter(|&(_, ms)| ms >= 0.01)
        .map(|(i, ms)| format!("{}={ms:.2}({:.1})", names[i], calls[i] as f64 / frames as f64))
        .collect::<Vec<_>>()
        .join(" ")
}

/// The line, and the counts start again.
pub(crate) fn line() {
    let take = |c: &AtomicU64| c.swap(0, Relaxed);
    let (frames, work, wait) = (take(&FRAMES), take(&TRANSLATE_US), take(&TRANSLATE_WAIT_US));
    let ran = take(&TRANSLATE_CYCLES);
    let (ns, calls) = (NS.each_ref().map(take), CALLS.each_ref().map(take));
    let (op_ns, op_calls) = (OP_NS.each_ref().map(take), OP_CALLS.each_ref().map(take));
    if !on() || frames == 0 {
        return;
    }
    let per = |ns: u64| ns as f64 / 1e6 / frames as f64;
    tracing::info!(
        "frame x-ray, ms(calls) per frame over {frames} frames: translate_threads={:.2} translate_wait={:.2} translate_ghz={:.2} {} {}",
        per(work),
        per(wait),
        ran as f64 / work.max(1) as f64,
        text(&NAMES, &ns, &calls, frames),
        text(&OP_NAMES, &op_ns, &op_calls, frames)
    );
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    /// One test: the counters are the process's.
    #[test]
    fn each_moment_is_counted_in_one_slot() {
        let start = Instant::now();
        let at = |ms| start + Duration::from_millis(ms);
        let ms = |slot: usize| NS[slot].load(Relaxed) / 1_000_000;
        let before = [0, 6, KINDS].map(ms);
        assert_eq!(switch(0, at(0)), NONE);
        assert_eq!(switch(6, at(5)), 0);
        // A wait inside the stage, then the stage goes on.
        assert_eq!(switch(KINDS, at(7)), 6);
        assert_eq!(switch(6, at(17)), KINDS);
        assert_eq!(switch(NONE, at(20)), 6);
        // Outside every slot nothing is counted.
        assert_eq!(switch(NONE, at(90)), NONE);
        let after = [0, 6, KINDS].map(ms);
        assert_eq!([0, 1, 2].map(|i| after[i] - before[i]), [5, 5, 10]);
    }

    #[test]
    fn the_line_names_the_dearest_first_and_leaves_out_the_rest() {
        let (mut ns, mut calls) = ([0; SLOTS], [0; SLOTS]);
        (ns[6], calls[6]) = (40_000_000, 60);
        (ns[28], calls[28]) = (90_000_000, 20);
        ns[3] = 1000;
        assert_eq!(text(&NAMES, &ns, &calls, 10), "host_call=9.00(2.0) steps=4.00(6.0)");
    }

    #[test]
    fn one_stretch_in_sixteen_stands_for_all_and_parts_only_count_in_it() {
        assert_eq!(OP_NAMES[Op::InFlush as usize], "in.flush");
        assert_eq!(OP_NAMES[Op::State as usize], "t.state");
        assert_eq!(OP_NAMES[Op::InPso as usize], "bind.pso");
        assert_eq!(Op::InPso as usize + 1, OPS);
        let before = OP_CALLS.each_ref().map(|c| c.load(Relaxed));
        for _ in 0..2 * SAMPLED {
            let mut ops = ops();
            ops.next(|| Op::Draw);
            drop(part(Op::InBind));
            ops.next(|| Op::Copy);
        }
        drop(part(Op::InBind));
        let made = |op: Op| OP_CALLS[op as usize].load(Relaxed) - before[op as usize];
        assert_eq!([Op::Draw, Op::Copy, Op::InBind, Op::Close].map(made), [32, 32, 32, 0]);
    }

    #[test]
    fn the_slots_are_the_places_and_kinds() {
        use crate::submitzones::{Kind, Place};
        assert_eq!(Place::FrameWait as usize + 1, KINDS);
        assert_eq!(KINDS + Kind::Host as usize + 1, SLOTS);
        assert_eq!((NAMES[Place::Steps as usize], NAMES[Place::CardBefore as usize]), ("steps", "card_before"));
        assert_eq!((NAMES[Place::Execute as usize], NAMES[Place::Present as usize]), ("execute", "present"));
        assert_eq!((NAMES[Place::Wait as usize], NAMES[KINDS + Kind::Lock as usize]), ("title_wait", "wait_lock"));
    }
}
