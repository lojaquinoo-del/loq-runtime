//! Optional (`LARP_AUTOPILOT=1`): moves draw distance, crowd and traffic while
//! the world runs, so a full street gets lighter and a quiet one gets its
//! detail back. This file only decides. `crate::settings` applies the choice
//! the way its F10 menu does, and never writes it to the settings file.

use std::time::Duration;

/// Choices of `draw_scale`, `crowd_density` and `traffic_density`, the fullest
/// first. Every text must be a choice of its option (tested).
pub(crate) const STEPS: [(&str, &str); 6] = [
    ("60%", "50%"),
    ("50%", "40%"),
    ("40%", "25%"),
    ("30%", "25%"),
    ("30%", "10%"),
    ("20%", "10%"),
];
const START: usize = 3;
const WINDOW: Duration = Duration::from_secs(2);
/// A frame this long is a load, not the cost of the scene.
const LOAD: Duration = Duration::from_millis(400);
/// Crowds and streaming need time to follow a step.
const SETTLE: u32 = 3;
const CALM: u32 = 6;
const MOST_CALM: u32 = 60;

pub(crate) struct Pilot {
    step: usize,
    time: Duration,
    frames: u32,
    settle: u32,
    slow: u32,
    good: u32,
    /// Good windows asked before more detail. Doubled each time that detail
    /// turned out too much, so the picture does not swing back and forth.
    calm: u32,
    since_raise: Option<u32>,
}

impl Pilot {
    pub(crate) const fn new() -> Self {
        Self { step: START, time: Duration::ZERO, frames: 0, settle: 0, slow: 0, good: 0, calm: CALM, since_raise: None }
    }

    pub(crate) fn step(&self) -> usize {
        self.step
    }

    fn clear(&mut self) {
        self.time = Duration::ZERO;
        self.frames = 0;
    }

    /// One frame of `took` with the world on screen and a limit of `cap`
    /// frames a second. Returns the new step and the rate that caused it.
    pub(crate) fn frame(&mut self, took: Duration, cap: f64) -> Option<(usize, f64)> {
        if took >= LOAD {
            self.clear();
            return None;
        }
        self.time += took;
        self.frames += 1;
        if self.time < WINDOW {
            return None;
        }
        let fps = f64::from(self.frames) / self.time.as_secs_f64();
        self.clear();
        self.window(fps, cap).map(|step| (step, fps))
    }

    fn window(&mut self, fps: f64, cap: f64) -> Option<usize> {
        self.since_raise = self.since_raise.map(|n| n + 1).filter(|n| *n <= 10);
        if self.settle > 0 {
            self.settle -= 1;
            return None;
        }
        if fps < cap * 0.87 {
            self.good = 0;
            self.slow += 1;
            if self.slow < 2 || self.step + 1 == STEPS.len() {
                return None;
            }
            if self.since_raise.take().is_some() {
                self.calm = (self.calm * 2).min(MOST_CALM);
            }
            self.step += 1;
        } else if fps >= cap * 0.97 {
            self.slow = 0;
            self.good += 1;
            if self.good < self.calm || self.step == 0 {
                return None;
            }
            self.step -= 1;
            self.since_raise = Some(0);
        } else {
            // Close to the limit: neither lighter nor fuller.
            self.slow = 0;
            self.good = 0;
            return None;
        }
        self.slow = 0;
        self.good = 0;
        self.settle = SETTLE;
        Some(self.step)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_step_is_a_choice_of_its_option() {
        let has = |key: &str, text: &str| {
            larp_game::settings::SETTINGS.iter().any(|s| s.key == key && s.choices.iter().any(|c| c.text == text))
        };
        for (draw, density) in STEPS {
            assert!(has("draw_scale", draw) && has("crowd_density", density) && has("traffic_density", density));
        }
    }

    #[test]
    fn slow_streets_get_lighter_and_never_pass_the_last_step() {
        let mut pilot = Pilot::new();
        assert_eq!(pilot.window(15.0, 30.0), None, "one slow window is not enough");
        assert_eq!(pilot.window(15.0, 30.0), Some(START + 1));
        for _ in 0..100 {
            pilot.window(15.0, 30.0);
        }
        assert_eq!(pilot.step(), STEPS.len() - 1);
    }

    #[test]
    fn detail_returns_slowly_and_backs_off_when_it_was_too_much() {
        let mut pilot = Pilot::new();
        let raise = |pilot: &mut Pilot| (1..500).find(|_| pilot.window(30.0, 30.0).is_some()).unwrap();
        assert_eq!(raise(&mut pilot), CALM as usize);
        assert_eq!(pilot.step(), START - 1);
        while pilot.window(20.0, 30.0).is_none() {}
        assert_eq!(pilot.step(), START);
        assert_eq!(raise(&mut pilot), (SETTLE + CALM * 2) as usize);
        for _ in 0..10_000 {
            pilot.window(30.0, 30.0);
        }
        assert_eq!(pilot.step(), 0);
    }

    #[test]
    fn a_rate_near_the_limit_changes_nothing() {
        let mut pilot = Pilot::new();
        assert!((0..200).all(|_| pilot.window(27.5, 30.0).is_none()));
    }

    #[test]
    fn loads_are_not_measured() {
        let mut pilot = Pilot::new();
        for _ in 0..1000 {
            assert_eq!(pilot.frame(Duration::from_millis(900), 30.0), None);
        }
        let changed = (0..200).filter_map(|_| pilot.frame(Duration::from_millis(66), 30.0)).next().unwrap();
        assert_eq!(changed.0, START + 1);
        assert!((changed.1 - 15.15).abs() < 0.1);
    }
}
