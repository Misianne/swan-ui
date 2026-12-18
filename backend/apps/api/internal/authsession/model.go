// Package authsession implements ordinary member authentication against the
// migrated account tables. Production traffic is not attached to this package.
package authsession

import (
	"encoding/json"
	"time"
)

const sessionAge = 14 * 24 * time.Hour

type Request struct {
	Name, Password, Consent, Invitation, Token, Expected string
}

type User struct {
	ID          string   `json:"id"`
	Name        string   `json:"name"`
	Roles       []string `json:"roles"`
	Permissions []string `json:"permissions"`
	Staff       bool     `json:"staff"`
}

type Outcome struct {
	Status         int
	Message, Token string
	User           *User
	State          json.RawMessage
}
