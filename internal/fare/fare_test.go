package fare

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
)

func loadDataset(t *testing.T) Dataset {
	t.Helper()
	path := filepath.Join("..", "..", "src", "fares.json")
	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read %s: %v", path, err)
	}
	var ds Dataset
	if err := json.Unmarshal(raw, &ds); err != nil {
		t.Fatalf("unmarshal %s: %v", path, err)
	}
	return ds
}

func findCity(t *testing.T, ds Dataset, name string) City {
	t.Helper()
	for _, c := range ds.Cities {
		if c.Name == name {
			return c
		}
	}
	t.Fatalf("city not found: %s", name)
	return City{}
}

func fmtKm(v float64) string {
	return strconv.FormatFloat(v, 'f', 2, 64)
}

func TestParseDistance(t *testing.T) {
	invalid := []string{"", " ", "0", "-1", "1e2", "Infinity", "NaN", "12km", ".5", "1.234", "500.01", "0.00"}
	for _, input := range invalid {
		if _, err := ParseDistance(input); err == nil {
			t.Errorf("expected error for input %q", input)
		}
	}
	valid := []struct {
		input      string
		hundredths int64
	}{
		{"0.01", 1},
		{"12.50", 1250},
		{"500", 50000},
		{" 5 ", 500},
		{"6.1", 610},
	}
	for _, tc := range valid {
		got, err := ParseDistance(tc.input)
		if err != nil {
			t.Errorf("unexpected error for %q: %v", tc.input, err)
			continue
		}
		if got.Hundredths != tc.hundredths {
			t.Errorf("ParseDistance(%q).Hundredths = %d, want %d", tc.input, got.Hundredths, tc.hundredths)
		}
	}
}

func TestKnownExamples(t *testing.T) {
	ds := loadDataset(t)
	examples := []struct {
		city string
		km   string
		fare int
	}{
		{"北京", "6", 3}, {"北京", "6.01", 4}, {"北京", "32", 6}, {"北京", "32.01", 7},
		{"上海·旧", "6", 3}, {"上海·旧", "16", 4}, {"上海·旧", "16.01", 5},
		{"上海", "4", 3}, {"上海", "4.01", 4}, {"上海", "8", 4},
		{"上海", "16", 6}, {"上海", "16.01", 7}, {"上海", "23", 7},
		{"上海", "23.01", 8}, {"上海", "30", 8}, {"上海", "30.01", 9},
		{"上海", "40", 9}, {"上海", "40.01", 10}, {"上海", "50", 10},
		{"上海", "50.01", 11}, {"上海", "125", 15}, {"上海", "125.01", 16},
		{"广州", "12", 4}, {"广州", "12.01", 5}, {"深圳", "24", 6}, {"深圳", "24.01", 7},
		{"成都", "50", 9}, {"成都", "50.01", 10}, {"重庆", "55", 9}, {"重庆", "55.01", 10},
		{"南京", "61", 9}, {"南京", "61.01", 10}, {"南京", "76", 10}, {"南京", "76.01", 11},
		{"南京", "91", 11}, {"南京", "91.01", 12}, {"南京", "106", 12}, {"南京", "106.01", 13}, {"南京", "500", 39},
		{"西安", "26", 6}, {"西安", "26.01", 7}, {"苏州", "30", 6},
		{"郑州", "21", 4}, {"大连", "54", 8}, {"大连", "54.01", 9},
		{"青岛", "38", 6}, {"青岛", "38.01", 7}, {"宁波", "20", 5}, {"宁波", "20.01", 6},
		{"昆明", "43", 8}, {"昆明", "43.01", 9}, {"南宁", "34", 6}, {"福州", "29", 6},
		{"厦门", "43", 7}, {"济南", "29", 6}, {"石家庄", "54", 8}, {"乌鲁木齐", "25", 6},
		{"贵阳", "24", 6}, {"南昌", "28", 5}, {"长春", "35", 6},
		{"温州", "40", 10}, {"温州", "40.01", 11}, {"温州", "64", 14}, {"温州", "64.01", 15},
		{"金华", "46", 10}, {"金华", "46.01", 11}, {"金华", "64", 13}, {"金华", "64.01", 14},
		{"台州", "52", 11}, {"台州", "52.01", 12}, {"台州", "64", 13}, {"台州", "64.01", 14},
		{"徐州", "59", 8}, {"徐州", "59.01", 9}, {"常州", "29", 6}, {"洛阳", "22", 4},
		{"沈阳", "28", 6}, {"沈阳", "28.01", 7}, {"沈阳", "38", 7}, {"沈阳", "38.01", 7}, {"沈阳", "500", 7},
		{"徐州", "34.01", 7}, {"徐州", "44", 7}, {"徐州", "44.01", 8},
		{"石家庄", "54.01", 9}, {"石家庄", "64", 9}, {"石家庄", "64.01", 10},
		{"南通", "45.01", 8}, {"南通", "65", 8}, {"南通", "65.01", 9},
		{"兰州", "32.01", 8}, {"兰州", "40", 8}, {"兰州", "40.01", 9},
		{"绍兴", "24", 6}, {"芜湖", "38", 6}, {"芜湖", "38.01", 7},
		{"洛阳", "100", 13},
	}
	for _, tc := range examples {
		got := Calculate(findCity(t, ds, tc.city), tc.km)
		if got.Kind != "fare" || got.Fare != tc.fare {
			t.Errorf("%s %s km: got %+v, want fare %d", tc.city, tc.km, got, tc.fare)
		}
	}
}

func TestAllCitiesAndTiers(t *testing.T) {
	ds := loadDataset(t)
	if len(ds.Cities) != 46 {
		t.Fatalf("city count = %d, want 46", len(ds.Cities))
	}

	var tierCount int
	var capped []string
	for _, city := range ds.Cities {
		if err := ValidateCity(city); err != nil {
			t.Errorf("ValidateCity(%s): %v", city.Name, err)
		}
		if city.CapFare != nil {
			capped = append(capped, city.Name)
		}
		for i, tier := range city.Tiers {
			tierCount++
			res := Calculate(city, fmtKm(tier.UpTo))
			if res.Kind != "fare" || res.Fare != tier.Fare {
				t.Errorf("%s tier upTo=%v: got %+v, want fare %d", city.Name, tier.UpTo, res, tier.Fare)
			}
			if i+1 < len(city.Tiers) {
				next := Calculate(city, fmtKm(tier.UpTo+0.01))
				want := city.Tiers[i+1].Fare
				if next.Kind != "fare" || next.Fare != want {
					t.Errorf("%s tier upTo+0.01=%v: got %+v, want fare %d", city.Name, tier.UpTo+0.01, next, want)
				}
			}
		}
		if city.Pricing != "stations" {
			for _, tier := range city.Original.ListedTiers {
				res := Calculate(city, fmtKm(tier.UpTo))
				if res.Kind != "fare" || res.Fare != tier.Fare {
					t.Errorf("%s listed tier upTo=%v: got %+v, want fare %d", city.Name, tier.UpTo, res, tier.Fare)
				}
				next := Calculate(city, fmtKm(tier.UpTo+0.01))
				want := tier.Fare + 1
				if city.CapFare != nil && want > *city.CapFare {
					want = *city.CapFare
				}
				if next.Kind != "fare" || next.Fare != want {
					t.Errorf("%s listed tier upTo+0.01=%v: got %+v, want fare %d", city.Name, tier.UpTo+0.01, next, want)
				}
			}
		}
	}

	if tierCount != 362 {
		t.Errorf("tier count = %d, want 362", tierCount)
	}
	if strings.Join(capped, ",") != "天津,沈阳" {
		t.Errorf("capped cities = %v, want [天津 沈阳]", capped)
	}
}

func TestMonotonicity(t *testing.T) {
	ds := loadDataset(t)
	for _, city := range ds.Cities {
		last := 0
		for km := 1; km <= 500; km++ {
			res := Calculate(city, strconv.Itoa(km))
			if res.Kind != "fare" {
				continue
			}
			if res.Fare < last {
				t.Errorf("%s km=%d: fare %d < previous %d", city.Name, km, res.Fare, last)
			}
			last = res.Fare
		}
	}
}

func TestSpecialCityRules(t *testing.T) {
	ds := loadDataset(t)

	// Tianjin: station-based
	tj := findCity(t, ds, "天津")
	if res := Calculate(tj, "5"); res.Kind != "unsupported" {
		t.Errorf("天津 5 km: got %+v, want unsupported", res)
	}

	// Shenyang: policy cap
	sy := findCity(t, ds, "沈阳")
	syRes := Calculate(sy, "38.01")
	if syRes.Kind != "fare" || syRes.Fare != 7 || !syRes.Capped {
		t.Errorf("沈阳 38.01 km: got %+v, want capped fare 7", syRes)
	}
	cmp := Compare([]City{findCity(t, ds, "北京"), sy}, "500", "fare")
	if cmp[0].City.Name != "沈阳" {
		t.Errorf("compare北京/沈阳 at 500 km: first = %s, want 沈阳", cmp[0].City.Name)
	}

	// Nanjing: 15 km step, no cap
	nj := findCity(t, ds, "南京")
	if nj.StepKm == nil || *nj.StepKm != 15 || nj.CapFare != nil {
		t.Errorf("南京 stepKm=%v capFare=%v, want 15 and nil", nj.StepKm, nj.CapFare)
	}
	if got := Interval(Calculate(nj, "76.01")); got != "76 < 里程 ≤ 91 公里" {
		t.Errorf("南京 76.01 interval = %q, want %q", got, "76 < 里程 ≤ 91 公里")
	}

	// Shanghai current (city-46) vs legacy (city-02)
	shIdx, oldIdx := -1, -1
	for i, c := range ds.Cities {
		if c.Name == "上海" {
			shIdx = i
		} else if c.Name == "上海·旧" {
			oldIdx = i
		}
	}
	if oldIdx != shIdx+1 {
		t.Errorf("上海·旧 index = %d, want %d", oldIdx, shIdx+1)
	}
	sh := ds.Cities[shIdx]
	old := ds.Cities[oldIdx]
	if sh.ID != "city-46" || sh.Audit.Status != "manual" || sh.StepKm == nil || *sh.StepKm != 15 {
		t.Errorf("unexpected 上海 metadata: id=%s audit=%s step=%v", sh.ID, sh.Audit.Status, sh.StepKm)
	}
	if old.ID != "city-02" {
		t.Errorf("unexpected 上海·旧 id=%s, want city-02", old.ID)
	}
	shCmp := Compare([]City{sh, old}, "16", "fare")
	if shCmp[0].City.Name != "上海·旧" || shCmp[0].Fare != 4 || shCmp[1].City.Name != "上海" || shCmp[1].Fare != 6 {
		t.Errorf("unexpected 上海 compare at 16 km: %+v", shCmp)
	}
}

func TestCompareStabilityAndOrder(t *testing.T) {
	ds := loadDataset(t)
	cities := []City{findCity(t, ds, "天津"), findCity(t, ds, "上海"), findCity(t, ds, "北京")}
	got := Compare(cities, "20", "fare")
	wantOrder := []string{"北京", "上海", "天津"}
	for i, w := range wantOrder {
		if got[i].City.Name != w {
			t.Errorf("order[%d] = %s, want %s", i, got[i].City.Name, w)
		}
	}
	if cities[0].Name != "天津" {
		t.Errorf("Compare mutated input slice: cities[0] = %s", cities[0].Name)
	}
	if empty := Compare(nil, "20", "fare"); len(empty) != 0 {
		t.Errorf("expected empty result for nil slice, got %d rows", len(empty))
	}

	// Name sort should follow Simplified Chinese collation (北京 before 上海)
	byName := Compare([]City{findCity(t, ds, "上海"), findCity(t, ds, "北京")}, "20", "name")
	if byName[0].City.Name != "北京" || byName[1].City.Name != "上海" {
		t.Errorf("name sort got [%s, %s], want [北京, 上海]", byName[0].City.Name, byName[1].City.Name)
	}
}

func TestValidateCityErrors(t *testing.T) {
	cap6 := 6
	neg := -1.0
	badCases := []struct {
		name string
		city City
	}{
		{"missing id", City{Name: "坏数据", Tiers: []Tier{{Fare: 2, UpTo: 5}}}},
		{"empty tiers", City{ID: "bad", Name: "坏数据"}},
		{"cap below last fare", City{ID: "bad", Name: "坏数据", Tiers: []Tier{{Fare: 7, UpTo: 38}}, CapFare: &cap6}},
		{"non-increasing km", City{ID: "bad", Name: "坏数据", Tiers: []Tier{{Fare: 2, UpTo: 5}, {Fare: 3, UpTo: 4}}}},
		{"non-increasing fare", City{ID: "bad", Name: "坏数据", Tiers: []Tier{{Fare: 2, UpTo: 5}, {Fare: 2, UpTo: 10}}}},
		{"negative step", City{ID: "bad", Name: "坏数据", Tiers: []Tier{{Fare: 2, UpTo: 5}}, StepKm: &neg}},
	}
	for _, tc := range badCases {
		if err := ValidateCity(tc.city); err == nil {
			t.Errorf("%s: expected validation error, got nil", tc.name)
		}
	}
}

func TestCsvExportAndFormulaInjection(t *testing.T) {
	ds := loadDataset(t)
	bj := findCity(t, ds, "北京")
	tj := findCity(t, ds, "天津")
	csv := ToCsv(Compare([]City{bj, tj}, "20", "fare"), "20", "2026-10-07")
	if !strings.HasPrefix(csv, "\uFEFF") {
		t.Errorf("CSV missing UTF-8 BOM")
	}
	for _, needle := range []string{"从发改委或地铁公司官网获取", "按原表数据", "https://", "按站数计价", `"20"`} {
		if !strings.Contains(csv, needle) {
			t.Errorf("CSV missing %q", needle)
		}
	}

	inject := bj
	inject.Name = "=1+1"
	injectCsv := ToCsv(Compare([]City{inject}, "20", "fare"), "20", "2026-10-07")
	if !strings.Contains(injectCsv, `"'=1+1"`) {
		t.Errorf("CSV formula injection not escaped: %s", injectCsv)
	}

	for _, prefix := range []string{"=SUM(A1)", "+1+2", "-1", "@cmd", "\tfoo", "\rbar"} {
		cell := CsvCell(prefix)
		if !strings.HasPrefix(cell, `"'`) {
			t.Errorf("CsvCell(%q) = %s, want leading quote neutralization", prefix, cell)
		}
	}
	if got := CsvCell(`a"b`); got != `"a""b"` {
		t.Errorf("CsvCell quote escaping = %s, want %s", got, `"a""b"`)
	}
	if got := fmt.Sprintf("%s", Interval(Result{Kind: "fare", Lower: 0, Upper: 6, HasUpper: true})); got != "0 < 里程 ≤ 6 公里" {
		t.Errorf("Interval = %q", got)
	}
}
