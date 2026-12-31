package main

import "testing"

func TestFacts(t *testing.T) {
	for _, c := range []struct {
		title, name, mat, shade string
		g                       float64
		pack                    int
	}{
		{"OVERTURE ABS Filament 1.75mm, 1kg Spool (2.2lbs), Dimensional Accuracy 99% +/- 0.02mm, Fit Most FDM Printer (Black)", "OVERTURE black ABS", "ABS", "black", 1000, 1},
		{"eSUN PETG Filament 1.75mm, 3D Printer Filament, 1KG Spool (2.2 LBS), Light Blue", "eSUN light blue PETG", "PETG", "light blue", 1000, 1},
		{"SUNLU PLA+ 3D Printer Filament 1.75mm, 2 Pack 1KG, Black White", "SUNLU white PLA", "PLA", "white", 1000, 2},
		{"Flashforge ASA Filament 750g Grey", "Flashforge grey ASA", "ASA", "grey", 750, 1},
		{"TPU 95A flexible 0.5kg red", "Red TPU", "TPU", "red", 500, 1},
		{"HATCHBOX ABS 2.2 lbs orange", "HATCHBOX orange ABS", "ABS", "orange", 1000, 1},
		{"OVERTURE PLA Filament 1.75mm PLA 3D Printer Filament, 1kg Cardboard Spool (2.2lbs), Dimensional Accuracy +/- 0.03mm, Fit Most FDM Printer (Black*2)", "OVERTURE black PLA", "PLA", "black", 1000, 2},
		{"OVERTURE ABS Filament 1.75mm, High Strength & Heat-Resistant 3D Printer Filament, ABS 1kg (2.2lbs) Cardboard Spool, High Precision +/- 0.02mm (Black 1-Pack)", "OVERTURE black ABS", "ABS", "black", 1000, 1},
		{"Garden hose hanger", "", "", "", 0, 1},
	} {
		f := factsFrom(c.title)
		if f.Name != c.name || f.Material != c.mat || f.Shade != c.shade || f.Grams != c.g || f.Pack != c.pack {
			t.Errorf("%s\n got %+v", c.title, f)
		}
	}
	for a, b := range map[string]string{
		"https://www.amazon.com/OVERTURE-Filament/dp/B07PGYHYV8/ref=sr_1_3?keywords=abs&tag=x-20": "https://www.amazon.com/dp/B07PGYHYV8",
		"https://a.co/d/abc123": "https://a.co/d/abc123", "javascript:alert(1)": "", "file:///c:/x": "", "https://u:p@amazon.com/x": "",
	} {
		if g := tidyLink(a); g != b {
			t.Errorf("%s -> %s", a, g)
		}
	}
	ti, p := readListing(`<title>Amazon.com: x</title><span id="productTitle" class="a"> OVERTURE ABS &amp; Filament
	 Black </span><div id="corePrice_feature_div"><span class="a-price"><span class="a-offscreen">$18.99</span>`)
	if ti != "OVERTURE ABS & Filament Black" || p != 18.99 {
		t.Error(ti, p)
	}
	if ti, _ := readListing(`<title>Robot Check</title>`); ti != "" {
		t.Error("captcha page read as a listing")
	}
}
