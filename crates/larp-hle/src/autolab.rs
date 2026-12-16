//! Optional (`LARP_AUTOLAB=1`): tries a few settings in turns during one game,
//! so that they are compared on the same drive. This file holds the turns and
//! the figures. `crate::settings` applies them the way its F10 menu does, and
//! never writes them to the settings file.

use std::time::Duration;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(crate) enum Arm {
    Base,
    /// More threads to translate the title's lists.
    Cores,
    /// The title's threads record its lists at a raised priority.
    Priority,
    /// Objects keep their detail further out, and small ones stay.
    Trees,
    /// Far objects cast no shadow of the sun.
    Shadows,
    /// One generated frame to each of the title's.
    Frames,
}

impl Arm {
    pub(crate) const fn name(self) -> &'static str {
        match self {
            Arm::Base => "base",
            Arm::Cores => "cores",
            Arm::Priority => "priority",
            Arm::Trees => "trees",
            Arm::Shadows => "shadows",
            Arm::Frames => "frames",
        }
    }

    /// What every option of the test is in this arm, by key and choice
    /// (`None`: the title's own). The limit is lifted in all of them: at the
    /// player's limit a faster arm would look like a slower one.
    pub(crate) const fn settings(self) -> [(&'static str, Option<&'static str>); 7] {
        let trees = matches!(self, Arm::Trees);
        [
            ("draw_scale", Some("30%")),
            ("crowd_density", Some("25%")),
            ("traffic_density", Some("25%")),
            ("frame_rate", Some("60")),
            ("lod_scale", if trees { Some("0.75") } else { None }),
            ("small_cull_threshold", if trees { Some("0") } else { None }),
            ("frame_generation", Some(if matches!(self, Arm::Frames) { "2x" } else { "off" })),
        ]
    }

    /// Threads to translate with, `None` for the engine's own count.
    pub(crate) const fn translators(self) -> Option<usize> {
        if matches!(self, Arm::Cores) { Some(MOST_TRANSLATORS) } else { None }
    }

    /// The sun's shadow cascades kept, `None` for all.
    pub(crate) const fn shadows(self) -> Option<u32> {
        if matches!(self, Arm::Shadows) { Some(2) } else { None }
    }
}

pub(crate) const MOST_TRANSLATORS: usize = 10;

/// The base comes back between every two others: a street changes by the minute.
const TURNS: [Arm; 10] = [
    Arm::Base, Arm::Cores, Arm::Base, Arm::Priority, Arm::Base, Arm::Shadows, Arm::Base, Arm::Trees, Arm::Base, Arm::Frames,
];
/// Models stream in and buffers are made after a change. That is not counted.
const SETTLE: Duration = Duration::from_secs(8);
const TURN: Duration = Duration::from_secs(30);
/// A frame this long is a load, and belongs to no arm.
const LOAD: Duration = Duration::from_secs(2);
const LONG: Duration = Duration::from_millis(150);

/// One arm's turn, measured.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Turn {
    pub(crate) arm: Arm,
    pub(crate) fps: f64,
    pub(crate) p95_ms: f64,
    pub(crate) long: u32,
    pub(crate) draws: f64,
    pub(crate) card_mb: u64,
    pub(crate) seconds: f64,
}

pub(crate) struct Lab {
    at: usize,
    elapsed: Duration,
    frames: Vec<u32>,
    long: u32,
    drawn: Option<u64>,
    card: u64,
}

impl Lab {
    pub(crate) const fn new() -> Self {
        Self { at: 0, elapsed: Duration::ZERO, frames: Vec::new(), long: 0, drawn: None, card: 0 }
    }

    pub(crate) fn arm(&self) -> Arm {
        TURNS[self.at % TURNS.len()]
    }

    /// One frame of `took`, with the draws since the start and the card's bytes
    /// in use. Gives the turn that ended with it, and then [`Lab::arm`] is the next.
    pub(crate) fn frame(&mut self, took: Duration, drawn: u64, card: u64) -> Option<Turn> {
        if took >= LOAD {
            return None;
        }
        self.elapsed += took;
        if self.elapsed <= SETTLE {
            return None;
        }
        let from = *self.drawn.get_or_insert(drawn);
        self.frames.push(took.as_micros() as u32);
        self.long += u32::from(took >= LONG);
        self.card = self.card.max(card);
        if self.elapsed < TURN {
            return None;
        }
        let arm = self.arm();
        self.frames.sort_unstable();
        let n = self.frames.len();
        let seconds = self.frames.iter().map(|&us| f64::from(us)).sum::<f64>() / 1e6;
        let turn = Turn {
            arm,
            fps: n as f64 / seconds,
            p95_ms: f64::from(self.frames[(n - 1) * 95 / 100]) / 1e3,
            long: self.long,
            draws: drawn.saturating_sub(from) as f64 / (n.max(2) - 1) as f64,
            card_mb: self.card >> 20,
            seconds,
        };
        *self = Self { at: self.at + 1, ..Self::new() };
        Some(turn)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const FRAME: Duration = Duration::from_millis(50);

    #[test]
    fn every_choice_is_one_of_its_option() {
        for arm in TURNS {
            for (key, text) in arm.settings() {
                let def = larp_game::settings::SETTINGS.iter().find(|s| s.key == key).expect(key);
                assert!(text.is_none_or(|t| def.choices.iter().any(|c| c.text == t)), "{key} {text:?}");
                assert!(matches!(def.when, larp_game::settings::When::Now), "{key}");
            }
        }
    }

    #[test]
    fn a_turn_leaves_its_start_out_and_the_base_stands_beside_every_arm() {
        let mut lab = Lab::new();
        let (mut drawn, mut turns) = (0, Vec::new());
        while turns.len() < 11 {
            // The change itself is slow: none of it may be counted.
            let took = if lab.elapsed < Duration::from_secs(5) { Duration::from_millis(500) } else { FRAME };
            drawn += 4000;
            turns.extend(lab.frame(took, drawn, 5 << 30));
        }
        assert!(turns.iter().all(|t| (t.fps - 20.0).abs() < 0.01 && t.long == 0 && t.draws == 4000.0 && t.card_mb == 5120));
        assert!(turns.iter().all(|t| t.seconds > 21.0 && t.seconds < 23.0));
        let arms: Vec<_> = turns.iter().map(|t| t.arm).collect();
        assert!(arms.windows(2).all(|w| (w[0] == Arm::Base) != (w[1] == Arm::Base)));
        assert_eq!([arms[1], arms[3], arms[5], arms[7], arms[9]], [Arm::Cores, Arm::Priority, Arm::Shadows, Arm::Trees, Arm::Frames]);
    }

    #[test]
    fn freezes_are_counted_and_loads_are_not() {
        let mut lab = Lab::new();
        lab.elapsed = SETTLE;
        assert_eq!(lab.frame(Duration::from_secs(9), 1, 0), None);
        assert!(lab.frames.is_empty());
        lab.frame(Duration::from_millis(400), 1, 0);
        assert_eq!((lab.long, lab.frames.len()), (1, 1));
    }
}
