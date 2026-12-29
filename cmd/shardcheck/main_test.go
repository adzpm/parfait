package main

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"
)

// sweepRun is a run of the sweep as CI makes it: sixteen parts of 15 seeds
// from seed 4000, each holding forms completed to 0.6 a seed (9 a part,
// 144 for the run) and messages of a later binding delivered first to 0.35
// a seed (6 a part, 96 for the run where 0.35 over 240 seeds is 84), each
// reaching count.
func sweepRun(count func(part int, what string) int64) []sweepPart {
	var parts []sweepPart
	for i := range 16 {
		p := sweepPart{First: 4000 + 15*i, Seeds: 15, Counts: map[string]int64{},
			PerSeed: map[string]float64{"forms completed": 0.6, "messages of a later binding delivered first": 0.35}}
		for what := range p.PerSeed {
			p.Counts[what] = count(i, what)
		}
		parts = append(parts, p)
	}
	return parts
}

// plenty reaches every minimum many times over.
func plenty(int, string) int64 { return 100 }

// wantProblem fails unless one of the problems contains each of want.
func wantProblem(t *testing.T, problems []string, want ...string) {
	t.Helper()
	for _, w := range want {
		found := false
		for _, p := range problems {
			found = found || strings.Contains(p, w)
		}
		if !found {
			t.Errorf("no problem says %q; problems: %q", w, problems)
		}
	}
}

func TestSweepReachingItsMinimumsPasses(t *testing.T) {
	problems, report := sweepProblems(240, sweepRun(func(part int, what string) int64 {
		if what == "forms completed" {
			return 9
		}
		return 6
	}))
	if len(problems) > 0 {
		t.Errorf("a run reaching each part's minimum fails: %q", problems)
	}
	if len(report) != 2 || !strings.Contains(report[0], "(at least 144)") || !strings.Contains(report[1], "(at least 96)") {
		t.Errorf("report: %q", report)
	}
}

// A part short of a minimum it leaves to the whole run is made up by the
// others, as long as the run reaches the parts' minimums added up.
func TestSweepPartShortMadeUpByTheRunPasses(t *testing.T) {
	problems, _ := sweepProblems(240, sweepRun(func(part int, what string) int64 {
		switch {
		case what != "forms completed":
			return 6
		case part == 3:
			return 1
		case part == 4:
			return 17
		}
		return 9
	}))
	if len(problems) > 0 {
		t.Errorf("parts of 1 and 17 forms completed beside parts of 9 fail: %q", problems)
	}
}

func TestSweepTotalUnderItsMinimumFails(t *testing.T) {
	// 8 forms completed in every part: 128 over the run, under 16 × 9.
	problems, _ := sweepProblems(240, sweepRun(func(part int, what string) int64 {
		if what == "forms completed" {
			return 8
		}
		return 6
	}))
	wantProblem(t, problems, "over 240 seeds forms completed is 128, under the 144 it must reach")
	// 90 messages over the run: more than 0.35 × 240 (84), less than the
	// parts' 16 × 6.
	problems, _ = sweepProblems(240, sweepRun(func(part int, what string) int64 {
		if what == "forms completed" {
			return 9
		}
		return map[bool]int64{true: 6, false: 5}[part < 10]
	}))
	wantProblem(t, problems, "messages of a later binding delivered first is 90, under the 96 it must reach")
}

// The run's minimum is each part's rate times its seeds rounded up, added
// up: for the rarest minimum, 0.5 a seed, 8 a part and 128 for the run
// where 0.5 over 240 seeds is 120.
func TestSweepRoundsUpInEachPart(t *testing.T) {
	parts := sweepRun(plenty)
	for i := range parts {
		parts[i].PerSeed = map[string]float64{"slowest springs came to rest": 0.5}
		parts[i].Counts = map[string]int64{"slowest springs came to rest": 8}
	}
	parts[0].Counts["slowest springs came to rest"] = 7
	problems, _ := sweepProblems(240, parts)
	wantProblem(t, problems, "over 240 seeds slowest springs came to rest is 127, under the 128 it must reach")
}

// The parts give the rate, and nothing else a part writes sets the run's
// minimum: what a review lowered it with by hand-made files, a least of 0
// in one part or of 1 in every part, does nothing.
func TestSweepPartsCannotLowerTheMinimum(t *testing.T) {
	for _, least := range []func(part int) int{
		func(part int) int { return map[bool]int{true: 0, false: 6}[part == 3] },
		func(int) int { return 1 },
	} {
		var parts []sweepPart
		for i := range 16 {
			data := fmt.Sprintf(`{"first": %d, "seeds": 15,
				"counts": {"messages of a later binding delivered first": %d},
				"perSeed": {"messages of a later binding delivered first": 0.35},
				"least": {"messages of a later binding delivered first": %d}}`, 4000+15*i, map[bool]int{true: 6, false: 5}[i < 10], least(i))
			var p sweepPart
			if err := json.Unmarshal([]byte(data), &p); err != nil {
				t.Fatal(err)
			}
			parts = append(parts, p)
		}
		problems, report := sweepProblems(240, parts)
		wantProblem(t, problems, "messages of a later binding delivered first is 90, under the 96 it must reach")
		if len(report) != 1 || !strings.Contains(report[0], "(at least 96)") {
			t.Errorf("report: %q", report)
		}
	}
}

func TestSweepMissingPartFails(t *testing.T) {
	parts := sweepRun(plenty)
	// The last part, a part in the middle, the first part.
	for _, drop := range []int{15, 7, 0} {
		left := append(append([]sweepPart{}, parts[:drop]...), parts[drop+1:]...)
		problems, _ := sweepProblems(240, left)
		wantProblem(t, problems, "the parts ran 225 seeds, not 240: a part's statistics are missing")
		if drop == 7 {
			wantProblem(t, problems, "a part starts at seed 4120 where 4105 was expected")
		}
	}
}

func TestSweepPartListedTwiceFails(t *testing.T) {
	parts := sweepRun(plenty)
	// A part listed twice: 255 seeds.
	problems, _ := sweepProblems(240, append(append([]sweepPart{}, parts...), parts[5]))
	wantProblem(t, problems, "a part starts at seed 4075 where 4090 was expected", "the parts ran 255 seeds, not 240")
	// A part listed twice in place of another: 240 seeds, one run twice
	// and one missed.
	twice := append([]sweepPart{}, parts...)
	twice[6] = twice[5]
	problems, _ = sweepProblems(240, twice)
	wantProblem(t, problems, "a part starts at seed 4075 where 4090 was expected", "a part starts at seed 4105 where 4090 was expected")
}

func TestSweepPartsWithDifferentMinimumsFail(t *testing.T) {
	// The part that differs last in order, then first.
	for _, odd := range []int{9, 0} {
		parts := sweepRun(plenty)
		parts[odd].PerSeed = map[string]float64{"forms completed": 0.6, "messages of a later binding delivered first": 0.3}
		problems, _ := sweepProblems(240, parts)
		wantProblem(t, problems, "the parts hold messages of a later binding delivered first to different minimums")
	}
}

func TestSweepPartWithoutAMinimumFails(t *testing.T) {
	parts := sweepRun(plenty)
	parts[5].PerSeed = map[string]float64{"forms completed": 0.6}
	problems, _ := sweepProblems(240, parts)
	wantProblem(t, problems, "the part from seed 4075 holds messages of a later binding delivered first to no minimum")
}

func TestSweepWithNoMinimumFails(t *testing.T) {
	parts := sweepRun(plenty)
	for i := range parts {
		parts[i].PerSeed = nil
	}
	problems, _ := sweepProblems(240, parts)
	wantProblem(t, problems, "the parts hold the sweep to no minimum")
}

func TestSweepPartReachingNothingFails(t *testing.T) {
	// The part from seed 4045 reaches nothing; the others reach plenty, so
	// that the run's totals pass.
	problems, _ := sweepProblems(240, sweepRun(func(part int, what string) int64 {
		if part == 3 {
			return 0
		}
		return 100
	}))
	wantProblem(t, problems, "the part from seed 4045 reached no forms completed", "the part from seed 4045 reached no messages of a later binding delivered first")
	if len(problems) != 2 {
		t.Errorf("problems: %q", problems)
	}
}
