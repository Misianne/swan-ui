package authsession

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
)

type trialDB struct {
	rowSource
	commitErr, rollbackErr     error
	starts, commits, rollbacks int
}
type trialTx struct {
	pgx.Tx
	db *trialDB
}

func (db *trialDB) BeginTx(ctx context.Context, opt pgx.TxOptions) (pgx.Tx, error) {
	if opt.IsoLevel != pgx.Serializable || ctx.Err() != nil {
		return nil, errors.New("expected active serializable transaction")
	}
	db.starts++
	return trialTx{db: db}, nil
}
func (tx trialTx) Commit(context.Context) error {
	tx.db.commits++
	return tx.db.commitErr
}
func (tx trialTx) Rollback(ctx context.Context) error {
	tx.db.rollbacks++
	if ctx.Err() != nil {
		panic("cleanup inherits cancellation")
	}
	if _, bounded := ctx.Deadline(); !bounded {
		panic("unbounded cleanup")
	}
	return tx.db.rollbackErr
}

func TestCommitDecision(t *testing.T) {
	abort := func(code string) error { return fmt.Errorf("db: %w", &pgconn.PgError{Code: code}) }
	lost := errors.New("connection lost")
	for _, tc := range []struct {
		name                                   string
		op, commit, rollback                   error
		code, want, starts, commits, rollbacks int
	}{
		{"commit", nil, nil, nil, 200, 200, 1, 1, 0},
		{"policy", nil, nil, nil, 403, 403, 1, 0, 1},
		{"uninitialized output", nil, nil, nil, 0, 503, 1, 0, 1},
		{"write lost", lost, nil, nil, 200, 503, 1, 0, 1},
		{"commit lost", nil, lost, nil, 200, 503, 1, 1, 0},
		{"duplicate", nil, abort("23505"), nil, 200, 503, 1, 1, 0},
		{"rollback uncertain", abort("40001"), nil, lost, 200, 503, 1, 0, 1},
		{"serialization bound", abort("40001"), nil, nil, 200, 503, 3, 0, 3},
		{"deadlock at commit", nil, abort("40P01"), nil, 200, 503, 3, 3, 0},
	} {
		t.Run(tc.name, func(t *testing.T) {
			db := &trialDB{commitErr: tc.commit, rollbackErr: tc.rollback}
			result := (&Store{pool: db}).write(t.Context(), func(pgx.Tx) (Outcome, error) {
				return Outcome{Status: tc.code}, tc.op
			})
			if result.Status != tc.want || db.starts != tc.starts || db.commits != tc.commits || db.rollbacks != tc.rollbacks {
				t.Fatalf("status %d, start/commit/rollback %d/%d/%d", result.Status, db.starts, db.commits, db.rollbacks)
			}
		})
	}
}

func TestAbortedRegistrationNeverHandsBackSession(t *testing.T) {
	db := &trialDB{}
	s := &Store{pool: db}
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	op := func(pgx.Tx) (Outcome, error) {
		cancel()
		return Outcome{Status: 200, Token: "uncommitted"}, nil
	}
	for i := 0; i < 2; i++ {
		result := s.write(ctx, op)
		if result.Status != 503 || result.Token != "" || db.starts != 1 || db.rollbacks != 1 || db.commits != 0 {
			t.Fatal("canceled operation was published or repeated")
		}
	}
}

func TestMemberProjectsOnlyOrdinaryAccountState(t *testing.T) {
	raw := []byte(`{"saved":["one"],"recent":[],"resources":["glass"],"_desk":{"paused":true},"roles":["editor"],"preferences":{"order":["glass"],"dark":false,"internal":1}}`)
	f := member("a", "Aaa", raw)
	if f.Status != 200 || f.User == nil || f.User.Staff || len(f.User.Permissions) != 0 || len(f.User.Roles) != 0 {
		t.Fatal("ordinary member only")
	}
	if string(f.State) != `{"preferences":{"dark":false,"order":["glass"]},"recent":[],"resources":["glass"],"saved":["one"]}` {
		t.Fatal("unexpected public projection")
	}
	for _, broken := range []string{
		"null", "{}", "{",
		strings.Replace(initialState, "[]", "null", 1),
		strings.Replace(initialState, "[]", "[null]", 1),
		strings.Replace(initialState, "[]", "[{}]", 1),
		strings.Replace(initialState, "{}", `{"dark":null}`, 1),
		strings.Replace(initialState, "{}", `{"order":[false]}`, 1),
	} {
		out := member("a", "Aaa", json.RawMessage(broken))
		if out.Status != 503 || out.User != nil || out.State != nil {
			t.Fatal("malformed state accepted")
		}
	}
}

func TestSessionStoreRequiresConfiguredPolicy(t *testing.T) {
	if _, err := NewStore(nil, "test"); err == nil {
		t.Fatal("expected missing pool")
	}
	for _, version := range []string{"", "  ", strings.Repeat("a", 129)} {
		if _, err := NewStore(&pgxpool.Pool{}, version); err == nil {
			t.Fatal("expected missing policy")
		}
	}
}
