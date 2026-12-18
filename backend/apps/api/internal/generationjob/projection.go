package generationjob

import (
	"context"
	"errors"
	"regexp"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

var (
	digestPattern  = regexp.MustCompile(`^[a-f0-9]{64}$`)
	accountPattern = regexp.MustCompile(`^[a-zA-Z0-9_-]{1,128}$`)
)

// Pool is the member's read-only trial role. Expected is the displayed account,
// not proof of identity. Neither the pool nor digest is retained on the job.
type Session struct {
	Pool             *pgxpool.Pool
	Digest, Expected string
}

type snapshot struct {
	version, edition int64
	pending, code    bool
	signature        string
}

func (v snapshot) check(q Selection, signature string) error {
	switch {
	case v.version == 0:
		return ErrNotFound
	case v.pending || v.version != q.Version:
		return ErrConflict
	case !v.code:
		return ErrInvalid
	case v.edition == 0:
		return ErrDenied
	case v.edition != q.Edition || v.signature == "" || signature != "" && signature != v.signature:
		return ErrConflict
	}
	return nil
}

// One statement observes the live session, owned work and selected authorized
// edition together. The rehearsal views expose only metadata and SHA-256,
// never code or the unpublished revision of another member's work.
func readSnapshot(ctx context.Context, s Session, q Selection) (snapshot, error) {
	if !digestPattern.MatchString(s.Digest) {
		return snapshot{}, ErrUnauthenticated
	}
	if !accountPattern.MatchString(s.Expected) {
		return snapshot{}, ErrInvalid
	}
	if s.Pool == nil {
		return snapshot{}, ErrUnavailable
	}
	var owner string
	var v snapshot
	err := s.Pool.QueryRow(ctx, `SELECT s.account, coalesce(d.version,0),
		coalesce(d.pending,false),coalesce(d.valid,false),coalesce(e.published,0),
		coalesce(d.signature || e.signature,'')
		FROM public.generation_sessions s
		LEFT JOIN public.generation_drafts d ON d.owner=s.account AND d.id=$2
		LEFT JOIN public.generation_sources e ON e.id=$3
		WHERE s.digest=$1 AND s.expires>floor(extract(epoch FROM clock_timestamp())*1000)::bigint`,
		s.Digest, q.ID, q.Source).Scan(&owner, &v.version, &v.pending, &v.code, &v.edition, &v.signature)
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		return snapshot{}, ErrUnauthenticated
	case err != nil || ctx.Err() != nil:
		return snapshot{}, ErrUnavailable
	case owner != s.Expected:
		return snapshot{}, ErrConflict
	default:
		return v, nil
	}
}
