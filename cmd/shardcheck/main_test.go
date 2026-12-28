package main

import (
	"math"
	"strings"
	"testing"
)

// sweepRun is a run of the sweep as CI makes it: sixteen parts of 15 seeds
// from seed 4000, each holding forms completed to 0.6 a seed (9 a part)
// and messages of a later binding delivered first to 0.35 a seed (6 a part,
// 96 for the run where 0.35 over 240 seeds is 84), each reaching count.
func sweepRun(count func(part int, what string) int64) []sweepPart {
	perSeed := map[string]float64{"forms completed": 0.6, "messages of a later binding delivered first": 0.35}
	var parts []sweepPart
	for i := range 16 {
		p := sweepPart{First: 4000 + 15*i, Seeds: 15, Counts: map[string]int64{}, PerSeed: perSeed, Least: map[string]int64{}}
		for what, rate := range perSeed {
			p.Counts[what] = count(i, what)
			p.Least[what] = int64(math.Ceil(rate * 15))
		}
		parts = append(parts, p)
	}
	return parts
}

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

func TestSweepMissingPartFails(t *testing.T) {
	plenty := func(int, string) int64 { return 100 }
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

func TestSweepPartWithoutItsLeastFails(t *testing.T) {
	parts := sweepRun(func(int, string) int64 { return 100 })
	parts[5].Least = nil
	problems, _ := sweepProblems(240, parts)
	wantProblem(t, problems, "the part from seed 4075 gives no least for forms completed")
}
