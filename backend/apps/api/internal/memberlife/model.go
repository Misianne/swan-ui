// Package memberlife exercises ordinary member account changes against the
// migrated main/ops tables. It has no production routes or mail transport.
package memberlife

import (
	"context"
	"crypto/rand"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Token, Expected and Peer come from the session cookie, X-Swan-Account and
// the trusted connection address. CancelToken is the independent restore proof.
type Request struct {
	Token, Expected, Peer             string `json:"-"`
	Action                            string
	Address, Name, Confirm            string `json:"-"`
	Password, Next, Code, CancelToken string `json:"-"`
	Understood                        bool
}

type Outcome struct {
	Status    int      `json:"-"`
	Message   string   `json:"error,omitempty"`
	OK        bool     `json:"ok,omitempty"`
	SignedOut bool     `json:"signedOut,omitempty"`
	Restored  bool     `json:"restored,omitempty"`
	Expires   int      `json:"expires,omitempty"`
	Resend    int      `json:"resend,omitempty"`
	Name      string   `json:"name,omitempty"`
	Address   string   `json:"address,omitempty"`
	Verified  int64    `json:"verified,omitempty"`
	Pending   *Pending `json:"pending,omitempty"`
}

type Pending struct {
	DueAt       int64  `json:"dueAt"`
	GraceHours  int    `json:"graceHours"`
	CancelToken string `json:"cancelToken"`
}

// Delivery belongs only to the private in-process test mailbox. No action
// returns a code to the requesting client, even on a matching reset request.
type Delivery struct {
	Action, Address, Code string `json:"-"`
}

type database interface {
	reader
	BeginTx(context.Context, pgx.TxOptions) (pgx.Tx, error)
}

type Store struct {
	pool     database
	delivery func(Delivery)
	now      func() time.Time
	guard    codeGuard
}

// NewStore takes the limited synthetic writer and a concurrency-safe simulated
// mailbox. Use a single instance per exercise. Restarting drops all proofs.
func NewStore(pool *pgxpool.Pool, delivery func(Delivery)) (*Store, error) {
	if pool == nil || delivery == nil {
		return nil, errors.New("missing member database or simulated mailbox")
	}
	s := &Store{pool: pool, delivery: delivery, now: time.Now}
	if _, err := rand.Read(s.guard.secret[:]); err != nil {
		return nil, errors.New("member proof guard unavailable")
	}
	s.guard.codes = make(map[signature]challenge)
	s.guard.limits = make(map[signature]*bucket)
	return s, nil
}

func fail(status int, message string) Outcome { return Outcome{Status: status, Message: message} }
func busy() Outcome                           { return fail(503, "服务暂时不可用，请稍后重试。") }
func changed() Outcome                        { return fail(409, "账号状态已变化，请重新验证。") }
func invalidCode() Outcome                    { return fail(400, "验证码错误或已过期，请重新获取。") }
func limited() Outcome                        { return fail(429, "操作过于频繁，请稍后再试。") }
func badAddress() Outcome                     { return fail(400, "邮箱地址有误。") }
func invalidPassword() Outcome                { return fail(400, "新密码需要 8 至 128 个字符。") }
func issued() Outcome                         { return Outcome{Status: 200, OK: true, Expires: 600, Resend: 60} }
