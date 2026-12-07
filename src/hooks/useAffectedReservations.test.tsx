// @vitest-environment jsdom
import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => ({
  updated: {} as Record<string, number>,
  invoke: vi.fn(),
  calls: [] as string[],
}));
vi.mock("@/lib/supabase", () => {
  const builder = (id: { v: string }) => {
    const b: Record<string, unknown> = {};
    b.update = () => b;
    b.eq = (col: string, val: string) => { if (col === "id") id.v = val; return b; };
    b.in = () => b;
    b.select = async () => {
      mock.calls.push(`update:${id.v}`);
      const n = mock.updated[id.v] ?? 1;
      return { data: Array.from({ length: n }, () => ({ id: id.v })), error: null };
    };
    return b;
  };
  return {
    supabase: {
      from: () => builder({ v: "" }),
      functions: { invoke: (...a: unknown[]) => { mock.calls.push(`invoke:${(a[1] as { body: { reservation_id: string } }).body.reservation_id}`); return mock.invoke(...a); } },
    },
  };
});

import { useCancelReservationsAndNotify } from "./useAffectedReservations";

function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>;
}

describe("useCancelReservationsAndNotify", () => {
  it("cancela uma a uma, só avisa quem cancelou e conta o que não saiu", async () => {
    mock.updated = { gone: 0 };
    mock.invoke.mockImplementation(async (_n: string, o: { body: { reservation_id: string } }) => {
      if (o.body.reservation_id === "err") return { data: null, error: new Error("x") };
      if (o.body.reservation_id === "off") return { data: { success: true, sent: false }, error: null };
      return { data: { success: true }, error: null };
    });
    const { result } = renderHook(() => useCancelReservationsAndNotify("u1"), { wrapper });
    result.current.mutate(["ok", "gone", "err", "off"]);
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual({ cancelled: 3, notified: 1, notNotified: 2, failed: 1 });
    expect(mock.calls).toEqual(["update:ok", "invoke:ok", "update:gone", "update:err", "invoke:err", "update:off", "invoke:off"]);
  });
});
