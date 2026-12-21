package config

import (
	"errors"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/joho/godotenv"
)

type Config struct {
	AppEnv      string
	Port        int
	DatabaseURL string
	JWTSecret   string
	TokenTTL    time.Duration
}

func Load() (Config, error) {
	// Dotenv only supplies POS settings; AI credentials must come from the process environment.
	local, _ := godotenv.Read()
	for _, name := range []string{"APP_ENV", "PORT", "DATABASE_URL", "JWT_SECRET", "JWT_TTL_MINUTES"} {
		if _, exists := os.LookupEnv(name); !exists {
			if value, exists := local[name]; exists {
				_ = os.Setenv(name, value)
			}
		}
	}

	port, err := strconv.Atoi(env("PORT", "8080"))
	if err != nil || port < 1 || port > 65535 {
		return Config{}, errors.New("PORT tidak valid: gunakan angka 1 sampai 65535")
	}

	ttlMinutes, err := strconv.Atoi(env("JWT_TTL_MINUTES", "120"))
	if err != nil || ttlMinutes < 1 {
		return Config{}, errors.New("JWT_TTL_MINUTES tidak valid: gunakan bilangan bulat positif")
	}

	cfg := Config{
		AppEnv:      env("APP_ENV", "development"),
		Port:        port,
		DatabaseURL: env("DATABASE_URL", ""),
		JWTSecret:   env("JWT_SECRET", ""),
		TokenTTL:    time.Duration(ttlMinutes) * time.Minute,
	}
	if cfg.DatabaseURL == "" {
		return Config{}, errors.New("DATABASE_URL belum diisi, salin .env.example menjadi .env")
	}
	if len(cfg.JWTSecret) < 32 {
		return Config{}, errors.New("JWT_SECRET minimal 32 karakter, isi dengan nilai acak")
	}
	if strings.HasPrefix(cfg.JWTSecret, "GANTI_") {
		return Config{}, errors.New("JWT_SECRET masih nilai contoh, ganti dengan secret acak")
	}
	return cfg, nil
}

func (c Config) IsProduction() bool {
	return c.AppEnv == "production"
}

func env(key, fallback string) string {
	if v, ok := os.LookupEnv(key); ok && v != "" {
		return v
	}
	return fallback
}
