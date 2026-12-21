package repository

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"errors"
	"io"
	"strings"
	"testing"
	"time"

	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"

	"pos-api/internal/apperr"
	"pos-api/internal/model"
)

// Scripted driver checks transaction boundaries without opening a database connection.
type dbStep struct {
	operation string
	contains  string
	columns   []string
	values    []driver.Value
	err       error
}

type scriptedDB struct {
	t     *testing.T
	steps []dbStep
}

func (s *scriptedDB) next(operation, query string) dbStep {
	s.t.Helper()
	if len(s.steps) == 0 {
		s.t.Fatalf("unexpected %s %s", operation, query)
	}
	step := s.steps[0]
	s.steps = s.steps[1:]
	if step.operation != operation || !strings.Contains(query, step.contains) {
		s.t.Fatalf("got %s %s, want %s containing %s", operation, query, step.operation, step.contains)
	}
	return step
}

func (s *scriptedDB) Connect(context.Context) (driver.Conn, error) { return s, nil }
func (s *scriptedDB) Driver() driver.Driver                        { return s }
func (s *scriptedDB) Open(string) (driver.Conn, error)             { return s, nil }
func (s *scriptedDB) Close() error                                 { return nil }
func (s *scriptedDB) Prepare(string) (driver.Stmt, error) {
	return nil, errors.New("unexpected prepare")
}
func (s *scriptedDB) Begin() (driver.Tx, error) {
	return s, s.next("begin", "").err
}
func (s *scriptedDB) BeginTx(_ context.Context, _ driver.TxOptions) (driver.Tx, error) {
	return s.Begin()
}
func (s *scriptedDB) Commit() error   { return s.next("commit", "").err }
func (s *scriptedDB) Rollback() error { return s.next("rollback", "").err }
func (s *scriptedDB) ExecContext(_ context.Context, query string, _ []driver.NamedValue) (driver.Result, error) {
	return driver.RowsAffected(1), s.next("exec", query).err
}
func (s *scriptedDB) QueryContext(_ context.Context, query string, _ []driver.NamedValue) (driver.Rows, error) {
	step := s.next("query", query)
	return &scriptRows{columns: step.columns, values: step.values}, step.err
}

type scriptRows struct {
	columns []string
	values  []driver.Value
	read    bool
}

func (r *scriptRows) Columns() []string { return r.columns }
func (r *scriptRows) Close() error      { return nil }
func (r *scriptRows) Next(dest []driver.Value) error {
	if r.read || r.values == nil {
		return io.EOF
	}
	r.read = true
	copy(dest, r.values)
	return nil
}

func scriptedUsers(t *testing.T, steps ...dbStep) UserRepository {
	t.Helper()
	script := &scriptedDB{t: t, steps: steps}
	conn := sql.OpenDB(script)
	db, err := gorm.Open(postgres.New(postgres.Config{Conn: conn}), &gorm.Config{
		DisableAutomaticPing: true,
		Logger:               logger.Default.LogMode(logger.Silent),
	})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		conn.Close()
		if len(script.steps) != 0 {
			t.Errorf("%d database operations did not run", len(script.steps))
		}
	})
	return NewUserRepository(db)
}

func TestStatusChangeChecksOwnersInsideLockedTransaction(t *testing.T) {
	for _, others := range []int64{0, 1} {
		t.Run(string(rune('0'+others)), func(t *testing.T) {
			steps := []dbStep{
				{operation: "begin"},
				{operation: "exec", contains: "pg_advisory_xact_lock"},
				{operation: "query", contains: `FROM "users"`, columns: []string{"id", "role_id", "is_active"}, values: []driver.Value{int64(2), int64(1), true}},
				{operation: "query", contains: `FROM "roles"`, columns: []string{"id", "name"}, values: []driver.Value{int64(1), model.RoleOwner}},
				{operation: "query", contains: "count(*)", columns: []string{"count"}, values: []driver.Value{others}},
			}
			if others == 0 {
				steps = append(steps, dbStep{operation: "rollback"})
			} else {
				steps = append(steps, dbStep{operation: "exec", contains: `UPDATE "users"`}, dbStep{operation: "commit"})
			}
			err := scriptedUsers(t, steps...).UpdateStatus(context.Background(), &model.User{ID: 2, IsActive: false})
			var appErr *apperr.Error
			if others == 0 && (!errors.As(err, &appErr) || appErr.Kind != apperr.KindConflict) {
				t.Fatalf("expected last-owner conflict, got %v", err)
			}
			if others > 0 && err != nil {
				t.Fatal(err)
			}
		})
	}
}

func TestPasswordResetAndSessionRevocationAreAtomic(t *testing.T) {
	for _, failDelete := range []bool{false, true} {
		var deleteErr error
		end := "commit"
		if failDelete {
			deleteErr = errors.New("synthetic delete failure")
			end = "rollback"
		}
		users := scriptedUsers(t,
			dbStep{operation: "begin"},
			dbStep{operation: "exec", contains: `UPDATE "users"`},
			dbStep{operation: "exec", contains: `DELETE FROM "sessions"`, err: deleteErr},
			dbStep{operation: end},
		)
		err := users.UpdatePassword(context.Background(), &model.User{ID: 2, PasswordHash: "synthetic-new-hash"})
		if !errors.Is(err, deleteErr) {
			t.Fatalf("unexpected reset result: %v", err)
		}
	}
}

func TestSessionCreationRejectsStalePasswordUnderUserLock(t *testing.T) {
	users := scriptedUsers(t,
		dbStep{operation: "begin"},
		dbStep{operation: "query", contains: "FOR UPDATE", columns: []string{"id", "password_hash", "is_active"}, values: []driver.Value{int64(2), "synthetic-new-hash", true}},
		dbStep{operation: "rollback"},
	)
	err := users.CreateSession(context.Background(), &model.User{ID: 2, PasswordHash: "synthetic-old-hash"}, "synthetic-token-digest", time.Now().Add(time.Hour))
	var appErr *apperr.Error
	if !errors.As(err, &appErr) || appErr.Kind != apperr.KindUnauthorized {
		t.Fatalf("expected invalid session after reset, got %v", err)
	}
}
