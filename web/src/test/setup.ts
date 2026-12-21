import "@testing-library/jest-dom/vitest";
import { afterEach } from "vitest";
import { clearSession } from "../lib/api";

afterEach(() => {
  clearSession();
});
