package main

import (
	"context"
	"errors"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"syscall"
	"time"

	"github.com/gin-gonic/gin"

	"pos-api/internal/config"
	"pos-api/internal/database"
	"pos-api/internal/middleware"
	"pos-api/internal/routes"
	"pos-api/internal/security"
)

func main() {
	cfg, err := config.Load()
	if err != nil {
		log.Fatalf("konfigurasi tidak valid: %v", err)
	}

	db, err := database.Connect(cfg.DatabaseURL)
	if err != nil {
		log.Fatalf("database gagal disiapkan: %v", err)
	}
	defer func() {
		if err := database.Close(db); err != nil {
			log.Printf("gagal menutup database: %v", err)
		}
	}()

	if cfg.IsProduction() {
		gin.SetMode(gin.ReleaseMode)
	}

	r := gin.New()
	// Tanpa proxy tepercaya, X-Forwarded-For tidak dipakai. Ini mencegah
	// klien memalsukan IP untuk melewati rate limit.
	if err := r.SetTrustedProxies(nil); err != nil {
		log.Printf("proxy tepercaya tidak dapat diatur: %v", err)
	}
	r.Use(
		middleware.SecurityHeaders(cfg.IsProduction()),
		gin.Logger(),
		gin.Recovery(),
	)
	tokens := security.NewTokenManager(cfg.JWTSecret, cfg.TokenTTL)
	routes.Register(r, db, tokens)

	// WriteTimeout memberi ruang untuk satu request Gemini (batas 90 detik).
	srv := &http.Server{
		Addr:              net.JoinHostPort("127.0.0.1", strconv.Itoa(cfg.Port)),
		Handler:           r,
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       15 * time.Second,
		WriteTimeout:      120 * time.Second,
		IdleTimeout:       60 * time.Second,
		MaxHeaderBytes:    1 << 20,
	}

	go func() {
		log.Printf("server berjalan di http://%s", srv.Addr)
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Fatalf("server berhenti: %v", err)
		}
	}()

	stop := make(chan os.Signal, 1)
	signal.Notify(stop, os.Interrupt, syscall.SIGTERM)
	<-stop

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := srv.Shutdown(ctx); err != nil {
		log.Printf("shutdown tidak bersih: %v", err)
	}
	log.Println("server dihentikan")
}
