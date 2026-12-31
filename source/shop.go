package main

import (
	"context"
	"errors"
	"html"
	"io"
	"math"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"syscall"
	"time"
)

// ---- Filling in a spool from a shop link ----

// SpoolFacts is what could be read from a listing. Anything unknown stays empty for the person to fill in.
type SpoolFacts struct {
	Name     string  `json:"name"`
	Material string  `json:"material"`
	Color    string  `json:"color"`
	Shade    string  `json:"shade"`
	Grams    float64 `json:"grams"`
	Price    float64 `json:"price"`
	Pack     int     `json:"pack"`
	Link     string  `json:"link"`
	Title    string  `json:"title"`
	Blocked  bool    `json:"blocked"` // the shop didn't show the page
}

var (
	linkRe   = regexp.MustCompile(`https?://[^\s<>"']+`)
	asinRe   = regexp.MustCompile(`/(?:dp|gp/product|gp/aw/d)/([A-Z0-9]{10})(?:[/?#]|$)`)
	amazonRe = regexp.MustCompile(`^(?:www\.|smile\.|m\.)?(amazon\.(?:[a-z]{2,3}|co\.[a-z]{2}|com\.[a-z]{2}))$`)
	titleRes = []*regexp.Regexp{
		regexp.MustCompile(`(?is)<span[^>]+id="productTitle"[^>]*>(.*?)</span>`),
		regexp.MustCompile(`(?is)<meta[^>]+property="og:title"[^>]+content="([^"]+)"`),
		regexp.MustCompile(`(?is)<title[^>]*>(.*?)</title>`),
	}
	priceRes = []*regexp.Regexp{
		regexp.MustCompile(`"priceAmount"\s*:\s*"?([\d.]+)`),
		regexp.MustCompile(`(?is)id="corePrice[^"]*".*?class="a-offscreen">\s*\$([\d,]+\.\d\d)`),
		regexp.MustCompile(`(?is)<meta[^>]+property="(?:og|product):price:amount"[^>]+content="([\d.,]+)"`),
		regexp.MustCompile(`"price"\s*:\s*"?([\d]+\.\d\d)`),
	}
	matRe  = regexp.MustCompile(`(?i)\b(PETG|PLA|ABS|ASA|TPU)(?:\b|\+|[-_ ]?(?:CF|GF|HF)\b)`)
	packRe = regexp.MustCompile(`(?i)\b(\d{1,2})[- ]?(?:packs?|rolls|spools)\b|\bpack of (\d{1,2})\b|[a-z]\s?\*\s?(\d{1,2})\b|\b(\d{1,2})\s?[x×]\s?\d+(?:\.\d+)?\s?k?g\b`)
	kgRe   = regexp.MustCompile(`(?i)(?:^|[^\d.])(\d+(?:\.\d+)?)\s?(kg|g|grams?|kilograms?)\b`)
	lbRe   = regexp.MustCompile(`(?i)(?:^|[^\d.])(\d+(?:\.\d+)?)\s?(?:lbs?|pounds?)\b`)
	spaces = regexp.MustCompile(`\s+`)
)

// The longest names come first, so "light blue" isn't read as "blue".
var shades = []struct{ name, hex string }{
	{"light blue", "#7fc4ea"}, {"sky blue", "#6db9e8"}, {"baby blue", "#a5d3f0"}, {"navy blue", "#1f2f57"}, {"dark blue", "#1f3a7a"}, {"royal blue", "#2448b8"}, {"light green", "#8fd67a"}, {"dark green", "#1f5a36"}, {"forest green", "#1f5a36"}, {"olive green", "#6b7038"}, {"army green", "#59613a"}, {"neon green", "#58e03c"},
	{"space gray", "#5a5f66"}, {"space grey", "#5a5f66"}, {"light gray", "#c3c7ca"}, {"light grey", "#c3c7ca"}, {"dark gray", "#4a4e52"}, {"dark grey", "#4a4e52"}, {"rose gold", "#c98d7b"}, {"off white", "#efeade"}, {"bone white", "#e6dfc8"}, {"transparent", "#dfe8ea"}, {"natural", "#e6e0cd"}, {"clear", "#dfe8ea"},
	{"black", "#1c1c1e"}, {"white", "#f4f4f2"}, {"gray", "#85898d"}, {"grey", "#85898d"}, {"silver", "#b7bcc0"}, {"red", "#c62828"}, {"orange", "#ee6c1b"}, {"yellow", "#f5cf1d"}, {"green", "#2f9a48"}, {"teal", "#16877f"}, {"cyan", "#1fb5cf"}, {"turquoise", "#35bfb4"}, {"blue", "#2560c4"}, {"purple", "#7440b0"}, {"violet", "#7440b0"}, {"pink", "#ee86ae"}, {"magenta", "#cc2f86"}, {"brown", "#6d4630"}, {"beige", "#dccaa6"}, {"gold", "#c89b3c"}, {"bronze", "#8f6238"}, {"copper", "#b0673f"}, {"wood", "#b98a5a"}, {"marble", "#dcdcd8"},
}

func clean(s string) string {
	return strings.TrimSpace(spaces.ReplaceAllString(html.UnescapeString(s), " "))
}

// factsFrom reads what a filament listing's title says.
func factsFrom(title string) SpoolFacts {
	f := SpoolFacts{Title: title, Pack: 1}
	if m := matRe.FindStringSubmatch(title); m != nil {
		f.Material = strings.ToUpper(m[1])
	}
	// Shops put the color last, so the last one named wins.
	low, at := " "+strings.ToLower(title)+" ", -1
	for _, s := range shades {
		re := regexp.MustCompile(`[^a-z]` + s.name + `[^a-z]`)
		for _, p := range re.FindAllStringIndex(low, -1) {
			if end := p[1]; end > at {
				at, f.Shade, f.Color = end, s.name, s.hex
			}
		}
	}
	if m := packRe.FindStringSubmatch(title); m != nil {
		for _, x := range m[1:] {
			if n, _ := strconv.Atoi(x); n > 1 && n <= 24 {
				f.Pack = n
			}
		}
	}
	for _, m := range kgRe.FindAllStringSubmatch(title, -1) {
		n, _ := strconv.ParseFloat(m[1], 64)
		if strings.HasPrefix(strings.ToLower(m[2]), "k") {
			n *= 1000
		}
		if n >= 100 && n <= 10000 {
			f.Grams = n
			break
		}
	}
	if f.Grams == 0 {
		if m := lbRe.FindStringSubmatch(title); m != nil {
			if n, _ := strconv.ParseFloat(m[1], 64); n >= .4 && n <= 22 {
				f.Grams = math.Round(n*453.592/50) * 50
			}
		}
	}
	if f.Material != "" {
		words := []string{}
		if b := strings.Fields(title); len(b) > 0 && !matRe.MatchString(b[0]) && !strings.ContainsAny(b[0], "0123456789") {
			if b := strings.Trim(b[0], ",.:-|()"); len(b) > 1 && !strings.EqualFold(b, "filament") && !strings.HasPrefix(strings.ToLower(f.Shade), strings.ToLower(b)) {
				words = append(words, b)
			}
		}
		if f.Shade != "" {
			words = append(words, f.Shade)
		}
		f.Name = strings.Join(append(words, f.Material), " ")
		if r := []rune(f.Name); len(r) > 60 {
			f.Name = string(r[:60])
		}
		if len(words) == 0 || words[0] == f.Shade { // a brand such as eSUN keeps its own spelling
			f.Name = strings.ToUpper(f.Name[:1]) + f.Name[1:]
		}
	}
	return f
}

// tidyLink keeps the part of a link that names the product and drops the tracking.
func tidyLink(raw string) string {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || (u.Scheme != "https" && u.Scheme != "http") || u.Hostname() == "" || u.User != nil || len(raw) > 2000 {
		return ""
	}
	u.Scheme = "https"
	if h := amazonRe.FindStringSubmatch(strings.ToLower(u.Hostname())); h != nil {
		if m := asinRe.FindStringSubmatch(u.Path); m != nil {
			return "https://www." + h[1] + "/dp/" + m[1]
		}
	}
	u.Fragment = ""
	return u.String()
}

// slugTitle gets the words out of a link such as amazon.com/OVERTURE-ABS-Filament/dp/B0....
func slugTitle(raw string) string {
	u, err := url.Parse(raw)
	if err != nil {
		return ""
	}
	best := ""
	for _, p := range strings.Split(u.Path, "/") {
		if strings.Count(p, "-") >= 1 && len(p) > len(best) {
			best = p
		}
	}
	return clean(strings.NewReplacer("-", " ", "_", " ").Replace(best))
}

// shopClient only reaches public addresses, so a link can't be used to poke at things on the home network.
var shopClient = &http.Client{Timeout: 15 * time.Second, Transport: &http.Transport{Proxy: http.ProxyFromEnvironment, DialContext: (&net.Dialer{Timeout: 8 * time.Second, Control: func(_, addr string, _ syscall.RawConn) error {
	ap, err := netip.ParseAddrPort(addr)
	if err != nil || !publicIP(ap.Addr().Unmap()) {
		return errors.New("not a public address")
	}
	return nil
}}).DialContext}}

func publicIP(ip netip.Addr) bool {
	return ip.IsGlobalUnicast() && !ip.IsPrivate() && !netip.MustParsePrefix("100.64.0.0/10").Contains(ip)
}

// readShop asks for the page once, as itself. If the shop says no, that's the answer.
func readShop(ctx context.Context, link string) (title string, price float64, final string) {
	req, err := http.NewRequestWithContext(ctx, "GET", link, nil)
	if err != nil {
		return "", 0, link
	}
	req.Header.Set("User-Agent", "workbench/"+version+" (personal spool tracker)")
	req.Header.Set("Accept", "text/html")
	req.Header.Set("Accept-Language", "en-US,en;q=0.8")
	res, err := shopClient.Do(req)
	if err != nil {
		return "", 0, link
	}
	defer res.Body.Close()
	final = res.Request.URL.String()
	b, _ := io.ReadAll(io.LimitReader(res.Body, 6<<20))
	if res.StatusCode != 200 {
		return "", 0, final
	}
	title, price = readListing(string(b))
	return title, price, final
}

func readListing(page string) (title string, price float64) {
	for _, re := range titleRes {
		if m := re.FindStringSubmatch(page); m != nil {
			if t := clean(m[1]); matRe.MatchString(t) || strings.Contains(strings.ToLower(t), "filament") {
				title = t
				break
			}
		}
	}
	if title == "" {
		return "", 0
	}
	for _, re := range priceRes {
		if m := re.FindStringSubmatch(page); m != nil {
			if p, err := strconv.ParseFloat(strings.ReplaceAll(m[1], ",", ""), 64); err == nil && p > 1 && p < 1000 {
				return title, p
			}
		}
	}
	return title, 0
}

// lookupSpool takes whatever was pasted: a link, a product title, or both, as a phone's Share button gives.
func lookupSpool(ctx context.Context, text string) (SpoolFacts, error) {
	text = strings.TrimSpace(text)
	if text == "" || len(text) > 4000 {
		return SpoolFacts{}, bad("paste a product link or its title first")
	}
	raw := linkRe.FindString(text)
	said := clean(strings.Replace(text, raw, " ", 1))
	if raw == "" {
		f := factsFrom(said)
		if f.Material == "" && f.Grams == 0 && f.Shade == "" {
			return f, bad("that doesn't look like a filament. Paste the product's link or its full title")
		}
		return f, nil
	}
	link := tidyLink(raw)
	if link == "" {
		return SpoolFacts{}, bad("that link can't be read. Copy it again from the product's page")
	}
	title, price, final := readShop(ctx, link)
	// A short link such as a.co says nothing itself, but where it leads does.
	f := factsFrom(title)
	for _, t := range []string{said, slugTitle(final), slugTitle(raw)} {
		g := factsFrom(t)
		if f.Material == "" {
			f.Material = g.Material
			f.Name = g.Name
		}
		if f.Shade == "" {
			f.Shade, f.Color = g.Shade, g.Color
			if g.Name != "" && g.Shade != "" {
				f.Name = g.Name
			}
		}
		if f.Grams == 0 {
			f.Grams = g.Grams
		}
		if f.Pack == 1 {
			f.Pack = g.Pack
		}
		if f.Title == "" {
			f.Title = t
		}
	}
	f.Blocked, f.Link = title == "", tidyLink(final)
	if f.Link == "" || strings.Contains(final, "/errors/") || strings.Contains(final, "signin") {
		f.Link = link
	}
	if price > 0 {
		f.Price = math.Round(price/float64(f.Pack)*100) / 100
	}
	return f, nil
}
