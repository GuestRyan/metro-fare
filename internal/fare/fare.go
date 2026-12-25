package fare

import (
	"errors"
	"math"
	"regexp"
	"sort"
	"strconv"
	"strings"

	"golang.org/x/text/collate"
	"golang.org/x/text/language"
)

var (
	distancePattern = regexp.MustCompile(`^\d+(\.\d{1,2})?$`)
	zhCollator      = collate.New(language.SimplifiedChinese)
)

// Tier represents a single distance-to-fare bracket.
type Tier struct {
	Fare int     `json:"fare"`
	UpTo float64 `json:"upTo"`
}

// Audit stores provenance status for a city record.
type Audit struct {
	Status string `json:"status"`
	Label  string `json:"label"`
	Note   string `json:"note"`
}

// Source describes a reference source entry for a city record.
type Source struct {
	Type      string `json:"type"`
	Title     string `json:"title"`
	URL       string `json:"url"`
	CheckedOn string `json:"checkedOn"`
	Access    string `json:"access"`
	Excerpt   string `json:"excerpt"`
	SHA256    string `json:"sha256"`
	Snapshot  string `json:"snapshot"`
	Row       int    `json:"row"`
}

// Original keeps raw listed data from the source table for verification.
type Original struct {
	Row             int     `json:"row"`
	ListedTiers     []Tier  `json:"listedTiers"`
	NetworkMaxFare  *int    `json:"networkMaxFare,omitempty"`
	PolicyCap       string  `json:"policyCap"`
	MaxFareDistance float64 `json:"maxFareDistance"`
	MaxStepKm       float64 `json:"maxStepKm"`
	Effective       string  `json:"effective"`
	Confidence      string  `json:"confidence"`
}

// City represents a city metro fare rule set loaded from src/fares.json.
type City struct {
	ID       string   `json:"id"`
	Name     string   `json:"name"`
	Region   string   `json:"region"`
	Pricing  string   `json:"pricing"`
	Tiers    []Tier   `json:"tiers"`
	StepKm   *float64 `json:"stepKm,omitempty"`
	CapFare  *int     `json:"capFare,omitempty"`
	Scope    string   `json:"scope"`
	Rule     string   `json:"rule"`
	Note     string   `json:"note"`
	Audit    Audit    `json:"audit"`
	Sources  []Source `json:"sources"`
	Original Original `json:"original"`
}

// Dataset mirrors the top-level src/fares.json schema.
type Dataset struct {
	Meta   map[string]any `json:"meta"`
	Cities []City         `json:"cities"`
}

// ParsedDistance holds a validated distance as float64 and exact hundredths of km.
type ParsedDistance struct {
	Km         float64
	Hundredths int64
}

// Result holds the fare calculation outcome for a single city and distance.
type Result struct {
	Kind     string  `json:"kind"` // "fare", "unsupported", or "invalid"
	Message  string  `json:"message,omitempty"`
	Fare     int     `json:"fare,omitempty"`
	HasFare  bool    `json:"hasFare,omitempty"`
	Lower    float64 `json:"lower,omitempty"`
	Upper    float64 `json:"upper,omitempty"`
	HasUpper bool    `json:"hasUpper,omitempty"`
	Capped   bool    `json:"capped,omitempty"`
	Extended bool    `json:"extended,omitempty"`
}

// Row pairs a city with its calculated result for comparison and export.
type Row struct {
	City City
	Result
}

// ParseDistance parses and validates a distance string (0.01..500, at most 2 decimals).
func ParseDistance(value string) (ParsedDistance, error) {
	text := strings.TrimSpace(value)
	if text == "" {
		return ParsedDistance{}, errors.New("请输入里程。")
	}
	if !distancePattern.MatchString(text) {
		return ParsedDistance{}, errors.New("里程须为正数，最多两位小数。")
	}
	hundredths, err := parseHundredths(text)
	if err != nil {
		return ParsedDistance{}, errors.New("里程须为正数，最多两位小数。")
	}
	if hundredths < 1 || hundredths > 50000 {
		return ParsedDistance{}, errors.New("可查询范围为 0.01～500 公里。")
	}
	km, err := strconv.ParseFloat(text, 64)
	if err != nil {
		return ParsedDistance{}, errors.New("里程须为正数，最多两位小数。")
	}
	return ParsedDistance{Km: km, Hundredths: hundredths}, nil
}

func parseHundredths(text string) (int64, error) {
	parts := strings.SplitN(text, ".", 2)
	whole, err := strconv.ParseInt(parts[0], 10, 64)
	if err != nil {
		return 0, err
	}
	var frac int64
	if len(parts) == 2 {
		f := parts[1]
		if len(f) == 1 {
			f += "0"
		}
		frac, err = strconv.ParseInt(f, 10, 64)
		if err != nil {
			return 0, err
		}
	}
	return whole*100 + frac, nil
}

// ValidateCity verifies the integrity of a city's fare rules.
func ValidateCity(city City) error {
	if city.ID == "" || city.Name == "" {
		return errors.New("城市缺少名称或编号")
	}
	if city.Pricing == "stations" {
		return nil
	}
	if len(city.Tiers) == 0 {
		return errors.New(city.Name + " 缺少票档")
	}
	lastKm := 0.0
	lastFare := 0
	for _, tier := range city.Tiers {
		if math.IsNaN(tier.UpTo) || math.IsInf(tier.UpTo, 0) || tier.UpTo <= lastKm || tier.Fare <= lastFare {
			return errors.New(city.Name + " 的票档必须按里程和票价递增")
		}
		lastKm = tier.UpTo
		lastFare = tier.Fare
	}
	if city.CapFare != nil && *city.CapFare < lastFare {
		return errors.New(city.Name + " 的封顶价不能小于已列票价")
	}
	if city.StepKm != nil && (math.IsNaN(*city.StepKm) || math.IsInf(*city.StepKm, 0) || *city.StepKm <= 0) {
		return errors.New(city.Name + " 的续程间隔无效")
	}
	return nil
}

// Calculate computes the fare result for a city given a raw distance string.
func Calculate(city City, input string) Result {
	parsed, err := ParseDistance(input)
	if err != nil {
		return Result{Kind: "invalid", Message: err.Error()}
	}
	if city.Pricing == "stations" {
		return Result{Kind: "unsupported", Message: "按站数计价，不支持里程换算。"}
	}
	if len(city.Tiers) == 0 {
		return Result{Kind: "unsupported", Message: "超出已收录规则的里程范围，暂不推算。"}
	}
	distance := parsed.Hundredths
	lower := 0.0
	for _, tier := range city.Tiers {
		upper := int64(math.Round(tier.UpTo * 100))
		// Exact tier boundary belongs to the current tier; +0.01 km enters the next tier.
		if distance <= upper {
			return Result{
				Kind:     "fare",
				Fare:     tier.Fare,
				HasFare:  true,
				Lower:    lower,
				Upper:    tier.UpTo,
				HasUpper: true,
				Extended: false,
			}
		}
		lower = tier.UpTo
	}
	last := city.Tiers[len(city.Tiers)-1]
	if city.CapFare != nil {
		return Result{
			Kind:     "fare",
			Fare:     *city.CapFare,
			HasFare:  true,
			Lower:    last.UpTo,
			HasUpper: false,
			Capped:   true,
			Extended: true,
		}
	}
	if city.StepKm == nil || *city.StepKm <= 0 {
		return Result{Kind: "unsupported", Message: "超出已收录规则的里程范围，暂不推算。"}
	}
	step := int64(math.Round(*city.StepKm * 100))
	if step <= 0 {
		return Result{Kind: "unsupported", Message: "超出已收录规则的里程范围，暂不推算。"}
	}
	lastUpper := int64(math.Round(last.UpTo * 100))
	count := (distance - lastUpper + step - 1) / step
	return Result{
		Kind:     "fare",
		Fare:     last.Fare + int(count),
		HasFare:  true,
		Lower:    last.UpTo + float64(count-1)*(*city.StepKm),
		Upper:    last.UpTo + float64(count)*(*city.StepKm),
		HasUpper: true,
		Extended: true,
	}
}

// Compare calculates fares for all provided cities and returns a sorted copy.
func Compare(cities []City, input string, order string) []Row {
	if order == "" {
		order = "fare"
	}
	rows := make([]Row, len(cities))
	for i, city := range cities {
		rows[i] = Row{
			City:   city,
			Result: Calculate(city, input),
		}
	}
	sort.SliceStable(rows, func(i, j int) bool {
		a, b := rows[i], rows[j]
		if order == "name" {
			return zhCollator.CompareString(a.City.Name, b.City.Name) < 0
		}
		aHasFare := a.Kind == "fare"
		bHasFare := b.Kind == "fare"
		if aHasFare != bHasFare {
			return aHasFare
		}
		if aHasFare && a.Fare != b.Fare {
			return a.Fare < b.Fare
		}
		return zhCollator.CompareString(a.City.Name, b.City.Name) < 0
	})
	return rows
}

func formatNumber(v float64) string {
	return strconv.FormatFloat(v, 'f', -1, 64)
}

// Interval formats the matched distance interval text.
func Interval(result Result) string {
	if result.Kind != "fare" {
		return result.Message
	}
	if result.Capped {
		return formatNumber(result.Lower) + " 公里以上，按封顶规则"
	}
	if result.Lower == 0 {
		return "0 < 里程 ≤ " + formatNumber(result.Upper) + " 公里"
	}
	return formatNumber(result.Lower) + " < 里程 ≤ " + formatNumber(result.Upper) + " 公里"
}

// CsvCell quotes a CSV value and neutralizes spreadsheet formula injection.
func CsvCell(value string) string {
	if len(value) > 0 {
		switch value[0] {
		case '=', '+', '-', '@', '\t', '\r':
			value = "'" + value
		}
	}
	return `"` + strings.ReplaceAll(value, `"`, `""`) + `"`
}

// ToCsv renders comparison rows as a UTF-8 BOM CSV with CRLF line endings.
func ToCsv(rows []Row, km string, checkedOn string) string {
	header := []string{"城市", "输入里程(公里)", "规则测算票价(元)", "命中区间", "数据依据", "规则摘要", "来源", "来源网址", "整理日期", "适用说明"}
	lines := make([]string, 0, len(rows)+1)
	lines = append(lines, joinCsvRow(header))
	for _, row := range rows {
		fareText := ""
		if row.HasFare {
			fareText = strconv.Itoa(row.Fare)
		}
		sourceType := ""
		if len(row.City.Sources) > 0 {
			sourceType = row.City.Sources[0].Type
		}
		urls := make([]string, len(row.City.Sources))
		for i, s := range row.City.Sources {
			urls[i] = s.URL
		}
		cells := []string{
			row.City.Name,
			km,
			fareText,
			Interval(row.Result),
			row.City.Audit.Label,
			row.City.Rule,
			sourceType,
			strings.Join(urls, " ; "),
			checkedOn,
			"普通成人单程票规则测算；不代表可达线路或实时售票报价。" + row.City.Scope,
		}
		lines = append(lines, joinCsvRow(cells))
	}
	return "\uFEFF" + strings.Join(lines, "\r\n")
}

func joinCsvRow(cells []string) string {
	quoted := make([]string, len(cells))
	for i, c := range cells {
		quoted[i] = CsvCell(c)
	}
	return strings.Join(quoted, ",")
}
