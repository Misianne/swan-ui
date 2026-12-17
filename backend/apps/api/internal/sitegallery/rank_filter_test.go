package sitegallery

import (
	"context"
	"encoding/json"
	"fmt"
	"maps"
	"net/http/httptest"
	"slices"
	"testing"
)

type rankFilterExpectation struct {
	name          string
	query         string
	wantTotal     int
	wantQuiet     bool
	wantSources   map[string]int
	wantCounts    map[string]int
	wantIDs       []string
	wantPageSizes []int
	wantPageEdges [][2]string // per-page [firstID, lastID]
	excludedIDs   []string
}

func makeSiteWork(id string, published int) map[string]any {
	w := edition(id, published)
	w["kind"] = "site"
	return w
}

func makeComponentWork(id, category string, published int) map[string]any {
	w := edition(id, published)
	w["category"] = category
	return w
}

func hiddenRange(ranges ...[2]int) []string {
	var ids []string
	for _, r := range ranges {
		for i := r[0]; i <= r[1]; i++ {
			ids = append(ids, fmt.Sprintf("b%02d", i))
		}
	}
	return ids
}

func assertPopularMatches(t *testing.T, s *httptest.Server, wantRank []string) {
	t.Helper()
	got := request(s, "GET", "/api/popular", "", nil)
	got.check(t, 200)
	var rank []string
	if err := json.Unmarshal(got.body, &rank); err != nil {
		t.Fatalf("/api/popular invalid json: %v (%s)", err, got.body)
	}
	if !slices.Equal(rank, wantRank) {
		t.Fatalf("/api/popular mismatch: got len=%d %v, want len=%d %v", len(rank), rank, len(wantRank), wantRank)
	}
}

func verifyPopularPages(t *testing.T, s *httptest.Server, tc rankFilterExpectation) {
	t.Helper()
	if len(tc.wantIDs) != tc.wantTotal {
		t.Fatalf("test setup error %s: len(wantIDs)=%d != wantTotal=%d", tc.name, len(tc.wantIDs), tc.wantTotal)
	}
	excluded := make(map[string]bool, len(tc.excludedIDs))
	for _, id := range tc.excludedIDs {
		excluded[id] = true
	}

	var combined []string
	seen := make(map[string]bool, tc.wantTotal)
	totalPages := len(tc.wantPageSizes)
	if totalPages == 0 {
		t.Fatalf("test setup error %s: wantPageSizes is empty", tc.name)
	}

	offset := 0
	var lastPageIDs []string
	for idx, wantLen := range tc.wantPageSizes {
		pageNum := idx + 1
		q := fmt.Sprintf("sort=popular&page=%d", pageNum)
		if tc.query != "" {
			q = tc.query + "&" + q
		}
		p := get(s, q).page(t)
		if p.Page != pageNum {
			t.Fatalf("%s page %d: got page=%d, want %d", tc.name, pageNum, p.Page, pageNum)
		}
		if p.Total != tc.wantTotal {
			t.Fatalf("%s page %d: got total=%d, want %d", tc.name, pageNum, p.Total, tc.wantTotal)
		}
		if len(p.Items) != wantLen {
			t.Fatalf("%s page %d: got len(items)=%d, want %d", tc.name, pageNum, len(p.Items), wantLen)
		}
		if p.Quiet != tc.wantQuiet {
			t.Fatalf("%s page %d: got quiet=%v, want %v", tc.name, pageNum, p.Quiet, tc.wantQuiet)
		}
		if p.RefreshIn != nil {
			t.Fatalf("%s page %d: sort=popular returned non-nil refreshIn=%d", tc.name, pageNum, *p.RefreshIn)
		}
		if tc.wantSources != nil && !maps.Equal(p.Sources, tc.wantSources) {
			t.Fatalf("%s page %d: got sources=%v, want %v", tc.name, pageNum, p.Sources, tc.wantSources)
		}
		if tc.wantCounts != nil && !maps.Equal(p.Counts, tc.wantCounts) {
			t.Fatalf("%s page %d: got counts=%v, want %v", tc.name, pageNum, p.Counts, tc.wantCounts)
		}

		pageIDs := make([]string, len(p.Items))
		for i, item := range p.Items {
			pageIDs[i] = item.ID
			if excluded[item.ID] {
				t.Fatalf("%s page %d item %d: unexpected excluded/non-component ID %q", tc.name, pageNum, i, item.ID)
			}
			if seen[item.ID] {
				t.Fatalf("%s page %d item %d: duplicate ID %q across pages", tc.name, pageNum, i, item.ID)
			}
			seen[item.ID] = true
		}

		wantSlice := tc.wantIDs[offset : offset+wantLen]
		if !slices.Equal(pageIDs, wantSlice) {
			t.Fatalf("%s page %d IDs mismatch:\n got: %v\nwant: %v", tc.name, pageNum, pageIDs, wantSlice)
		}
		if wantLen > 0 && idx < len(tc.wantPageEdges) {
			edge := tc.wantPageEdges[idx]
			if pageIDs[0] != edge[0] || pageIDs[wantLen-1] != edge[1] {
				t.Fatalf("%s page %d edges mismatch: got [%s .. %s], want [%s .. %s]",
					tc.name, pageNum, pageIDs[0], pageIDs[wantLen-1], edge[0], edge[1])
			}
		}

		firstID, lastID := "<empty>", "<empty>"
		if wantLen > 0 {
			firstID, lastID = pageIDs[0], pageIDs[wantLen-1]
		}
		t.Logf("  [%s] query=%q -> page=%d/%d items=%d total=%d quiet=%v edges=[%s .. %s]",
			tc.name, q, p.Page, totalPages, len(pageIDs), p.Total, p.Quiet, firstID, lastID)

		combined = append(combined, pageIDs...)
		lastPageIDs = pageIDs
		offset += wantLen
	}

	if len(combined) != tc.wantTotal || !slices.Equal(combined, tc.wantIDs) {
		t.Fatalf("%s combined pages mismatch: got len=%d %v, want len=%d %v",
			tc.name, len(combined), combined, tc.wantTotal, tc.wantIDs)
	}

	// Verify out-of-range page clamps back to the last valid page without altering order or total.
	overflowPage := totalPages + 1
	overflowQuery := fmt.Sprintf("sort=popular&page=%d", overflowPage)
	if tc.query != "" {
		overflowQuery = tc.query + "&" + overflowQuery
	}
	clamped := get(s, overflowQuery).page(t)
	if clamped.Page != totalPages || clamped.Total != tc.wantTotal || clamped.Quiet != tc.wantQuiet || len(clamped.Items) != len(lastPageIDs) {
		t.Fatalf("%s overflow page=%d: got page=%d total=%d quiet=%v len=%d, want page=%d total=%d quiet=%v len=%d",
			tc.name, overflowPage, clamped.Page, clamped.Total, clamped.Quiet, len(clamped.Items),
			totalPages, tc.wantTotal, tc.wantQuiet, len(lastPageIDs))
	}
	clampedIDs := make([]string, len(clamped.Items))
	for i, item := range clamped.Items {
		clampedIDs[i] = item.ID
	}
	if !slices.Equal(clampedIDs, lastPageIDs) {
		t.Fatalf("%s overflow page=%d IDs mismatch: got %v, want %v", tc.name, overflowPage, clampedIDs, lastPageIDs)
	}
	t.Logf("  [%s] combined=%d (no duplicates, no missing); overflow page=%d clamped to page=%d (items=%d)",
		tc.name, len(combined), overflowPage, clamped.Page, len(clampedIDs))
}

func TestMixedRankFilterSize24(t *testing.T) {
	// 24 visible components: 12 glass (b00..b11) + 10 community (b28..b37) + 2 creator (sw-c24-btn, sw-c24-frm).
	// Plus 2 non-component site works (sw-site-lead, sw-site-tail) that appear in /api/popular only.
	hidden := hiddenRange([2]int{12, 27}, [2]int{38, 49})
	nonComponentIDs := []string{
		"site-hero-24", "sw-site-lead", "scene-intro-24",
		"site-mid-24a", "scene-mid-24b",
		"site-pre24-a", "site-pre24-b",
		"scene-boundary-23", "site-boundary-24", "site-boundary-26",
		"sw-site-tail",
	}
	rank := []string{
		"site-hero-24", "sw-site-lead", "scene-intro-24",
		"b35", "sw-c24-btn",
		"site-mid-24a",
		"b10", "b08", "b33",
		"scene-mid-24b",
		"b07", "b32", "b06", "b31", "b05", "b30",
		"site-pre24-a", "site-pre24-b",
		"b04", "b29", "b03", "b28",
		"scene-boundary-23", "site-boundary-24", // raw rank #23, #24
		"b11", "site-boundary-26", // raw rank #25, #26
		"b34", "sw-site-tail",
	}

	input := state(
		24,
		makeComponentWork("sw-c24-btn", "buttons", 101),
		makeComponentWork("sw-c24-frm", "forms", 102),
		makeSiteWork("sw-site-lead", 901),
		makeSiteWork("sw-site-tail", 902),
	)
	input["hidden"] = hidden
	input["rank"] = rank
	input["refreshIn"] = 15
	raw := marshal(t, input)
	s := server(t, func(context.Context) ([]byte, error) { return raw, nil })

	assertPopularMatches(t, s, rank)
	t.Logf("size=24 visible (glass=12, community=10, creator=2); /api/popular len=%d (non-components=%d, ranked-components=17, unranked-components=7)",
		len(rank), len(nonComponentIDs))

	sources := map[string]int{"all": 24, "glass": 12, "community": 10, "creator": 2, "21st": 0}
	excluded := append(slices.Clone(nonComponentIDs), hidden...)

	cases := []rankFilterExpectation{
		{
			name:          "size24_all",
			query:         "",
			wantTotal:     24,
			wantQuiet:     false,
			wantSources:   sources,
			wantCounts:    map[string]int{"buttons": 12, "forms": 12},
			wantPageSizes: []int{24},
			wantPageEdges: [][2]string{{"b35", "sw-c24-frm"}},
			wantIDs: []string{
				// 17 ranked visible components in /api/popular order
				"b35", "sw-c24-btn", "b10", "b08", "b33", "b07", "b32", "b06",
				"b31", "b05", "b30", "b04", "b29", "b03", "b28", "b11", "b34",
				// 7 unranked visible components: curated (b01, b02) then catalog/works order
				"b01", "b02", "b00", "b09", "b36", "b37", "sw-c24-frm",
			},
			excludedIDs: excluded,
		},
		{
			name:          "size24_group_glass",
			query:         "group=glass",
			wantTotal:     12,
			wantQuiet:     false,
			wantSources:   sources,
			wantCounts:    map[string]int{"buttons": 6, "forms": 6},
			wantPageSizes: []int{12},
			wantPageEdges: [][2]string{{"b10", "b09"}},
			wantIDs: []string{
				"b10", "b08", "b07", "b06", "b05", "b04", "b03", "b11",
				"b01", "b02", "b00", "b09",
			},
			excludedIDs: append(slices.Clone(excluded), "b28", "b35", "sw-c24-btn", "sw-c24-frm"),
		},
		{
			name:          "size24_category_buttons",
			query:         "category=buttons",
			wantTotal:     12,
			wantQuiet:     false,
			wantSources:   sources,
			wantCounts:    map[string]int{"buttons": 12, "forms": 12},
			wantPageSizes: []int{12},
			wantPageEdges: [][2]string{{"sw-c24-btn", "b36"}},
			wantIDs: []string{
				"sw-c24-btn", "b10", "b08", "b32", "b06", "b30", "b04", "b28", "b34",
				"b02", "b00", "b36",
			},
			excludedIDs: append(slices.Clone(excluded), "b01", "b03", "b35", "sw-c24-frm"),
		},
		{
			name:          "size24_group_creator_category_forms_no_intersection",
			query:         "group=creator&category=forms",
			wantTotal:     1,
			wantQuiet:     true,
			wantSources:   sources,
			wantCounts:    map[string]int{"buttons": 1, "forms": 1},
			wantPageSizes: []int{1},
			wantPageEdges: [][2]string{{"sw-c24-frm", "sw-c24-frm"}},
			wantIDs:       []string{"sw-c24-frm"},
			excludedIDs:   append(slices.Clone(excluded), "sw-c24-btn"),
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			verifyPopularPages(t, s, tc)
		})
	}
}

func TestMixedRankFilterSize25CrossPageBoundary(t *testing.T) {
	// 25 visible components: 13 glass (b00..b12) + 10 community (b28..b37) + 2 creator (sw-c25-btn, sw-c25-frm).
	// Spans exactly 2 pages (24 + 1) when unfiltered.
	hidden := hiddenRange([2]int{13, 27}, [2]int{38, 49})
	nonComponentIDs := []string{
		"site-top-25", "sw-site-lead", "scene-mid-25",
		"site-rank24", "scene-rank25",
		"site-tail-25", "sw-site-tail",
	}
	rank := []string{
		"site-top-25", "sw-site-lead",
		"sw-c25-frm", "b37", "b12", "b36", "b11", "b35", "b10", "b34", "b09", "b33",
		"scene-mid-25",
		"b08", "b32", "b07", "b31", "b06", "b30", "b05", "b29", "b04", "b28",
		"site-rank24", "scene-rank25", // raw rank #24, #25
		"b03", "sw-c25-btn",
		"site-tail-25", "sw-site-tail",
	}

	input := state(
		25,
		makeComponentWork("sw-c25-btn", "buttons", 201),
		makeComponentWork("sw-c25-frm", "forms", 202),
		makeSiteWork("sw-site-lead", 901),
		makeSiteWork("sw-site-tail", 902),
	)
	input["hidden"] = hidden
	input["rank"] = rank
	input["refreshIn"] = 18
	raw := marshal(t, input)
	s := server(t, func(context.Context) ([]byte, error) { return raw, nil })

	assertPopularMatches(t, s, rank)
	t.Logf("size=25 visible (glass=13, community=10, creator=2); /api/popular len=%d (non-components=%d, ranked-components=22, unranked-components=3)",
		len(rank), len(nonComponentIDs))

	sources := map[string]int{"all": 25, "glass": 13, "community": 10, "creator": 2, "21st": 0}
	excluded := append(slices.Clone(nonComponentIDs), hidden...)

	cases := []rankFilterExpectation{
		{
			name:          "size25_all_2pages",
			query:         "group=all",
			wantTotal:     25,
			wantQuiet:     false,
			wantSources:   sources,
			wantCounts:    map[string]int{"buttons": 13, "forms": 12},
			wantPageSizes: []int{24, 1},
			wantPageEdges: [][2]string{{"sw-c25-frm", "b02"}, {"b00", "b00"}},
			wantIDs: []string{
				// Page 1 (24): 22 ranked components + 2 curated unranked (b01, b02)
				"sw-c25-frm", "b37", "b12", "b36", "b11", "b35", "b10", "b34",
				"b09", "b33", "b08", "b32", "b07", "b31", "b06", "b30",
				"b05", "b29", "b04", "b28", "b03", "sw-c25-btn",
				"b01", "b02",
				// Page 2 (1): remaining unranked component
				"b00",
			},
			excludedIDs: excluded,
		},
		{
			name:          "size25_group_glass",
			query:         "group=glass",
			wantTotal:     13,
			wantQuiet:     false,
			wantSources:   sources,
			wantCounts:    map[string]int{"buttons": 7, "forms": 6},
			wantPageSizes: []int{13},
			wantPageEdges: [][2]string{{"b12", "b00"}},
			wantIDs: []string{
				"b12", "b11", "b10", "b09", "b08", "b07", "b06", "b05", "b04", "b03",
				"b01", "b02", "b00",
			},
			excludedIDs: append(slices.Clone(excluded), "b28", "b37", "sw-c25-btn", "sw-c25-frm"),
		},
		{
			name:          "size25_category_buttons",
			query:         "category=buttons",
			wantTotal:     13,
			wantQuiet:     false,
			wantSources:   sources,
			wantCounts:    map[string]int{"buttons": 13, "forms": 12},
			wantPageSizes: []int{13},
			wantPageEdges: [][2]string{{"b12", "b00"}},
			wantIDs: []string{
				"b12", "b36", "b10", "b34", "b08", "b32", "b06", "b30", "b04", "b28", "sw-c25-btn",
				"b02", "b00",
			},
			excludedIDs: append(slices.Clone(excluded), "b01", "b03", "b37", "sw-c25-frm"),
		},
		{
			name:          "size25_category_forms",
			query:         "category=forms",
			wantTotal:     12,
			wantQuiet:     false,
			wantSources:   sources,
			wantCounts:    map[string]int{"buttons": 13, "forms": 12},
			wantPageSizes: []int{12},
			wantPageEdges: [][2]string{{"sw-c25-frm", "b01"}},
			wantIDs: []string{
				"sw-c25-frm", "b37", "b11", "b35", "b09", "b33", "b07", "b31", "b05", "b29", "b03",
				"b01",
			},
			excludedIDs: append(slices.Clone(excluded), "b00", "b02", "b12", "sw-c25-btn"),
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			verifyPopularPages(t, s, tc)
		})
	}
}

func TestMixedRankFilterSize53MultiPageAndCategories(t *testing.T) {
	// 53 visible components (>48, spanning 3 pages: 24 + 24 + 5):
	// 28 glass (b00..b27) + 22 community (b28..b49) + 3 creator (sw-c53-a, sw-c53-b, sw-c53-c).
	// Filtered views also cross 2 pages: group=glass (28: 24+4), category=buttons (27: 24+3), category=forms (26: 24+2).
	nonComponentIDs := []string{
		"site-lead-53", "sw-site-lead", "scene-lead-53",
		"site-mid-13",
		"site-raw24", "scene-raw25",
		"site-page12-gap-a", "scene-page12-gap-b",
		"site-raw48", "scene-raw49",
		"site-glass-gap-24", "inspiration-glass-gap-25",
		"site-tail-53", "sw-site-tail",
	}
	rank := []string{
		// Head non-components (raw #1..#3)
		"site-lead-53", "sw-site-lead", "scene-lead-53",
		// Ranked #1..#10
		"b49", "sw-c53-a", "b27", "b48", "b26", "b47", "b25", "b46", "b24", "sw-c53-b",
		"site-mid-13",
		// Ranked #11..#19
		"b45", "b23", "b44", "b22", "b43", "b21", "b42", "b20", "b41",
		// Raw rank #24, #25 non-components
		"site-raw24", "scene-raw25",
		// Ranked #20..#24 (b17 is effective #24, page 1 end for group=all)
		"b19", "b40", "b18", "b39", "b17",
		// Non-components directly between effective #24 (b17) and #25 (b38)
		"site-page12-gap-a", "scene-page12-gap-b",
		// Ranked #25..#39 (b38 is effective #25, page 2 start for group=all)
		"b38", "b16", "b37", "b15", "b36", "b14", "b35", "b13", "b34", "b12",
		"b33", "b11", "b10", "b09", "b08",
		// Raw rank #48, #49 non-components
		"site-raw48", "scene-raw49",
		// Ranked #40..#43 (b04 is effective #24 for group=glass)
		"b07", "b06", "b05", "b04",
		// Non-components directly between glass #24 (b04) and glass #25 (b03)
		"site-glass-gap-24", "inspiration-glass-gap-25",
		// Ranked #44 (b03 is effective #25 for group=glass)
		"b03",
		// Tail non-components
		"site-tail-53", "sw-site-tail",
	}

	input := state(
		53,
		makeComponentWork("sw-c53-a", "buttons", 301),
		makeComponentWork("sw-c53-b", "forms", 302),
		makeComponentWork("sw-c53-c", "buttons", 303),
		makeSiteWork("sw-site-lead", 901),
		makeSiteWork("sw-site-tail", 902),
	)
	input["rank"] = rank
	input["refreshIn"] = 20
	raw := marshal(t, input)
	s := server(t, func(context.Context) ([]byte, error) { return raw, nil })

	assertPopularMatches(t, s, rank)
	t.Logf("size=53 visible (glass=28, community=22, creator=3); /api/popular len=%d (non-components=%d, ranked-components=44, unranked-components=9)",
		len(rank), len(nonComponentIDs))

	sources := map[string]int{"all": 53, "glass": 28, "community": 22, "creator": 3, "21st": 0}

	cases := []rankFilterExpectation{
		{
			name:          "size53_all_3pages",
			query:         "group=all",
			wantTotal:     53,
			wantQuiet:     false,
			wantSources:   sources,
			wantCounts:    map[string]int{"buttons": 27, "forms": 26},
			wantPageSizes: []int{24, 24, 5},
			wantPageEdges: [][2]string{{"b49", "b17"}, {"b38", "b28"}, {"b29", "sw-c53-c"}},
			wantIDs: []string{
				// Page 1 (24): ranked #1..#24
				"b49", "sw-c53-a", "b27", "b48", "b26", "b47", "b25", "b46",
				"b24", "sw-c53-b", "b45", "b23", "b44", "b22", "b43", "b21",
				"b42", "b20", "b41", "b19", "b40", "b18", "b39", "b17",
				// Page 2 (24): ranked #25..#44 (20) + first 4 unranked (b01, b02, b00, b28)
				"b38", "b16", "b37", "b15", "b36", "b14", "b35", "b13",
				"b34", "b12", "b33", "b11", "b10", "b09", "b08", "b07",
				"b06", "b05", "b04", "b03",
				"b01", "b02", "b00", "b28",
				// Page 3 (5): remaining 5 unranked
				"b29", "b30", "b31", "b32", "sw-c53-c",
			},
			excludedIDs: nonComponentIDs,
		},
		{
			name:          "size53_group_glass_2pages",
			query:         "group=glass",
			wantTotal:     28,
			wantQuiet:     false,
			wantSources:   sources,
			wantCounts:    map[string]int{"buttons": 14, "forms": 14},
			wantPageSizes: []int{24, 4},
			wantPageEdges: [][2]string{{"b27", "b04"}, {"b03", "b00"}},
			wantIDs: []string{
				// Page 1 (24): ranked glass #1..#24 (b27..b04)
				"b27", "b26", "b25", "b24", "b23", "b22", "b21", "b20",
				"b19", "b18", "b17", "b16", "b15", "b14", "b13", "b12",
				"b11", "b10", "b09", "b08", "b07", "b06", "b05", "b04",
				// Page 2 (4): ranked glass #25 (b03) + 3 unranked glass (b01, b02, b00)
				"b03", "b01", "b02", "b00",
			},
			excludedIDs: append(slices.Clone(nonComponentIDs), "b28", "b49", "sw-c53-a", "sw-c53-b", "sw-c53-c"),
		},
		{
			name:          "size53_category_buttons_2pages",
			query:         "category=buttons",
			wantTotal:     27,
			wantQuiet:     false,
			wantSources:   sources,
			wantCounts:    map[string]int{"buttons": 27, "forms": 26},
			wantPageSizes: []int{24, 3},
			wantPageEdges: [][2]string{{"sw-c53-a", "b28"}, {"b30", "sw-c53-c"}},
			wantIDs: []string{
				// Page 1 (24): 21 ranked buttons + first 3 unranked buttons (b02, b00, b28)
				"sw-c53-a", "b48", "b26", "b46", "b24", "b44", "b22", "b42",
				"b20", "b40", "b18", "b38", "b16", "b36", "b14", "b34",
				"b12", "b10", "b08", "b06", "b04",
				"b02", "b00", "b28",
				// Page 2 (3): remaining 3 unranked buttons
				"b30", "b32", "sw-c53-c",
			},
			excludedIDs: append(slices.Clone(nonComponentIDs), "b01", "b03", "b49", "sw-c53-b"),
		},
		{
			name:          "size53_category_forms_2pages",
			query:         "category=forms",
			wantTotal:     26,
			wantQuiet:     false,
			wantSources:   sources,
			wantCounts:    map[string]int{"buttons": 27, "forms": 26},
			wantPageSizes: []int{24, 2},
			wantPageEdges: [][2]string{{"b49", "b01"}, {"b29", "b31"}},
			wantIDs: []string{
				// Page 1 (24): 23 ranked forms + curated unranked b01
				"b49", "b27", "b47", "b25", "sw-c53-b", "b45", "b23", "b43",
				"b21", "b41", "b19", "b39", "b17", "b37", "b15", "b35",
				"b13", "b33", "b11", "b09", "b07", "b05", "b03",
				"b01",
				// Page 2 (2): remaining 2 unranked forms
				"b29", "b31",
			},
			excludedIDs: append(slices.Clone(nonComponentIDs), "b00", "b02", "b48", "sw-c53-a", "sw-c53-c"),
		},
		{
			name:          "size53_group_community",
			query:         "group=community",
			wantTotal:     22,
			wantQuiet:     false,
			wantSources:   sources,
			wantCounts:    map[string]int{"buttons": 11, "forms": 11},
			wantPageSizes: []int{22},
			wantPageEdges: [][2]string{{"b49", "b32"}},
			wantIDs: []string{
				"b49", "b48", "b47", "b46", "b45", "b44", "b43", "b42",
				"b41", "b40", "b39", "b38", "b37", "b36", "b35", "b34", "b33",
				"b28", "b29", "b30", "b31", "b32",
			},
			excludedIDs: append(slices.Clone(nonComponentIDs), "b00", "b27", "sw-c53-a"),
		},
		{
			name:          "size53_group_creator",
			query:         "group=creator",
			wantTotal:     3,
			wantQuiet:     false,
			wantSources:   sources,
			wantCounts:    map[string]int{"buttons": 2, "forms": 1},
			wantPageSizes: []int{3},
			wantPageEdges: [][2]string{{"sw-c53-a", "sw-c53-c"}},
			wantIDs:       []string{"sw-c53-a", "sw-c53-b", "sw-c53-c"},
			excludedIDs:   append(slices.Clone(nonComponentIDs), "b00", "b49"),
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			verifyPopularPages(t, s, tc)
		})
	}
}

func TestMixedRankNoIntersectionQuietAcrossSizes(t *testing.T) {
	// 26 pure non-component IDs (crossing 24/25 inside /api/popular itself), including kind="site" works.
	nonComponentRank := []string{
		"site-only-01", "sw-site-lead", "scene-only-03", "inspiration-only-04",
		"site-only-05", "scene-only-06", "site-only-07", "inspiration-only-08",
		"site-only-09", "scene-only-10", "site-only-11", "inspiration-only-12",
		"site-only-13", "scene-only-14", "site-only-15", "inspiration-only-16",
		"site-only-17", "scene-only-18", "site-only-19", "inspiration-only-20",
		"site-only-21", "scene-only-22", "site-only-23", "site-only-24",
		"scene-only-25", "sw-site-tail",
	}

	t.Run("non_component_only_size24", func(t *testing.T) {
		hidden := hiddenRange([2]int{12, 27}, [2]int{38, 49})
		input := state(
			61,
			makeComponentWork("sw-q24-btn", "buttons", 401),
			makeComponentWork("sw-q24-frm", "forms", 402),
			makeSiteWork("sw-site-lead", 901),
			makeSiteWork("sw-site-tail", 902),
		)
		input["hidden"] = hidden
		input["rank"] = nonComponentRank
		raw := marshal(t, input)
		s := server(t, func(context.Context) ([]byte, error) { return raw, nil })

		assertPopularMatches(t, s, nonComponentRank)
		t.Logf("no-intersection size=24: /api/popular len=%d (all non-components), expecting quiet=true on single page", len(nonComponentRank))

		verifyPopularPages(t, s, rankFilterExpectation{
			name:          "quiet_size24_all",
			query:         "group=all",
			wantTotal:     24,
			wantQuiet:     true,
			wantSources:   map[string]int{"all": 24, "glass": 12, "community": 10, "creator": 2, "21st": 0},
			wantCounts:    map[string]int{"buttons": 12, "forms": 12},
			wantPageSizes: []int{24},
			wantPageEdges: [][2]string{{"b01", "sw-q24-frm"}},
			wantIDs: []string{
				"b01", "b02", "b00", "b03", "b04", "b05", "b06", "b07",
				"b08", "b09", "b10", "b11", "b28", "b29", "b30", "b31",
				"b32", "b33", "b34", "b35", "b36", "b37", "sw-q24-btn", "sw-q24-frm",
			},
			excludedIDs: append(slices.Clone(nonComponentRank), hidden...),
		})
	})

	t.Run("non_component_only_size25", func(t *testing.T) {
		hidden := hiddenRange([2]int{13, 27}, [2]int{38, 49})
		input := state(
			62,
			makeComponentWork("sw-q25-btn", "buttons", 401),
			makeComponentWork("sw-q25-frm", "forms", 402),
			makeSiteWork("sw-site-lead", 901),
			makeSiteWork("sw-site-tail", 902),
		)
		input["hidden"] = hidden
		input["rank"] = nonComponentRank
		raw := marshal(t, input)
		s := server(t, func(context.Context) ([]byte, error) { return raw, nil })

		assertPopularMatches(t, s, nonComponentRank)
		t.Logf("no-intersection size=25: /api/popular len=%d (all non-components), expecting quiet=true on pages 1..2", len(nonComponentRank))

		verifyPopularPages(t, s, rankFilterExpectation{
			name:          "quiet_size25_all_2pages",
			query:         "group=all",
			wantTotal:     25,
			wantQuiet:     true,
			wantSources:   map[string]int{"all": 25, "glass": 13, "community": 10, "creator": 2, "21st": 0},
			wantCounts:    map[string]int{"buttons": 13, "forms": 12},
			wantPageSizes: []int{24, 1},
			wantPageEdges: [][2]string{{"b01", "sw-q25-btn"}, {"sw-q25-frm", "sw-q25-frm"}},
			wantIDs: []string{
				// Page 1 (24)
				"b01", "b02", "b00", "b03", "b04", "b05", "b06", "b07",
				"b08", "b09", "b10", "b11", "b12", "b28", "b29", "b30",
				"b31", "b32", "b33", "b34", "b35", "b36", "b37", "sw-q25-btn",
				// Page 2 (1)
				"sw-q25-frm",
			},
			excludedIDs: append(slices.Clone(nonComponentRank), hidden...),
		})
	})

	t.Run("non_component_only_size53_and_empty_group", func(t *testing.T) {
		input := state(
			63,
			makeComponentWork("sw-q53-a", "buttons", 401),
			makeComponentWork("sw-q53-b", "forms", 402),
			makeComponentWork("sw-q53-c", "buttons", 403),
			makeSiteWork("sw-site-lead", 901),
			makeSiteWork("sw-site-tail", 902),
		)
		input["rank"] = nonComponentRank
		raw := marshal(t, input)
		s := server(t, func(context.Context) ([]byte, error) { return raw, nil })

		assertPopularMatches(t, s, nonComponentRank)
		t.Logf("no-intersection size=53: /api/popular len=%d (all non-components), expecting quiet=true on pages 1..3 and quiet=false on empty group=21st", len(nonComponentRank))

		wantAll53 := []string{
			// Page 1 (24): curated b01, b02 followed by b00, b03..b23
			"b01", "b02", "b00", "b03", "b04", "b05", "b06", "b07",
			"b08", "b09", "b10", "b11", "b12", "b13", "b14", "b15",
			"b16", "b17", "b18", "b19", "b20", "b21", "b22", "b23",
			// Page 2 (24): b24..b47
			"b24", "b25", "b26", "b27", "b28", "b29", "b30", "b31",
			"b32", "b33", "b34", "b35", "b36", "b37", "b38", "b39",
			"b40", "b41", "b42", "b43", "b44", "b45", "b46", "b47",
			// Page 3 (5): b48, b49 + 3 creator works
			"b48", "b49", "sw-q53-a", "sw-q53-b", "sw-q53-c",
		}
		sources := map[string]int{"all": 53, "glass": 28, "community": 22, "creator": 3, "21st": 0}
		verifyPopularPages(t, s, rankFilterExpectation{
			name:          "quiet_size53_all_3pages",
			query:         "group=all",
			wantTotal:     53,
			wantQuiet:     true,
			wantSources:   sources,
			wantCounts:    map[string]int{"buttons": 27, "forms": 26},
			wantPageSizes: []int{24, 24, 5},
			wantPageEdges: [][2]string{{"b01", "b23"}, {"b24", "b47"}, {"b48", "sw-q53-c"}},
			wantIDs:       wantAll53,
			excludedIDs:   nonComponentRank,
		})
		// Empty group (total=0) must keep quiet=false even under sort=popular.
		verifyPopularPages(t, s, rankFilterExpectation{
			name:          "empty_group_21st_not_quiet",
			query:         "group=21st",
			wantTotal:     0,
			wantQuiet:     false,
			wantSources:   sources,
			wantCounts:    map[string]int{},
			wantPageSizes: []int{0},
			wantIDs:       []string{},
			excludedIDs:   nonComponentRank,
		})
	})

	t.Run("disjoint_category_and_group_on_size53", func(t *testing.T) {
		// Rank contains only non-components + community/creator buttons (zero forms, zero glass).
		// On the same snapshot:
		//   - category=forms (26 items, 2 pages) has empty intersection -> quiet=true
		//   - group=glass (28 items, 2 pages) has empty intersection -> quiet=true
		//   - category=buttons (27 items, 2 pages) has 13 ranked hits -> quiet=false
		disjointRank := []string{
			"site-disjoint-head", "sw-site-lead",
			"sw-d53-c", "b48", "b46", "b44", "b42", "b40",
			"scene-disjoint-mid",
			"b38", "b36", "b34", "b32", "b30", "b28", "sw-d53-a",
			"site-disjoint-tail", "sw-site-tail",
		}
		input := state(
			64,
			makeComponentWork("sw-d53-a", "buttons", 501),
			makeComponentWork("sw-d53-b", "forms", 502),
			makeComponentWork("sw-d53-c", "buttons", 503),
			makeSiteWork("sw-site-lead", 901),
			makeSiteWork("sw-site-tail", 902),
		)
		input["rank"] = disjointRank
		raw := marshal(t, input)
		s := server(t, func(context.Context) ([]byte, error) { return raw, nil })

		assertPopularMatches(t, s, disjointRank)
		t.Logf("disjoint-filter size=53: /api/popular len=%d (non-components=5, community/creator buttons=13, glass=0, forms=0)", len(disjointRank))

		sources := map[string]int{"all": 53, "glass": 28, "community": 22, "creator": 3, "21st": 0}
		excludedSites := []string{"site-disjoint-head", "sw-site-lead", "scene-disjoint-mid", "site-disjoint-tail", "sw-site-tail"}

		// 1. category=buttons intersects rank -> quiet=false (crosses 2 pages: 24 + 3)
		verifyPopularPages(t, s, rankFilterExpectation{
			name:          "disjoint_buttons_hit_2pages",
			query:         "category=buttons",
			wantTotal:     27,
			wantQuiet:     false,
			wantSources:   sources,
			wantCounts:    map[string]int{"buttons": 27, "forms": 26},
			wantPageSizes: []int{24, 3},
			wantPageEdges: [][2]string{{"sw-d53-c", "b20"}, {"b22", "b26"}},
			wantIDs: []string{
				// Page 1 (24): 13 ranked buttons + curated b02 + first 10 unranked glass buttons (b00, b04..b20)
				"sw-d53-c", "b48", "b46", "b44", "b42", "b40", "b38", "b36",
				"b34", "b32", "b30", "b28", "sw-d53-a",
				"b02", "b00", "b04", "b06", "b08", "b10", "b12", "b14", "b16", "b18", "b20",
				// Page 2 (3): remaining glass buttons
				"b22", "b24", "b26",
			},
			excludedIDs: append(slices.Clone(excludedSites), "b01", "b49", "sw-d53-b"),
		})

		// 2. category=forms has zero intersection -> quiet=true on both pages (24 + 2)
		verifyPopularPages(t, s, rankFilterExpectation{
			name:          "disjoint_forms_quiet_2pages",
			query:         "category=forms",
			wantTotal:     26,
			wantQuiet:     true,
			wantSources:   sources,
			wantCounts:    map[string]int{"buttons": 27, "forms": 26},
			wantPageSizes: []int{24, 2},
			wantPageEdges: [][2]string{{"b01", "b47"}, {"b49", "sw-d53-b"}},
			wantIDs: []string{
				// Page 1 (24): curated b01 + b03..b27 (13) + b29..b47 (10)
				"b01", "b03", "b05", "b07", "b09", "b11", "b13", "b15",
				"b17", "b19", "b21", "b23", "b25", "b27", "b29", "b31",
				"b33", "b35", "b37", "b39", "b41", "b43", "b45", "b47",
				// Page 2 (2)
				"b49", "sw-d53-b",
			},
			excludedIDs: append(slices.Clone(excludedSites), "b00", "b48", "sw-d53-a", "sw-d53-c"),
		})

		// 3. group=glass has zero intersection -> quiet=true on both pages (24 + 4)
		verifyPopularPages(t, s, rankFilterExpectation{
			name:          "disjoint_glass_quiet_2pages",
			query:         "group=glass",
			wantTotal:     28,
			wantQuiet:     true,
			wantSources:   sources,
			wantCounts:    map[string]int{"buttons": 14, "forms": 14},
			wantPageSizes: []int{24, 4},
			wantPageEdges: [][2]string{{"b01", "b23"}, {"b24", "b27"}},
			wantIDs: []string{
				// Page 1 (24): curated b01, b02 + b00, b03..b23
				"b01", "b02", "b00", "b03", "b04", "b05", "b06", "b07",
				"b08", "b09", "b10", "b11", "b12", "b13", "b14", "b15",
				"b16", "b17", "b18", "b19", "b20", "b21", "b22", "b23",
				// Page 2 (4)
				"b24", "b25", "b26", "b27",
			},
			excludedIDs: append(slices.Clone(excludedSites), "b28", "b48", "sw-d53-a", "sw-d53-b", "sw-d53-c"),
		})
	})
}
