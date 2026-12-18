package memberlife

import (
	"context"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"time"

	"github.com/ithtelab/swan-ui/backend/apps/api/internal/authsession"
	"github.com/jackc/pgx/v5"
)

// Reset accepts a verified mailbox code or, only for a pending cancellation,
// the independent random proof returned once by close. It grants no session.
func (s *Store) Reset(ctx context.Context, r Request) Outcome {
	switch r.Action {
	case "cancelClose":
		accept := s.proof("cancel", peerOf(r.Peer))
		if accept == nil {
			return limited()
		}
		out := s.cancel(ctx, r)
		if out.Status == 200 {
			accept()
		}
		return out
	case "request", "reset", "cancelCloseCode":
	default:
		return fail(400, "未知操作。")
	}
	address := addressOf(r.Address)
	if address == "" {
		return badAddress()
	}
	if r.Action != "reset" {
		return s.issuePublic(ctx, r, address)
	}
	l := lookup{address: address}
	a, err := l.read(ctx, s.pool, false)
	if errors.Is(err, pgx.ErrNoRows) {
		return invalidCode()
	}
	if err != nil {
		return busy()
	}
	defer clear(a.hash)
	until, valid := s.consume("reset", address, "", r.Code, a)
	if !valid {
		return invalidCode()
	}
	return s.replace(ctx, l, a, r.Password, until)
}

func loginOf(name string) string {
	if len(name) > 1024 {
		return ""
	}
	_, login, ok := authsession.NormalizeName(name)
	if !ok {
		return ""
	}
	return login
}

func (s *Store) issuePublic(ctx context.Context, r Request, address string) Outcome {
	action := "reset"
	l := lookup{address: address}
	if r.Action == "cancelCloseCode" {
		action = "cancel"
		l.login = loginOf(r.Name)
	}
	// Use identical resend and address limits for matching and unknown pairs.
	d, deny := s.prepare(action, address, "", r.Peer)
	if deny.Status != 0 {
		return deny
	}
	if action == "cancel" && l.login == "" {
		return issued()
	}
	a, err := l.read(ctx, s.pool, false)
	if errors.Is(err, pgx.ErrNoRows) {
		return issued()
	}
	if err != nil {
		return busy()
	}
	defer clear(a.hash)
	if action == "cancel" {
		out := s.mutate(ctx, l, a, time.Time{}, func(tx pgx.Tx) (Outcome, error) {
			return issued(), audit(ctx, tx, a, "请求发送撤销注销验证码", "10 分钟有效，仅限一次")
		})
		if out.Status == 409 {
			return issued()
		}
		if out.Status != 200 {
			return out
		}
	}
	return s.publish(d, l.login, a)
}

func cancelDigest(raw string) []byte {
	if len(raw) != 43 {
		return nil
	}
	b, err := base64.RawURLEncoding.Strict().DecodeString(raw)
	if err != nil || len(b) != 32 {
		return nil
	}
	digest := sha256.Sum256([]byte(raw))
	return digest[:]
}

func (s *Store) cancel(ctx context.Context, r Request) Outcome {
	var l lookup
	if r.CancelToken != "" {
		l.cancelHash = cancelDigest(r.CancelToken)
		if l.cancelHash == nil {
			return invalidCancel()
		}
	} else {
		l.login = loginOf(r.Name)
		l.address = addressOf(r.Address)
		if l.login == "" || l.address == "" {
			return invalidCancel()
		}
	}
	a, err := l.read(ctx, s.pool, false)
	if errors.Is(err, pgx.ErrNoRows) {
		return invalidCancel()
	}
	if err != nil {
		return busy()
	}
	defer clear(a.hash)
	var until time.Time
	if l.cancelHash == nil {
		var valid bool
		until, valid = s.consume("cancel", l.address, l.login, r.Code, a)
		if !valid {
			return invalidCancel()
		}
	}
	return s.restore(ctx, l, a, until)
}

func invalidCancel() Outcome { return fail(400, "撤销凭证无效或冷静期已结束。") }
