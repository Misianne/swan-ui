package socialwrite

import (
	"context"
	"errors"
	"regexp"
	"strconv"

	"github.com/jackc/pgx/v5"
)

var handlePattern = regexp.MustCompile(`^[a-f0-9]{20}$`)

type Link struct {
	Label string `json:"label"`
	URL   string `json:"url"`
}

type growth struct {
	Cover      string   `json:"cover"`
	Layout     string   `json:"layout"`
	Pinned     []string `json:"pinned"`
	Skills     []string `json:"skills"`
	Links      []Link   `json:"links"`
	Visibility string   `json:"visibility"`
}

// The social_people view supplies active accounts only, with two media
// presence flags and an approved edition credit for pre-profile creators.
// Account keys and row versions never enter the public projection.
type person struct {
	Owner, Handle, Nickname, Theme, Bio, URL string
	Certified, Avatar                        bool
	Updated                                  int64
	HasCover                                 bool
	GrowthUpdated                            int64
	Growth                                   growth
	Followers                                int
	Unsupported                              bool
	Version                                  string
}

const people = `SELECT owner,handle,nickname,theme,bio,url,certified,avatar,updated,
	cover,growth_updated,layout,pinned,skills,links,visibility,followers,unsupported,version
	FROM ops.social_people `

func scanPerson(row pgx.Row) (person, error) {
	var p person
	g := &p.Growth
	err := row.Scan(&p.Owner, &p.Handle, &p.Nickname, &p.Theme, &p.Bio, &p.URL, &p.Certified, &p.Avatar, &p.Updated,
		&p.HasCover, &p.GrowthUpdated, &g.Layout, &g.Pinned, &g.Skills, &g.Links, &g.Visibility, &p.Followers, &p.Unsupported, &p.Version)
	if errors.Is(err, pgx.ErrNoRows) {
		return person{}, nil
	}
	if p.HasCover {
		g.Cover = media("profile-cover", p.Handle, p.GrowthUpdated)
	}
	return p, err
}

func byOwner(ctx context.Context, tx pgx.Tx, id string) (person, error) {
	return scanPerson(tx.QueryRow(ctx, people+`WHERE owner=$1`, id))
}

func media(kind, handle string, version int64) string {
	return "/api/" + kind + "/" + handle + "?v=" + strconv.FormatInt(version, 10)
}

func (p person) visible(viewer string) bool {
	return p.Owner != "" && handlePattern.MatchString(p.Handle) && p.Nickname != "" &&
		(p.Growth.Visibility == "public" || p.Growth.Visibility == "hidden" && viewer == p.Owner)
}

func (p person) summary() map[string]any {
	avatar := ""
	if p.Avatar {
		avatar = media("avatar", p.Handle, p.Updated)
	}
	return map[string]any{"handle": p.Handle, "nickname": p.Nickname, "theme": p.Theme,
		"bio": p.Bio, "url": p.URL, "certified": p.Certified, "avatar": avatar}
}

// The creator operation handles an individual page. Community hub and work
// detail have separate contracts. Never return an incomplete portfolio when
// a collection or challenge requires the publishing lookup owned by Node.
func (r Request) creator(ctx context.Context, tx pgx.Tx, actor string) (Outcome, error) {
	var target person
	var err error
	if handlePattern.MatchString(r.Handle) {
		target, err = scanPerson(tx.QueryRow(ctx, people+`WHERE handle=$1`, r.Handle))
		if err != nil {
			return Outcome{}, err
		}
	}
	if r.Action == "follow" {
		if !target.visible("") || target.Owner == actor || r.Follow == nil {
			return deny(400, "无法关注这个账号。"), nil
		}
	} else if !target.visible(actor) {
		return missing(), nil
	}
	if target.Unsupported {
		return busy(), nil
	}
	if r.Action == "follow" {
		out, err := follow(ctx, tx, actor, target.Owner, *r.Follow)
		if err != nil || out.Status != 0 {
			return out, err
		}
	}
	portfolio, err := portfolioFor(ctx, tx, target.Owner, true)
	if err != nil {
		return Outcome{}, err
	}
	var following bool
	if err := tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM ops.follows WHERE follower=$1 AND target=$2)`, actor, target.Owner).Scan(&following); err != nil {
		return Outcome{}, err
	}
	current, err := byOwner(ctx, tx, target.Owner)
	if err != nil {
		return Outcome{}, err
	}
	if !current.visible(actor) || current.Handle != target.Handle {
		return missing(), nil
	}
	if current.Version != target.Version || current.Unsupported {
		return busy(), nil
	}
	if r.Action == "follow" && following != *r.Follow {
		return Outcome{}, incomplete
	}
	g := current.Growth
	g.Pinned = portfolio.filter(g.Pinned)
	body := current.summary()
	body["cover"], body["growth"], body["followers"] = g.Cover, g, current.Followers
	body["works"], body["workItems"], body["albums"] = len(portfolio.works), portfolio.works, portfolio.albums
	body["relations"] = map[string]any{"remixes": portfolio.remixes, "derived": portfolio.derived}
	body["collections"], body["challengeEntries"] = []any{}, []any{}
	body["mine"], body["following"] = current.Owner == actor, following
	return ok(body), nil
}
