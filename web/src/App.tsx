import type { ReactElement } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { PosProvider, usePos } from "./store/pos";
import { LoginPage } from "./pages/login";
import { DashboardPage } from "./pages/dashboard";
import { OrderPage } from "./pages/order";
import { TablePage } from "./pages/tables";
import { PaymentPage } from "./pages/payment";
import { ReceiptPage } from "./pages/receipt";
import { ShiftPage } from "./pages/shift";
import { SopPage } from "./pages/sop";

function RequireAuth({ children }: { children: ReactElement }) {
  const { token, user } = usePos();
  if (!token || !user) {
    return <Navigate to="/login" replace />;
  }
  return children;
}

export default function App() {
  return (
    <PosProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route
            path="/"
            element={
              <RequireAuth>
                <DashboardPage />
              </RequireAuth>
            }
          />
          <Route
            path="/order"
            element={
              <RequireAuth>
                <OrderPage />
              </RequireAuth>
            }
          />
          <Route
            path="/table"
            element={
              <RequireAuth>
                <TablePage />
              </RequireAuth>
            }
          />
          <Route
            path="/payment"
            element={
              <RequireAuth>
                <PaymentPage />
              </RequireAuth>
            }
          />
          <Route
            path="/receipt"
            element={
              <RequireAuth>
                <ReceiptPage />
              </RequireAuth>
            }
          />
          <Route
            path="/shift"
            element={
              <RequireAuth>
                <ShiftPage />
              </RequireAuth>
            }
          />
          <Route
            path="/sop"
            element={
              <RequireAuth>
                <SopPage />
              </RequireAuth>
            }
          />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </PosProvider>
  );
}
