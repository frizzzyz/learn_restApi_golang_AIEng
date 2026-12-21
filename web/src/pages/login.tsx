import { useState, type FormEvent } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import { ApiError } from "../lib/api";
import { usePos } from "../store/pos";
import { Button, Field } from "../components/ui";

export function LoginPage() {
  const navigate = useNavigate();
  const { token, login, authNotice } = usePos();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [pending, setPending] = useState(false);
  const [formError, setFormError] = useState("");
  const [errors, setErrors] = useState<{ email?: string; password?: string }>({});

  if (token) {
    return <Navigate to="/" replace />;
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) {
      return;
    }

    const nextErrors: { email?: string; password?: string } = {};
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      nextErrors.email = "Masukkan email yang valid.";
    }
    if (!password) {
      nextErrors.password = "Masukkan kata sandi.";
    }
    setErrors(nextErrors);
    setFormError("");
    if (Object.keys(nextErrors).length > 0) {
      return;
    }

    setPending(true);
    try {
      await login(email.trim().toLowerCase(), password);
      navigate("/", { replace: true });
    } catch (error) {
      setFormError(
        error instanceof ApiError
          ? error.message
          : "Tidak bisa masuk. Coba lagi sebentar.",
      );
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="auth">
      <aside className="auth__aside">
        <div className="auth__brand">
          <span className="brand__mark brand__mark--light" aria-hidden="true">
            KS
          </span>
          <span>Kopi Senja</span>
        </div>
        <div className="auth__copy">
          <h1>Kasir satu toko, tanpa pindah layar.</h1>
          <p>
            Pesanan, meja, pembayaran tunai, dan struk berada dalam satu alur.
            Dibuat untuk jam sibuk, bukan untuk presentasi.
          </p>
        </div>
        <ul className="auth__facts">
          <li>Transaksi disimpan di server dan tidak bisa dihapus.</li>
          <li>Harga dan total dihitung ulang oleh server saat dibayar.</li>
          <li>Riwayat dan log transaksi bisa dibuka kembali kapan saja.</li>
        </ul>
      </aside>

      <section className="auth__panel">
        <div className="auth__card">
          <h2>Masuk</h2>
          <p className="auth__subtitle">Gunakan akun kasir untuk membuka shift.</p>

          {authNotice ? (
            <div className="notice notice--warning" role="alert">
              <p>{authNotice}</p>
            </div>
          ) : null}

          <form className="form" onSubmit={handleSubmit} noValidate>
            <Field
              label="Email"
              type="email"
              name="email"
              autoComplete="username"
              placeholder="kasir@kopisenja.test"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              error={errors.email}
            />
            <Field
              label="Kata sandi"
              type={showPassword ? "text" : "password"}
              name="password"
              autoComplete="current-password"
              placeholder="Kata sandi akun"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              error={errors.password}
              trailing={
                <button
                  type="button"
                  className="field__action"
                  onClick={() => setShowPassword((value) => !value)}
                  aria-label={showPassword ? "Sembunyikan kata sandi" : "Tampilkan kata sandi"}
                >
                  {showPassword ? "Sembunyikan" : "Tampilkan"}
                </button>
              }
            />
            {formError ? (
              <p className="field__error" role="alert">
                {formError}
              </p>
            ) : null}
            <Button type="submit" block disabled={pending}>
              {pending ? "Memeriksa..." : "Masuk"}
            </Button>
          </form>

          <p className="auth__note">
            Akun dibuat lewat seed atau menu pengguna. Hubungi owner kalau belum
            punya akses.
          </p>
        </div>
      </section>
    </div>
  );
}
