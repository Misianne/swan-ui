package memberlife

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"errors"
	"time"
	"unicode/utf16"
	"unicode/utf8"

	"github.com/ithtelab/swan-ui/backend/apps/api/internal/authsession"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

// Member proves the current password for every supported account mutation.
// The authenticated row, never a request field, selects the affected account.
func (s *Store) Member(ctx context.Context, r Request) Outcome {
	unauthorized := fail(401, "登录已过期，请重新登录。")
	if r.Token == "" || len(r.Token) > 256 {
		return unauthorized
	}
	digest := sha256.Sum256([]byte(r.Token))
	l := lookup{session: hex.EncodeToString(digest[:])}
	a, err := l.read(ctx, s.pool, false)
	if errors.Is(err, pgx.ErrNoRows) {
		return unauthorized
	}
	if err != nil {
		return busy()
	}
	defer clear(a.hash)
	if r.Expected != a.id {
		return fail(409, "当前账号已改变，请刷新工作台。")
	}
	switch r.Action {
	case "bindCode", "bind", "password", "closeCode", "close":
	default:
		return fail(400, "未知的账号操作。")
	}
	if r.Password == "" || len(r.Password) > 768 || !utf8.ValidString(r.Password) || len(utf16.Encode([]rune(r.Password))) > 256 {
		return fail(400, "请输入当前密码。")
	}
	accept := s.proof("member", a.id)
	if accept == nil {
		return limited()
	}
	actual, err := authsession.Derive(ctx, r.Password, a.salt)
	if err != nil {
		return busy()
	}
	defer clear(actual)
	if subtle.ConstantTimeCompare(actual, a.hash) != 1 {
		return fail(403, "当前密码不正确。")
	}
	accept()

	switch r.Action {
	case "password":
		if r.Next == r.Password {
			return fail(400, "新密码不能与当前密码相同。")
		}
		return s.replace(ctx, l, a, r.Next, time.Time{})
	case "close":
		return s.close(ctx, l, a, r)
	case "closeCode":
		if a.address == "" {
			return fail(409, "请验证当前绑定邮箱。")
		}
		return s.issueMember(ctx, l, a, "close", a.address, r.Peer)
	}
	address := addressOf(r.Address)
	if address == "" {
		return badAddress()
	}
	if r.Action == "bindCode" {
		return s.issueMember(ctx, l, a, "bind", address, r.Peer)
	}
	return s.bind(ctx, l, a, address, r.Code)
}

func (s *Store) issueMember(ctx context.Context, l lookup, a account, action, address, peer string) Outcome {
	d, deny := s.prepare(action, address, a.id, peer)
	if deny.Status != 0 {
		return deny
	}
	out := s.mutate(ctx, l, a, time.Time{}, func(tx pgx.Tx) (Outcome, error) {
		if action == "close" {
			blocked, err := closureBlocked(ctx, tx, a.id)
			if err != nil {
				return Outcome{}, err
			}
			if blocked {
				return cannotClose(), nil
			}
			return issued(), audit(ctx, tx, a, "发送注销验证码", "24 小时冷静期，期间可撤销")
		}
		var taken bool
		err := tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM ops.emails WHERE address=$1 AND owner<>$2)`, address, a.id).Scan(&taken)
		if err != nil {
			return Outcome{}, err
		}
		if taken {
			return emailConflict(), nil
		}
		return issued(), audit(ctx, tx, a, "发送邮箱验证码", "10 分钟有效，仅限一次")
	})
	if out.Status != 200 {
		return out
	}
	return s.publish(d, a.id, a)
}

func emailConflict() Outcome { return fail(409, "该邮箱无法绑定。") }

func (s *Store) bind(ctx context.Context, l lookup, a account, address, code string) Outcome {
	until, valid := s.consume("bind", address, a.id, code, a)
	if !valid {
		return invalidCode()
	}
	out := s.mutate(ctx, l, a, until, func(tx pgx.Tx) (Outcome, error) {
		var verified int64
		err := tx.QueryRow(ctx, `INSERT INTO ops.emails(owner,address,verified) VALUES($1,$2,`+dbNow+`)
			ON CONFLICT (owner) DO UPDATE SET address=excluded.address,verified=excluded.verified
			RETURNING verified`, a.id, address).Scan(&verified)
		var pg *pgconn.PgError
		if errors.As(err, &pg) && pg.Code == "23505" {
			return emailConflict(), nil
		}
		if err != nil {
			return Outcome{}, err
		}
		if err = revokeRecovery(ctx, tx, a.id); err != nil {
			return Outcome{}, err
		}
		if err = audit(ctx, tx, a, "验证绑定邮箱", "仅保存地址和验证时间"); err != nil {
			return Outcome{}, err
		}
		return Outcome{Status: 200, OK: true, Address: address, Verified: verified},
			notify(ctx, tx, a, "邮箱验证成功", "此邮箱可用于密码找回。")
	})
	if out.Status == 200 {
		s.invalidate(a.id)
	}
	return out
}

func (s *Store) replace(ctx context.Context, l lookup, a account, password string, until time.Time) Outcome {
	if len(password) > 512 || !utf8.ValidString(password) || !authsession.ValidPassword(password) {
		return invalidPassword()
	}
	salt := make([]byte, 16)
	if _, err := rand.Read(salt); err != nil {
		return busy()
	}
	hash, err := authsession.Derive(ctx, password, salt)
	if err != nil {
		return busy()
	}
	defer clear(hash)
	action := "修改账号密码"
	if l.session == "" {
		action = "通过邮箱重设密码"
	}
	out := s.mutate(ctx, l, a, until, func(tx pgx.Tx) (Outcome, error) {
		if err := one(ctx, tx, `UPDATE main.accounts SET salt=$2,password_hash=$3 WHERE id=$1`, a.id, salt, hash); err != nil {
			return Outcome{}, err
		}
		if err := audit(ctx, tx, a, action, "已撤销全部现有登录"); err != nil {
			return Outcome{}, err
		}
		if err := notify(ctx, tx, a, "密码已更新", "所有设备需要重新登录。"); err != nil {
			return Outcome{}, err
		}
		return Outcome{Status: 200, OK: true, SignedOut: true}, signOut(ctx, tx, a.id, l.session)
	})
	if out.Status == 200 {
		s.invalidate(a.id)
	}
	return out
}
