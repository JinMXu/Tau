//! Schedule math for the automations module.
//!
//! Everything here is a pure function over naive local datetimes / unix
//! milliseconds so it can be unit-tested without a machine time zone. The
//! runner owns the only non-pure glue: converting unix-ms ↔ naive local via
//! `chrono::Local` (see `runner.rs`).

use chrono::{Datelike, Duration, Local, LocalResult, NaiveDateTime, NaiveTime, TimeZone, Weekday};
use serde::{Deserialize, Serialize};

/// When an automation's scheduled time has passed while Tau was closed or
/// asleep, either run it once or skip to the next occurrence.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum MissedPolicy {
	Skip,
	RunOnce,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Schedule {
	#[serde(rename_all = "camelCase")]
	Interval { every_minutes: u32 },
	#[serde(rename_all = "camelCase")]
	Daily { at: String },
	#[serde(rename_all = "camelCase")]
	Weekly { weekday: u32, at: String },
	#[serde(rename_all = "camelCase")]
	Once { at_ms: u64 },
}

/// Stable validation error codes; the frontend maps them to localized copy.
pub fn validate_schedule(schedule: &Schedule) -> Result<(), &'static str> {
	match schedule {
		Schedule::Interval { every_minutes } => {
			if *every_minutes == 0 || *every_minutes > 60 * 24 * 30 {
				return Err("invalidInterval");
			}
			Ok(())
		}
		Schedule::Daily { at } => {
			if parse_hhmm(at).is_none() {
				return Err("invalidTime");
			}
			Ok(())
		}
		Schedule::Weekly { weekday, at } => {
			if *weekday < 1 || *weekday > 7 {
				return Err("invalidWeekday");
			}
			if parse_hhmm(at).is_none() {
				return Err("invalidTime");
			}
			Ok(())
		}
		Schedule::Once { at_ms } => {
			if *at_ms == 0 {
				return Err("invalidTime");
			}
			Ok(())
		}
	}
}

fn parse_hhmm(s: &str) -> Option<NaiveTime> {
	let (h, m) = s.split_once(':')?;
	if h.len() != 2 || m.len() != 2 {
		return None;
	}
	let h: u32 = h.parse().ok()?;
	let m: u32 = m.parse().ok()?;
	if h > 23 || m > 59 {
		return None;
	}
	NaiveTime::from_hms_opt(h, m, 0)
}

/// Next wall-clock occurrence strictly after `after`, for the datetime-based
/// schedules. `Once` lives in the unix-ms domain (see `next_run_ms`).
pub fn next_after(schedule: &Schedule, after: NaiveDateTime) -> Option<NaiveDateTime> {
	match schedule {
		Schedule::Interval { every_minutes } => {
			Some(after + Duration::minutes((*every_minutes).max(1) as i64))
		}
		Schedule::Daily { at } => {
			let time = parse_hhmm(at)?;
			let today = after.date().and_time(time);
			if today > after {
				Some(today)
			} else {
				Some(after.date().succ_opt()?.and_time(time))
			}
		}
		Schedule::Weekly { weekday, at } => {
			let time = parse_hhmm(at)?;
			// 1 = Monday … 7 = Sunday.
			let target = match *weekday {
				1 => Weekday::Mon,
				2 => Weekday::Tue,
				3 => Weekday::Wed,
				4 => Weekday::Thu,
				5 => Weekday::Fri,
				6 => Weekday::Sat,
				7 => Weekday::Sun,
				_ => return None,
			};
			let mut date = after.date();
			// A valid weekday is reachable within 7 days; cap so a corrupt
			// value can never spin this loop forever.
			for _ in 0..8 {
				if date.weekday() == target {
					let candidate = date.and_time(time);
					if candidate > after {
						return Some(candidate);
					}
				}
				date = date.succ_opt()?;
			}
			None
		}
		Schedule::Once { .. } => None,
	}
}

/// Naive local wall time → unix-ms. Around DST transitions chrono may find no
/// such local time (spring-forward gap); `None` makes the runner treat the
/// slot as due immediately, so an annual edge case can't stall an automation.
pub fn naive_to_unix_ms(naive: NaiveDateTime) -> Option<u64> {
	match Local.from_local_datetime(&naive) {
		LocalResult::Single(dt) => Some(dt.timestamp_millis().max(0) as u64),
		LocalResult::Ambiguous(dt, _) => Some(dt.timestamp_millis().max(0) as u64),
		LocalResult::None => None,
	}
}

/// Unix-ms → naive local wall time.
pub fn unix_ms_to_naive(ms: u64) -> Option<NaiveDateTime> {
	let secs = (ms / 1_000) as i64;
	let nanos = ((ms % 1_000) * 1_000_000) as u32;
	Some(
		chrono::DateTime::from_timestamp(secs, nanos)?
			.with_timezone(&Local)
			.naive_local(),
	)
}

/// Next scheduled unix-ms strictly after `anchor_ms` (the last run, or the
/// creation/enable moment) and strictly after `now_ms`.
///
/// - `Once`: returns `at_ms` iff `at_ms > anchor_ms`.
/// - `Interval`: advances in pure Unix-ms by whole `step` increments in O(1),
///   avoiding local wall-clock DST skew and offline-gap loop limits.
/// - `Daily` / `Weekly`: wall-clock anchored starting from `max(anchor, now)`
///   so stale anchors jump directly to the next slot after `now`.
pub fn next_run_ms<F, G>(
	schedule: &Schedule,
	anchor_ms: u64,
	now_ms: u64,
	to_naive: F,
	from_naive: G,
) -> Option<u64>
where
	F: Fn(u64) -> Option<NaiveDateTime>,
	G: Fn(NaiveDateTime) -> Option<u64>,
{
	match schedule {
		Schedule::Once { at_ms } => {
			if *at_ms > anchor_ms {
				Some(*at_ms)
			} else {
				None
			}
		}
		Schedule::Interval { every_minutes } => {
			let step = ((*every_minutes).max(1) as u64).saturating_mul(60_000);
			if anchor_ms >= now_ms {
				anchor_ms.checked_add(step)
			} else {
				let k = (now_ms - anchor_ms) / step + 1;
				anchor_ms.checked_add(k.saturating_mul(step))
			}
		}
		other => {
			let anchor = to_naive(anchor_ms.max(now_ms))?;
			let mut slot = to_slot_ms(other, anchor, now_ms, &from_naive);
			let mut guard = 0;
			while slot <= now_ms {
				let slot_naive = to_naive(slot)?;
				slot = to_slot_ms(other, slot_naive, now_ms, &from_naive);
				guard += 1;
				if guard > 32 {
					return None;
				}
			}
			Some(slot)
		}
	}
}

/// Naive slot → unix-ms. Around DST spring-forward transitions chrono may find
/// no such local time (`None`); step forward in 15-minute increments past the
/// gap instead of firing prematurely.
fn to_slot_ms<G>(schedule: &Schedule, after: NaiveDateTime, now_ms: u64, from_naive: G) -> u64
where
	G: Fn(NaiveDateTime) -> Option<u64>,
{
	let Some(naive) = next_after(schedule, after) else {
		return now_ms + Duration::hours(1).num_milliseconds() as u64;
	};
	for step in 0..=8 {
		let candidate = naive + Duration::minutes(step * 15);
		if let Some(ms) = from_naive(candidate) {
			return ms;
		}
	}
	now_ms + Duration::hours(1).num_milliseconds() as u64
}

#[cfg(test)]
mod tests {
	use super::*;
	use chrono::NaiveDate;

	fn dt(y: i32, mo: u32, d: u32, h: u32, mi: u32) -> NaiveDateTime {
		NaiveDate::from_ymd_opt(y, mo, d)
			.unwrap()
			.and_hms_opt(h, mi, 0)
			.unwrap()
	}

	/// Fixed-offset fake clock pair (epoch + 1h), deterministic regardless of
	/// the machine time zone.
	fn to_naive(ms: u64) -> Option<NaiveDateTime> {
		let millis = i64::try_from(ms).ok()?;
		Some(dt(1970, 1, 1, 1, 0) + Duration::milliseconds(millis))
	}

	fn from_naive(naive: NaiveDateTime) -> Option<u64> {
		let millis = (naive - dt(1970, 1, 1, 1, 0)).num_milliseconds();
		u64::try_from(millis).ok()
	}

	#[test]
	fn validates_schedule_shapes() {
		assert!(validate_schedule(&Schedule::Interval { every_minutes: 0 }).is_err());
		assert!(validate_schedule(&Schedule::Interval { every_minutes: 30 }).is_ok());
		assert!(validate_schedule(&Schedule::Daily { at: "24:00".into() }).is_err());
		assert!(validate_schedule(&Schedule::Daily { at: "9:00".into() }).is_err());
		assert!(validate_schedule(&Schedule::Daily { at: "09:00".into() }).is_ok());
		assert!(validate_schedule(&Schedule::Weekly {
			weekday: 8,
			at: "09:00".into()
		})
		.is_err());
		assert!(validate_schedule(&Schedule::Weekly {
			weekday: 1,
			at: "09:00".into()
		})
		.is_ok());
		assert!(validate_schedule(&Schedule::Once { at_ms: 0 }).is_err());
		assert!(validate_schedule(&Schedule::Once { at_ms: 123 }).is_ok());
	}

	#[test]
	fn daily_next_is_tomorrow_when_today_slot_passed() {
		// Wed 2026-12-02 10:00, daily at 09:00 → Thu 09:00.
		let next = next_after(
			&Schedule::Daily { at: "09:00".into() },
			dt(2026, 12, 2, 10, 0),
		)
		.unwrap();
		assert_eq!(next, dt(2026, 12, 3, 9, 0));
	}

	#[test]
	fn daily_next_is_today_when_slot_ahead() {
		let next = next_after(
			&Schedule::Daily { at: "09:00".into() },
			dt(2026, 12, 2, 8, 0),
		)
		.unwrap();
		assert_eq!(next, dt(2026, 12, 2, 9, 0));
	}

	#[test]
	fn weekly_next_lands_on_next_matching_weekday() {
		// Wed 2026-12-02 10:00, weekly Monday 09:00 → Mon 2026-12-07 09:00.
		let next = next_after(
			&Schedule::Weekly {
				weekday: 1,
				at: "09:00".into(),
			},
			dt(2026, 12, 2, 10, 0),
		)
		.unwrap();
		assert_eq!(next, dt(2026, 12, 7, 9, 0));
	}

	#[test]
	fn interval_adds_exactly_one_period() {
		let next = next_after(
			&Schedule::Interval { every_minutes: 90 },
			dt(2026, 12, 2, 10, 0),
		)
		.unwrap();
		assert_eq!(next, dt(2026, 12, 2, 11, 30));
	}

	#[test]
	fn once_is_handled_in_the_ms_domain() {
		assert_eq!(
			next_after(&Schedule::Once { at_ms: 123 }, dt(2026, 12, 2, 10, 0)),
			None
		);
		// Strictly after the anchor.
		assert_eq!(
			next_run_ms(
				&Schedule::Once { at_ms: 500 },
				400,
				450,
				to_naive,
				from_naive
			),
			Some(500)
		);
		assert_eq!(
			next_run_ms(
				&Schedule::Once { at_ms: 500 },
				500,
				500,
				to_naive,
				from_naive
			),
			None
		);
	}

	#[test]
	fn interval_next_run_is_anchor_plus_period() {
		let got = next_run_ms(
			&Schedule::Interval { every_minutes: 30 },
			0,
			5 * 60_000,
			to_naive,
			from_naive,
		)
		.unwrap();
		// Anchor 0 + 30 min under the fixed fake offset.
		assert_eq!(got, 30 * 60_000);
	}

	#[test]
	fn daily_stale_anchor_advances_past_now() {
		// Anchor = epoch+1min, now = epoch+30 days + 10h. The naive next slot
		// (first 09:00 after the anchor) is long past `now`; the wrapper must
		// walk forward to the first 09:00 after NOW.
		let anchor = 60_000u64;
		let now = (30 * 24 * 3600 + 10 * 3600) * 1_000u64;
		let got = next_run_ms(
			&Schedule::Daily { at: "09:00".into() },
			anchor,
			now,
			to_naive,
			from_naive,
		)
		.unwrap();
		let got_naive = to_naive(got).unwrap();
		assert_eq!(got_naive.time(), parse_hhmm("09:00").unwrap());
		assert!(got > now, "slot {got} must be strictly after now {now}");
	}

	#[test]
	fn real_local_round_trip_and_long_interval_offline_gap() {
		let now = 1_780_000_000_000u64;
		let naive = unix_ms_to_naive(now).unwrap();
		let back = naive_to_unix_ms(naive).unwrap();
		// Matches down to seconds (and survives non-UTC+0 offsets).
		assert_eq!(back / 1000, now / 1000);

		let ten_days_ago = now - 10 * 24 * 3600 * 1_000;
		let next = next_run_ms(
			&Schedule::Interval { every_minutes: 1 },
			ten_days_ago,
			now,
			unix_ms_to_naive,
			naive_to_unix_ms,
		)
		.expect("1-minute interval after 10-day gap must not return None");
		assert!(next > now && next <= now + 60_000);
	}
}
