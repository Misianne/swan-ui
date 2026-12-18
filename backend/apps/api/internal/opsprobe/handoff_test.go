package opsprobe

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"regexp"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

func TestUnknownAction(t *testing.T) {
	if handle(t.Context(), nil, request{Action: "accept"}) != 400 {
		t.Fatal("unexpected feedback action")
	}
}

// Only the local launcher provisions this role. Credentials stay on stdin.
func TestOpsGate(t *testing.T) {
	if os.Getenv("SWAN_OPS_GATE") != "1" {
		t.Skip("requires the synthetic operations fixture")
	}
	var input struct {
		User    string
		Secret  string
		Attempt []request
	}
	dec := json.NewDecoder(io.LimitReader(os.Stdin, 8192))
	dec.DisallowUnknownFields()
	if dec.Decode(&input) != nil || dec.Decode(new(any)) != io.EOF ||
		!regexp.MustCompile("^feedback_[a-f0-9]{24}$").MatchString(input.User) ||
		!regexp.MustCompile("^[a-f0-9]{64}$").MatchString(input.Secret) ||
		len(input.Attempt) < 1 || len(input.Attempt) > 2 {
		t.Fatal("invalid fixture")
	}
	ctx, cancel := context.WithTimeout(t.Context(), 15*time.Second)
	defer cancel()
	opts, err := pgxpool.ParseConfig("host=127.0.0.1 port=4556 dbname=postgres sslmode=disable connect_timeout=3")
	if err != nil {
		t.Fatal("invalid fixture configuration")
	}
	opts.MaxConns = 2
	opts.ConnConfig.Password, opts.ConnConfig.User = input.Secret, input.User
	opts.ConnConfig.RuntimeParams = map[string]string{"search_path": "pg_catalog", "statement_timeout": "10000", "lock_timeout": "8000"}
	pool, err := pgxpool.NewWithConfig(ctx, opts)
	if err != nil {
		t.Fatal("fixture unavailable")
	}
	defer pool.Close()
	var restricted bool
	err = pool.QueryRow(ctx, `SELECT current_user=$1 AND current_database()='postgres'
		AND inet_server_addr()='127.0.0.1' AND inet_server_port()=4556
		AND NOT rolsuper AND NOT rolcreatedb AND NOT rolcreaterole AND NOT rolbypassrls
		AND NOT has_column_privilege('main.accounts','password_hash','SELECT')
		AND NOT has_table_privilege('main.sessions','SELECT,INSERT,UPDATE,DELETE')
		AND NOT has_table_privilege('ops.staff_access','INSERT,UPDATE,DELETE')
		AND NOT has_table_privilege('ops.audit','SELECT,UPDATE,DELETE')
		AND NOT has_column_privilege('ops.inbox','text','SELECT')
		AND NOT has_column_privilege('ops.feedback_notes','message','SELECT')
		AND NOT has_column_privilege('ops.feedback','owner','UPDATE')
		AND to_regclass('public.import_batch') IS NOT NULL
		FROM pg_roles WHERE rolname=current_user`, input.User).Scan(&restricted)
	if err != nil || !restricted {
		t.Fatal("unexpected fixture privileges")
	}
	results := make([]int, len(input.Attempt))
	var group sync.WaitGroup
	for i, r := range input.Attempt {
		group.Go(func() { results[i] = handle(ctx, pool, r) })
	}
	group.Wait()
	output, err := json.Marshal(results)
	if err != nil {
		t.Fatal("invalid fixture result")
	}
	fmt.Println("OPS_STATUS", string(output))
}
