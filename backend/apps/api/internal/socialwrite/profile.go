package socialwrite

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"net/url"
	"regexp"
	"slices"
	"strings"
	"unicode"
	"unicode/utf16"

	"github.com/jackc/pgx/v5"
	"golang.org/x/text/cases"
	"golang.org/x/text/language"
)

// ProfilePatch covers the text and visibility branch. Image processing and
// media delivery remain with Node. Omitted fields keep the locked defaults.
type ProfilePatch struct {
	Owner, ID, Handle                             *string
	Nickname, Bio, Theme, URL, Layout, Visibility *string
	Pinned, Skills                                *[]string
	Links                                         *[]Link
}

func text(value string, limit int, required bool) (string, bool) {
	n := 0
	for _, c := range value {
		n += utf16.RuneLen(c)
		if n > limit || c == 127 || c < 32 && c != '\t' && c != '\n' {
			return "", false
		}
	}
	value = strings.TrimFunc(value, func(r rune) bool { return r == '\ufeff' || r != '\u0085' && unicode.IsSpace(r) })
	return value, !required || value != ""
}

var domain = regexp.MustCompile(`^[a-z0-9.-]+\.[a-z][a-z0-9-]+$`)

func link(value string, required bool) (string, bool) {
	raw, valid := text(value, 650, required)
	if !valid || raw == "" {
		return "", valid
	}
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "https" || u.User != nil || u.Port() != "" && u.Port() != "443" {
		return "", false
	}
	host := strings.ToLower(u.Hostname())
	if !domain.MatchString(host) || slices.Contains([]string{"local", "internal", "localhost", "lan"}, host[strings.LastIndexByte(host, '.')+1:]) {
		return "", false
	}
	u.Host = host
	if u.Path == "" {
		u.Path = "/"
	}
	return u.String(), true
}

func (patch ProfilePatch) merge(p person, portfolio portfolio) (person, Outcome) {
	if patch.Owner != nil && *patch.Owner != p.Owner || patch.ID != nil && *patch.ID != p.Owner || patch.Handle != nil && *patch.Handle != p.Handle {
		return p, deny(403, "只能编辑自己的主页。")
	}
	for _, field := range []struct{ target, source *string }{
		{&p.Nickname, patch.Nickname}, {&p.Bio, patch.Bio}, {&p.Theme, patch.Theme}, {&p.URL, patch.URL},
		{&p.Growth.Layout, patch.Layout}, {&p.Growth.Visibility, patch.Visibility},
	} {
		if field.source != nil {
			*field.target = *field.source
		}
	}
	badText := deny(400, "请核对必填内容与字数限制。")
	badLink := deny(400, "请填写公开的 HTTPS 地址。")
	var valid bool
	if p.Nickname, valid = text(p.Nickname, 32, true); !valid || patch.Nickname == nil && p.Updated == 0 {
		return p, badText
	}
	if p.Bio, valid = text(p.Bio, 180, false); !valid {
		return p, badText
	}
	if p.URL, valid = link(p.URL, false); !valid {
		return p, badLink
	}
	if strings.ContainsAny(p.Nickname, "\r\n") || !slices.Contains([]string{"lagoon", "night", "iris", "peach", "mint", "silver"}, p.Theme) {
		return p, deny(400, "请检查公开名称和主题。")
	}
	g := &p.Growth
	if !slices.Contains([]string{"editorial", "gallery", "studio", "minimal"}, g.Layout) {
		return p, deny(400, "请选择有效的主页版式。")
	}
	if g.Visibility != "public" && g.Visibility != "hidden" {
		return p, deny(400, "请选择公开或隐藏主页。")
	}
	if patch.Pinned != nil {
		g.Pinned = *patch.Pinned
	}
	if len(g.Pinned) > 3 || len(portfolio.filter(g.Pinned)) != len(g.Pinned) {
		return p, deny(400, "最多置顶 3 件本人已发布的作品。")
	}
	pins := []string{}
	for _, id := range g.Pinned {
		if !slices.Contains(pins, id) {
			pins = append(pins, id)
		}
	}
	g.Pinned = pins
	if patch.Skills != nil {
		if len(*patch.Skills) > 8 {
			return p, deny(400, "最多添加 8 项技能标签。")
		}
		g.Skills = []string{}
		lower, seen := cases.Lower(language.Und), map[string]bool{}
		for _, s := range *patch.Skills {
			v, valid := text(s, 24, true)
			if !valid {
				return p, badText
			}
			key := lower.String(v)
			if !seen[key] {
				g.Skills = append(g.Skills, v)
				seen[key] = true
			}
		}
	}
	if patch.Links != nil {
		if len(*patch.Links) > 5 {
			return p, deny(400, "最多添加 5 个公开外链。")
		}
		g.Links = []Link{}
		seen := map[string]bool{}
		for _, item := range *patch.Links {
			label, valid := text(item.Label, 24, true)
			if !valid {
				return p, badText
			}
			target, valid := link(item.URL, true)
			if !valid {
				return p, badLink
			}
			if seen[target] {
				return p, deny(400, "同一外链无需重复添加。")
			}
			seen[target] = true
			g.Links = append(g.Links, Link{label, target})
		}
	}
	return p, Outcome{}
}

func save(ctx context.Context, tx pgx.Tx, p person) error {
	if p.Handle == "" {
		var raw [10]byte
		if _, err := rand.Read(raw[:]); err != nil {
			return err
		}
		p.Handle = hex.EncodeToString(raw[:])
	}
	var stamp int64
	err := tx.QueryRow(ctx, `INSERT INTO ops.profiles(owner,handle,nickname,bio,url,theme,updated)
		VALUES($1,$2,$3,$4,$5,$6,`+milliseconds+`)
		ON CONFLICT(owner) DO UPDATE SET nickname=excluded.nickname,bio=excluded.bio,url=excluded.url,
		theme=excluded.theme,updated=greatest(excluded.updated,ops.profiles.updated+1) RETURNING updated`,
		p.Owner, p.Handle, p.Nickname, p.Bio, p.URL, p.Theme).Scan(&stamp)
	if err != nil {
		return err
	}
	g := p.Growth
	if err = one(ctx, tx, `INSERT INTO ops.profile_growth(owner,layout,pinned,skills,links,visibility,updated)
		VALUES($1,$2,$3,$4,$5,$6,$7)
		ON CONFLICT(owner) DO UPDATE SET layout=excluded.layout,pinned=excluded.pinned,skills=excluded.skills,
		links=excluded.links,visibility=excluded.visibility,updated=excluded.updated`,
		p.Owner, g.Layout, g.Pinned, g.Skills, g.Links, g.Visibility, stamp); err != nil {
		return err
	}
	return one(ctx, tx, `UPDATE ops.settings SET revision=revision+1 WHERE id=1`)
}

func (r Request) network(ctx context.Context, tx pgx.Tx, actor string) (Outcome, error) {
	p, err := byOwner(ctx, tx, actor)
	if err != nil {
		return Outcome{}, err
	}
	if p.Owner != actor || p.Unsupported {
		return busy(), nil
	}
	portfolio, err := portfolioFor(ctx, tx, actor, false)
	if err != nil {
		return Outcome{}, err
	}
	if r.Action == "profile" {
		if r.Profile == nil {
			return deny(400, "请核对必填内容与字数限制。"), nil
		}
		next, refused := r.Profile.merge(p, portfolio)
		if refused.Status != 0 {
			return refused, nil
		}
		if err = save(ctx, tx, next); err != nil {
			return Outcome{}, err
		}
		p, err = byOwner(ctx, tx, actor)
		if err != nil || !p.visible(actor) {
			return Outcome{}, incomplete
		}
	}
	following, err := followList(ctx, tx, actor)
	if err != nil {
		return Outcome{}, err
	}
	updates, err := feed(ctx, tx, actor)
	if err != nil {
		return Outcome{}, err
	}
	var badge map[string]any
	if err = tx.QueryRow(ctx, `SELECT (SELECT json_build_object('status',status,'proof',proof,'note',note,'reason',reason,'updated',updated)
		FROM ops.badges WHERE owner=$1)`, actor).Scan(&badge); err != nil {
		return Outcome{}, err
	}
	var profile map[string]any
	if p.visible(actor) {
		profile = p.summary()
	}
	return ok(map[string]any{"profile": profile, "badge": badge, "growth": p.Growth, "followers": p.Followers,
		"following": following, "feed": updates, "albums": portfolio.albums, "works": portfolio.works,
		"collections": []any{}, "challengeEntries": []any{}}), nil
}
