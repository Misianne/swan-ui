// Package deskwrite exercises private desk and board actions in the isolated
// PostgreSQL pilot. No application route calls this package.
package deskwrite

import (
	"context"
	"errors"
	"regexp"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
)

var (
	ErrInvalid         = errors.New("invalid desk request")
	ErrUnauthenticated = errors.New("inactive session")
	ErrConflict        = errors.New("account or revision changed")
	ErrNotFound        = errors.New("not found")
	ErrUnavailable     = errors.New("desk unavailable")

	digestPattern  = regexp.MustCompile(`^[a-f0-9]{64}$`)
	accountPattern = regexp.MustCompile(`^[A-Za-z0-9_-]{1,128}$`)
)

// Expected is the account displayed by the client. Only the current session
// supplies the owner used in SQL.
type Session struct{ Digest, Expected string }
type actor struct{ id, name string }

func authenticate(ctx context.Context, tx pgx.Tx, s Session) (actor, error) {
	var a actor
	err := tx.QueryRow(ctx, `SELECT a.id,a.name FROM main.sessions s
        JOIN main.accounts a ON a.id=s.account LEFT JOIN ops.people p ON p.id=a.id
        WHERE s.digest=$1 AND s.expires>floor(extract(epoch FROM clock_timestamp())*1000)::bigint
          AND coalesce(p.disabled,0)=0`, s.Digest).Scan(&a.id, &a.name)
	if errors.Is(err, pgx.ErrNoRows) {
		return actor{}, ErrUnauthenticated
	}
	if err != nil {
		return actor{}, err
	}
	if a.id != s.Expected {
		return actor{}, ErrConflict
	}
	return a, nil
}

func private[T any](ctx context.Context, db *pgxpool.Pool, s Session, write bool, fn func(pgx.Tx, actor) (T, error)) (T, error) {
	var zero T
	if !digestPattern.MatchString(s.Digest) {
		return zero, ErrUnauthenticated
	}
	if !accountPattern.MatchString(s.Expected) {
		return zero, ErrInvalid
	}
	return transaction(ctx, db, write, func(tx pgx.Tx) (T, error) {
		a, err := authenticate(ctx, tx, s)
		if err != nil {
			return zero, err
		}
		out, err := fn(tx, a)
		if err != nil {
			return zero, err
		}
		// A new READ COMMITTED statement observes revocation while waiting
		// for an account row, board row or audit write.
		current, err := authenticate(ctx, tx, s)
		if err != nil {
			return zero, err
		}
		if a != current {
			return zero, ErrConflict
		}
		return out, nil
	})
}

// Only explicit PostgreSQL serialization failures and deadlocks guarantee
// an aborted attempt. A lost commit acknowledgement is never replayed.
func retryable(err error) bool {
	var e *pgconn.PgError
	return errors.As(err, &e) && (e.Code == "40001" || e.Code == "40P01")
}

func transaction[T any](ctx context.Context, db *pgxpool.Pool, write bool, fn func(pgx.Tx) (T, error)) (T, error) {
	var zero T
	opts := pgx.TxOptions{IsoLevel: pgx.ReadCommitted, AccessMode: pgx.ReadOnly}
	if write {
		opts.AccessMode = pgx.ReadWrite
	}
	for attempt := 0; attempt < 3 && db != nil && ctx.Err() == nil; attempt++ {
		var result T
		err := pgx.BeginTxFunc(ctx, db, opts, func(tx pgx.Tx) error {
			var err error
			result, err = fn(tx)
			if err == nil {
				err = ctx.Err()
			}
			return err
		})
		if err == nil {
			return result, nil
		}
		switch err {
		case ErrInvalid, ErrUnauthenticated, ErrConflict, ErrNotFound:
			return zero, err
		}
		if !retryable(err) {
			break
		}
	}
	return zero, ErrUnavailable
}
