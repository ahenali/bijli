import { StrictMode } from "react";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { usePersist } from "./use-persist";

let api: {
  value: { a: number; b: number };
  set: (f: (v: { a: number; b: number }) => { a: number; b: number }) => void;
};
function Probe() {
  const [value, set] = usePersist("t.key", { a: 1, b: 2 });
  api = { value, set };
  return <span>{JSON.stringify(value)}</span>;
}

beforeEach(() => localStorage.clear());
afterEach(cleanup);

describe("usePersist", () => {
  it("loads stored data and merges over new defaults", () => {
    localStorage.setItem("t.key", JSON.stringify({ a: 9 }));
    render(<Probe />);
    expect(api.value).toEqual({ a: 9, b: 2 });
  });

  it("does not overwrite stored data with defaults on mount (StrictMode double-run)", () => {
    localStorage.setItem("t.key", JSON.stringify({ a: 9, b: 8 }));
    render(
      <StrictMode>
        <Probe />
      </StrictMode>,
    );
    expect(api.value).toEqual({ a: 9, b: 8 });
    expect(JSON.parse(localStorage.getItem("t.key")!)).toEqual({ a: 9, b: 8 });
  });

  it("writes changes after load", () => {
    render(<Probe />);
    act(() => api.set((v) => ({ ...v, a: 5 })));
    expect(JSON.parse(localStorage.getItem("t.key")!)).toEqual({ a: 5, b: 2 });
  });

  it("survives corrupted storage", () => {
    localStorage.setItem("t.key", "{not json");
    render(<Probe />);
    expect(api.value).toEqual({ a: 1, b: 2 });
  });
});
