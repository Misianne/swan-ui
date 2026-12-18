package memberlife

import (
	"context"
	"errors"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

// Faults at Commit are deliberately injected here, outside the PostgreSQL
// handoff, so the real disposable cluster never needs its network interrupted.
type transactionTrial struct {
	reader
	begins, commits, rollbacks int
	commitErrors               []error
	rollbackError              error
}

func (db *transactionTrial) BeginTx(ctx context.Context, options pgx.TxOptions) (pgx.Tx, error) {
	if ctx.Err() != nil || options.IsoLevel != pgx.Serializable {
		return nil, errors.New("invalid transaction")
	}
	db.begins++
	return &trialTx{db: db}, nil
}

type trialTx struct {
	pgx.Tx
	db *transactionTrial
}

type revisionRow struct{}

func (revisionRow) Scan(dest ...any) error                           { *dest[0].(*int64) = 1; return nil }
func (tx *trialTx) QueryRow(context.Context, string, ...any) pgx.Row { return revisionRow{} }

func (tx *trialTx) Commit(context.Context) error {
	tx.db.commits++
	if tx.db.commits > len(tx.db.commitErrors) {
		return nil
	}
	return tx.db.commitErrors[tx.db.commits-1]
}
func (tx *trialTx) Rollback(ctx context.Context) error {
	tx.db.rollbacks++
	if ctx.Err() != nil {
		panic("cleanup reused a canceled context")
	}
	return tx.db.rollbackError
}

func TestTransactionRetryBoundaries(t *testing.T) {
	serialization := &pgconn.PgError{Code: "40001"}
	deadlock := &pgconn.PgError{Code: "40P01"}
	ambiguous := errors.New("unexpected connection loss")
	success := Outcome{Status: 200, OK: true, Pending: &Pending{CancelToken: syntheticAccount().id}}
	for _, tc := range []struct {
		name   string
		commit []error
		want   Outcome
		writes int
	}{
		{"success", nil, success, 1},
		{"confirmed aborts", []error{serialization, deadlock}, success, 3},
		{"bounded retries", []error{serialization, serialization, serialization}, busy(), 3},
		{"uncertain commit", []error{ambiguous}, busy(), 1},
		{"other database error", []error{&pgconn.PgError{Code: "23505"}}, busy(), 1},
	} {
		t.Run(tc.name, func(t *testing.T) {
			db := &transactionTrial{commitErrors: tc.commit}
			s := Store{pool: db}
			got := s.write(t.Context(), func(pgx.Tx) (Outcome, error) { return success, nil })
			if got != tc.want || db.begins != tc.writes || db.commits != tc.writes || db.rollbacks != 0 {
				t.Fatal("incorrect commit retry or leaked uncommitted outcome")
			}
		})
	}
}

func TestTransactionRollbackBoundaries(t *testing.T) {
	success := Outcome{Status: 200, OK: true}
	deadlock := &pgconn.PgError{Code: "40P01"}
	for _, tc := range []struct {
		name               string
		first              Outcome
		opErr, rollbackErr error
		cancel             bool
		want               Outcome
	}{
		{"rejected", changed(), nil, nil, false, changed()},
		{"confirmed abort", Outcome{}, deadlock, nil, false, success},
		{"rollback failed", Outcome{}, deadlock, errors.New("rollback failed"), false, busy()},
		{"write failed", success, errors.New("write failed"), nil, false, busy()},
		{"client canceled", success, nil, nil, true, busy()},
	} {
		t.Run(tc.name, func(t *testing.T) {
			db := &transactionTrial{rollbackError: tc.rollbackErr}
			s := Store{pool: db}
			ctx, cancel := context.WithCancel(t.Context())
			defer cancel()
			got := s.write(ctx, func(pgx.Tx) (Outcome, error) {
				if db.begins > 1 {
					return success, nil
				}
				if tc.cancel {
					cancel()
				}
				return tc.first, tc.opErr
			})
			if got != tc.want || db.rollbacks != 1 || db.begins != db.rollbacks+db.commits || (db.commits == 1) != (tc.want == success) {
				t.Fatal("incorrect rollback, retry or published result")
			}
		})
	}
}
