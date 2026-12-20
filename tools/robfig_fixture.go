// Generates tests/fixtures/robfig.json from the real robfig/cron v3.0.1
// library (the one Kubernetes vendors for CronJob schedules).
//
// Two sections:
//   parse: random five-field expressions with the library's verdict
//          (accepted or rejected) and, when accepted, the exact value sets.
//   next:  for windows around real time zone transitions, the chain of
//          activation times that Schedule.Next() produces.
//
// How to run it is described in tools/README.md.
package main

import (
	"encoding/json"
	"fmt"
	"math/rand"
	"os"
	"strings"
	"time"

	cron "github.com/robfig/cron/v3"
)

const starBit = 1 << 63

var zones = []string{
	"America/New_York", "America/Chicago", "America/Los_Angeles", "America/St_Johns",
	"America/Havana", "America/Santiago", "America/Sao_Paulo", "America/Asuncion", "America/Nuuk",
	"Europe/London", "Europe/Dublin", "Europe/Berlin", "Europe/Lisbon", "Atlantic/Azores",
	"Africa/Cairo", "Africa/Casablanca", "Asia/Beirut", "Asia/Jerusalem", "Asia/Kolkata", "Asia/Tokyo",
	"Australia/Sydney", "Australia/Adelaide", "Australia/Lord_Howe", "Pacific/Auckland", "Pacific/Chatham",
	"Antarctica/Troll", "UTC",
}

var fixedExpressions = []string{
	"0 0 * * *", "30 0 * * *", "0 1 * * *", "30 1 * * *", "59 1 * * *", "0 2 * * *", "15 2 * * *",
	"30 2 * * *", "45 2 * * *", "0 3 * * *", "30 3 * * *", "30 23 * * *", "5 0 * * *", "55 23 * * *",
	"0 * * * *", "30 * * * *", "*/20 1-3 * * *", "0 */2 * * *", "0 0-23 * * *", "0 */6 * * *",
	"0 0 * * 5", "0 0 * * 6", "0 0 * * 0", "30 2 * * 0", "30 1 * * 0", "0 0 1 * *", "0 2 * * 6,0",
	"15 2 */2 * 1", "0 0 */3 * *", "30 2 1-7 * 0", "0 0 * 3,4,10,11 *", "0 0 ? * 6", "30 2 ? * ?",
	"@daily", "@midnight", "@weekly", "@hourly", "@monthly", "0 2,3 * * *", "30 1,2 * * *", "0 22-23 * * 6",
}

type parseCase struct {
	Expr   string `json:"expr"`
	OK     bool   `json:"ok"`
	Minute []int  `json:"minute,omitempty"`
	Hour   []int  `json:"hour,omitempty"`
	Dom    []int  `json:"dom,omitempty"`
	Month  []int  `json:"month,omitempty"`
	Dow    []int  `json:"dow,omitempty"`
	DomAny bool   `json:"domStar,omitempty"`
	DowAny bool   `json:"dowStar,omitempty"`
}

type nextCase struct {
	Zone  string   `json:"zone"`
	From  int64    `json:"from"`
	To    int64    `json:"to"`
	Exprs []string `json:"exprs"`
	// Chains[i] lists the activations of Exprs[i] as minutes after From.
	Chains [][]int64 `json:"chains"`
}

func bits(v uint64, max int) []int {
	out := []int{}
	for i := 0; i <= max; i++ {
		if v&(1<<uint(i)) != 0 {
			out = append(out, i)
		}
	}
	return out
}

func randomItem(r *rand.Rand, min, max int, names []string, sloppy bool) string {
	pick := func() string {
		v := min + r.Intn(max-min+1)
		if sloppy && r.Intn(12) == 0 {
			v = max + 1 + r.Intn(3)
		}
		if names != nil && r.Intn(5) == 0 && v-min < len(names) {
			name := names[v-min]
			if r.Intn(2) == 0 {
				name = strings.ToUpper(name)
			}
			return name
		}
		return fmt.Sprint(v)
	}
	switch r.Intn(10) {
	case 0, 1, 2:
		return "*"
	case 3:
		step := 1 + r.Intn(max/2+1)
		if sloppy && r.Intn(10) == 0 {
			step = 0
		}
		return fmt.Sprintf("*/%d", step)
	case 4, 5:
		return pick()
	case 6:
		a := min + r.Intn(max-min+1)
		b := a + r.Intn(max-a+1)
		if sloppy && r.Intn(8) == 0 {
			a, b = b+1, a
		}
		return fmt.Sprintf("%d-%d", a, b)
	case 7:
		a := min + r.Intn(max-min+1)
		b := a + r.Intn(max-a+1)
		return fmt.Sprintf("%d-%d/%d", a, b, 1+r.Intn(5))
	case 8:
		return fmt.Sprintf("%d/%d", min+r.Intn(max-min+1), 1+r.Intn(7))
	default:
		return pick() + "," + pick()
	}
}

var monthNames = []string{"jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"}
var dowNames = []string{"sun", "mon", "tue", "wed", "thu", "fri", "sat"}

func randomExpr(r *rand.Rand, sloppy bool) string {
	fields := []string{
		randomItem(r, 0, 59, nil, sloppy),
		randomItem(r, 0, 23, nil, sloppy),
		randomItem(r, 1, 31, nil, sloppy),
		randomItem(r, 1, 12, monthNames, sloppy),
		randomItem(r, 0, 6, dowNames, sloppy),
	}
	if r.Intn(4) == 0 {
		fields[2] = "*"
	}
	if r.Intn(4) == 0 {
		fields[4] = "*"
	}
	return strings.Join(fields, " ")
}

// Schedules biased toward the small hours, where transitions happen.
func nightExpr(r *rand.Rand) string {
	minute := []string{"0", "15", "30", "45", "59", "*/30", "10,40", "5"}[r.Intn(8)]
	hour := []string{"0", "1", "2", "3", "0-3", "1,2", "2,3", "*/3", "23", "1-2"}[r.Intn(10)]
	dom := []string{"*", "*", "*", "1", "*/2", "7-14"}[r.Intn(6)]
	dow := []string{"*", "*", "*", "0", "6", "5", "0,6", "1-5"}[r.Intn(8)]
	return fmt.Sprintf("%s %s %s * %s", minute, hour, dom, dow)
}

func transitions(loc *time.Location, fromYear, toYear int) []time.Time {
	var out []time.Time
	t := time.Date(fromYear, 1, 1, 0, 0, 0, 0, time.UTC)
	end := time.Date(toYear+1, 1, 1, 0, 0, 0, 0, time.UTC)
	_, prev := t.In(loc).Zone()
	for ; t.Before(end); t = t.Add(time.Hour) {
		_, off := t.Add(time.Hour).In(loc).Zone()
		if off == prev {
			continue
		}
		lo, hi := t, t.Add(time.Hour)
		for hi.Sub(lo) > time.Second {
			mid := lo.Add(hi.Sub(lo) / 2).Truncate(time.Second)
			if _, o := mid.In(loc).Zone(); o == off {
				hi = mid
			} else {
				lo = mid
			}
		}
		out = append(out, hi)
		prev = off
	}
	return out
}

func main() {
	r := rand.New(rand.NewSource(20261214))
	var parse []parseCase
	for i := 0; i < 3000; i++ {
		expr := randomExpr(r, i%3 == 0)
		pc := parseCase{Expr: expr}
		sched, err := cron.ParseStandard(expr)
		if err == nil {
			s := sched.(*cron.SpecSchedule)
			pc.OK = true
			pc.Minute, pc.Hour = bits(s.Minute, 59), bits(s.Hour, 23)
			pc.Dom, pc.Month, pc.Dow = bits(s.Dom, 31), bits(s.Month, 12), bits(s.Dow, 6)
			pc.DomAny, pc.DowAny = s.Dom&starBit != 0, s.Dow&starBit != 0
		}
		parse = append(parse, pc)
	}

	var next []nextCase
	for _, name := range zones {
		loc, err := time.LoadLocation(name)
		if err != nil {
			panic(err)
		}
		windows := [][2]time.Time{}
		for _, at := range transitions(loc, 2026, 2027) {
			windows = append(windows, [2]time.Time{at.Add(-13 * time.Hour), at.Add(27 * time.Hour)})
		}
		if len(windows) == 0 {
			base := time.Date(2027, 3, 13, 12, 0, 0, 0, time.UTC)
			windows = append(windows, [2]time.Time{base, base.Add(40 * time.Hour)})
		}
		for _, w := range windows {
			exprs := append([]string{}, fixedExpressions...)
			for i := 0; i < 24; i++ {
				exprs = append(exprs, nightExpr(r))
			}
			nc := nextCase{Zone: name, From: w[0].Unix(), To: w[1].Unix(), Exprs: exprs}
			for _, expr := range exprs {
				sched, err := cron.ParseStandard("TZ=" + name + " " + expr)
				if err != nil {
					panic(fmt.Sprint(expr, err))
				}
				chain := []int64{}
				for t := sched.Next(w[0].Add(-time.Second)); !t.IsZero() && t.Before(w[1]) && len(chain) < 130; t = sched.Next(t) {
					if (t.Unix()-w[0].Unix())%60 != 0 {
						panic("activation not on a minute boundary")
					}
					chain = append(chain, (t.Unix()-w[0].Unix())/60)
				}
				nc.Chains = append(nc.Chains, chain)
			}
			next = append(next, nc)
		}
	}

	out := map[string]any{
		"generator": "tools/robfig_fixture.go",
		"library":   "github.com/robfig/cron/v3 v3.0.1 (commit ccba498c397bb90a9c84945bbb0f7af2d72b6309)",
		"go":        os.Getenv("FIXTURE_GO_VERSION"),
		"tzdata":    os.Getenv("FIXTURE_TZDATA"),
		"parse":     parse,
		"next":      next,
	}
	enc := json.NewEncoder(os.Stdout)
	if err := enc.Encode(out); err != nil {
		panic(err)
	}
}
